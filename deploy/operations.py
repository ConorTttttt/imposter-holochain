"""Resumable installation, verified activation and cold-state recovery."""
from contextlib import contextmanager
from pathlib import Path
import os
import pwd
import secrets
import shutil
import subprocess
import tarfile
import tempfile
import time

import host
import releases
from settings import Error, SHA, check, check_ports, read_json, validate

BOOTSTRAP = "bootstrap"
NATIVE_SET = r"native-[0-9a-f]{16}"


@contextmanager
def reviewed_modules():
    import sys
    sys.path.insert(0, str(releases.TOOLS))
    try:
        import deploy
        import package
        import site_release
        yield deploy, package, site_release
    finally:
        sys.path.pop(0)


def phase(base):
    path = base / "config/progress.json"
    return read_json(path) if path.exists() else {}


def set_phase(base, **entries):
    releases.write_json(base / "config/progress.json", {**phase(base), **entries})


def pointer(base, name="active"):
    link = base / name
    if not link.is_symlink():
        check(not link.exists(), f"Unsafe {name} pointer")
        return None
    value = link.readlink()
    check(len(value.parts) == 2 and value.parts[0] == "releases" and
          (value.name == BOOTSTRAP or SHA.fullmatch(value.name)), f"Unsafe {name} release pointer")
    resolved = base / value
    check(resolved.is_dir() and not resolved.is_symlink(), f"{name} release is missing")
    return resolved


def activate_pointer(base, release, name="active"):
    releases.switch_link(base / name, release.relative_to(base))


def publish(root, config):
    with reviewed_modules() as (deploy, package, site):
        frontend = deploy.release_files(root / "package", {key: config[key] for key in deploy.PUBLIC})
        site.activate_site(root / "web", frontend)
        (root / "downloads").mkdir(mode=0o755, exist_ok=True)
        for name in (package.EXTENSION, "firefox-desktop-hwc.zip"):
            releases.atomic_write(root / "downloads" / name, (root / "package" / name).read_bytes(), 0o644)


def register_release(base, config, package, revision, manifest_sha):
    digest = manifest_sha or releases.digest(package / "release-manifest.json")
    installed = base / "releases" / digest
    if installed.exists():
        manifest = releases.verify_release(installed)
        check(manifest["release_commit"] == revision, "Cached release source revision differs")
        return installed
    with tempfile.TemporaryDirectory(dir=base / "releases", prefix=".release-") as scratch:
        stage = Path(scratch) / "ready"
        stage.mkdir(mode=0o755)
        shutil.copytree(package, stage / "package", symlinks=True)
        releases.package_verify(stage / "package", revision, digest)
        for item in (stage / "package").rglob("*"):
            item.chmod(0o755 if item.is_dir() or item.stat().st_mode & 0o111 else 0o644)
        releases.write_json(stage / "release.json", {"revision": revision, "manifest_sha256": digest}, 0o644)
        publish(stage, config)
        stage.rename(installed)
        releases.sync_dir(installed.parent)
    return installed


def archive_release(base, config, args):
    with tempfile.TemporaryDirectory(dir=base / "releases", prefix=".import-") as work:
        package = Path(work) / "package"
        package.mkdir()
        releases.acquire(args, package)
        return register_release(base, config, package, args.revision, args.manifest_sha256)


def source_inputs(base, config, args):
    run = host.builder(base, config)
    scripts, game, hwc = releases.sources(base, run, args.revision)
    gateway = releases.gateway_bundle(base, archive=args.gateway_archive, directory=args.gateway_directory)
    return run, scripts, game, hwc, gateway


def build_source(base, config, args, agent, seed):
    run, scripts, game, hwc, gateway = source_inputs(base, config, args)
    with builder_workspace(base, config) as stage:
        output = stage / "package"
        run(["bash", scripts / "build.sh", game, hwc, agent, seed, gateway / "h2hc-linker", output, gateway / "pins.json"])
        return register_release(base, config, output, args.revision, None)


@contextmanager
def builder_workspace(base, config):
    with tempfile.TemporaryDirectory(dir=base / "build", prefix=".work-") as work:
        stage = Path(work)
        host.own_dir(stage, 0o700, host.builder_user(config))
        yield stage


