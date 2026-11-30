#!/usr/bin/env python3
"""Package and verify the unsigned Firefox desktop development add-on."""

from argparse import ArgumentParser
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from zipfile import BadZipFile

from package import archive_extension, check_extension, digest, require

ADDON = "firefox-desktop-hwc.zip"


def verify(root):
    path = root / ADDON
    require((root / "SHA256SUMS").read_text() == f"{digest(path)}  {ADDON}\n",
            "Firefox archive checksum differs")
    check_extension(path, firefox=True)


def build(source, output):
    require(source.is_dir() and not output.exists(), "Expected extension build and new output directory")
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent) as folder:
        staged = Path(folder)
        package = staged / ADDON
        archive_extension(source, package)
        (staged / "SHA256SUMS").write_text(f"{digest(package)}  {ADDON}\n")
        verify(staged)
        output.mkdir()
        shutil.move(package, output / ADDON)
        shutil.move(staged / "SHA256SUMS", output / "SHA256SUMS")


def main():
    parser = ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    build_parser = commands.add_parser("build")
    build_parser.add_argument("source", type=Path)
    build_parser.add_argument("output", type=Path)
    commands.add_parser("verify").add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        if args.command == "build":
            build(args.source, args.output)
        else:
            verify(args.output)
    except (BadZipFile, KeyError, OSError, ValueError) as error:
        raise SystemExit(f"Firefox development package verification failed. {error}") from None
    print("Firefox desktop development package and SHA-256 verified")


if __name__ == "__main__":
    main()
