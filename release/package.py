"""Assemble and exercise versioned Python or native GitHub release assets."""

from __future__ import annotations

import argparse
import gzip
import io
import json
import os
import platform
import re
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERSION = (ROOT / "VERSION").read_text().strip()
VERIFIER = ROOT / "verifier"
NOTICES = ("LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md")
# The only site files the app loads from outside docs/app.
APP_ASSETS = (
    "grain.svg",
    "ibm-plex-mono-LICENSE.txt",
    "ibm-plex-mono.woff2",
    "mark.svg",
    "michroma-LICENSE.txt",
    "michroma.woff2",
    "room.png",
)
EXAMPLES = {
    "electrical": ROOT / "examples/electrical_room/electrical_room.project.json",
    "mechanical": ROOT / "spec/mechanical_room.project.json",
}


def run(
    *args: str | Path, cwd: Path = ROOT, capture: bool = False, extra_env: dict | None = None
) -> str:
    env = {**os.environ, "SOURCE_DATE_EPOCH": "0", "PYTHONNOUSERSITE": "1"}
    env.pop("PYTHONPATH", None)
    env.update(extra_env or {})
    result = subprocess.run(
        args, cwd=cwd, check=True, env=env, text=True, stdout=subprocess.PIPE if capture else None
    )
    return result.stdout or ""


def archive(destination: Path, entries: dict[str, bytes], executable: str | None = None) -> None:
    """Keep gzip and tar metadata stable across copies of the same files."""
    with (
        destination.open("xb") as output,
        gzip.GzipFile(mode="wb", fileobj=output, filename="", mtime=0) as stream,
        tarfile.open(mode="w", fileobj=stream) as tar,
    ):
        for name, data in sorted(entries.items()):
            if Path(name).is_absolute() or ".." in Path(name).parts:
                raise ValueError(f"Unexpected release member {name}")
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o755 if name == executable else 0o644
            tar.addfile(info, io.BytesIO(data))


def browser_files() -> dict[str, bytes]:
    """The static app, ready to serve from a local folder without npm."""
    app = ROOT / "docs/app"
    prefix = f"coordproof-{VERSION}-browser"
    files = {
        f"{prefix}/website/app/{path.relative_to(app).as_posix()}": path.read_bytes()
        for path in app.rglob("*")
        if path.is_file() and not path.name.startswith(".")
    }
    for name in APP_ASSETS:
        files[f"{prefix}/website/assets/{name}"] = (ROOT / "docs/assets" / name).read_bytes()
    referenced = {
        name.decode()
        for path, data in files.items()
        if path.endswith((".html", ".css", ".js")) and "/vendor/" not in path
        for name in re.findall(rb"\.\./assets/([\w.-]+)", data)
    }
    if missing := referenced - set(APP_ASSETS):
        raise ValueError(f"Browser app loads unpackaged assets {sorted(missing)}")
    for name in NOTICES:
        files[f"{prefix}/{name}"] = (ROOT / name).read_bytes()
    # The app's logo links to its parent folder, so give that folder a page.
    for source, target in (("browser.md", "README.md"), ("start.html", "website/index.html")):
        text = (ROOT / "release" / source).read_text(encoding="utf-8")
        files[f"{prefix}/{target}"] = text.replace("@VERSION@", VERSION).encode()
    return files


def pack_browser(output: Path) -> None:
    """Write a zip that opens without extra tools on Windows, macOS and Linux."""
    destination = output / f"coordproof-{VERSION}-browser.zip"
    with zipfile.ZipFile(destination, "x") as package:
        for name, data in sorted(browser_files().items()):
            # A fixed time and mode keep the archive identical across builds.
            info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            package.writestr(info, data, compresslevel=9)


def pack_python(stage: Path, output: Path) -> None:
    run(sys.executable, "-m", "build", "--wheel", "--sdist", "--outdir", output)
    name = f"coordproof_openbim_mep-{VERSION}"
    wheel = output / f"{name}-py3-none-any.whl"
    source = output / f"{name}.tar.gz"
    with zipfile.ZipFile(wheel) as package:
        for notice in NOTICES:
            if package.read(f"{name}.dist-info/licenses/{notice}") != (ROOT / notice).read_bytes():
                raise ValueError(f"Incorrect wheel notice {notice}")
    with tarfile.open(source, "r:gz") as tar:
        members = {}
        for member in tar:
            if member.isdir():
                continue
            if (
                not member.isfile()
                or member.name in members
                or not member.name.startswith(name + "/")
            ):
                raise ValueError(f"Unexpected sdist member {member.name}")
            members[member.name] = tar.extractfile(member).read()
    for notice in NOTICES:
        if members.get(f"{name}/{notice}") != (ROOT / notice).read_bytes():
            raise ValueError(f"Missing or incorrect source notice {notice}")
    archive(stage / source.name, members)
    (stage / source.name).replace(source)
    run(sys.executable, "-m", "pip", "wheel", "--no-deps", source, "--wheel-dir", stage, cwd=stage)
    if wheel.read_bytes() != (stage / wheel.name).read_bytes():
        raise ValueError("Wheel built from sdist differs from direct build")
    env = stage / "env"
    run(sys.executable, "-m", "venv", env)
    pins = output / f"coordproof-{VERSION}-requirements.txt"
    pins.write_bytes((ROOT / "release/requirements.txt").read_bytes())
    run(env / "bin/python", "-m", "pip", "install", wheel, "-r", pins, cwd=stage)
    run(env / "bin/python", "-m", "pip", "check", cwd=stage)
    cli = env / "bin/coordproof"
    if run(cli, "--version", cwd=stage, capture=True).strip().split()[-1] != VERSION:
        raise ValueError("Installed CLI version does not match VERSION")
    for example, project in EXAMPLES.items():
        directory = stage / f"coordproof-{VERSION}-{example}-evidence"
        run(cli, "build", project, "--output", directory, cwd=stage)
        run(cli, "verify", directory, "--project", project, "--rebuild", cwd=stage)
        files = {f"{directory.name}/{p.name}": p.read_bytes() for p in directory.iterdir()}
        archive(output / f"{directory.name}.tar.gz", files)
    pack_review(cli, stage, output)
    pack_browser(output)


