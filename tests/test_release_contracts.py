from __future__ import annotations

import json
import tarfile
import tomllib
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

import coordproof
from coordproof import _source_tree_version
from release.package import archive

ROOT = Path(__file__).resolve().parents[1]


def test_version_is_consistent_across_published_interfaces() -> None:
    version = (ROOT / "VERSION").read_text().strip()
    citation = (ROOT / "CITATION.cff").read_text().splitlines()
    cargo = tomllib.loads((ROOT / "verifier/Cargo.toml").read_text())
    lock = tomllib.loads((ROOT / "verifier/Cargo.lock").read_text())
    locked = [item["version"] for item in lock["package"] if item["name"] == "coordproof-verify"]
    assert coordproof.__version__ == cargo["package"]["version"] == version
    assert locked == [version]
    assert f"version: {version}" in citation
    assert f"## [{version}] - " in (ROOT / "CHANGELOG.md").read_text()
    assert f"/releases/tag/v{version}" in (ROOT / "docs/release.md").read_text()


def test_release_archive_is_stable_and_keeps_execute_permissions(tmp_path: Path) -> None:
    first, second = tmp_path / "a.tar.gz", tmp_path / "b.tar.gz"
    files = {"package/verify": b"binary", "package/LICENSE": b"terms"}
    archive(first, files, "package/verify")
    archive(second, dict(reversed(files.items())), "package/verify")
    assert first.read_bytes() == second.read_bytes()
    with tarfile.open(first) as tar:
        assert tar.getnames() == sorted(files)
        for member in tar:
            assert member.mtime == 0
            assert member.mode == (0o755 if member.name == "package/verify" else 0o644)
            assert tar.extractfile(member).read() == files[member.name]
    with pytest.raises(FileExistsError):
        archive(first, files)


@pytest.mark.parametrize("name", ["/absolute", "../outside", "prefix/../../file"])
def test_release_archive_rejects_unsafe_paths(tmp_path: Path, name: str) -> None:
    with pytest.raises(ValueError, match="Unexpected release member"):
        archive(tmp_path / "example.tar.gz", {name: b"example"})


def test_observed_formats_schema_rejects_duplicates() -> None:
    schema = json.loads(
        (ROOT / "manifest" / "parameter_schema.json").read_text(encoding="utf-8")
    )
    validator = Draft202012Validator(schema)

    errors = list(validator.iter_errors({"observed_formats": ["step", "step"]}))

    assert any(error.validator == "uniqueItems" for error in errors)


def test_source_version_discovery_does_not_require_a_fixed_package_depth(
    tmp_path: Path,
) -> None:
    source_root = tmp_path / "source-root"
    package_file = source_root / "unusual" / "nested" / "coordproof" / "__init__.py"
    package_file.parent.mkdir(parents=True)
    package_file.touch()
    (source_root / "pyproject.toml").write_text(
        '[project]\nname = "coordproof-openbim-mep"\n',
        encoding="utf-8",
    )
    (source_root / "VERSION").write_text("9.8.7\n", encoding="utf-8")

    assert _source_tree_version(package_file) == "9.8.7"


def test_checkout_version_wins_over_stale_package_metadata(monkeypatch) -> None:
    monkeypatch.setattr(coordproof, "version", lambda _package: "0.0.1")
    assert coordproof._distribution_version() == (ROOT / "VERSION").read_text().strip()
