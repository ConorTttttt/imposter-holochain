"""Ubuntu host preparation and per-instance service configuration."""
from contextlib import contextmanager
import fcntl
import grp
import os
from pathlib import Path
import pwd
import re
import secrets
import shutil
import sqlite3
import stat
import subprocess
import tempfile
from urllib.parse import urlsplit

from releases import RELEASE_ROOT, TOOLS, atomic_write, command, install_node, write_json
from settings import check, Error, operator_config, platform_check, public_config

REGISTRY = Path("/etc/imposter-server")
SYSTEMD = Path("/etc/systemd/system")
CLI = Path("/usr/local/bin/imposter-server")
DEPENDENCIES = ("git", "python3", "jq", "nix-bin", "nix-setup-systemd", "caddy", "openssl", "ca-certificates",
                "libssl3t64", "libstdc++6", "libgcc-s1", "zlib1g", "iproute2", "util-linux", "xz-utils")
NIX_SOCKET = Path("/nix/var/nix/daemon-socket/socket")
NIX_EXTERNAL = Path("/nix/var/nix/profiles/default/bin/nix")
NIX_CACHE = "https://holochain-ci.cachix.org"
NIX_CACHE_KEY = "holochain-ci.cachix.org-1:5IUSkZc0aoRS53rfkvH9Kid40NpyjwCMCzwRTXy+QN8="
SAFE_ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "PYTHONDONTWRITEBYTECODE": "1"}


def proxy_environment():
    env = {}
    for name in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY"):
        if value := os.environ.get(name):
            endpoint = urlsplit(value)
            if endpoint.scheme in ("http", "https") and endpoint.hostname and endpoint.username is None:
                env[name] = value
    for name in ("no_proxy", "NO_PROXY"):
        if name in os.environ:
            env[name] = os.environ[name]
    return env


def service_names(config):
    roles = ["proxy", "gateway", "native", "relay"]
    return roles + (["turn"] if config["turn"] else [])


def role_unit(config, role):
    return f"imposter-{config['name']}-{role}.service"


def target(config):
    return f"imposter-{config['name']}.target"


def ctl(*args, **kwargs):
    return command(["systemctl", *args], **kwargs)


def active(unit):
    return ctl("is-active", "--quiet", unit, check=False).returncode == 0


def service_user(config):
    return "ig-" + config["name"]


def builder_user(config):
    return "ib-" + config["name"]


def checked_parent(base):
    for path in reversed((base, *base.parents)):
        if path.is_symlink():
            raise Error(f"Installation path contains a symbolic link at {path}")
        if path.exists():
            info = path.stat()
            check(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
                  f"Installation path requires a root-owned directory with safe permissions at {path}")


def check_host(config, *, install_dependencies, restored_config=None):
    platform_check()
    check(Path("/run/systemd/system").is_dir(), "Boot Ubuntu with systemd as PID 1 before installing services")
    base = Path(config["directory"])
    checked_parent(base)
    existing = next((item for item in (base, *base.parents) if item.exists()), Path("/"))
    check(shutil.disk_usage(existing).free >= 4 * 1024**3, "Reserve at least 4 GiB for the pinned native build and state")
    packages = (*DEPENDENCIES, *(("coturn",) if config["turn"] else ()))
    def installed(package):
        probe = subprocess.run(["dpkg-query", "-W", "-f=${Status}", package], capture_output=True, text=True)
        return probe.returncode == 0 and probe.stdout == "install ok installed"
    missing = [p for p in packages if not installed(p)]
    if NIX_SOCKET.is_socket() and NIX_EXTERNAL.is_file() and "nix-bin" in missing:
        version = command([NIX_EXTERNAL, "--version"], capture_output=True, text=True).stdout
        parsed = re.search(r"(\d+)\.(\d+)", version)
        check(parsed and tuple(map(int, parsed.groups())) >= (2, 18),
              "The existing multi-user Nix must support the pinned flakes, version 2.18 or later")
        missing = [p for p in missing if p not in ("nix-bin", "nix-setup-systemd")]
    if missing and install_dependencies:
        # Signed metadata is often stale or partial on fresh cloud images.
        # Resolve package compatibility against refreshed lists before installing anything.
        install_apt(missing)
    if install_dependencies and not NIX_SOCKET.is_socket():
        ctl("enable", "--now", "nix-daemon.socket")
        check(NIX_SOCKET.is_socket(), "The Nix daemon socket did not start. Check nix-daemon.socket and its journal.")
    config_dir = restored_config or base / "config"
    if config["tls"] == "files":
        if restored_config:
            tls = {**config, "certificate": str(config_dir / "tls.crt"), "key": str(config_dir / "tls.key")}
            for field in ("certificate", "key"):
                check(Path(tls[field]).is_file(), "Backup is missing the configured TLS certificate or key")
            if shutil.which("openssl"):
                verify_certificate(tls)
        elif not (config_dir / "tls.crt").is_file():
            for field in ("certificate", "key"):
                source = Path(config[field])
                check(source.is_file() and not source.resolve().is_relative_to(base),
                      f"Supply a regular TLS {field} file outside the installation")
            if shutil.which("openssl"):
                verify_certificate(config)
    return missing


