//! Verify environment overrides in fresh processes without starting a server.
use parse_command_server::config::Config;
use std::{env, path::Path, process::Command};

#[test]
fn server_configuration() {
    const CASE: &str = "OTIS_TEST_SERVER_CONFIG_CASE";
    if let Ok(case) = env::var(CASE) {
        let filename = match case.as_str() {
            "fictional" => "xnet-low.json",
            _ => "demo-compose-intake.json",
        };
        let input = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../config")
            .join(filename);
        let result = Config::load(&input);
        match case.as_str() {
            "defaults" => {
                let config = result.unwrap();
                assert_eq!(config.auto_role.as_deref(), Some("user"));
                assert!(!config.allow_fixtures);
                assert!(config.demo_calendar.is_none());
                assert!(config.intake.arrival_network.is_none());
            }
            "fictional" => {
                let config = result.unwrap();
                assert!(config.intake.arrival_network.is_some());
                assert!(config.allow_fixtures);
                assert!(config.auto_role.is_none());
                assert_eq!(config.search, "http://127.0.0.1:9200");
                let calendar = config.demo_calendar.unwrap();
                assert_eq!(calendar.url.as_str(), "http://calendar/demo/otis/");
                assert_eq!(calendar.user, "demo");
            }
            expected => {
                let Err(error) = result else {
                    panic!("unexpectedly accepted {expected}")
                };
                assert_eq!(error.code, "failed_precondition");
                assert!(error.message.contains(expected), "{error}");
            }
        }
        return;
    }

    let check = |case: &str, overrides: &[(&str, &str)]| {
        let mut child = Command::new(env::current_exe().unwrap());
        for (key, _) in env::vars_os() {
            if key.to_string_lossy().starts_with("PARSE_COMMAND_") {
                child.env_remove(key);
            }
        }
        child
            .args(["--exact", "server_configuration", "--nocapture"])
            .stdout(std::process::Stdio::null())
            .env(CASE, case)
            .env("PARSE_COMMAND_AUTH_MODE", "local_demo");
        for (key, value) in overrides {
            child.env(format!("PARSE_COMMAND_{key}"), value);
        }
        assert!(child.status().unwrap().success(), "{case}");
    };
    check("defaults", &[]);
    check(
        "fictional",
        &[
            ("ALLOW_FIXTURES", "true"),
            ("DEMO_AUTO_ROLE", ""),
            ("OPENSEARCH_URL", "http://127.0.0.1:9200/"),
            ("DEMO_CALENDAR_ENABLED", "true"),
            ("DEMO_CALENDAR_URL", "http://calendar/demo/otis/"),
            ("DEMO_CALENDAR_USER", "demo"),
            ("DEMO_CALENDAR_PASSWORD", "synthetic"),
        ],
    );
    for endpoint in [
        "http://example.test",
        "http://localhost/other",
        "http://user@localhost",
        "http://localhost/?index=other",
        "file:///tmp/sample",
    ] {
        check("search endpoint", &[("OPENSEARCH_URL", endpoint)]);
    }
    check("invalid demo role", &[("DEMO_AUTO_ROLE", "unknown")]);
    check(
        "Fictional mailboxes",
        &[("ADDITIONAL_MAILBOX_CONFIGS", "extra.json")],
    );
    check(
        "PARSE_COMMAND_REQUIRE_STATION_ASSIGNMENT",
        &[("REQUIRE_STATION_ASSIGNMENT", "yes")],
    );
}
