"""Infrastructure probes for the reviewed installed release."""
from base64 import b64encode
import hashlib
import hmac
import http.client
import re
import secrets
import shutil
import socket
import ssl
import stat
import struct
import subprocess
import time
from unittest.mock import patch
from urllib.parse import urlsplit

import host
import operations
import releases
from settings import Error, PUBLIC_FIELDS, check, check_ports, public_config


def tls_context(config):
    context = ssl.create_default_context()
    if config["tls"] == "internal":
        ca = operations.ca_path(config)
        check(ca.is_file(), "Instance CA is not ready. Check the proxy service journal.")
        context.load_verify_locations(cafile=ca)
    return context


def request_https(context, origin, path, headers=None, dial=None):
    url = urlsplit(origin)
    connection = http.client.HTTPSConnection(url.hostname, url.port or 443, timeout=8, context=context)
    if dial:
        connection._create_connection = lambda address, timeout, source: socket.create_connection(
            (dial, address[1]), timeout, source)
    try:
        connection.request("GET", path, headers=headers or {})
        return connection, connection.getresponse()
    except (OSError, http.client.HTTPException):
        connection.close()
        raise


def websocket(origin, route, *, requester, browser_origin, protocol=None, expected=101):
    nonce = b64encode(secrets.token_bytes(16)).decode()
    expected_accept = b64encode(hashlib.sha1((nonce + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
    headers = {"Upgrade": "websocket", "Connection": "Upgrade", "Sec-WebSocket-Version": "13",
               "Sec-WebSocket-Key": nonce, "Origin": browser_origin}
    if protocol:
        headers["Sec-WebSocket-Protocol"] = protocol
    conn, reply = requester(origin, route, headers)
    try:
        check(reply.status == expected, f"{route} returned {reply.status}, expected {expected}")
        if expected == 101:
            check(reply.getheader("Sec-WebSocket-Accept") == expected_accept and
                  (not protocol or reply.getheader("Sec-WebSocket-Protocol") == protocol),
                  "Invalid WebSocket upgrade response or subprotocol")
    finally:
        conn.close()


def probe_listeners(config):
    ports = set(config["ports"].values())
    listeners = subprocess.check_output(["ss", "-H", "-ltn"], text=True, timeout=5)
    expected = {f"127.0.0.1:{port}" for port in ports}
    actual = {parts[3] for line in listeners.splitlines() if len(parts := line.split()) >= 4
              and parts[3].rsplit(":", 1)[-1] in set(map(str, ports))}
    allowed = expected | {f"[::1]:{port}" for port in ports}
    check(actual <= allowed, "Gateway, movement and native admin listeners must be confined to loopback")
    if missing := expected - actual:
        raise Error("Backend listener startup incomplete at " + ", ".join(sorted(missing)) + ". Check the service logs.")


def probe_https(base, config, release, *, local=False):
    context = tls_context(config)
    dial = (config["bind"] if config["bind"] != "0.0.0.0" else "127.0.0.1") if local else None

    def request(origin, path, headers=None):
        return request_https(context, origin, path, headers, dial)

    public = public_config(config)
    with operations.reviewed_modules() as (deploy, _, __):
        with patch.object(deploy, "https_request", request):
            deploy.preflight_frontend(public, release / "package")
            deploy.preflight_gateway(public)
    for name in ("chromium-hwc.zip", "firefox-desktop-hwc.zip"):
        connection, response = request(public["frontend_origin"], "/" + name)
        try:
            # The HTTP response is a file-like stream. Count bytes in fixed
            # chunks and compare to the independently verified package.
            expected = releases.digest(release / "package" / name)
            digest = hashlib.sha256()
            total = 0
            while chunk := response.read(1024 * 1024):
                total += len(chunk)
                check(total <= (release / "package" / name).stat().st_size, f"Unexpected size for {name}")
                digest.update(chunk)
            check(response.status == 200 and digest.hexdigest() == expected, f"Served {name} checksum differs")
        finally:
            connection.close()
    origin = config["frontend_origin"]
    websocket(origin, "/gameplay-movement", requester=request, browser_origin=origin)
    websocket(origin, "/gameplay-movement", requester=request, browser_origin=origin,
              protocol="imposter-voice-v1", expected=101 if config["voice"] else 403)


def all_units(config):
    failed = [role for role in host.service_names(config) if not host.active(host.role_unit(config, role))]
    check(not failed, "Inactive services " + ", ".join(failed) + ". Check imposter-server logs.")


def check_native_relay_certificate_errors(config):
    for role in ("native", "gateway"):
        unit = host.role_unit(config, role)
        invocation = host.ctl("show", unit, "--property=InvocationID", "--value",
                              capture_output=True, text=True, timeout=5).stdout.strip()
        check(re.fullmatch(r"[0-9a-f]{32}", invocation) and invocation != "0" * 32,
              f"Cannot identify the current {role} service invocation. Check its systemd status.")
        result = subprocess.run(["journalctl", "--boot", "--unit", unit,
                                 f"_SYSTEMD_INVOCATION_ID={invocation}", "--grep=UnknownIssuer",
                                 "--output=cat", "--no-pager", "--quiet"],
                                capture_output=True, text=True, timeout=10)
        # journalctl --grep returns 1 when no lines match.
        check(result.returncode in (0, 1) and not result.stderr,
              f"Cannot inspect the {role} service journal for relay certificate errors.")
        for line in result.stdout.splitlines():
            if "iroh" in line.lower() and "relay" in line.lower():
                raise Error(f"The {role} Iroh relay client reported UnknownIssuer in its current service run. "
                            "Check the relay hostname, full chain and the native client's trusted roots. "
                            "Holochain 0.7.0 uses Iroh's embedded WebPKI roots for relay TLS. "
                            "A private CA requires a reviewed native build that trusts that CA. "
                            f"See imposter-server logs --instance {config['name']} --service {role}.")


def await_ready(base, config, timeout=150):
    release = operations.pointer(base)
    end = time.monotonic() + timeout
    latest = None
    while time.monotonic() < end:
        try:
            all_units(config)
            probe_listeners(config)
            probe_https(base, config, release, local=True)
            if config["turn"]:
                turn_probe(base, config, resolve=False)
            return
        except (ValueError, OSError, http.client.HTTPException, subprocess.SubprocessError) as error:
            latest = str(error)
            if config["tls"] == "internal" and not operations.ca_path(config).is_file():
                latest = "Instance CA is not ready. Check the proxy service journal."
            time.sleep(2)
    raise Error(f"Services did not become healthy. {latest or 'Review the instance logs.'}")


COOKIE = 0x2112A442


def stun_attribute(kind, value):
    return struct.pack("!HH", kind, len(value)) + value + b"\0" * (-len(value) % 4)


def stun_exchange(sock, kind, attrs=b"", key=None):
    nonce = secrets.token_bytes(12)
    header = struct.pack("!HHI12s", kind, len(attrs) + (24 if key else 0), COOKIE, nonce)
    if key:
        attrs += stun_attribute(8, hmac.digest(key, header + attrs, "sha1"))
    sock.send(header + attrs)
    data = sock.recv(4096)
    check(len(data) >= 20, "Short STUN/TURN response")
    response, length, cookie, transaction = struct.unpack("!HHI12s", data[:20])
    check(cookie == COOKIE and transaction == nonce and length == len(data) - 20, "Invalid STUN/TURN response")
    values = {}
    offset = 20
    while offset + 4 <= len(data):
        kind, size = struct.unpack("!HH", data[offset:offset + 4])
        check(offset + 4 + size <= len(data), "Invalid STUN/TURN attribute size")
        values[kind] = data[offset + 4:offset + 4 + size]
        offset += 4 + ((size + 3) & ~3)
    return response, values


def udp_probe(server, port, verify):
    for family, kind, proto, _, address in socket.getaddrinfo(server, port, type=socket.SOCK_DGRAM):
        try:
            with socket.socket(family, kind, proto) as sock:
                sock.settimeout(2)
                sock.connect(address)
                verify(sock)
                return
        except OSError:
            continue
    raise Error(f"No UDP response from {server}:{port}. Check the network, listener and firewall.")


def stun_probe(url):
    host_name, port = url.removeprefix("stun:").rsplit(":", 1)
    def verify(sock):
        reply, attrs = stun_exchange(sock, 1)
        check(reply == 0x0101 and (0x20 in attrs or 1 in attrs), "STUN binding did not return a mapped address")
    udp_probe(host_name, int(port), verify)


def turn_probe(base, config, *, resolve=True):
    turn = config["turn"]
    secret = (base / "config/secrets/turn-secret").read_bytes().strip()
    def verify(sock):
        transport = stun_attribute(0x19, b"\x11\0\0\0")
        reply, attrs = stun_exchange(sock, 3, transport)
        check(reply == 0x0113 and 0x14 in attrs and 0x15 in attrs, "TURN did not issue an authentication challenge")
        realm, nonce = attrs[0x14], attrs[0x15]
        username = f"{int(time.time()) + 120}:diagnostic-{secrets.token_hex(8)}".encode()
        password = b64encode(hmac.digest(secret, username, "sha1"))
        key = hashlib.md5(b":".join((username, realm, password))).digest()
        auth = stun_attribute(6, username) + stun_attribute(0x14, realm) + stun_attribute(0x15, nonce)
        reply, attrs = stun_exchange(sock, 3, transport + auth + stun_attribute(0x0D, struct.pack("!I", 60)), key)
        check(reply == 0x0103 and 0x16 in attrs, "Authenticated TURN allocation failed. Check credentials and media ports.")
        reply, _ = stun_exchange(sock, 4, auth + stun_attribute(0x0D, b"\0" * 4), key)
        check(reply == 0x0104, "TURN allocated a relay address but did not release it")
    udp_probe(config["bind"], turn["port"], verify)
    if resolve:
        socket.getaddrinfo(turn["host"], turn["port"], type=socket.SOCK_DGRAM)


def service_status(config):
    statuses = {}
    for role in host.service_names(config):
        unit = host.role_unit(config, role)
        result = host.ctl("show", unit, "--property=LoadState,ActiveState,SubState,UnitFileState,MainPID,NRestarts",
                          capture_output=True, text=True, check=False)
        statuses[role] = dict(line.split("=", 1) for line in result.stdout.splitlines() if "=" in line)
    return statuses


def check_permissions(base, config):
    for secret in (base / "config/secrets").iterdir():
        info = secret.lstat()
        check(stat.S_ISREG(info.st_mode) and not info.st_mode & 0o077 and info.st_uid == 0,
              "Service credentials need root ownership and owner-only permissions")
    for path in (base / "state/gateway", (base / "state/native").resolve()):
        check(path.is_dir() and not path.stat().st_mode & 0o077, "Persistent native and gateway directories require mode 0700")
    operator = base / "config/operator.json"
    check(not operator.stat().st_mode & 0o007, "Operator configuration must be restricted to administrators and the runtime group")


def resolve_hosts(config):
    for key in PUBLIC_FIELDS:
        url = urlsplit(config[key])
        socket.getaddrinfo(url.hostname, url.port or 443, type=socket.SOCK_STREAM)
    if config["mode"] == "tailscale":
        check(shutil.which("tailscale"), "Install Tailscale and bring the reviewed tailnet online")
        address = releases.command(["tailscale", "ip", "-4"], capture_output=True, text=True).stdout.splitlines()
        check(config["bind"] in address, "Tailscale no longer owns the configured listener address")


def verify_boot(base, config):
    for name, content in host.render_units(base, config).items():
        path = host.SYSTEMD / name
        source = base / "config/units" / name
        check(path.is_file() and not path.is_symlink() and path.read_text() == content and source.read_text() == content,
              "Installed systemd units differ from the generated configuration. Resume installation.")
    result = host.ctl("is-enabled", host.target(config), capture_output=True, text=True, check=False)
    check((result.stdout.strip() == "enabled") == config["enable_at_boot"],
          "systemd boot enablement differs from the approved installation plan")


def verify_dependencies(base, config):
    missing = host.check_host(config, install_dependencies=False)
    check(not missing, "Install missing signed Ubuntu packages " + ", ".join(missing))
    node = base / "toolchain/node/bin/node"
    version = releases.command([node, "--version"], capture_output=True, text=True).stdout.strip()
    check(version == releases.NODE_VERSION and (base / "toolchain/node/bin/npm").is_file(),
          "Pinned Node and npm are missing or incompatible")


def doctor(base, config):
    result = {}
    def run(label, operation):
        try:
            operation()
            result[label] = {"ok": True}
        except (ValueError, OSError, KeyError, TypeError, http.client.HTTPException, subprocess.SubprocessError) as error:
            result[label] = {"ok": False, "detail": str(error)}

    run("dependencies_and_disk", lambda: verify_dependencies(base, config))
    run("dns_or_tailscale", lambda: resolve_hosts(config))
    release = operations.pointer(base)
    if not release or release.name == operations.BOOTSTRAP:
        run("installation", lambda: check(False, "Complete host enrolment before checking the release and application services"))
        return result
    run("permissions", lambda: check_permissions(base, config))
    run("release_integrity", lambda: releases.verify_release(release))
    run("service_startup_config", lambda: verify_boot(base, config))
    if host.active(host.target(config)):
        run("service_activity", lambda: all_units(config))
        run("backend_loopback_listeners", lambda: probe_listeners(config))
        run("native_authorities_and_dna", lambda: host.service(base, config, "native-status", capture_output=True))
        run("native_relay_certificate_errors_absent", lambda: check_native_relay_certificate_errors(config))
        run("tls_assets_gateway_admin_isolation_movement_and_voice", lambda: probe_https(base, config, release))
        if config["turn"]:
            run("authenticated_turn_allocation", lambda: turn_probe(base, config))
    else:
        run("ports_available", lambda: check_ports(config))
        run("service_activity", lambda: check(False, "Services are stopped. Start the instance to test gateway, HTTPS, native DNA and relay."))
    for url in config["stun"]:
        run(url, lambda: stun_probe(url))
    return result
