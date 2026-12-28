"""Black-box verification of real Python builds and altered copies, using only stdlib."""

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

MANIFEST = "build-manifest.json"


def check_options(executable: Path):
    version = (Path(__file__).resolve().parents[1] / "VERSION").read_text().strip()
    for flag in ("--help", "-h", "--version"):
        result = subprocess.run(
            [executable, flag], check=True, timeout=15, text=True, capture_output=True
        )
        if flag == "--version":
            if result.stdout.strip() != f"coordproof-verify {version}":
                raise RuntimeError(f"unexpected verifier version {result!r}")
        elif "Usage: coordproof-verify DIRECTORY" not in result.stdout:
            raise RuntimeError(f"unexpected verifier usage {result!r}")
        else:
            usage = result.stdout
    for args in ([], ["--batch"]):
        invalid = subprocess.run(
            [executable, *args], check=False, timeout=15, text=True, capture_output=True
        )
        if invalid.returncode != 1 or invalid.stderr != f"coordproof-verify: {usage}":
            raise RuntimeError(f"unexpected usage diagnostic {invalid!r}")


def check(executable: Path, source: Path):
    def snapshot(folder):
        result = {}
        for path in folder.iterdir():
            if path.is_symlink() or not path.is_file():
                raise RuntimeError(f"unexpected delivery entry {path}")
            result[path.name] = path.read_bytes()
        return result

    pristine = snapshot(source)

    def invoke(folder, *args, succeeds=False):
        result = subprocess.run(
            [executable, folder, *args], check=False, timeout=15, text=True, capture_output=True
        )
        if snapshot(source) != pristine:
            raise RuntimeError("verification modified the source delivery")
        if result.returncode != int(not succeeds):
            raise RuntimeError(f"unexpected verifier result {result!r}")
        if succeeds and "Integrity verified" not in result.stdout:
            raise RuntimeError("missing verifier confirmation")

    with tempfile.TemporaryDirectory() as scratch:
        root = Path(scratch).resolve()
        directory = root / "delivery"

        def reset():
            if directory.exists():
                shutil.rmtree(directory)
            shutil.copytree(source, directory)

        reset()
        manifest = directory / MANIFEST
        original = manifest.read_bytes()
        digest = hashlib.sha256(original).hexdigest()
        invoke(directory, succeeds=True)
        second = root / "second"
        shutil.copytree(source, second)
        invoke("--batch")
        invoke("--batch", directory, second, succeeds=True)
        invoke("--batch", directory, "--manifest-sha256", digest)
        mixed = subprocess.run(
            [executable, "--batch", directory, root / "missing", second],
            capture_output=True,
            check=False,
            text=True,
            timeout=15,
        )
        order = [line.split()[0] for line in mixed.stdout.splitlines()]
        if mixed.returncode != 1 or order != ["OK", "FAIL", "OK"]:
            raise RuntimeError(f"incorrect batch result {mixed!r}")
        manifest.write_text(json.dumps({**json.loads(original), "bad\nOK second": 1}))
        malformed = subprocess.run(
            [executable, "--batch", directory, second],
            capture_output=True,
            check=False,
            text=True,
            timeout=15,
        )
        order = [line.split()[0] for line in malformed.stdout.splitlines()]
        if malformed.returncode != 1 or order != ["FAIL", "OK"]:
            raise RuntimeError(f"incorrect diagnostic line count {malformed!r}")
        manifest.write_bytes(original)
        # Informational flags must not silently skip an accompanying delivery.
        invoke("--help", directory)
        invoke("--version", directory)
        invoke(directory, "--manifest-sha256", digest, succeeds=True)
        invoke(directory, "--manifest-sha256", "b" * 64)
        invoke(directory, "--manifest-sha256")
        if snapshot(directory) != pristine or snapshot(second) != pristine:
            raise RuntimeError("verification modified an input")

        for record in json.loads(original)["artifacts"]:
            artifact = directory / record["path"]
            raw = artifact.read_bytes()
            artifact.write_bytes(bytes([raw[0] ^ 1]) + raw[1:])
            invoke(directory)
            artifact.unlink()
            invoke(directory)
            target = root / "external"
            target.write_bytes(raw)
            artifact.symlink_to(target)
            invoke(directory)
            if target.read_bytes() != raw:
                raise RuntimeError("verification modified the symlink target")
            artifact.unlink()
            os.mkfifo(artifact)
            invoke(directory)
            reset()

        (directory / "extra").touch()
        invoke(directory)
        reset()
        parent_link = root / "other"
        parent_link.symlink_to(root, target_is_directory=True)
        invoke(parent_link / "delivery")
        manifest.write_bytes(original.replace(b'"profile":', b'"profile":"evidence","profile":'))
        invoke(directory)
        manifest.write_bytes(original + b" " * 65536)
        invoke(directory)
        manifest.unlink()
        target = root / "external-manifest"
        target.write_bytes(original)
        manifest.symlink_to(target)
        invoke(directory)
        if target.read_bytes() != original:
            raise RuntimeError("verification modified the linked manifest")
        reset()

        for key, value in [
            ("schema_version", True),
            ("profile", "other"),
            ("unknown", 0),
            ("generator", ["coordproof", "0.3.0"]),
            ("project_id", "other"),
        ]:
            manifest.write_text(json.dumps({**json.loads(original), key: value}))
            invoke(directory)
        for edit in ("repeated", "array", "escape", "size", "digest"):
            obj = json.loads(original)
            first = obj["artifacts"][0]
            if edit == "repeated":
                obj["artifacts"][0] = obj["artifacts"][1]
            elif edit == "array":
                obj["artifacts"][0] = [
                    first["path"],
                    first["size_bytes"],
                    first["sha256"],
                ]
            elif edit == "escape":
                first["path"] = "../outside"
            elif edit == "size":
                first["size_bytes"] += 1
            else:
                first["sha256"] = "0" * 64
            manifest.write_text(json.dumps(obj))
            invoke(directory)

        for name in ("project.normalized.json", "project-summary.json", "project.ifc"):
            reset()
            obj = json.loads(original)
            path = directory / name
            if name == "project.ifc":
                path.write_bytes(path.read_bytes() + b"\n")
            else:
                data = json.loads(path.read_bytes())
                if name == "project-summary.json":
                    data["connection_count"] += 1
                else:
                    data["project"]["project_id"] = "other"
                path.write_text(json.dumps(data))
            item = next(a for a in obj["artifacts"] if a["path"] == name)
            item["sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
            item["size_bytes"] = path.stat().st_size
            manifest.write_text(json.dumps(obj))
            # An updated manifest can vouch for altered IFC bytes. A trusted
            # out-of-band digest detects this, even without rebuilding the IFC.
            invoke(directory, succeeds=name == "project.ifc")
            invoke(directory, "--manifest-sha256", digest)

    print(f"Verified intact and damaged deliveries for {source.name}")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        raise SystemExit("Usage: check_deliveries.py BINARY BUNDLE [BUNDLE ...]")
    binary = Path(sys.argv[1]).resolve()
    check_options(binary)
    for folder in sys.argv[2:]:
        check(binary, Path(folder).resolve())