def bootstrap_extension(base, config, args, destination, release):
    if release:
        releases.atomic_write(destination, (release / "package/chromium-hwc.zip").read_bytes(), 0o644)
        return
    run = host.builder(base, config)
    cache = base / "build"
    source = releases.checkout(run, cache / f"release-{args.revision}", releases.REPO, args.revision)
    scripts = source / "release/browser-alpha"
    pins = read_json(scripts / "pins.json")
    check(pins == read_json(releases.TOOLS / "pins.json"), "HWC build pins differ from the reviewed installer")
    pin = pins["hwc_commit"]
    hwc = releases.checkout(run, cache / ("hwc-" + pin), releases.HWC, pin)
    with builder_workspace(base, config) as stage:
        temporary = releases.checkout(run, stage / "hwc", hwc, pin)
        run(["bash", scripts / "build-extension.sh", temporary])
        with reviewed_modules() as (_, package, __):
            package.archive_extension(temporary / "packages/extension/dist-chrome", stage / "extension.zip")
            package.check_extension(stage / "extension.zip")
        releases.atomic_write(destination, (stage / "extension.zip").read_bytes(), 0o644)


def bootstrap(base, config, args, imported):
    root = base / "releases" / BOOTSTRAP
    downloads = root / "downloads"
    downloads.mkdir(mode=0o755, parents=True, exist_ok=True)
    extension = downloads / "chromium-hwc.zip"
    progress = phase(base)
    if not extension.exists():
        with tempfile.TemporaryDirectory(dir=downloads, prefix=".enrol-") as stage:
            pending = Path(stage) / extension.name
            bootstrap_extension(base, config, args, pending, imported)
            checksum = releases.digest(pending)
            expected = progress.get("bootstrap_extension")
            check(expected is None or expected == checksum, "Rebuilt bootstrap HWC bytes differ from the saved checksum")
            set_phase(base, bootstrap_extension=checksum)
            pending.rename(extension)
            releases.sync_dir(downloads)
    check(releases.digest(extension) == phase(base).get("bootstrap_extension"), "Bootstrap HWC extension checksum differs")
    if imported:
        check(releases.digest(imported / "package/chromium-hwc.zip") == releases.digest(extension),
              "Imported release requires a different extension. Enrol from a new candidate installation.")
    if "challenge" not in progress or args.refresh_challenge or progress["expires"] < time.time():
        set_phase(base, challenge=secrets.token_hex(32), expires=int(time.time()) + 24 * 3600)
    challenge = phase(base)["challenge"]
    with reviewed_modules() as (_, package, site):
        content = {name: (releases.TOOLS / "frontend" / name).read_bytes() for name in package.SETUP}
        content["browser-setup.js"] += (f'\nconst HOST_CHALLENGE = "{challenge}";\n'.encode() +
                                       (releases.RELEASE_ROOT / "enrol.js").read_bytes())
        site.activate_site(root / "web", content)
    activate_pointer(base, root)
    host.provision_units(base, config, bootstrap=True)
    host.ctl("start", host.role_unit(config, "proxy"))
    print("Open " + config["frontend_origin"] + "/browser-setup.html in the dedicated Chromium host profile.")
    print("Chromium HWC package " + config["frontend_origin"] + "/chromium-hwc.zip")
    print("Chromium HWC SHA-256 " + releases.digest(extension))
    if config["tls"] == "internal":
        print("Install the instance CA on this computer and each browser before opening the site.")
        print("Export the public certificate with imposter-server ca --instance " + config["name"] + " --output /path/to/ca.crt")
    print("Extract the extension to a permanent folder, load it unpacked at chrome://extensions, "
          "unlock it and approve the site. Choose Copy signed host identity.")


