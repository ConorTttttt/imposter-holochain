"""Acquire and verify the exact release inputs used by the reviewed packager."""
from base64 import b64decode
import binascii
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import stat
import subprocess
import tarfile
import tempfile
from urllib import request
from urllib.parse import urlsplit
import zipfile

from settings import HWC, REPO, REVISION, SHA, check, Error, read_json

NODE_VERSION = "v22.22.0"
NODE_SHA256 = "9aa8e9d2298ab68c600bd6fb86a6c13bce11a4eca1ba9b39d79fa021755d7c37"
NODE_ARCHIVE = f"node-{NODE_VERSION}-linux-x64"
RELEASE_ROOT = Path(__file__).resolve().parent
TOOLS = (RELEASE_ROOT / "reviewed" if (RELEASE_ROOT / "reviewed").is_dir()
         else RELEASE_ROOT.parent) / "release/browser-alpha"
MAX_ARCHIVE_BYTES = 2 * 1024**3
MAX_BACKUP_BYTES = 64 * 1024**3
GITHUB = "https://github.com/ConorTttttt/imposter-holochain/releases/download/"


def digest(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def command(args, *, check=True, **kwargs):
    return subprocess.run([str(arg) for arg in args], check=check, **kwargs)


def atomic_write(path, value, mode=0o600):
    path = Path(path)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix="." + path.name + "-")
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(value)
            os.fchmod(stream.fileno(), mode)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(tmp, path)
        sync_dir(path.parent)
    finally:
        Path(tmp).unlink(missing_ok=True)


def sync_dir(directory):
    fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def write_json(path, value, mode=0o600):
    atomic_write(path, (json.dumps(value, indent=2, sort_keys=True) + "\n").encode(), mode)


def switch_link(path, target):
    with tempfile.TemporaryDirectory(dir=path.parent, prefix=".switch-") as stage:
        pending = Path(stage) / "link"
        pending.symlink_to(target)
        os.replace(pending, path)
        sync_dir(path.parent)


def checked_copy(source, dest, expected, *, limit=MAX_ARCHIVE_BYTES):
    check(isinstance(expected, str) and SHA.fullmatch(expected), "Supply the trusted SHA-256 from the release record")
    with tempfile.NamedTemporaryFile(dir=dest.parent) as tmp:
        with Path(source).open("rb") as stream:
            copy_limited(stream, tmp, limit)
        tmp.flush()
        check(digest(tmp.name) == expected, "Artifact SHA-256 differs from the trusted checksum")
        shutil.copyfile(tmp.name, dest)


def copy_limited(source, target, limit):
    remaining = limit
    while block := source.read(min(1024 * 1024, remaining + 1)):
        check(len(block) <= remaining, "Artifact exceeds the unpacking size limit")
        target.write(block)
        remaining -= len(block)


def download(url, destination, expected):
    check(urlsplit(url).scheme == "https", "Downloads require HTTPS")
    check(isinstance(expected, str) and SHA.fullmatch(expected), "Supply the trusted artifact SHA-256")
    with tempfile.NamedTemporaryFile(dir=destination.parent) as tmp:
        with request.urlopen(url, timeout=60) as response:
            check(urlsplit(response.url).scheme == "https", "Download redirected away from HTTPS")
            copy_limited(response, tmp, MAX_ARCHIVE_BYTES)
        tmp.flush()
        checked_copy(tmp.name, destination, expected)


def unpack(archive, destination, *, node=False, limit=MAX_ARCHIVE_BYTES):
    """Extract bounded regular files and directories with no traversal or links from release archives."""
    total = 0
    seen = set()

    def member(name, size):
        nonlocal total
        name = name.rstrip("/")
        path = PurePosixPath(name)
        check(bool(path.parts) and str(path) == name and not path.is_absolute()
              and not any(part in (".", "..") for part in path.parts) and "\\" not in name
              and not any(ord(char) < 32 for char in name), "Unsafe archive path")
        check(name not in seen and len(seen) < 100_000, "Duplicate archive entry or excessive entry count")
        seen.add(name)
        total += size
        check(0 <= total <= limit, "Artifact expands beyond the size limit")
        return destination.joinpath(*path.parts)

    if zipfile.is_zipfile(archive):
        with zipfile.ZipFile(archive) as zipped:
            for entry in zipped.infolist():
                path = member(entry.filename, entry.file_size)
                mode = entry.external_attr >> 16
                kind = stat.S_IFMT(mode)
                if entry.is_dir():
                    check(kind in (0, stat.S_IFDIR), "Non-directory ZIP directory entry")
                    path.mkdir(parents=True, exist_ok=True)
                    continue
                check(kind in (0, stat.S_IFREG), "Non-regular ZIP member")
                path.parent.mkdir(parents=True, exist_ok=True)
                with zipped.open(entry) as source, path.open("xb") as target:
                    copy_limited(source, target, entry.file_size)
                path.chmod(0o755 if mode & 0o111 else 0o644)
    else:
        with tarfile.open(archive, "r:*") as tar:
            if node:
                # Only used after checking the fixed upstream Node digest.
                tar.extractall(destination, filter="data")
                return
            for entry in tar:
                path = member(entry.name, entry.size)
                if entry.isdir():
                    path.mkdir(parents=True, exist_ok=True)
                    continue
                check(entry.isfile(), "Only regular files and directories are accepted")
                path.parent.mkdir(parents=True, exist_ok=True)
                with tar.extractfile(entry) as source, path.open("xb") as target:
                    copy_limited(source, target, entry.size)
                path.chmod(0o755 if entry.mode & 0o111 else 0o644)


