from __future__ import annotations

import json
import posixpath
import re
import tarfile
import tomllib
import zipfile
from pathlib import Path, PurePosixPath

import pytest
from jsonschema import Draft202012Validator

import coordproof
from coordproof import _source_tree_version
from release import package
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


def test_browser_archive_is_stable_and_contains_everything_the_app_loads(tmp_path: Path) -> None:
    version = (ROOT / "VERSION").read_text().strip()
    prefix = f"coordproof-{version}-browser"
    built = []
    for name in ("first", "second"):
        directory = tmp_path / name
        directory.mkdir()
        package.pack_browser(directory)
        built.append(directory / f"{prefix}.zip")
    assert built[0].read_bytes() == built[1].read_bytes()
    with zipfile.ZipFile(built[0]) as bundle:
        names = set(bundle.namelist())
        app = f"{prefix}/website/app"
        for page in ("index.html", "app/index.html", "app/bcf.html"):
            address = PurePosixPath(prefix, "website", page)
            text = bundle.read(str(address)).decode()
            assert "@VERSION@" not in text
            local = [
                link
                for link in re.findall(r'(?:href|src)="([^"#?]+)', text)
                if not link.startswith("http")
            ]
            assert local
            for link in local:
                target = posixpath.normpath(address.parent / link)
                # A folder link needs a page, or the server lists its files.
                assert (f"{target}/index.html" if link.endswith("/") else target) in names, link
        for module in (name for name in names if name.endswith(".js") and "/vendor/" not in name):
            for target in re.findall(r"from '\./([^']+)'", bundle.read(module).decode()):
                assert f"{app}/{target}" in names, (module, target)
        readme = bundle.read(f"{prefix}/README.md").decode()
        assert f"/blob/v{version}/web/README.md" in readme
        assert "@VERSION@" not in readme
        for notice in package.NOTICES:
            assert bundle.read(f"{prefix}/{notice}") == (ROOT / notice).read_bytes()
    with pytest.raises(FileExistsError):
        package.pack_browser(tmp_path / "first")


def test_browser_archive_rejects_an_asset_the_package_leaves_out(monkeypatch) -> None:
    kept = tuple(name for name in package.APP_ASSETS if name != "room.png")
    monkeypatch.setattr(package, "APP_ASSETS", kept)
    with pytest.raises(ValueError, match="room.png"):
        package.browser_files()


def test_observed_formats_schema_rejects_duplicates() -> None:
    schema = json.loads((ROOT / "manifest" / "parameter_schema.json").read_text(encoding="utf-8"))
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
