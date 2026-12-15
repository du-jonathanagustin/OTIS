#!/usr/bin/env python3
"""Send only the synthetic UNCLASSIFIED fictional xnet examples to loopback SMTP.

No credentials, arbitrary files, remote hosts, or inferred recipients are accepted.
Without --send this is a local preview and opens no network connection.
"""
import argparse
from email import policy
from email.message import EmailMessage
import smtplib

RECIPIENTS = {"HIGH": "high@parse-command.test", "LOW": "low@parse-command.test"}


def selections(only_unstated=False, include_unstated=False):
    unstated = ("HIGH", 18, None)
    if only_unstated:
        return [unstated]
    items = [("HIGH", 16, "PRIORITY"), ("HIGH", 17, "IMMEDIATE"), ("LOW", 15, "ROUTINE")]
    return items + ([unstated] if include_unstated else [])


def messages(items, marker="demo"):
    result = []
    for network, hour, precedence in items:
        message = EmailMessage(policy=policy.SMTP)
        message["From"] = "fictional-desk@parse-command.test"
        message["To"] = RECIPIENTS[network]
        message["Subject"] = f"SUBJ: Reading room {hour} {marker}"
        message["Message-ID"] = f"<{marker}-reading-{hour}@parse-command.test>"
        message["X-Demo-Command-IDs"] = "demo-meridian"
        if precedence:
            message["MMHS-Primary-Precedence"] = precedence
        message.set_content(
            f"MSGID/OPTASK COMMS/MIL-STD-6040(SERIES)/B.1.01.12/FICTIONAL DESK/{hour}/20261105T120000Z/-/-/USA/UNCLASSIFIED//\n"
            f"COMCHECK/05{hour}00ZNOV2026/Reading room/COORD:FICTIONAL/CND:DEMO ONLY//\n"
            f"GENTEXT/MEETING/{marker} Fictional library event. Bring notebooks.//\n",
            cte="7bit",
        )
        result.append((network, message))
    return result


def deliver(prepared, port=1025):
    with smtplib.SMTP("127.0.0.1", port, timeout=10) as smtp:
        smtp.ehlo("sender.parse-command.test")
        for network, message in prepared:
            refused = smtp.send_message(message, from_addr="fictional-desk@parse-command.test", to_addrs=[RECIPIENTS[network]])
            if refused:
                raise RuntimeError("fictional_fixture_delivery_refused")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--send", action="store_true", help="Deliver to the local demo SMTP service at 127.0.0.1:1025")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--include-unstated", action="store_true")
    group.add_argument("--only-unstated", action="store_true")
    args = parser.parse_args()
    prepared = messages(selections(args.only_unstated, args.include_unstated))
    if not args.send:
        print(f"Preview: {len(prepared)} synthetic messages for the demo. Use --send for loopback delivery.")
        return
    deliver(prepared)
    print(f"SMTP accepted {len(prepared)} fictional messages. Verify custody and publication separately.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, smtplib.SMTPException):
        raise SystemExit("Fictional fixture delivery failed. Verify the local mail service and provisioned accounts.") from None
