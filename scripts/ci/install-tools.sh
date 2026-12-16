#!/usr/bin/env bash
# Download verified Linux/amd64 tools into an isolated CI directory.
set -euo pipefail
[[ $(uname -sm) == "Linux x86_64" ]]
out=${1:?provide a destination directory}
mkdir -p "$out"
out=$(realpath "$out")
work=$(mktemp -d)
cd "$work"
fetch() {
  curl --proto '=https' --proto-redir '=https' --retry 3 --fail --location --silent --show-error "$1" -o "$2"
  sha256sum "$2" >&2
  printf '%s  %s\n' "$3" "$2" | sha256sum --check --strict
}
fetch https://get.helm.sh/helm-v3.19.0-linux-amd64.tar.gz helm.tar.gz \
  a7f81ce08007091b86d8bd696eb4d86b8d0f2e1b9f6c714be62f82f96a594496
tar -xzf helm.tar.gz linux-amd64/helm
install -m 0755 linux-amd64/helm "$out/helm"
fetch https://github.com/defenseunicorns/uds-cli/releases/download/v0.43.0/uds-cli_v0.43.0_Linux_amd64 uds \
  085dfb9a46cb9ae354ce3dc3a00b54a9858915420b1805520d327d5f54d17599
install -m 0755 uds "$out/uds"
if [[ ${2:-} == release ]]; then
  fetch https://registry.npmjs.org/@oven/bun-linux-x64/-/bun-linux-x64-1.4.5.tgz bun.tar.gz \
    0c72edca57b0cbf0a07a242daf0ea8ea96711827f042b80a1c383ce1cc51c771
  tar -xzf bun.tar.gz package/bin/bun
  install -m 0755 package/bin/bun "$out/bun"
  fetch https://github.com/anchore/syft/releases/download/v1.57.2/syft_1.57.2_linux_amd64.tar.gz syft.tar.gz \
    ad92bd3ec1b94a3df01d4d0aec199afa9c42b72e86da436ff5f837914d32706b
  tar -xzf syft.tar.gz syft
  install -m 0755 syft "$out/syft"
else
  fetch https://github.com/prometheus/prometheus/releases/download/v3.17.0/prometheus-3.17.0.linux-amd64.tar.gz prom.tar.gz \
    9a73a05033c76ccec9dba2285eabdd897d347186908fa79417356f915fdb9427
  tar -xzf prom.tar.gz --strip-components=1 prometheus-3.17.0.linux-amd64/promtool
  install -m 0755 promtool "$out/promtool"
fi