def pack_review(cli: Path, stage: Path, output: Path) -> None:
    """Run the installed comparison on the two reports a recipient will use."""
    source = ROOT / "examples/revisions"
    prefix = f"coordproof-{VERSION}-revision-review"
    inputs = [source / "baseline.json", source / "current.json"]
    review, changes = stage / "review.html", stage / "changes.json"
    for path in (review, changes):
        run(cli, "compare", *inputs, "--output", path, cwd=stage)
    if review.read_bytes() != (ROOT / "docs/revision-review.html").read_bytes():
        raise ValueError("Published HTML review differs from the installed CLI output")
    actual = json.loads(changes.read_bytes())["summary"]
    expected = {"baseline_count": 3, "current_count": 3, "new": 1, "persistent": 2, "resolved": 1}
    if actual != expected:
        raise ValueError(f"Unexpected revision review totals {actual}")
    archive(
        output / f"{prefix}.tar.gz",
        {f"{prefix}/{path.name}": path.read_bytes() for path in (*inputs, changes, review)},
    )


def pack_native(stage: Path, output: Path) -> None:
    system = platform.system()
    arch = platform.machine()
    label = {("Darwin", "arm64"): "macos-arm64", ("Linux", "x86_64"): "linux-x86_64"}[
        (system, arch)
    ]
    # Cargo interprets a relative registry path from its working directory.
    home = os.environ.get("CARGO_HOME") or Path.home() / ".cargo"
    cargo_home = (VERIFIER / home).resolve()
    cargo_env = {"CARGO_HOME": str(cargo_home)}
    host = next(
        line.split()[1]
        for line in run(
            "rustc", "-vV", cwd=VERIFIER, capture=True, extra_env=cargo_env
        ).splitlines()
        if line.startswith("host:")
    )
    target = stage / "target"
    # Panic locations may otherwise contain absolute checkout and registry paths.
    prefixes = {
        ROOT: "/coordproof",
        target: "/build",
        cargo_home: "/cargo",
    }
    flags = "\x1f".join(f"--remap-path-prefix={p}={alias}" for p, alias in prefixes.items())
    run(
        "cargo",
        "build",
        "--locked",
        "--release",
        "--target-dir",
        target,
        cwd=VERIFIER,
        extra_env={**cargo_env, "CARGO_ENCODED_RUSTFLAGS": flags},
    )
    binary = target / "release/coordproof-verify"
    if run(binary, "--version", capture=True).strip() != f"coordproof-verify {VERSION}":
        raise ValueError("Standalone verifier version does not match VERSION")
    metadata = json.loads(
        run(
            "cargo",
            "metadata",
            "--locked",
            "--format-version",
            "1",
            "--filter-platform",
            host,
            cwd=VERIFIER,
            extra_env=cargo_env,
            capture=True,
        )
    )
    prefix = f"coordproof-verify-{VERSION}-{label}"
    files = {f"{prefix}/{name}": (ROOT / name).read_bytes() for name in NOTICES}
    files[f"{prefix}/README.md"] = (VERIFIER / "README.md").read_bytes()
    executable = f"{prefix}/coordproof-verify"
    files[executable] = binary.read_bytes()
    if any(os.fsencode(p) in files[executable] for p in prefixes):
        raise ValueError("Native verifier includes local build paths")
    root_id = metadata["resolve"]["root"]
    root = next(node for node in metadata["resolve"]["nodes"] if node["id"] == root_id)
    notices = files[f"{prefix}/THIRD_PARTY_NOTICES.md"].decode().splitlines()
    for item in metadata["packages"]:
        if item["id"] == root_id:
            continue
        if item["id"] in root["dependencies"]:
            label = f"[{item['name']} {item['version']}]"
            if not any(label in line and f"| {item['license']} |" in line for line in notices):
                raise ValueError(f"Update third-party license notice for {label}")
        directory = Path(item["manifest_path"]).parent
        texts = [
            p
            for p in directory.iterdir()
            if p.is_file() and p.name.startswith(("LICENSE", "COPYRIGHT", "NOTICE"))
        ]
        if not texts:
            raise ValueError(f"No license notice found for {item['name']}")
        for text in texts:
            key = f"{prefix}/licenses/{item['name']}-{item['version']}/{text.name}"
            files[key] = text.read_bytes()
    archive(output / f"{prefix}.tar.gz", files, executable)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kind", choices=("python", "native"))
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    out = args.output.resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    if out.exists():
        parser.error("Choose a new output directory")
    with tempfile.TemporaryDirectory(dir=out.parent) as folder:
        stage = Path(folder)
        ready = stage / "artifacts"
        ready.mkdir()
        (pack_native if args.kind == "native" else pack_python)(stage, ready)
        ready.rename(out)


if __name__ == "__main__":
    main()
