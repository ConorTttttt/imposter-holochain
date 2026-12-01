"""Validate an operator-reviewed installation plan before changing the host."""
import ipaddress
import json
from pathlib import Path
import platform
import re
import shutil
import socket
import subprocess
from urllib.parse import urlsplit

FROZEN = "8dc851efeaefe6103b6aa256749bc1aa96b48730"
REPO = "https://github.com/ConorTttttt/imposter-holochain.git"
HWC = "https://github.com/Holo-Host/holo-web-conductor.git"
DEFAULT = Path("/mnt/holochain/imposter-server")
PORTS = {"gateway": 8096, "movement": 8095, "native_a": 33675, "native_b": 33677}
NAME = re.compile(r"[a-z][a-z0-9-]{0,15}")
PATH = re.compile(r"/[A-Za-z0-9_./-]+")
SHA = re.compile(r"[0-9a-f]{64}")
REVISION = re.compile(r"[0-9a-f]{40}")
HOST = re.compile(r"[a-z0-9-]+(?:\.[a-z0-9-]+)+")
PUBLIC_FIELDS = ("frontend_origin", "gateway_origin", "bootstrap_url", "relay_url")
REQUIRED = {"name", "directory", "mode", "bind", "tls", *PUBLIC_FIELDS,
            "revision", "ports", "voice", "enable_at_boot", "stun", "turn"}


class Error(ValueError):
    pass


def check(condition, message):
    if not condition:
        raise Error(message)


def read_json(path):
    def unique(pairs):
        result = dict(pairs)
        check(len(result) == len(pairs), "Duplicate JSON configuration key")
        return result
    return json.loads(Path(path).read_text(), object_pairs_hook=unique)


def local_path(value):
    check(isinstance(value, str) and PATH.fullmatch(value), "Use an absolute path without shell metacharacters")
    path = Path(value)
    check(str(path) == value and ".." not in path.parts and path != Path("/"),
          "Use a canonical absolute path")
    return path


def valid_port(value, description):
    check(type(value) is int and 1 <= value <= 65535, f"Invalid {description} port")
    return value


def https(value, origin=False):
    check(isinstance(value, str) and re.fullmatch(r"[!-~]+", value)
          and not any(c in value for c in "\\?%#"), "Use a clean canonical HTTPS URL")
    url = urlsplit(value)
    host = url.hostname
    check(url.scheme == "https" and host and url.username is None and url.password is None
          and (not origin or not url.path), "Use HTTPS without credentials or query parameters")
    check(url.port is None or url.port > 0, "Invalid HTTPS port")
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        check(HOST.fullmatch(host) and not host.endswith(".localhost")
              and all(not part.startswith("-") and not part.endswith("-") for part in host.split("."))
              and host != "dev-test-bootstrap2.holochain.org", "Use an operator-controlled HTTPS hostname")
    else:
        check(not (address.is_loopback or address.is_unspecified or address.is_link_local),
              "Use a non-loopback HTTPS endpoint")
    authority = f"[{host}]" if ":" in host else host
    if url.port not in (None, 443):
        authority += f":{url.port}"
    check(value == f"https://{authority}{url.path}", "Use a canonical HTTPS URL")
    return url


def ice_url(url):
    check(isinstance(url, str) and re.fullmatch(r"stun:[A-Za-z0-9.\-]+:[0-9]{1,5}", url),
          "Use STUN addresses in the form stun:host:port")
    valid_port(int(url.rsplit(":", 1)[1]), "STUN")


