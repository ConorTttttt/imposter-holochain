#!/usr/bin/env python3
"""Capture and compare public installation evidence across a disposable VM reboot."""
from argparse import ArgumentParser
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess


def run(*args, **kwargs):
    return subprocess.check_output(args, text=True, **kwargs)


def capture(instance):
    status = json.loads(run("imposter-server", "status", "--instance", instance, "--json"))
    if status["phase"] != "installed":
        raise ValueError("Complete the installer before recording reboot evidence")
    base = Path(status["directory"])
    config = json.loads((base / "config/install.json").read_text())
    if not config["enable_at_boot"]:
        raise ValueError("Enable the disposable instance at boot before recording reboot evidence")
    doctor = json.loads(run("imposter-server", "doctor", "--instance", instance, "--json"))
    release = status["active_release"]["manifest_sha256"]
    manifest = json.loads((base / "active/package/release-manifest.json").read_text())
    game = manifest["game"]
    ports = config["ports"]
    native_env = {**os.environ, "PATH": (base / "toolchain/native-path").read_text().strip() + ":/usr/bin:/bin"}
    cells = {}
    for role in ("native_a", "native_b"):
        (cell,) = json.loads(run("hc", "client", "call", "--port", str(ports[role]), "list-cells", env=native_env))
        if cell["dna_hash"] != game["dna_hash"]:
            raise ValueError("Running authority DNA differs from the verified manifest")
        cells[role] = cell["agent_pub_key"]
    unit = f"imposter-{instance}-gateway.service"
    journal = re.sub(r"\x1b\[[0-9;]*m", "", run("journalctl", "-b", "-u", unit, "--no-pager", "-o", "cat"))
    gateway_keys = set(re.findall(r"\bpubkey=([A-Za-z0-9+/]{43}=)", journal))
    if len(gateway_keys) != 1:
        raise ValueError("Expected one gateway public key in this boot's gateway journal")
    gateway_db = base / "state/gateway/sessions.sqlite"
    with sqlite3.connect(gateway_db.as_uri() + "?mode=ro", uri=True) as database:
        admissions = {agent: sorted(json.loads(capabilities)) for agent, capabilities in database.execute(
            "SELECT agent_pubkey, capabilities FROM allowed_agents ORDER BY agent_pubkey")}
    if game["host_agent_pub_key"] not in admissions:
        raise ValueError("Expected an admitted host before reboot acceptance")
    services = sorted(role for role, details in status["services"].items() if details["ActiveState"] == "active")
    if len(services) != len(status["services"]):
        raise ValueError("At least one installed application unit is inactive")
    return {
        "boot_id": Path("/proc/sys/kernel/random/boot_id").read_text().strip(),
        "host": game["host_agent_pub_key"],
        "gateway": gateway_keys.pop(),
        "authorities": cells,
        "dna": game["dna_hash"],
        "manifest_sha256": release,
        "admissions": admissions,
        "active_services": services,
        "approved_startup_and_connectivity_checks": sorted(doctor["checks"]),
    }


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("before", "after"))
    parser.add_argument("instance")
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    if os.geteuid() != 0 or os.environ.get("IMPOSTER_DISPOSABLE_UBUNTU") != "1":
        parser.error("Use only as root on a dedicated disposable Ubuntu VM")
    run("systemd-detect-virt", "--vm")
    current = capture(args.instance)
    if args.operation == "before":
        os.umask(0o077)
        with args.report.open("x") as report:
            json.dump(current, report, indent=2, sort_keys=True)
        print("Captured public identities and release evidence before reboot.")
    else:
        before = json.loads(args.report.read_text())
        if current.pop("boot_id") == before.pop("boot_id"):
            raise ValueError("The operating-system boot ID did not change")
        if current != before:
            different = sorted(key for key, value in current.items() if value != before.get(key))
            raise ValueError("State differs after reboot in " + ", ".join(different))
        print("Verified a new kernel boot and unchanged identities, release, admissions and service health.")


if __name__ == "__main__":
    main()
