"""Read installer-owned state from a dedicated hosted acceptance runner."""
import json
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import time
from urllib.parse import urlsplit

BASE = Path("/srv/imposter-hosted-test")
INSTANCE = "hosted-test"
RELAY = "https://dev-test-bootstrap2.holochain.org/"
AGENT = re.compile(r"uhCAk[A-Za-z0-9_-]{48}")
DNA = re.compile(r"uhC0k[A-Za-z0-9_-]{48}")


def journal(role):
    unit = f"imposter-{INSTANCE}-{role}.service"
    invocation = subprocess.check_output(
        ["systemctl", "show", unit, "--property=InvocationID", "--value"], text=True, timeout=5
    ).strip()
    if not re.fullmatch(r"[0-9a-f]{32}", invocation) or invocation == "0" * 32:
        raise ValueError("Expected running installed services")
    return subprocess.check_output(
        ["journalctl", "-b", "-u", unit, f"_SYSTEMD_INVOCATION_ID={invocation}",
         "--no-pager", "-o", "cat"], text=True, timeout=10
    )


def network(output):
    start = time.monotonic()
    while True:
        logs = {role: journal(role) for role in ("native", "gateway")}
        # Iroh emits this event after the relay TLS connection and Iroh handshake.
        def connections(role):
            return sum("iroh::_events::relay::connected" in line and "home_relay=true" in line
                       and urlsplit(RELAY).hostname in line for line in logs[role].splitlines())

        report = {
            "nativeFullArcTransitions": logs["native"].count("Updating storage arc to full"),
            "nativeHomeRelayConnections": connections("native"),
            "gatewayHomeRelayConnections": connections("gateway"),
            "nativeRelayUnknownIssuer": "UnknownIssuer" in logs["native"],
            "gatewayRelayUnknownIssuer": "UnknownIssuer" in logs["gateway"],
            "elapsedMs": round((time.monotonic() - start) * 1000),
        }
        output.write_text(json.dumps(report, indent=2) + "\n")
        output.chmod(0o644)
        if report["nativeFullArcTransitions"] >= 2 and report["nativeHomeRelayConnections"] >= 2 \
                and report["gatewayHomeRelayConnections"] >= 1:
            print("INSTALLED_FULL_DHT_ARCS_AND_IROH_HANDSHAKES=PASS")
            return
        if time.monotonic() - start >= 180:
            raise SystemExit("INSTALLED_DHT_READINESS=FAIL")
        time.sleep(2)


if __name__ == "__main__":
    args = sys.argv[2:]
    if sys.argv[1] == "network" and len(args) == 1:
        network(Path(args[0]))
    elif sys.argv[1] == "admit" and len(args) == 1 and AGENT.fullmatch(args[0]):
        subprocess.run(["imposter-server", "admit", "--instance", INSTANCE, "--agent", args[0]],
                       check=True, timeout=15)
    elif sys.argv[1] == "registered" and len(args) in (3, 5) and DNA.fullmatch(args[0]) \
            and all(AGENT.fullmatch(agent) for agent in args[1:]):
        with sqlite3.connect((BASE / "state/gateway/sessions.sqlite").as_uri() + "?mode=ro", uri=True) as db:
            if all(db.execute("SELECT 1 FROM session_dnas WHERE dna_hash=? AND agent_pubkey=?",
                              (args[0], agent)).fetchone() for agent in args[1:]):
                print("ready")
    else:
        raise SystemExit("Invalid hosted acceptance probe")