def validate(config):
    check(isinstance(config, dict) and REQUIRED <= set(config) <= REQUIRED | {"certificate", "key"},
          "Configuration fields differ from deploy/config.example.json")
    name = config["name"]
    check(isinstance(name, str) and NAME.fullmatch(name), "Server name must be 1–16 lowercase letters, digits or hyphens")
    base = local_path(config["directory"])
    check(len(base.parts) >= 3 and not base.is_relative_to("/etc") and not base.is_relative_to("/usr")
          and not base.is_relative_to("/root") and not base.is_relative_to("/home")
          and not base.is_relative_to("/tmp") and not base.is_relative_to("/nix"),
          "Use a dedicated installation directory, for example under /mnt or /srv")
    check(config["mode"] in ("lan", "tailscale", "public"), "Choose lan, tailscale or public mode")
    check(config["tls"] in ("internal", "files", "public"), "Choose internal, files or public TLS")
    bind = ipaddress.ip_address(config["bind"])
    check(bind.version == 4 and not bind.is_loopback and not bind.is_multicast and not bind.is_link_local,
          "Bind HTTPS to a local IPv4 interface address or 0.0.0.0 for public mode")
    if config["mode"] != "public":
        expected = ipaddress.ip_network("100.64.0.0/10")
        check(not bind.is_unspecified and (config["mode"] != "tailscale" or bind in expected),
              "Choose an explicit LAN address or the server's Tailscale IPv4 address")
        check(config["tls"] != "public", "Private deployments require internal trust or operator certificates")
    elif config["tls"] == "internal":
        raise Error("Public deployments require ACME or operator certificates")
    if config["tls"] == "files":
        check({"certificate", "key"} <= set(config), "Supply certificate and key paths")
        for field in ("certificate", "key"):
            local_path(config[field])
    else:
        check(not {"certificate", "key"} & set(config), "Certificate and key paths require tls=files")
    urls = {key: https(config[key], key.endswith("_origin")) for key in PUBLIC_FIELDS}
    check(config["frontend_origin"] != config["gateway_origin"], "Frontend and gateway need distinct HTTPS origins")
    if config["tls"] == "public":
        check(all(u.port is None and HOST.fullmatch(u.hostname) and not re.fullmatch(r"[0-9.]+", u.hostname)
                  for u in (urls["frontend_origin"], urls["gateway_origin"])),
              "Automatic public certificates require DNS names on HTTPS port 443")
    check(isinstance(config["revision"], str) and REVISION.fullmatch(config["revision"]),
          "Use the full reviewed 40-character source revision")
    ports = config["ports"]
    check(isinstance(ports, dict) and ports.keys() == PORTS.keys(), "Specify the four backend service ports")
    for label, port in ports.items():
        check(valid_port(port, label) >= 1024, f"{label} requires an unprivileged loopback port")
    tls_ports = {urls[k].port or 443 for k in PUBLIC_FIELDS[:2]}
    check(len(set(ports.values())) == len(ports) and not (tls_ports & set(ports.values())),
          "Backend service ports must be distinct and separate from HTTPS")
    check(all(type(config[key]) is bool for key in ("voice", "enable_at_boot")), "Use JSON booleans for service settings")
    check(isinstance(config["stun"], list) and len(config["stun"]) <= 8, "Specify up to eight STUN URLs")
    check(config["voice"] or not (config["stun"] or config["turn"]), "STUN and TURN require voice")
    for url in config["stun"]:
        ice_url(url)
    turn = config["turn"]
    if turn is not None:
        check(isinstance(turn, dict) and set(turn) == {"host", "port", "min_port", "max_port", "external_ip"}
              and isinstance(turn["host"], str) and HOST.fullmatch(turn["host"]),
              "TURN requires a hostname, listener, relay port range and optional external IPv4")
        port, low, high = (valid_port(turn[key], "TURN") for key in ("port", "min_port", "max_port"))
        check(1024 <= port and 1024 <= low <= high and 10 <= high - low <= 256 and not low <= port <= high,
              "Use unprivileged TURN ports with an 11–257 port relay range")
        check(not ({port, *range(low, high + 1)} & (tls_ports | set(ports.values()))),
              "TURN ports overlap an HTTPS or backend port")
        if turn["external_ip"] is not None:
            address = ipaddress.IPv4Address(turn["external_ip"])
            check(not address.is_unspecified and not address.is_loopback and not address.is_multicast,
                  "Specify a usable TURN external IPv4 address")
    return config


def platform_check():
    os_release = platform.freedesktop_os_release()
    check(os_release.get("ID") == "ubuntu" and platform.machine() == "x86_64",
          "Installer requires Ubuntu x86-64")
    try:
        version = tuple(map(int, os_release["VERSION_ID"].split(".")))
    except (KeyError, ValueError):
        raise Error("Cannot determine Ubuntu version") from None
    check(version >= (24, 4), "Ubuntu 24.04 or later with compatible dependencies is required")


