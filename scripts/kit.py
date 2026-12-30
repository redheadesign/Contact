"""Restore just the pinned HeroUI Pro package from a private archive."""

import hashlib
import json
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import zipfile

SCRIPTS = Path(__file__).resolve().parent
ROOT = SCRIPTS.parent / "vendor" / "heroui-pro"
PIN = json.loads((SCRIPTS / "kit.lock.json").read_text(encoding="utf-8"))
PREFIX = f"hero-pro/pro-components/node_modules/{PIN['name']}/"


def verified_files(source):
    files = {}
    size = 0
    with zipfile.ZipFile(source) as archive:
        for item in archive.infolist():
            if not item.filename.startswith(PREFIX) or item.is_dir():
                continue
            name = item.filename[len(PREFIX):]
            size += item.file_size
            if (
                not re.fullmatch(r"[a-zA-Z0-9._/-]+", name)
                or any(part in ("", ".", "..") for part in name.split("/"))
                or stat.S_ISLNK(item.external_attr >> 16)
                or name in files
                or len(files) >= PIN["files"]
                or size > PIN["bytes"]
            ):
                raise ValueError("Invalid HeroUI Pro package entry")
            files[name] = archive.read(item)

    tree = hashlib.sha256()
    for name in sorted(files):
        tree.update(name.encode() + b"\0" + hashlib.sha256(files[name]).digest())
    if size != PIN["bytes"] or len(files) != PIN["files"] or tree.hexdigest() != PIN["sha256"]:
        raise ValueError("HeroUI Pro does not match scripts/kit.lock.json")
    info = json.loads(files["package.json"])
    if info["name"] != PIN["name"] or info["version"] != PIN["version"] or info.get("scripts"):
        raise ValueError("Unexpected HeroUI Pro manifest")
    return files


def restore(source):
    files = verified_files(source)
    if ROOT.parent.resolve() != ROOT.parent:
        raise ValueError("Expected a local vendor directory")
    if ROOT.exists() or ROOT.is_symlink():
        # A second run only verifies the existing installation. Never merge trees.
        subprocess.run(["node", str(SCRIPTS / "kit.mjs")], check=True)
        return
    ROOT.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT.parent) as temp:
        stage = Path(temp) / ROOT.name
        for name, content in files.items():
            dest = stage / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            with dest.open("xb") as file:
                file.write(content)
        stage.rename(ROOT)
    print("HeroUI Pro", PIN["version"], ROOT)


if __name__ == "__main__":
    restore(Path(sys.argv[1]) if len(sys.argv) > 1 else Path.home() / "Downloads/Telegram Desktop/hero-pro.zip")
