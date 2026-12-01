"""Read installer-owned state from a dedicated hosted acceptance runner."""
import json
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import time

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
    config = json.loads((BASE / "config/install.json").read_text())
    if config["relay_url"] != RELAY or config["bootstrap_url"] != RELAY:
        raise ValueError("Expected the reviewed hosted test endpoints")
    start = time.monotonic()
    while True:
        logs = {role: journal(role) for role in ("native", "gateway")}
        # Iroh emits this event after the relay TLS connection and Iroh handshake.
        def connections(role):
            markers = ("iroh::_events::relay::connected", "Actor loop: connected to relay")
            return {marker: logs[role].count(marker) for marker in markers}

        report = {
            "nativeFullArcTransitions": logs["native"].count("Updating storage arc to full"),
            "nativeRelayHandshakeMarkers": connections("native"),
            "gatewayRelayHandshakeMarkers": connections("gateway"),
            "nativeRelayUnknownIssuer": "UnknownIssuer" in logs["native"],
            "gatewayRelayUnknownIssuer": "UnknownIssuer" in logs["gateway"],
            "elapsedMs": round((time.monotonic() - start) * 1000),
        }
        output.write_text(json.dumps(report, indent=2) + "\n")
        output.chmod(0o644)
        if max(report["nativeRelayHandshakeMarkers"].values()) >= 2 \
                and max(report["gatewayRelayHandshakeMarkers"].values()) >= 1 \
                and not (report["nativeRelayUnknownIssuer"] or report["gatewayRelayUnknownIssuer"]):
            print("INSTALLED_FULL_DHT_ARCS_AND_IROH_HANDSHAKES=PASS")
            return
        if time.monotonic() - start >= 180:
            raise SystemExit("INSTALLED_DHT_READINESS=FAIL")
        time.sleep(2)


def browser_resources(output, browser_runner, geckodriver):
    peak_rss = 0
    peak_processes = 0
    samples = 0
    while Path(f"/proc/{browser_runner}").exists():
        rows = [tuple(map(int, line.split())) for line in subprocess.check_output(
            ["ps", "-e", "-o", "pid=,ppid=,rss="], text=True, timeout=5
        ).splitlines()]
        tree = {browser_runner, geckodriver}
        while descendants := {pid for pid, parent, _ in rows if parent in tree} - tree:
            tree.update(descendants)
        rss = [memory for pid, _, memory in rows if pid in tree]
        peak_rss = max(peak_rss, sum(rss))
        peak_processes = max(peak_processes, len(rss))
        samples += 1
        time.sleep(0.5)
    output.write_text(json.dumps({"peakAggregateRssKiB": peak_rss, "peakProcessCount": peak_processes,
                                  "samples": samples}, indent=2) + "\n")


if __name__ == "__main__":
    args = sys.argv[2:]
    if sys.argv[1] == "network" and len(args) == 1:
        network(Path(args[0]))
    elif sys.argv[1] == "browser-resources" and len(args) == 3 and all(pid.isdecimal() for pid in args[1:]):
        browser_resources(Path(args[0]), int(args[1]), int(args[2]))
    elif sys.argv[1] in ("admit", "revoke") and len(args) == 1 and AGENT.fullmatch(args[0]):
        subprocess.run(["imposter-server", sys.argv[1], "--instance", INSTANCE, "--agent", args[0]],
                       check=True, timeout=15)
    elif sys.argv[1] in ("stop-movement", "start-movement") and not args:
        subprocess.run(["systemctl", sys.argv[1].split("-")[0], f"imposter-{INSTANCE}-relay.service"],
                       check=True, timeout=15)
    elif sys.argv[1] == "registered" and len(args) in (3, 5, 6) and DNA.fullmatch(args[0]) \
            and all(AGENT.fullmatch(agent) for agent in args[1:]):
        with sqlite3.connect((BASE / "state/gateway/sessions.sqlite").as_uri() + "?mode=ro", uri=True) as db:
            if all(db.execute("SELECT 1 FROM session_dnas WHERE dna_hash=? AND agent_pubkey=?",
                              (args[0], agent)).fetchone() for agent in args[1:]):
                print("ready")
    else:
        raise SystemExit("Invalid hosted acceptance probe")