def bindings(config, *, backends=True, proxy=True, turn=True):
    if backends:
        for label, port in config["ports"].items():
            yield label, "127.0.0.1", port, socket.SOCK_STREAM
    if proxy:
        for port in sorted({urlsplit(config[key]).port or 443 for key in PUBLIC_FIELDS[:2]}):
            yield "HTTPS", config["bind"], port, socket.SOCK_STREAM
    if turn and config["turn"]:
        settings = config["turn"]
        public_bind = config["bind"]
        if public_bind == "0.0.0.0":
            raise Error("Dedicated TURN needs a concrete local IPv4 bind address")
        port = settings["port"]
        yield "TURN", public_bind, port, socket.SOCK_STREAM
        for relay in (port, *range(settings["min_port"], settings["max_port"] + 1)):
            yield "TURN UDP", public_bind, relay, socket.SOCK_DGRAM


def check_ports(config, **options):
    sockets = []
    try:
        for label, address, port, kind in bindings(config, **options):
            sock = socket.socket(socket.AF_INET, kind)
            sockets.append(sock)
            try:
                # Match TCP server restart behavior while still detecting a live listener.
                if kind == socket.SOCK_STREAM:
                    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                sock.bind((address, port))
            except OSError as error:
                raise Error(f"{label} cannot bind {address}:{port}. {error.strerror}. Choose an unused port or local address.") from None
    finally:
        for sock in sockets:
            sock.close()


def public_config(config):
    return {key: config[key] for key in PUBLIC_FIELDS}


def operator_config(base):
    return {
        "static_root": str(base / "active/web"),
        "gateway_identity_file": str(base / "state/gateway/identity.key"),
        "gateway_session_db": str(base / "state/gateway/sessions.sqlite"),
        "admin_secret_file": str(base / "config/secrets/gateway"),
        "native_authority_root": str(base / "state/native"),
    }


def wizard():
    def ask(prompt, default=None):
        label = f"{prompt} [{default}]" if default is not None else prompt
        return input(label + " ").strip() or default or ""

    def yes(prompt, default="yes"):
        answer = ask(prompt + " (yes/no)", default).lower()
        check(answer in ("yes", "no", "y", "n"), "Answer yes or no")
        return answer in ("yes", "y")

    name = ask("Server name", "imposter")
    directory = ask("Installation directory", str(DEFAULT if name == "imposter" else DEFAULT.parent / name))
    marker = Path(directory) / "config/install.json"
    if marker.is_file():
        print("Detected a managed installation. Resuming with the recorded plan.")
        return read_json(marker)
    if Path(directory).exists():
        check(Path(directory).is_dir() and not any(Path(directory).iterdir()),
              "Existing state detected. Choose a new candidate directory to preserve it.")
    mode = ask("Deployment mode (lan, tailscale, public)", "lan")
    default_bind = "0.0.0.0" if mode == "public" else None
    if mode == "tailscale" and shutil.which("tailscale"):
        result = subprocess.run(["tailscale", "ip", "-4"], capture_output=True, text=True)
        if result.returncode == 0:
            default_bind = result.stdout.strip().splitlines()[0] if result.stdout.strip() else None
    bind = ask("Local IPv4 address for HTTPS", default_bind)
    tls = ask("TLS (internal, files, public)", "public" if mode == "public" else "internal")
    config = {
        "directory": directory, "name": name, "mode": mode, "bind": bind, "tls": tls,
        "frontend_origin": "https://" + ask("Frontend hostname and optional port"),
        "gateway_origin": "https://" + ask("Gateway hostname and optional port"),
        "bootstrap_url": ask("Approved native bootstrap HTTPS URL"),
        "relay_url": ask("Approved native relay HTTPS URL"),
        "revision": ask("Reviewed source revision", FROZEN),
        "voice": yes("Enable WebRTC voice"),
        "enable_at_boot": yes("Start after reboot"),
        "stun": [], "turn": None, "ports": {},
    }
    if tls == "files":
        config.update(certificate=ask("Full chain PEM file"), key=ask("Private key PEM file"))
    for label, default in PORTS.items():
        config["ports"][label] = int(ask(f"{label} loopback port", str(default)))
    if config["voice"]:
        stun = ask("STUN URL for direct ICE (blank for none)")
        config["stun"] = [stun] if stun else []
        if yes("Configure a dedicated TURN service", "no"):
            config["turn"] = {
                "host": ask("TURN hostname"), "port": int(ask("TURN listener port", "3478")),
                "min_port": int(ask("First UDP media port", "49160")),
                "max_port": int(ask("Last UDP media port", "49200")),
                "external_ip": ask("Public IPv4 for TURN behind NAT (blank for none)") or None,
            }
    return config