def verify_certificate(config):
    from urllib.parse import urlsplit
    verify = command(["openssl", "x509", "-in", config["certificate"], "-noout", "-checkend", "86400"],
                     check=False, capture_output=True)
    check(verify.returncode == 0, "TLS certificate must be readable and valid for at least another day")
    cert_key = command(["openssl", "x509", "-in", config["certificate"], "-pubkey", "-noout"],
                       capture_output=True).stdout
    key = command(["openssl", "pkey", "-in", config["key"], "-passin", "pass:", "-pubout"], capture_output=True).stdout
    check(cert_key == key, "TLS certificate and private key do not match")
    import ipaddress
    for origin in (config["frontend_origin"], config["gateway_origin"]):
        host = urlsplit(origin).hostname
        try:
            ipaddress.ip_address(host)
        except ValueError:
            flag = "-checkhost"
        else:
            flag = "-checkip"
        probe = command(["openssl", "x509", "-in", config["certificate"], "-noout", flag, host],
                        capture_output=True, text=True)
        check("does match certificate" in probe.stdout, f"TLS certificate lacks a SAN for {host}")


def apt_simulate(missing):
    result = command(["apt-get", "-s", "--no-remove", "install", *missing], check=False, capture_output=True, text=True)
    check(result.returncode == 0, "Ubuntu apt cannot resolve required packages. Check signed archive sources and run apt-get update.")


def configure_new_nix():
    # Match the frozen release workflow's signed Holochain binary cache.
    # Include it only for the daemon this installer is provisioning.
    directory = Path("/etc/nix")
    directory.mkdir(mode=0o755, exist_ok=True)
    spec = directory / "imposter-server-cache.conf"
    content = (f"extra-substituters = {NIX_CACHE}\n"
               f"extra-trusted-public-keys = {NIX_CACHE_KEY}\n").encode()
    if spec.exists() or spec.is_symlink():
        check(spec.is_file() and not spec.is_symlink() and spec.read_bytes() == content,
              "An existing Nix binary-cache configuration differs from the reviewed cache")
    else:
        atomic_write(spec, content, 0o644)
    nix_conf = directory / "nix.conf"
    check(not nix_conf.is_symlink(), "Resolve the existing Nix configuration before provisioning its cache")
    current = nix_conf.read_bytes() if nix_conf.exists() else b""
    include = f"include {spec}".encode()
    if include not in current.splitlines():
        separator = b"" if not current or current.endswith(b"\n") else b"\n"
        mode = stat.S_IMODE(nix_conf.stat().st_mode) if nix_conf.exists() else 0o644
        atomic_write(nix_conf, current + separator + include + b"\n", mode)