def enrol(base, config, args, release):
    progress = phase(base)
    if progress.get("host"):
        return progress["host"], progress["seed"]
    bootstrap(base, config, args, release)
    if args.host_proof_file:
        proof = Path(args.host_proof_file).read_text()
    elif args.config is None and os.isatty(0):
        proof = input("Paste signed public identity, or press Enter to pause ").strip()
    else:
        proof = ""
    if not proof:
        print(f"Waiting for host enrolment. Resume with sudo imposter-server install --instance {config['name']} "
              "--host-proof-file /path/to/signed-public-identity.txt")
        return None
    progress = phase(base)
    check(progress["expires"] >= time.time(), "Host challenge expired. Refresh the setup page and repeat enrolment.")
    agent = releases.verify_host_proof(proof, config["frontend_origin"], progress["challenge"])
    if release:
        game = releases.verify_release(release)["game"]
        check(game["host_agent_pub_key"] == agent, "Verified browser identity differs from the release archive's host")
        seed = game["network_seed"]
    else:
        seed = f"g1.{agent}.{secrets.token_hex(16)}"
    set_phase(base, host=agent, seed=seed)
    return agent, seed


def prepare_native_toolchain(base, config):
    run = host.builder(base, config)
    pin = read_json(releases.TOOLS / "pins.json")["game_commit"]
    game = releases.checkout(run, base / "build" / ("game-" + pin), releases.REPO, pin, deep=True)
    host.native_toolchain(base, run, game)


def initialize_native(base, config, selected):
    from re import fullmatch
    binding = base / "state/native"
    if binding.is_symlink():
        name = binding.readlink()
        check(len(name.parts) == 1 and fullmatch(NATIVE_SET, name.name), "Unsafe native authority pointer")
        native = base / "state" / name
        check(native.is_dir() and not native.is_symlink(), "Native state is missing")
        marker = native / ".imposter-authority.json"
        if marker.is_file() and not marker.is_symlink():
            game = releases.verify_release(selected)
            check(read_json(marker) == {"happ_sha256": game["game"]["happ_bundle_sha256"],
                                       "bootstrap_url": config["bootstrap_url"], "relay_url": config["relay_url"]},
                  "Native authority binding does not match the release")
            return
        check(not phase(base).get("installed"), "Existing native authority initialization is incomplete")
        print(f"Preserving interrupted native initialization at {native}")
    else:
        check(not binding.exists(), "Found unmanaged native authority state")
    native = binding.parent / ("native-" + secrets.token_hex(8))
    host.own_dir(native, 0o700, host.service_user(config))
    releases.switch_link(binding, Path(native.name))
    with (base / "config/secrets/native").open("rb") as credential:
        try:
            host.service(base, config, "init-native", stdin=credential, start_new_session=True)
        except subprocess.CalledProcessError:
            raise Error(f"Holochain could not initialize both authorities. Partial state is preserved at {native}. "
                        "Review the native diagnostic above and rerun install to resume.") from None
    check((native / ".imposter-authority.json").is_file(), "Native authority did not record its release binding")


def choose_import(base, config, args):
    if args.archive or args.release_url:
        candidate = register_release(base, config, args.verified_import, args.revision, args.manifest_sha256)
        prior = phase(base).get("imported")
        check(prior in (None, candidate.name), "A different release archive was recorded for this enrolment")
        set_phase(base, imported=candidate.name)
        return candidate
    if recorded := phase(base).get("imported"):
        check(SHA.fullmatch(recorded), "Invalid saved release digest")
        imported = base / "releases" / recorded
        releases.verify_release(imported)
        return imported
    return None


