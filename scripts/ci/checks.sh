#!/usr/bin/env bash
# Run one suite from a clean checkout or a prepared developer environment.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
case "${1:-}" in
  rust)
    # Use the same compiler and libc as the release image.
    image=$(awk '$1 == "FROM" && $2 ~ /^rust:/ {print $2; exit}' backend/Dockerfile)
    [[ $image == rust:*@sha256:* ]]
    # Share only the test containers' network namespace. No host port, data
    # mount, production endpoint or credential is required for the journal.
    search_image=$(awk '$1 == "FROM" && $2 ~ /^ghcr[.]io\/du-jonathanagustin\/otis-opensearch-base:/ {print $2; exit}' backend/search/opensearch/Dockerfile)
    if ! [[ $search_image =~ ^ghcr[.]io/du-jonathanagustin/otis-opensearch-base:[A-Za-z0-9_.-]+@sha256:[0-9a-f]{64}$ ]]; then
    echo "Expected a digest-pinned GHCR OpenSearch image" >&2
    exit 1
  fi
    search=$(podman run --detach --rm \
      -e discovery.type=single-node -e network.host=127.0.0.1 -e cluster.name=otis-ci \
      -e DISABLE_INSTALL_DEMO_CONFIG=true -e DISABLE_SECURITY_PLUGIN=true \
      -e 'OPENSEARCH_JAVA_OPTS=-Xms768m -Xmx768m -XX:ActiveProcessorCount=2' \
      "$search_image")
    trap 'podman stop --time 10 "$search" >/dev/null' EXIT
    podman run --rm --network="container:$search" -v "$PWD:/src:ro" --workdir /src/backend \
      -e CARGO_TARGET_DIR=/tmp/target -e CARGO_PROFILE_TEST_DEBUG=0 \
      -e CARGO_PROFILE_DEV_DEBUG=0 -e CARGO_INCREMENTAL=0 \
      "docker.io/library/$image" sh -ec '
        apk add --no-cache openssl python3
        rustup component add clippy rustfmt
        python3 tools/generate_types.py --check
        cargo fmt --all --check
        cargo clippy --locked --workspace --all-targets -- -D warnings
        cargo test --locked --workspace
        export PARSE_COMMAND_TEST_OPENSEARCH_URL=http://127.0.0.1:9200
        PARSE_COMMAND_AUTH_MODE=local_demo cargo run --locked --offline -p parse-command-server \
          --example priority_scenario -- config/priority-1/intake.json --anchor --publish-for-tests
        cargo test --locked --offline -p parse-command-intake -p parse-command-server -- --ignored --test-threads=2
      '
    ;;
  ui)
    cd apps/watch-desk
    export PATH="$PWD/ark/node_modules/.bin:$PATH"
    bun --no-env-file --config=ark/pipeline/bunfig.toml ark/pipeline/typecheck.mjs
    bun --no-env-file --config=ark/pipeline/bunfig.toml ark/pipeline/lint.mjs
    bun --no-env-file --config=ark/pipeline/bunfig.toml --tsconfig-override=ark/pipeline/tsconfig.json \
      test --preload ./ark/pipeline/test-setup.ts --timeout 15000 ./ui/src
    NODE_ENV=production bun --no-env-file --config=ark/pipeline/bunfig.toml ark/pipeline/build-ui.ts
    # Sign-in and About must ship the owner-revised patch unchanged.
    cmp docs/branding/otis/otis-patch-master.png ui/build/assets/otis-logo-*.png
    # Ship the original license texts even when the bundler renames assets.
    for notice in docs/licenses/milsymbol.md ui/src/assets/{fonts/ibm-plex-mono,maps}/LICENSE.txt; do
      match=$(find ui/build/assets -type f -exec cmp -s "$notice" {} \; -print -quit)
      if [[ -z "$match" ]]; then
        echo "Missing bundled notice $notice" >&2
        exit 1
      fi
    done
    git diff --exit-code -- ui/src/gen ui/src/route-registry.generated.ts
    ;;
  contracts)
    export PATH="$PWD/apps/watch-desk/ark/node_modules/.bin:$PATH"
    python3 docs/tools/generate_connect_schema.py --check
    python3 docs/tools/generate_contracts.py --check
    python3 docs/tools/validate_contracts.py
    python3 deploy/helm/tools/generate_schema.py --check
    helm dependency build deploy/helm/otis --skip-refresh
    for suite in backend/search backend/search/opensearch backend/tools docs/tools demo \
                 scripts/mutation scripts/ci deploy/helm/tools deploy/uds/tools/tests; do
      PYTHONPATH="$PWD/deploy/uds/tools" python3 -Werror -m unittest discover -s "$suite"
    done
    ;;
  deploy)
    promtool check rules deploy/helm/otis/files/otis.rules.yml
    promtool test rules deploy/monitoring/otis.test.yml
    helm dependency build deploy/helm/otis --skip-refresh
    helm lint --strict deploy/helm/otis --namespace otis --values deploy/helm/example.yaml
    python3 deploy/uds/tools/validate.py
    ;;
  *) echo "usage: $0 rust|ui|contracts|deploy" >&2; exit 2 ;;
esac