def install_node(base):
    tools = base / "toolchain"
    node = tools / "node"
    binary = node / "bin/node"
    if binary.is_file():
        check(command([binary, "--version"], capture_output=True, text=True).stdout.strip() == NODE_VERSION,
              "Installed Node does not match the exact pin")
        return
    with tempfile.TemporaryDirectory(dir=tools, prefix=".node-") as scratch:
        scratch = Path(scratch)
        local = scratch / (NODE_ARCHIVE + ".tar.xz")
        download(f"https://nodejs.org/dist/{NODE_VERSION}/{local.name}", local, NODE_SHA256)
        unpack(local, scratch, node=True)
        (scratch / NODE_ARCHIVE).rename(node)


def package_verify(package, revision, manifest_sha):
    check(isinstance(revision, str) and REVISION.fullmatch(revision) and
          isinstance(manifest_sha, str) and SHA.fullmatch(manifest_sha), "Invalid source revision or manifest SHA-256")
    # Use the frozen operator verifier, including its complete gateway overlay pin,
    # from trusted installer code. Never execute Python taken from an archive.
    result = command(["/usr/bin/python3", "-E", TOOLS / "package.py", "verify", package,
                      "--release-commit", revision, "--manifest-sha256", manifest_sha],
                     check=False, capture_output=True, text=True)
    check(result.returncode == 0, "Reviewed release verifier rejected the package. Check its manifest, complete pins, "
          "extension and frontend bytes, executable checksum and operator identity provenance.")
    manifest = read_json(package / "release-manifest.json")
    check("candidate_gateway" in manifest["pins"], "Complete-browser gateway provenance is required")
    check((package / "backend/h2hc-linker-linux-x86_64").stat().st_mode & 0o111,
          "Gateway binary must have its executable mode")
    return manifest


def verify_release(path):
    record = read_json(path / "release.json")
    check(set(record) == {"revision", "manifest_sha256"}, "Invalid release record")
    if SHA.fullmatch(path.name):
        check(path.name == record["manifest_sha256"], "Versioned release directory differs from manifest digest")
    return package_verify(path / "package", record["revision"], record["manifest_sha256"])


def gateway_bundle(base, *, archive=None, directory=None):
    pin = read_json(TOOLS / "complete-gateway.json")
    root = base / "toolchain/gateway"

    def verify(path):
        check(read_json(path / "pins.json") == pin["pins"], "Gateway build pins differ from the frozen release")
        for name, expected in (("h2hc-linker", pin["pins"]["sha256"]),
                               ("h2hc-linker-source.tar.gz", pin["source_archive_sha256"])):
            check(digest(path / name) == expected, "Reviewed gateway executable or source archive checksum differs")
        check(f"gameplay_commit={pin['accepted_gameplay_commit']}" in (path / "build-info.txt").read_text().splitlines(),
              "Gateway build revision differs")

    if root.exists():
        verify(root)
        return root
    with tempfile.TemporaryDirectory(dir=root.parent, prefix=".gateway-") as staging:
        staging = Path(staging)
        candidate = staging / "verified"
        candidate.mkdir()
        if directory:
            for name in ("pins.json", "h2hc-linker", "h2hc-linker-source.tar.gz", "build-info.txt"):
                src = directory / name
                check(src.is_file() and not src.is_symlink(), f"Missing gateway input {name}")
                shutil.copyfile(src, candidate / name)
        else:
            archive_file = staging / "gateway.zip"
            if archive:
                checked_copy(archive, archive_file, pin["artifact_sha256"])
            else:
                check(shutil.which("gh"), "Supply --gateway-archive (or --gateway-directory), or install and authenticate gh")
                with archive_file.open("wb") as stream:
                    result = subprocess.run(["gh", "api", f"repos/ConorTttttt/imposter-holochain/actions/artifacts/{pin['artifact_id']}/zip"],
                                            stdout=stream, stderr=subprocess.DEVNULL)
                check(result.returncode == 0, "Gateway download failed. Supply the reviewed --gateway-archive or --gateway-directory.")
                check(digest(archive_file) == pin["artifact_sha256"], "Downloaded gateway archive checksum differs")
            unpack(archive_file, candidate)
        verify(candidate)
        for item in candidate.iterdir():
            item.chmod(0o755 if item.name == "h2hc-linker" else 0o644)
        candidate.chmod(0o755)
        candidate.rename(root)
    return root


