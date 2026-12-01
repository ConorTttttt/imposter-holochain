"""Exec the reviewed gateway and authority runners in their systemd service accounts."""
import os
from pathlib import Path
import sys
import subprocess
import time
import urllib.request

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE / "reviewed/release/browser-alpha")]
from deploy import authority_cells, configuration, init_native_unattended, native_command, run_gateway
from package import load


def main(base, role):
    config = load(base / "config/install.json")
    active = (base / "active").resolve()
    package = active / "package"
    ports = config["ports"]
    authority_ports = (ports["native_a"], ports["native_b"])
    public, paths = configuration(load(base / "config/public.json"), load(base / "config/operator.json"))
    credentials = Path(os.environ.get("CREDENTIALS_DIRECTORY", "/nonexistent"))
    if role == "turn":
        os.execv("/usr/bin/turnserver", ["turnserver", "-c", str(credentials / "turn.conf")])
    if role == "gateway":
        run_gateway(package, public, paths, ports["gateway"],
                    credential=(credentials / "gateway").read_text().strip())
    if role in ("native", "init-native", "native-status", "relay"):
        os.environ["PATH"] = (base / "toolchain/native-path").read_text().strip() + ":/usr/bin:/bin"
        if role == "init-native":
            init_native_unattended(package, public, paths["native_authority_root"], authority_ports,
                                   sys.stdin.readline().rstrip("\n"))
            return
        if role == "native":
            native_command("run-native", package, public, paths["native_authority_root"], authority_ports,
                           credential=(credentials / "native").read_text().strip())
            return
        dna = load(package / "release-manifest.json")["game"]["dna_hash"]
        if role == "native-status":
            authority_cells(dna, authority_ports)
            return
        for attempt in range(45):
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{ports['gateway']}/health", timeout=2) as response:
                    if response.status != 200:
                        raise OSError("Gateway not ready")
                authority_cells(dna, authority_ports)
                break
            except (OSError, ValueError, TimeoutError, subprocess.SubprocessError):
                if attempt == 44:
                    raise SystemExit("Gateway or expected native DNA is unavailable. Check gateway and native logs.")
                time.sleep(2)
        if config["stun"]:
            os.environ["IMPOSTER_VOICE_STUN"] = ",".join(config["stun"])
        if turn := config["turn"]:
            os.environ["IMPOSTER_VOICE_TURN"] = ",".join(
                f"turn:{turn['host']}:{turn['port']}?transport={protocol}" for protocol in ("udp", "tcp"))
            os.environ["IMPOSTER_VOICE_TURN_SECRET"] = (credentials / "turn-secret").read_text().strip()
        node = base / "toolchain/node/bin/node"
        os.execv(node, [str(node), str(package / "backend/movement-relay.mjs"),
                       public["frontend_origin"], str(ports["movement"]), str(ports["native_a"]),
                       str(paths["gateway_session_db"])])
    raise SystemExit("Invalid systemd service role")


if __name__ == "__main__":
    main(Path(sys.argv[1]), sys.argv[2])