def install_apt(missing):
    policy = Path("/usr/sbin/policy-rc.d")
    service_packages = set(missing) & {"caddy", "coturn"}
    new_nix = "nix-setup-systemd" in missing or "nix-bin" in missing
    if new_nix:
        check(not NIX_SOCKET.exists(), "An existing Nix daemon conflicts with Ubuntu Nix packages")
    protected_units = {unit for unit in ("caddy.service", "coturn.service") if unit.removesuffix(".service") in service_packages}
    check(not any(active(unit) for unit in protected_units), "An unmanaged Caddy or TURN service is already active")
    check(not service_packages or not (policy.exists() or policy.is_symlink()),
          "An apt service policy already exists. Install missing Caddy/coturn packages using that policy, then resume.")
    env = {**SAFE_ENV, **proxy_environment(), "DEBIAN_FRONTEND": "noninteractive",
           "NEEDRESTART_MODE": "l"}
    apt = ["apt-get", "-o", "Acquire::Retries=3", "-o", "Acquire::http::Timeout=25",
           "-o", "Acquire::https::Timeout=25"]
    command([*apt, "update"], env=env)
    apt_simulate(missing)
    # Ubuntu packages normally start their default units on install. Prevent
    # those units from claiming existing listener addresses before setup.
    created = False
    try:
        if service_packages:
            fd = os.open(policy, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o755)
            created = True
            with os.fdopen(fd, "w") as stream:
                stream.write('#!/bin/sh\ncase "$1" in caddy|caddy.service|coturn|coturn.service) exit 101;; esac\nexit 0\n')
        command([*apt, "install", "-y", "--no-remove",
                 "-o", "Dpkg::Options::=--force-confold", *missing], env=env)
    finally:
        if created:
            policy.unlink()
    for unit in sorted(protected_units):
        ctl("disable", unit)
    if new_nix:
        configure_new_nix()
        # The Ubuntu package may have started the service before its socket.
        # Clear that state on the new daemon, then let systemd activate it on demand.
        ctl("stop", "nix-daemon.service", "nix-daemon.socket")
        ctl("enable", "--now", "nix-daemon.socket")


def own_dir(path, mode, owner=None):
    path.mkdir(mode=mode, parents=True, exist_ok=True)
    check(path.is_dir() and not path.is_symlink(), f"Unsafe managed directory {path}")
    path.chmod(mode)
    if owner:
        account = pwd.getpwnam(owner)
        os.chown(path, account.pw_uid, account.pw_gid)


def account(name, directory):
    try:
        user = pwd.getpwnam(name)
    except KeyError:
        command(["useradd", "--system", "--user-group", "--no-create-home", "--home-dir", directory,
                 "--shell", "/usr/sbin/nologin", name], env=SAFE_ENV)
        user = pwd.getpwnam(name)
    check(user.pw_dir == str(directory) and user.pw_uid > 0 and user.pw_shell == "/usr/sbin/nologin"
          and not any(name in group.gr_mem for group in grp.getgrall()),
          f"Account {name} conflicts with an existing account")
    return user


