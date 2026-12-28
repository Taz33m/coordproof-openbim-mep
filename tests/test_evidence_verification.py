from __future__ import annotations

import hashlib
import io
import json
import os
import shutil
from pathlib import Path

import pytest

from coordproof import cli, evidence

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "examples/electrical_room/electrical_room.project.json"


@pytest.fixture(scope="module")
def original(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return cli.build_evidence(SOURCE, tmp_path_factory.mktemp("verified"))


@pytest.fixture
def bundle(original: Path, tmp_path: Path) -> Path:
    return shutil.copytree(original, tmp_path / "evidence")


def _verify(directory: Path, *args: str) -> tuple[int, str, str]:
    stdout = io.StringIO()
    stderr = io.StringIO()
    result = cli.main(["verify", str(directory), *args], stdout=stdout, stderr=stderr)
    return result, stdout.getvalue(), stderr.getvalue()


def _reject(directory: Path, reason: str, *args: str) -> None:
    code, output, error = _verify(directory, *args)
    assert code != 0
    assert not output
    assert reason in error
    assert "Traceback" not in error


def _update_record(directory: Path, name: str) -> None:
    path = directory / evidence.MANIFEST_FILENAME
    manifest = json.loads(path.read_bytes())
    entry = next(item for item in manifest["artifacts"] if item["path"] == name)
    data = (directory / name).read_bytes()
    entry.update(size_bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
    path.write_text(json.dumps(manifest))


def test_verify_source_and_rebuild_are_read_only(bundle: Path) -> None:
    before = {p.name: (p.stat().st_mtime_ns, p.read_bytes()) for p in bundle.iterdir()}
    result, output, error = _verify(bundle, "--project", str(SOURCE), "--rebuild")
    assert result == 0, error
    assert "coordproof_electrical_room" in output
    assert "source match" in output and "byte-identical rebuild" in output
    assert before == {p.name: (p.stat().st_mtime_ns, p.read_bytes()) for p in bundle.iterdir()}


def test_verify_matches_contract_even_when_identity_and_counts_are_unchanged(
    bundle: Path, tmp_path: Path
) -> None:
    changed = json.loads(SOURCE.read_bytes())
    changed["project"]["description"] += " Revision B"
    other = tmp_path / "revision.json"
    other.write_text(json.dumps(changed))
    _reject(bundle, "differs from the supplied ProjectSpec", "--project", str(other))


def test_verify_discriminates_integrity_from_reproduction(bundle: Path) -> None:
    model = bundle / "project.ifc"
    data = model.read_bytes()
    model.write_bytes(data[:-1] + b" ")
    _reject(bundle, "SHA-256 mismatch for project.ifc")
    _update_record(bundle, model.name)
    assert _verify(bundle)[0] == 0
    _reject(bundle, "rebuild differs for project.ifc", "--rebuild")


def test_verify_checks_lengths_and_project_summary(bundle: Path) -> None:
    summary = bundle / "project-summary.json"
    summary.write_text("{}")
    _reject(bundle, "size mismatch for project-summary.json")
    _update_record(bundle, summary.name)
    _reject(bundle, "project-summary.json disagrees")


def test_verify_validates_the_hashed_project(bundle: Path) -> None:
    path = bundle / evidence.NORMALIZED
    project = json.loads(path.read_bytes())
    project["units"] = "inches"
    path.write_text(json.dumps(project))
    _update_record(bundle, path.name)
    _reject(bundle, "ProjectSpec schema validation failed")


def test_verify_requires_normalized_schema_id(bundle: Path) -> None:
    path = bundle / evidence.NORMALIZED
    project = json.loads(path.read_bytes())
    project["$schema"] = "local.json"
    cli._write_json(path, project)
    _update_record(bundle, path.name)
    _reject(bundle, "not in canonical form")


@pytest.mark.parametrize(
    ("field", "value", "reason"),
    [
        ("format_version", True, "unsupported format_version"),
        ("schema_version", 2, "unsupported schema_version"),
        ("project_id", "another_room", "project_id disagrees"),
        ("generator", {"name": "coordproof"}, "invalid evidence metadata"),
        ("profile", "full", "invalid evidence metadata"),
        ("artifacts", [], "exactly five artifacts"),
        ("unexpected", {}, "invalid fields"),
    ],
)
def test_verify_checks_manifest_contract(
    bundle: Path, field: str, value: object, reason: str
) -> None:
    path = bundle / evidence.MANIFEST_FILENAME
    manifest = json.loads(path.read_bytes())
    manifest[field] = value
    path.write_text(json.dumps(manifest))
    _reject(bundle, reason)


@pytest.mark.parametrize(
    ("field", "value", "reason"),
    [
        ("path", "../outside", "unexpected or duplicate"),
        ("path", "project.ifc", "unexpected or duplicate"),
        ("path", [], "unexpected or duplicate"),
        ("size_bytes", True, "invalid size_bytes"),
        ("sha256", "invalid", "invalid SHA-256"),
        ("extra", "field", "invalid manifest artifact fields"),
    ],
)
def test_verify_rejects_invalid_records(
    bundle: Path, field: str, value: object, reason: str
) -> None:
    path = bundle / evidence.MANIFEST_FILENAME
    manifest = json.loads(path.read_bytes())
    manifest["artifacts"][0][field] = value
    path.write_text(json.dumps(manifest))
    _reject(bundle, reason)


def test_verify_rejects_duplicate_keys_and_oversized_manifest(bundle: Path) -> None:
    path = bundle / evidence.MANIFEST_FILENAME
    path.write_bytes(b'{"profile":"full",' + path.read_bytes()[1:])
    _reject(bundle, "duplicate key")
    path.write_bytes(b" " * (evidence.MAX_MANIFEST_BYTES + 1))
    _reject(bundle, "exceeds")


def test_verify_requires_exact_file_set_and_never_creates_directories(bundle: Path) -> None:
    missing = bundle.parent / "missing"
    _reject(missing, "does not exist")
    assert not missing.exists()
    (bundle / "stale.csv").touch()
    _reject(bundle, "unexpected evidence entries")
    (bundle / "project.ifc").unlink()
    _reject(bundle, "missing evidence files")


def test_verify_rejects_linked_directory_and_nonregular_artifacts(bundle: Path) -> None:
    link = bundle.parent / "link"
    link.symlink_to(bundle, target_is_directory=True)
    _reject(link, "linked path")
    path = bundle / "project.ifc"
    outside = path.rename(bundle.parent / "outside.ifc")
    path.symlink_to(outside)
    _reject(bundle, "regular evidence file")
    path.unlink()
    os.mkfifo(path)
    _reject(bundle, "regular evidence file")


def test_verify_checks_ifc_identity_at_open(bundle: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    original = evidence._open_member
    path = bundle / "project.ifc"
    # Same content and size, different inode. Only the open-time identity
    # check names the file, so the final inventory check cannot mask a regression.
    replacement = shutil.copyfile(path, bundle.parent / "swap")

    def replace_ifc_before_open(directory, name, expected):
        if name == path.name:
            replacement.replace(path)
        return original(directory, name, expected)

    monkeypatch.setattr(evidence, "_open_member", replace_ifc_before_open)
    _reject(bundle, "changed during verification: project.ifc")


def test_verify_rechecks_inventory_after_mid_read_swap(
    bundle: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    original = evidence._open_member
    path = bundle / "project.ifc"
    replacement = bundle.parent / "swap"
    replacement.write_bytes(b"unrelated replacement")

    def swap_during_read(directory, name, expected):
        handle = original(directory, name, expected)
        if name == path.name:
            read = handle.read

            def read_chunk(size):
                if handle.tell() == 0:
                    first = read(16)
                    replacement.replace(path)
                    return first
                return read(size)

            monkeypatch.setattr(handle, "read", read_chunk)
        return handle

    # The open descriptor still yields the original bytes and passes the hash
    # check. The final inventory must detect that the directory entry changed.
    monkeypatch.setattr(evidence, "_open_member", swap_during_read)
    _reject(bundle, "evidence changed during verification\n")
    assert path.read_bytes() == b"unrelated replacement"
