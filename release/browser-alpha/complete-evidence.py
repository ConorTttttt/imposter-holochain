#!/usr/bin/env python3
"""Verify a single complete-revision Actions run and assemble its CI release."""
from argparse import ArgumentParser
from pathlib import Path
import re
from shutil import copyfile, copytree, rmtree
from tempfile import TemporaryDirectory
from zipfile import BadZipFile

from package import COMPLETE_GATEWAY, DNA, GATEWAY, HAPP, candidate_gateway, digest, dump, load, require, verify

EXPECTED_RESULTS = {
    "unified": "REPEATABLE_ROUNDS_VERIFIED",
    "sabotage": "SABOTAGE_ROUNDS_VERIFIED",
    "four-player": "FOUR_PLAYER_ROUND_VERIFIED",
    "kills": "KILL_ROUNDS_VERIFIED",
    "map": "MEDBAY_ROUND_VERIFIED",
    "voice": "THREE_PLAYER_VOICE_VERIFIED",
    "voice-four": "FOUR_PLAYER_VOICE_VERIFIED",
    "combined": "COMPLETE_ROUNDS_VERIFIED",
}
HOST_BOUND_FILES = {DNA, HAPP, "frontend/deployment.json"}
EXTENSION_FILES = ("chromium-hwc.zip", "firefox-desktop-hwc.zip")
GATEWAY_FILES = ("h2hc-linker-source.tar.gz", "pins.json", "build-info.txt")


def verify_gateway(root):
    pins = candidate_gateway(load(root / "pins.json"), root / "h2hc-linker")
    require((root / "SHA256SUMS").read_text() == f"{pins['sha256']}  h2hc-linker\n",
            "Gateway checksum file differs")
    require(digest(root / "h2hc-linker-source.tar.gz") == COMPLETE_GATEWAY["source_archive_sha256"],
            "Gateway source archive differs from the reviewed tree")
    build_info = (root / "build-info.txt").read_text().splitlines()
    expected_info = {
        "upstream_commit": pins["upstream_commit"],
        "source_tree": pins["source_tree"],
        "patch_sha256": pins["overlay_sha256"],
        "cargo_lock_sha256": COMPLETE_GATEWAY["cargo_lock_sha256"],
        "gameplay_commit": COMPLETE_GATEWAY["accepted_gameplay_commit"],
    }
    require(all(f"{key}={value}" in build_info for key, value in expected_info.items()),
            "Gateway build provenance differs")


def verify_suite(artifacts, suite, release_commit):
    fixture = artifacts / f"extended-browser-release-fixture-{suite}"
    manifest = verify(fixture, release_commit, "EPHEMERAL_CI_ONLY")
    identities = manifest["artifacts"]
    require(identities[GATEWAY] == COMPLETE_GATEWAY["pins"]["sha256"],
            f"{suite} used a different gateway executable")

    extensions = artifacts / f"mixed-browser-extension-packages-{suite}"
    expected_sums = "".join(f"{identities[name]}  {name}\n" for name in EXTENSION_FILES)
    require((extensions / "SHA256SUMS").read_text() == expected_sums
            and all(digest(extensions / name) == identities[name] for name in EXTENSION_FILES),
            f"{suite} runtime extension packages differ from the fixture")

    evidence = artifacts / f"mixed-browser-cloud-evidence-{suite}" / "mixed-browser-evidence.json"
    report = load(evidence)
    manifest_sha256 = digest(fixture / "release-manifest.json")
    require(report.get("status") == EXPECTED_RESULTS[suite] and report.get("mode") == "fixture"
            and report.get("acceptance_suite") == suite and report.get("release_commit") == release_commit
            and report.get("manifest_sha256") == manifest_sha256 and not report.get("failure")
            and isinstance(report.get("stages"), dict) and report["stages"]
            and all(value == "PASS" for value in report["stages"].values()),
            f"{suite} acceptance evidence failed or names a different release")
    return fixture, manifest, evidence, manifest_sha256


def assemble(artifacts, gateway, release_commit, run_id, output):
    require(re.fullmatch(r"[0-9a-f]{40}", release_commit), "Expected a full release commit")
    require(run_id > 0, "Expected an Actions run ID")
    require(output.parent.is_dir() and not output.exists() and not output.is_symlink(),
            "Output parent must exist and output must be new")
    verify_gateway(gateway)
    results = {suite: verify_suite(artifacts, suite, release_commit) for suite in EXPECTED_RESULTS}
    combined_fixture, combined, _, _ = results["combined"]
    shared = {name: checksum for name, checksum in combined["artifacts"].items() if name not in HOST_BOUND_FILES}
    for suite, (_, manifest, _, _) in results.items():
        require(manifest["pins"] == combined["pins"] and manifest["toolchain"] == combined["toolchain"]
                and {name: checksum for name, checksum in manifest["artifacts"].items()
                     if name not in HOST_BOUND_FILES} == shared,
                f"{suite} package differs from the combined fixture beyond its host-bound bundles")

    with TemporaryDirectory(dir=output.parent, prefix=".complete-") as temp:
        payload = Path(temp) / "release"
        copytree(combined_fixture, payload / "fixture")
        (payload / "evidence").mkdir()
        (payload / "gateway-source").mkdir()
        for filename in GATEWAY_FILES:
            copyfile(gateway / filename, payload / "gateway-source" / filename)
        suites = {}
        for suite, (fixture, manifest, evidence, manifest_sha256) in results.items():
            copyfile(fixture / "release-manifest.json", payload / "evidence" / f"{suite}-manifest.json")
            copyfile(evidence, payload / "evidence" / f"{suite}.json")
            suites[suite] = {
                "status": EXPECTED_RESULTS[suite],
                "evidence_sha256": digest(evidence),
                "manifest_sha256": manifest_sha256,
                "happ_sha256": manifest["artifacts"][HAPP],
                "dna_sha256": manifest["artifacts"][DNA],
            }
        dump(payload / "acceptance-manifest.json", {
            "release_commit": release_commit,
            "actions_run_id": run_id,
            "identity_provenance": "EPHEMERAL_CI_ONLY",
            "operator_acceptance": "NOT EXECUTED",
            "gateway": COMPLETE_GATEWAY,
            "shared_artifacts_sha256": shared,
            "suites": suites,
        })
        (payload / "SHA256SUMS").write_text("".join(
            f"{digest(path)}  {path.relative_to(payload).as_posix()}\n"
            for path in sorted(payload.rglob("*")) if path.is_file()
        ))
        output.mkdir()
        try:
            for path in payload.iterdir():
                path.rename(output / path.name)
        except OSError:
            rmtree(output)
            raise


def main():
    parser = ArgumentParser(description=__doc__)
    for field in ("artifacts", "gateway", "out"):
        parser.add_argument(f"--{field}", type=Path, required=True)
    parser.add_argument("--release-commit", required=True)
    parser.add_argument("--run-id", type=int, required=True)
    args = parser.parse_args()
    try:
        assemble(args.artifacts, args.gateway, args.release_commit, args.run_id, args.out)
    except (ValueError, KeyError, TypeError, OSError, BadZipFile) as error:
        parser.exit(1, f"Complete browser release verification failed. {error}\n")
    print("All mixed-browser packages and evidence verified against one source revision and gateway")


if __name__ == "__main__":
    main()
