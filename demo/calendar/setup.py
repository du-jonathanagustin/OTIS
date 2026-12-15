#!/usr/bin/env python3
"""Create disposable credentials for the optional local Radicale service."""
import argparse
from pathlib import Path
import secrets


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="new private directory outside the repository")
    args = parser.parse_args()
    target = args.directory.expanduser().resolve()
    if target.is_relative_to(Path(__file__).resolve().parents[2]):
        parser.error("Choose a directory outside the checkout")
    if target.exists():
        parser.error("Reuse the existing directory or choose a new one")
    target.mkdir(mode=0o700, parents=True)
    password = secrets.token_hex(32)
    # Only the users file is bind-mounted. The container's unprivileged user
    # reads it directly, while the host parent remains private.
    users = target / "users"
    users.write_text(f"library:{password}\n")
    users.chmod(0o444)
    env = target / "server.env"
    env.write_text(f"PARSE_COMMAND_DEMO_CALENDAR_PASSWORD={password}\n")
    env.chmod(0o600)


if __name__ == "__main__":
    main()
