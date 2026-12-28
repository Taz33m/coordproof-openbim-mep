"""Keep the temporary Pillow security fix consistent across all install paths."""

from __future__ import annotations

import json
import tomllib
from importlib.metadata import distribution
from pathlib import Path

import pytest
from packaging.requirements import Requirement
from packaging.version import Version
from PIL import Image, features

from tools import generate_review_images

ROOT = Path(__file__).resolve().parents[1]
PATCHED_SOURCE = (
    "https://github.com/python-pillow/Pillow/archive/f1d7ae17507a9131ee5f7599dd045a6ef4d40e08.tar.gz"
    "#sha256=df52016021bf423b62e56a09d5feb303d3ff429c320df4b2dbe7dff6bff25e05"
)


def _pillow(requirements: list[str]) -> Requirement:
    matches = [
        Requirement(line)
        for line in requirements
        if line.strip().lower().startswith("pillow")
    ]
    assert len(matches) == 1
    return matches[0]


def test_pillow_source_matches_across_install_paths() -> None:
    project = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]
    extras = project["optional-dependencies"]
    requirements = (ROOT / "requirements.txt").read_text(encoding="utf-8").splitlines()
    for declarations in (requirements, extras["dev"], extras["full"]):
        pillow = _pillow(declarations)
        assert pillow.url == PATCHED_SOURCE
        assert pillow.marker is None

    constraints = (ROOT / "constraints-release.txt").read_text(encoding="utf-8").splitlines()
    assert str(_pillow(constraints).specifier) == "==13.1.0.dev0"


def test_installed_pillow_uses_patched_revision() -> None:
    installed = distribution("Pillow")
    assert Version(installed.version) > Version("13.0.0")
    # Multiple upstream snapshots share one development version. Verify the
    # installer's recorded source as well as the version for this interim pin.
    if installed.version == "13.1.0.dev0":
        url, digest = PATCHED_SOURCE.split("#sha256=")
        origin = json.loads(installed.read_text("direct_url.json") or "{}")
        assert origin.get("url") == url
        # Some installers omit archive hashes in direct_url.json.
        hashes = origin.get("archive_info", {}).get("hashes", {})
        if "sha256" in hashes:
            assert hashes["sha256"] == digest


def test_pillow_preserves_review_pixels(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    assert features.check("freetype2"), "Pillow needs FreeType for the bundled review font"
    monkeypatch.setattr(generate_review_images, "SCREENSHOTS", tmp_path)
    generate_review_images.main()
    expected = sorted((ROOT / "screenshots").glob("*.png"))
    assert len(expected) == 8
    for reference in expected:
        with Image.open(reference) as original, Image.open(tmp_path / reference.name) as result:
            assert result.format == "PNG"
            assert result.size == original.size
            assert result.mode == original.mode
            # Compression and PNG metadata may change between builds.
            assert result.tobytes() == original.tobytes(), reference.name