def install(base, config, args):
    progress = phase(base)
    if progress.get("installed"):
        recover_switch(base, config)
        current = pointer(base)
        releases.verify_release(current)
        if not (base / "toolchain/native-path").is_file():
            host.check_host(config, install_dependencies=True)
            host.layout(base, config, restored=True)
            prepare_native_toolchain(base, config)
        host.provision_units(base, config)
        start(base, config)
        print("Existing verified installation is running.")
        return
    if not host.active(host.target(config)):
        check_ports(config, proxy=not host.active(host.role_unit(config, "proxy")))
    host.check_host(config, install_dependencies=True)
    host.layout(base, config)
    imported = choose_import(base, config, args)
    identity = enrol(base, config, args, imported)
    if identity is None:
        return
    agent, seed = identity
    progress = phase(base)
    if selected := progress.get("selected"):
        check(SHA.fullmatch(selected), "Invalid staged release digest")
        release = base / "releases" / selected
    else:
        release = imported or build_source(base, config, args, agent, seed)
        set_phase(base, selected=release.name)
    manifest = releases.verify_release(release)
    check(manifest["game"]["host_agent_pub_key"] == agent and manifest["game"]["network_seed"] == seed,
          "Release differs from the authenticated host binding")
    check(manifest["artifacts"]["chromium-hwc.zip"] == phase(base)["bootstrap_extension"],
          "Release Chromium extension differs from the enrolled extension")
    prepare_native_toolchain(base, config)
    if pointer(base) != release:
        host.ctl("stop", host.role_unit(config, "proxy"))
        activate_pointer(base, release)
    initialize_native(base, config, release)
    host.provision_units(base, config)
    start(base, config, timeout=300)
    change_admission(base, config, agent, "admit", "host")
    set_phase(base, installed=True)
    print("Host admitted. Return to the same browser profile to install the verified hApp and connect.")