@contextmanager
def registry_lock():
    REGISTRY.mkdir(mode=0o755, exist_ok=True)
    fd = os.open(REGISTRY / ".lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "rb") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Error("Another install, backup, restore or service operation is in progress") from None
        yield


def registry_path(config):
    return REGISTRY / (config["name"] + ".path")


def check_registration(base, config):
    record = registry_path(config)
    if record.exists():
        check(record.read_text().strip() == str(base), "This server name is already registered to another directory")
    else:
        for name in (target(config), *(role_unit(config, role) for role in service_names(config))):
            check(not (SYSTEMD / name).exists() and not (SYSTEMD / name).is_symlink(),
                  f"Existing systemd unit {name} conflicts with this server name")
            loaded = ctl("show", "-p", "LoadState", "--value", name, capture_output=True, text=True, check=False)
            check(loaded.stdout.strip() in ("", "not-found"), f"Existing systemd unit {name} conflicts with this server name")
        for name in (service_user(config), builder_user(config)):
            try:
                pwd.getpwnam(name)
            except KeyError:
                continue
            check((base / "config/install.json").exists(), f"Account {name} already exists")
    if CLI.exists() or CLI.is_symlink():
        check(CLI.is_symlink() and CLI.readlink() == REGISTRY / "bin/imposter-server",
              "Existing imposter-server command is unmanaged")


def copy_control(base):
    dest = base / "control"
    if (dest / "runtime.py").is_file():
        return
    with tempfile.TemporaryDirectory(dir=base, prefix=".control-") as staging:
        pending = Path(staging) / "control"
        pending.mkdir(mode=0o755)
        for file in ("runtime.py", "settings.py", "releases.py", "host.py", "operations.py", "diagnostics.py",
                     "imposter-server", "enrol.js"):
            shutil.copyfile(RELEASE_ROOT / file, pending / file)
            (pending / file).chmod(0o755 if file == "imposter-server" else 0o644)
        shutil.copytree(RELEASE_ROOT / "systemd", pending / "systemd")
        reviewed = pending / "reviewed"
        shutil.copytree(TOOLS, reviewed / "release/browser-alpha", ignore=shutil.ignore_patterns("__pycache__"))
        for file in ("ci/sabotage/gameplay-gateway.patch", "docs/browser-complete-release.md"):
            out = reviewed / file
            out.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(TOOLS.parents[1] / file, out)
        for path in pending.rglob("*"):
            if path.is_dir():
                path.chmod(0o755)
            elif path.name != "imposter-server":
                path.chmod(0o644)
        pending.rename(dest)


def install_entrypoint(base, config):
    bin_dir = REGISTRY / "bin"
    bin_dir.mkdir(mode=0o755, exist_ok=True)
    launcher = bin_dir / "imposter-server"
    # The dispatcher can manage existing installations even if the original
    # checkout or the first installation has been removed.
    if not launcher.exists():
        shutil.copytree(base / "control", bin_dir, dirs_exist_ok=True)
    if not CLI.is_symlink():
        CLI.symlink_to(launcher)


def shell_as(user, home, base, args, *, use_proxy=False, **kwargs):
    env = {**SAFE_ENV, "HOME": str(home), "USER": user, "LOGNAME": user,
           "NODE_EXTRA_CA_CERTS": "/etc/ssl/certs/ca-certificates.crt",
           "PATH": str(base / "toolchain/node/bin") + ":" + SAFE_ENV["PATH"],
           "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_NOSYSTEM": "1", "GIT_TERMINAL_PROMPT": "0",
           "PYTHONDONTWRITEBYTECODE": "1"}
    groups = []
    if use_proxy:
        env.update(proxy_environment())
        if NIX_EXTERNAL.is_file():
            env["PATH"] += ":" + str(NIX_EXTERNAL.parent)
        try:
            groups.append(grp.getgrnam("nix-users").gr_gid)
        except KeyError:
            pass
    return command(args, user=user, group=user, extra_groups=groups, env=env, cwd=home, **kwargs)


def builder(base, config):
    def run(args, **kwargs):
        return shell_as(builder_user(config), base / "build", base, args, use_proxy=True, **kwargs)
    return run


def service(base, config, role, **kwargs):
    return shell_as(service_user(config), base / "state/gateway", base,
                    ["/usr/bin/python3", "-I", base / "control/runtime.py", base, role], **kwargs)


def layout(base, config, *, restored=False):
    base.mkdir(mode=0o755, parents=True, exist_ok=True)
    own_dir(base / "config", 0o755)
    own_dir(base / "config/secrets", 0o700)
    own_dir(base / "config/units", 0o755)
    own_dir(base / "state", 0o755)
    own_dir(base / "toolchain", 0o755)
    own_dir(base / "releases", 0o755)
    own_dir(base / "backups", 0o700)
    if not (base / "config/install.json").exists():
        write_json(base / "config/install.json", config, 0o644)
    copy_control(base)
    game_user = service_user(config)
    build_user = builder_user(config)
    account(game_user, base / "state/gateway")
    account(build_user, base / "build")
    own_dir(base / "build", 0o750, build_user)
    own_dir(base / "state/gateway", 0o700, game_user)
    if config["turn"]:
        turn = base / "state/turn"
        own_dir(turn, 0o700, game_user)
        database = turn / "turndb"
        if not database.exists():
            with tempfile.TemporaryDirectory(dir=turn, prefix=".init-") as stage:
                pending = Path(stage) / database.name
                with sqlite3.connect(pending) as connection:
                    connection.executescript(Path("/usr/share/coturn/schema.sql").read_text())
                pending.chmod(0o600)
                owner = pwd.getpwnam(game_user)
                os.chown(pending, owner.pw_uid, owner.pw_gid)
                pending.rename(database)
    if restored:
        for path in (base / "state").rglob("*"):
            if path.is_file() or path.is_dir():
                if path == base / "state/gateway" or path.is_relative_to(base / "state/gateway") or path.is_relative_to(base / "state/turn") or path.parts[len(base.parts) + 1].startswith("native"):
                    owner = pwd.getpwnam(game_user)
                    os.chown(path, owner.pw_uid, owner.pw_gid)
                    path.chmod(0o700 if path.is_dir() else 0o600)
    state = base / "config/secrets"
    for name in ("gateway", "native", *(("turn-secret",) if config["turn"] else ())):
        path = state / name
        if not path.exists():
            atomic_write(path, (secrets.token_hex(32) + "\n").encode())
    write_json(base / "config/public.json", public_config(config), 0o644)
    write_json(base / "config/operator.json", operator_config(base), 0o640)
    os.chown(base / "config/operator.json", 0, pwd.getpwnam(game_user).pw_gid)
    if not registry_path(config).exists():
        atomic_write(registry_path(config), (str(base) + "\n").encode(), 0o644)
    install_entrypoint(base, config)
    install_node(base)


def native_toolchain(base, run_builder, game):
    path_file = base / "toolchain/native-path"
    if path_file.exists():
        bins = path_file.read_text().strip().split(":")
        if all(Path(path).is_dir() for path in bins):
            return
    profile = base / "build/native-environment"
    output = run_builder(["nix", "--extra-experimental-features", "nix-command flakes", "develop",
                          "--no-write-lock-file", "--profile", profile, "git+" + game.as_uri(), "--command",
                          "bash", "-ec", 'printf "%s\\n" "$PATH"'], stdout=subprocess.PIPE, text=True)
    bins = [path for path in output.stdout.strip().splitlines()[-1].split(":")
            if re.fullmatch(r"/nix/store/[a-z0-9]{32}-[A-Za-z0-9_.+?-]+/(?:s?bin)", path)]
    check(bins and all(any((Path(path) / tool).is_file() for path in bins) for tool in ("hc", "holochain")),
          "Pinned Holochain executables are missing from the Nix shell")
    atomic_write(path_file, (":".join(bins) + "\n").encode(), 0o644)


def proxy_config(base, config):
    from urllib.parse import urlsplit
    import sys
    sys.path.insert(0, str(TOOLS))
    try:
        from deploy import proxy_config as reviewed_proxy
        port = config["ports"]
        caddy = reviewed_proxy(public_config(config), {"static_root": base / "active/web"},
                               port["movement"], port["gateway"])
    finally:
        sys.path.pop(0)
    # Keep the reviewed gateway admin denial and static asset allowlist.
    options = f"    bind {config['bind']}\n"
    if config["tls"] == "internal":
        options += "    tls internal\n"
    elif config["tls"] == "files":
        options += "    tls /run/credentials/" + role_unit(config, "proxy") + "/tls.crt /run/credentials/" + role_unit(config, "proxy") + "/tls.key\n"
    for key in ("frontend_origin", "gateway_origin"):
        origin = config[key]
        caddy = caddy.replace(f"{origin} {{\n", f"{origin} {{\n" + options)
    downloads = f"""
    @downloads path /chromium-hwc.zip /firefox-desktop-hwc.zip
    handle @downloads {{
        header Cache-Control "no-store"
        root * "{base}/active/downloads"
        file_server
    }}
"""
    caddy = caddy.replace("    @alpha path", downloads + "    @alpha path")
    if not config["voice"]:
        caddy = caddy.replace("        reverse_proxy 127.0.0.1:" + str(config["ports"]["movement"]),
                              '        @voice header Sec-WebSocket-Protocol *imposter-voice-v1*\n'
                              "        respond @voice 403\n"
                              "        reverse_proxy 127.0.0.1:" + str(config["ports"]["movement"]))
    # Keep the HTTP listener free. Public automatic TLS uses TLS-ALPN on 443.
    return "{\n    admin off\n    auto_https disable_redirects\n    servers {\n        protocols h1 h2\n    }\n}\n\n" + caddy


def turn_config(base, config):
    turn = config["turn"]
    bind = config["bind"]
    lines = [
        f"realm={turn['host']}", f"listening-ip={bind}", f"relay-ip={bind}",
        f"pidfile=/run/imposter-{config['name']}-turn/turnserver.pid",
        f"userdb={base / 'state/turn/turndb'}",
        f"listening-port={turn['port']}", f"min-port={turn['min_port']}", f"max-port={turn['max_port']}",
        "fingerprint", "use-auth-secret", "no-loopback-peers", "no-multicast-peers", "no-cli", "no-tls", "no-dtls",
        "no-tcp-relay", "no-rfc5780", "total-quota=128", "user-quota=8", "log-file=stdout",
        "denied-peer-ip=0.0.0.0-0.255.255.255", "denied-peer-ip=10.0.0.0-10.255.255.255",
        "denied-peer-ip=100.64.0.0-100.127.255.255", "denied-peer-ip=127.0.0.0-127.255.255.255",
        "denied-peer-ip=169.254.0.0-169.254.255.255", "denied-peer-ip=172.16.0.0-172.31.255.255",
        "denied-peer-ip=192.168.0.0-192.168.255.255",
        "static-auth-secret=" + (base / "config/secrets/turn-secret").read_text().strip(),
    ]
    if turn["external_ip"]:
        lines.append(f"external-ip={turn['external_ip']}/{bind}")
    return "\n".join(lines) + "\n"


def render_units(base, config):
    user = service_user(config)
    directory = RELEASE_ROOT / "systemd"

    def template(name, **fields):
        body = (directory / name).read_text()
        for key, value in {"NAME": config["name"], "BASE": str(base), "USER": user, **fields}.items():
            body = body.replace(f"@{key}@", value)
        return body

    def credential(alias, path):
        return f"LoadCredential={alias}:{base / path}"

    secrets_path = Path("config/secrets")
    extra = ""
    if config["tls"] == "files":
        extra = "\n".join(credential(name, "config/" + name) for name in ("tls.crt", "tls.key"))
    roles = service_names(config)
    units = {role_unit(config, "proxy"): template("proxy.service", EXTRA=extra)}
    for role in roles[1:]:
        after = ""
        requires = ""
        writes = str(base / "state/gateway")
        if role == "gateway":
            extra = credential("gateway", secrets_path / "gateway")
        elif role == "native":
            extra = credential("native", secrets_path / "native") + "\nStandardInput=file:%d/native"
            writes = str((base / "state/native").resolve())
        elif role == "relay":
            after = " ".join(role_unit(config, x) for x in ("gateway", "native"))
            requires = "BindsTo=" + after
            extra = credential("turn-secret", secrets_path / "turn-secret") if config["turn"] else ""
        else:
            extra = credential("turn.conf", secrets_path / "turn.conf")
            extra += f"\nRuntimeDirectory=imposter-{config['name']}-turn\nRuntimeDirectoryMode=0700"
            writes = str(base / "state/turn")
        units[role_unit(config, role)] = template("application.service", ROLE=role, AFTER=after,
                                                  REQUIRES=requires, WRITES=writes, EXTRA=extra)
    services = " ".join(role_unit(config, role) for role in roles)
    units[target(config)] = template("instance.target", SERVICES=services)
    return units


def provision_units(base, config, *, bootstrap=False):
    caddyfile = base / "config/Caddyfile"
    if config["tls"] == "files":
        if not (base / "config/tls.crt").is_file() or not (base / "config/tls.key").is_file():
            verify_certificate(config)
        for name, source in (("tls.crt", "certificate"), ("tls.key", "key")):
            path = base / "config" / name
            if not path.exists():
                atomic_write(path, Path(config[source]).read_bytes())
    if config["turn"]:
        atomic_write(base / "config/secrets/turn.conf", turn_config(base, config).encode())
    caddy = proxy_config(base, config).encode()
    if caddyfile.exists():
        check(caddyfile.is_file() and not caddyfile.is_symlink() and caddyfile.read_bytes() == caddy,
              "Instance Caddyfile differs from the approved plan. Preserve it and use a separate candidate.")
    else:
        atomic_write(caddyfile, caddy, 0o644)
    # Adapt, which parses the complete configuration without requiring
    # systemd credential mounts or opening network listeners.
    result = command(["/usr/bin/caddy", "adapt", "--config", caddyfile, "--adapter", "caddyfile"],
                     check=False, capture_output=True)
    check(result.returncode == 0, "Caddy cannot parse the generated configuration. Check caddy version and TLS mode.")
    units = render_units(base, config)
    if bootstrap:
        units = {role_unit(config, "proxy"): units[role_unit(config, "proxy")]}
    for name, content in units.items():
        path = base / "config/units" / name
        installed = SYSTEMD / name
        if installed.exists() or installed.is_symlink():
            check(installed.is_file() and not installed.is_symlink() and path.is_file()
                  and installed.read_bytes() == path.read_bytes(), f"Unmanaged or locally modified systemd unit {name}")
        if not path.is_file() or path.read_text() != content:
            atomic_write(path, content.encode(), 0o644)
        if not installed.is_file() or installed.read_text() != content:
            atomic_write(installed, content.encode(), 0o644)
    ctl("daemon-reload")
    if not bootstrap:
        ctl("enable" if config["enable_at_boot"] else "disable", target(config))
