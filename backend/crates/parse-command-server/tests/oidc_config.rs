//! Exercise the real environment and file adapter in isolated child processes.
use parse_command_server::auth::Config;
use std::{env, fs, process::Command};

#[test]
fn oidc_configuration() {
    const CASE: &str = "OTIS_TEST_OIDC_CONFIG_CASE";
    if let Ok(case) = env::var(CASE) {
        let result = Config::load();
        match case.as_str() {
            "valid" => {
                let config = result.unwrap();
                assert_eq!(config.mode, "oidc");
                assert_eq!(config.issuer, "https://issuer.test/realm");
                assert_eq!(config.public_url, "https://app.test");
                assert_eq!(config.client_secret, "test-client");
                assert_eq!(config.key, Some([7; 32]));
                assert_eq!(config.ca.as_deref(), Some(b"test-ca".as_slice()));
            }
            "reject" => assert!(result.is_err()),
            _ => panic!("unexpected configuration case"),
        }
        return;
    }

    let dir = tempfile::tempdir().unwrap();
    let path = |name: &str| dir.path().join(name);
    fs::write(path("secret"), b"test-client\n").unwrap();
    fs::write(path("key"), [7; 32]).unwrap();
    fs::write(path("ca"), b"test-ca").unwrap();
    let check = |case, change: Option<(&str, &str)>| {
        let mut child = Command::new(env::current_exe().unwrap());
        for (key, _) in env::vars_os() {
            if key.to_string_lossy().starts_with("PARSE_COMMAND_") {
                child.env_remove(key);
            }
        }
        child
            .args(["--exact", "oidc_configuration", "--nocapture"])
            .stdout(std::process::Stdio::null())
            .env(CASE, case)
            .env("PARSE_COMMAND_AUTH_MODE", "oidc")
            .env("PARSE_COMMAND_PUBLIC_URL", "https://app.test/")
            .env("PARSE_COMMAND_OIDC_ISSUER", "https://issuer.test/realm/")
            .env("PARSE_COMMAND_OIDC_CLIENT_ID", "test")
            .env("PARSE_COMMAND_OIDC_CLIENT_SECRET_FILE", path("secret"))
            .env("PARSE_COMMAND_SESSION_KEY_FILE", path("key"))
            .env("PARSE_COMMAND_IDP_CA_FILE", path("ca"));
        if let Some((key, value)) = change {
            child.env(format!("PARSE_COMMAND_{key}"), value);
        }
        assert!(child.status().unwrap().success(), "{case} {change:?}");
    };
    check("valid", None);
    for change in [
        ("AUTH_MODE", "unknown"),
        ("PUBLIC_URL", "https://app.test/path"),
        ("PUBLIC_URL", "http://app.test"),
        ("OIDC_ISSUER", "http://issuer.test"),
        ("OIDC_ISSUER", "https://issuer.test?token=invalid"),
        ("OIDC_CLIENT_ID", ""),
        ("ADMIN_GROUP", "/Parse Command/Viewer"),
        ("VIEWER_GROUP", ""),
    ] {
        check("reject", Some(change));
    }
    for length in [31, 33] {
        fs::write(path("key"), vec![7; length]).unwrap();
        check("reject", None);
    }
    fs::write(path("key"), [7; 32]).unwrap();
    for secret in [vec![b' '; 2], vec![b'x'; 8193]] {
        fs::write(path("secret"), secret).unwrap();
        check("reject", None);
    }
}