def acquire(args, destination):
    """Verify the independently recorded archive digest before unpacking any member."""
    check(bool(args.archive or args.release_url), "Supply --archive or --release-url")
    with tempfile.TemporaryDirectory(dir=destination.parent, prefix=".artifact-") as scratch:
        archive = Path(scratch) / "release.archive"
        if args.archive:
            checked_copy(args.archive, archive, args.artifact_sha256)
        else:
            url = args.release_url
            parts = url.removeprefix(GITHUB).split("/")
            check(url.startswith(GITHUB) and len(parts) == 2
                  and all(p and p not in (".", "..") and all(c.isalnum() or c in ".-_" for c in p) for p in parts),
                  "Use an immutable release asset URL from this GitHub repository")
            download(url, archive, args.artifact_sha256)
        unpack(archive, destination)
    gateway = destination / "backend/h2hc-linker-linux-x86_64"
    if gateway.is_file():
        # ZIP publishers often omit Unix modes. The verifier still checks the
        # pinned executable bytes before any process can run this package.
        gateway.chmod(0o755)
    return package_verify(destination, args.revision, args.manifest_sha256)


def checkout(as_builder, destination, url, revision, *, deep=False):
    if not (destination / ".git").is_dir():
        as_builder(["mkdir", "-p", destination])
        as_builder(["git", "init", "--quiet", destination])
    current = as_builder(["git", "-C", destination, "rev-parse", "--verify", "HEAD"],
                         check=False, capture_output=True, text=True)
    if current.returncode or current.stdout.strip() != revision:
        depth = ["--depth=1"] if not deep else []
        as_builder(["git", "-C", destination, "fetch", "--quiet", *depth, url, revision])
        as_builder(["git", "-C", destination, "switch", "--quiet", "--detach", "FETCH_HEAD"])
    check(as_builder(["git", "-C", destination, "rev-parse", "HEAD"],
                     capture_output=True, text=True).stdout.strip() == revision, "Git checkout revision differs")
    check(not as_builder(["git", "-C", destination, "status", "--porcelain", "--untracked-files=no"],
                         capture_output=True, text=True).stdout.strip(), "Pinned checkout has modified source")
    return destination


def sources(base, as_builder, revision):
    cache = base / "build"
    source = checkout(as_builder, cache / f"release-{revision}", REPO, revision)
    scripts = source / "release/browser-alpha"
    pins = read_json(scripts / "pins.json")
    check(pins == read_json(TOOLS / "pins.json") and
          read_json(scripts / "complete-gateway.json") == read_json(TOOLS / "complete-gateway.json"),
          "Source pins differ from the reviewed installer pins")
    game = checkout(as_builder, cache / ("game-" + pins["game_commit"]), REPO, pins["game_commit"], deep=True)
    hwc = checkout(as_builder, cache / ("hwc-" + pins["hwc_commit"]), HWC, pins["hwc_commit"])
    return scripts, game, hwc


def host_message(origin, nonce):
    return b"imposter-server-host-v1\0" + hashlib.sha256(origin.encode()).digest() + bytes.fromhex(nonce)


def verify_host_proof(proof, origin, nonce):
    try:
        agent, encoded = proof.strip().split(".")
        from re import fullmatch
        check(fullmatch(r"uhCAk[A-Za-z0-9_-]{48}", agent), "Malformed HWC public agent key")
        raw = b64decode(agent[1:], altchars=b"-_", validate=True)
        signature = b64decode(encoded, validate=True)
        check(len(raw) == 39 and raw[:3] == b"\x84\x20\x24" and len(signature) == 64, "Malformed HWC proof")
        # HoloHash folds the 16-byte BLAKE2b digest of the key into its DHT location.
        location_hash = hashlib.blake2b(raw[3:35], digest_size=16).digest()
        location = bytes(a ^ b ^ c ^ d for a, b, c, d in zip(
            location_hash[:4], location_hash[4:8], location_hash[8:12], location_hash[12:]))
        check(raw[35:] == location, "Invalid HWC public key location bytes")
    except (ValueError, binascii.Error):
        raise Error("Copy the full public identity proof from the approved HWC setup page") from None
    with tempfile.TemporaryDirectory(prefix="imposter-proof-") as scratch:
        scratch = Path(scratch)
        key = scratch / "key"
        message = scratch / "message"
        sig = scratch / "signature"
        key.write_bytes(bytes.fromhex("302a300506032b6570032100") + raw[3:35])
        message.write_bytes(host_message(origin, nonce))
        sig.write_bytes(signature)
        result = subprocess.run(["openssl", "pkeyutl", "-verify", "-pubin", "-keyform", "DER", "-inkey", key,
                                 "-rawin", "-in", message, "-sigfile", sig], capture_output=True)
        check(result.returncode == 0, "HWC identity signature does not match this installation challenge and origin")
    return agent
