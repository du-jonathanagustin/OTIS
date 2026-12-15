//! Check the resolved production graph, including transitive dependencies.
//! The async test runtime is deliberately a development dependency.
use std::process::Command;

#[test]
fn application_has_no_runtime_or_adapter_dependency() {
    let output = Command::new(env!("CARGO"))
        .args([
            "tree",
            "--locked",
            "--offline",
            "--package",
            env!("CARGO_PKG_NAME"),
            "--edges",
            "normal",
            "--prefix",
            "none",
            "--format",
            "{p}",
        ])
        .output()
        .expect("inspect the application dependency graph");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let graph = String::from_utf8(output.stdout).unwrap();
    let dependencies: Vec<_> = graph
        .lines()
        .filter_map(|line| line.split_whitespace().next())
        .collect();
    assert!(dependencies.contains(&env!("CARGO_PKG_NAME")));
    for dependency in [
        "parse-command-server",
        "parse-command-intake",
        "parse-command-state",
        "axum",
        "tokio",
        "reqwest",
        "connectrpc",
        "opensearch",
        "imap",
    ] {
        assert!(
            !dependencies.contains(&dependency),
            "{dependency} reached the application through its production dependencies:\n{graph}"
        );
    }
}