def start(base, config, *, timeout=150):
    from diagnostics import await_ready
    release = pointer(base)
    check(release and release.name != BOOTSTRAP, "Finish host enrolment with imposter-server install before starting")
    releases.verify_release(release)
    host.ctl("reset-failed", host.target(config), *(host.role_unit(config, role) for role in host.service_names(config)),
             check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    host.ctl("start", host.target(config))
    await_ready(base, config, timeout=timeout)


def stop(config):
    units = [host.target(config), *(host.role_unit(config, role) for role in host.service_names(config))]
    installed = [unit for unit in units if (host.SYSTEMD / unit).is_file()]
    if installed:
        host.ctl("stop", *installed)


def change_admission(base, config, agent, action, role=None):
    with reviewed_modules() as (deploy, _, __):
        manifest = releases.verify_release(pointer(base))
        deploy.change_admission("POST" if action == "admit" else "DELETE", agent, role,
                                manifest["game"]["host_agent_pub_key"], base / "config/secrets/gateway",
                                config["ports"]["gateway"], complete_gameplay=True)
    print("Authenticated loopback gateway admission change accepted.")


def compatible(old, new):
    check(old["game"] == new["game"], "Update changes the host-bound DNA or hApp. Use a new candidate installation and browser profiles.")
    check(old["pins"] == new["pins"] and old["schema_version"] == new["schema_version"],
          "Release pin or manifest schema differs. Use a separately reviewed candidate.")
    for artifact in ("chromium-hwc.zip", "firefox-desktop-hwc.zip", "backend/h2hc-linker-linux-x86_64"):
        check(old["artifacts"][artifact] == new["artifacts"][artifact],
              "Gateway or HWC compatibility has changed. Use a separately reviewed candidate.")


def installed_state(base):
    installed = phase(base).get("installed")
    check(installed, "The installation has not completed the host enrolment and service startup stages")


def recover_switch(base, config):
    transaction = base / "config/activation.json"
    if not transaction.exists():
        return
    prior = read_json(transaction)
    check(set(prior) == {"old", "previous", "was_running"} and SHA.fullmatch(prior["old"])
          and (prior["previous"] is None or SHA.fullmatch(prior["previous"])), "Invalid activation recovery record")
    older = base / "releases" / prior["old"]
    releases.verify_release(older)
    stop(config)
    activate_pointer(base, older)
    if prior["previous"]:
        activate_pointer(base, base / "releases" / prior["previous"], "previous")
    else:
        (base / "previous").unlink(missing_ok=True)
    if prior["was_running"]:
        start(base, config)
    transaction.unlink()
    releases.sync_dir(transaction.parent)
    print("Recovered the prior verified release.")


def switch_release(base, config, new, *, backup):
    installed_state(base)
    old = pointer(base)
    check(new and new.name != BOOTSTRAP, "There is no previous verified release")
    if new == old:
        print("This verified release is already active.")
        return
    compatible(releases.verify_release(old), releases.verify_release(new))
    running = host.active(host.target(config))
    if backup:
        backup_create(base, config, None)
    previous = pointer(base, "previous")
    transaction = base / "config/activation.json"
    releases.write_json(transaction, {"old": old.name, "previous": previous.name if previous else None,
                                      "was_running": running})
    try:
        stop(config)
        activate_pointer(base, new)
        start(base, config)
        if not running:
            stop(config)
        activate_pointer(base, old, "previous")
        transaction.unlink()
        releases.sync_dir(transaction.parent)
    except (Exception, KeyboardInterrupt):
        recover_switch(base, config)
        raise
    print("Activated verified release " + new.name)


def caddy_state(config):
    return Path("/var/lib") / ("imposter-" + config["name"] + "-caddy")


def ca_path(config):
    return caddy_state(config) / "caddy/pki/authorities/local/root.crt"


def backup_header(base, config):
    active = pointer(base)
    previous = pointer(base, "previous")
    native = (base / "state/native").readlink()
    from re import fullmatch
    check(len(native.parts) == 1 and fullmatch(NATIVE_SET, native.name), "Unsafe native directory in backup")
    return {"schema": 1, "directory": str(base), "active": active.name,
            "previous": previous.name if previous else None, "native": native.name}


def regular_filter(info):
    if info.isdir() or info.isreg():
        return info
    raise Error("Unexpected link or special file in persistent state; check the stopped service directories")


def backup_create(base, config, output):
    installed_state(base)
    ready = host.active(host.target(config))
    output = output or base / "backups" / (time.strftime("%Y%m%dT%H%M%SZ", time.gmtime()) + "-" + secrets.token_hex(3) + ".tar.gz")
    output = Path(output).absolute()
    check(output.parent.is_dir() and not output.exists() and not output.is_symlink(), "Use a new archive path in an existing directory")
    check(not output.is_relative_to(base) or output.parent == base / "backups",
          "Store backups outside the application tree or in its protected backups directory")
    metadata = backup_header(base, config)
    release_names = {metadata["active"], metadata["previous"]} - {None}
    for name in release_names:
        releases.verify_release(base / "releases" / name)
    stop(config)
    try:
        with tempfile.TemporaryDirectory(dir=output.parent, prefix=".backup-") as stage:
            pending = Path(stage) / "backup.tar.gz"
            index = Path(stage) / "index"
            releases.write_json(index, metadata)
            with tarfile.open(pending, "w:gz") as archive:
                archive.add(index, arcname="backup.json")
                paths = [base / "config", base / "state/gateway", base / "state" / metadata["native"]]
                if config["turn"]:
                    paths.append(base / "state/turn")
                for path in paths:
                    archive.add(path, arcname=str(path.relative_to(base)), filter=regular_filter)
                for name in sorted(release_names):
                    package = base / "releases" / name
                    for item in ("package", "release.json"):
                        source = package / item
                        archive.add(source, arcname=str(source.relative_to(base)), filter=regular_filter)
                if caddy_state(config).is_dir():
                    archive.add(caddy_state(config).resolve(), arcname="tls-state", filter=regular_filter)
            pending.chmod(0o600)
            digest = releases.digest(pending)
            with pending.open("rb") as file:
                os.fsync(file.fileno())
            os.link(pending, output)
            releases.sync_dir(output.parent)
    finally:
        if ready:
            start(base, config)
    print("Protected backup " + str(output))
    print("Backup SHA-256 " + digest)


def backup_validate(stage):
    from re import fullmatch
    metadata = read_json(stage / "backup.json")
    check(set(metadata) == {"schema", "directory", "active", "previous", "native"} and metadata["schema"] == 1
          and fullmatch(NATIVE_SET, metadata["native"]) and SHA.fullmatch(metadata["active"])
          and (metadata["previous"] is None or SHA.fullmatch(metadata["previous"])), "Invalid backup index")
    config = validate(read_json(stage / "config/install.json"))
    check(metadata["directory"] == config["directory"], "Backup installation path differs from its plan")
    check(set(path.name for path in stage.iterdir()) <= {"backup.json", "config", "state", "releases", "tls-state"},
          "Unexpected backup tree")
    for name in {metadata["active"], metadata["previous"]} - {None}:
        releases.verify_release(stage / "releases" / name)
    check(read_json(stage / "config/progress.json").get("installed") is True
          and (stage / "state/gateway").is_dir() and (stage / "state" / metadata["native"] / ".hc").is_file(),
          "Backup does not contain complete gateway and native state")
    for secret in ("gateway", "native", *(("turn-secret",) if config["turn"] else ())):
        import re
        check(re.fullmatch(r"[0-9a-f]{64}\n", (stage / "config/secrets" / secret).read_text()),
              "Invalid or missing backup service credential")
    return config, metadata


def restore(args):
    from settings import platform_check
    platform_check()
    check(args.archive and args.artifact_sha256, "Restore needs a backup archive and its trusted SHA-256")
    with tempfile.TemporaryDirectory(prefix="imposter-restore-") as work:
        scratch = Path(work)
        archive = scratch / "backup.tar.gz"
        releases.checked_copy(args.archive, archive, args.artifact_sha256, limit=releases.MAX_BACKUP_BYTES)
        stage = scratch / "files"
        stage.mkdir()
        releases.unpack(archive, stage, limit=releases.MAX_BACKUP_BYTES)
        config, metadata = backup_validate(stage)
        base = Path(config["directory"])
        check(not args.directory or args.directory == base, "Restore must use the original absolute path")
        check(not args.instance or args.instance == config["name"], "Restore must use the original instance name")
        check(not base.exists() and not base.is_symlink(), "Restore requires the original path to be vacant. Existing state was preserved.")
        host.check_host(config, install_dependencies=False, restored_config=stage / "config")
        host.check_registration(base, config)
        check(not caddy_state(config).exists() and not caddy_state(config).is_symlink(),
              "An existing proxy state directory conflicts with the backup")
        check_ports(config)
        print(f"Restore verified backup for {config['name']} to {base}")
        check(args.yes, "Review the backup destination and pass --yes to restore")
        host.check_host(config, install_dependencies=True, restored_config=stage / "config")
        base.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=base.parent, prefix=".restore-") as pending_dir:
            pending = Path(pending_dir) / "instance"
            pending.mkdir(mode=0o755)
            for item in ("config", "state", "releases"):
                shutil.move(stage / item, pending / item)
            (pending / "config/secrets").chmod(0o700)
            for item in ("gateway", metadata["native"], "turn"):
                path = pending / "state" / item
                if path.is_dir():
                    path.chmod(0o700)
            for path in (pending / "config/secrets").iterdir():
                path.chmod(0o600)
            for item in ("progress.json", "operator.json"):
                (pending / "config" / item).chmod(0o600)
            if (pending / "config/tls.key").exists():
                (pending / "config/tls.key").chmod(0o600)
            for name in {metadata["active"], metadata["previous"]} - {None}:
                publish(pending / "releases" / name, config)
            releases.switch_link(pending / "state/native", Path(metadata["native"]))
            for key in ("active", "previous"):
                if name := metadata[key]:
                    activate_pointer(pending, pending / "releases" / name, key)
            pending.rename(base)
        if (stage / "tls-state").exists():
            state_dir = Path("/var/lib/private")
            state_dir.mkdir(mode=0o700, exist_ok=True)
            path = state_dir / caddy_state(config).name
            check(not path.exists(), "An existing protected proxy state directory conflicts with the backup")
            shutil.move(stage / "tls-state", path)
            for item in (path, *path.rglob("*")):
                item.chmod(0o700 if item.is_dir() else 0o600)
        host.layout(base, config, restored=True)
        prepare_native_toolchain(base, config)
        host.provision_units(base, config)
        start(base, config)
        print("Restored compatible state to " + str(base))


def uninstall(base, config):
    stop(config)
    host.ctl("disable", host.target(config), check=False)
    for name in (host.target(config), *(host.role_unit(config, role) for role in host.service_names(config))):
        unit = host.SYSTEMD / name
        source = base / "config/units" / name
        if unit.exists():
            check(unit.is_file() and not unit.is_symlink() and source.is_file() and
                  unit.read_bytes() == source.read_bytes(), f"Locally modified service definition {name}")
            unit.unlink()
    host.ctl("daemon-reload")
    print("Removed this instance's systemd services. Saved releases, secrets and gameplay state remain in " + str(base))
