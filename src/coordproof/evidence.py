"""Read the fixed v1 evidence layout without trusting paths from a manifest."""

from __future__ import annotations

import hashlib
import json
import os
import re
import stat
from contextlib import nullcontext
from pathlib import Path
from typing import Any, BinaryIO

NORMALIZED = "project.normalized.json"
EVIDENCE_FILENAMES = (
    NORMALIZED,
    "project-summary.json",
    "project.ifc",
    "ifc-entity-summary.md",
    "openbim-semantic-inventory.csv",
)
MANIFEST_FILENAME = "build-manifest.json"
EVIDENCE_PACKAGE_FILENAMES = frozenset((*EVIDENCE_FILENAMES, MANIFEST_FILENAME))
MAX_MANIFEST_BYTES = 64 * 1024


def _unique_keys(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate key {key!r}")
        result[key] = value
    return result


def _parse_manifest(raw: bytes) -> tuple[str, dict[str, dict[str, Any]]]:
    try:
        manifest = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_keys)
    except (ValueError, RecursionError) as exc:
        raise ValueError(f"invalid {MANIFEST_FILENAME}: {exc}") from exc

    keys = {"format_version", "profile", "generator", "project_id", "schema_version", "artifacts"}
    if not isinstance(manifest, dict) or set(manifest) != keys:
        raise ValueError(f"invalid fields in {MANIFEST_FILENAME}")
    for field in ("format_version", "schema_version"):
        if type(manifest[field]) is not int or manifest[field] != 1:
            raise ValueError(f"unsupported {field} in {MANIFEST_FILENAME}")
    generator = manifest["generator"]
    if (
        manifest["profile"] != "evidence"
        or not isinstance(generator, dict)
        or set(generator) != {"name", "version"}
        or generator["name"] != "coordproof"
        or not isinstance(generator["version"], str)
        or not generator["version"].strip()
        or not isinstance(manifest["project_id"], str)
    ):
        raise ValueError(f"invalid evidence metadata in {MANIFEST_FILENAME}")

    records = manifest["artifacts"]
    if not isinstance(records, list) or len(records) != len(EVIDENCE_FILENAMES):
        raise ValueError("manifest must list exactly five artifacts")
    by_name = {}
    for record in records:
        if not isinstance(record, dict) or set(record) != {"path", "size_bytes", "sha256"}:
            raise ValueError("invalid manifest artifact fields")
        name = record["path"]
        if name not in EVIDENCE_FILENAMES or name in by_name:
            raise ValueError(f"unexpected or duplicate manifest artifact: {name!r}")
        if type(record["size_bytes"]) is not int or record["size_bytes"] <= 0:
            raise ValueError(f"invalid size_bytes for {name}")
        digest = record["sha256"]
        if not isinstance(digest, str) or not re.fullmatch("[0-9a-f]{64}", digest):
            raise ValueError(f"invalid SHA-256 for {name}")
        by_name[name] = record
    return manifest["project_id"], by_name


def _inventory(directory: int) -> dict[str, tuple[int, ...]]:
    entries = set(os.listdir(directory))
    if missing := EVIDENCE_PACKAGE_FILENAMES - entries:
        raise ValueError(f"missing evidence files: {', '.join(sorted(missing))}")
    if extra := entries - EVIDENCE_PACKAGE_FILENAMES:
        raise ValueError(f"unexpected evidence entries: {', '.join(sorted(extra))}")
    result = {}
    for name in sorted(entries):
        info = os.stat(name, dir_fd=directory, follow_symlinks=False)
        if not stat.S_ISREG(info.st_mode):
            raise ValueError(f"expected a regular evidence file: {name}")
        result[name] = _identity(info)
    return result


def _identity(info: os.stat_result) -> tuple[int, ...]:
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def _open_member(directory: int, name: str, expected: tuple[int, ...]) -> BinaryIO:
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or _identity(info) != expected:
            raise ValueError(f"evidence changed during verification: {name}")
        return os.fdopen(fd, "rb")
    except BaseException:
        os.close(fd)
        raise


def check_artifacts(directory: int, stage: Path) -> tuple[str, dict[str, str]]:
    """Stream each artifact once, retaining only the checked contract for regeneration."""

    before = _inventory(directory)
    with _open_member(directory, MANIFEST_FILENAME, before[MANIFEST_FILENAME]) as handle:
        raw = handle.read(MAX_MANIFEST_BYTES + 1)
    if len(raw) > MAX_MANIFEST_BYTES:
        raise ValueError(f"{MANIFEST_FILENAME} exceeds {MAX_MANIFEST_BYTES} bytes")
    project_id, records = _parse_manifest(raw)
    digests = {}
    for name in EVIDENCE_FILENAMES:
        digest = hashlib.sha256()
        size = 0
        copy = (stage / name).open("xb") if name == NORMALIZED else nullcontext()
        with copy as target, _open_member(directory, name, before[name]) as source:
            for chunk in iter(lambda: source.read(1024 * 1024), b""):
                size += len(chunk)
                digest.update(chunk)
                if target is not None:
                    target.write(chunk)
        if size != records[name]["size_bytes"]:
            raise ValueError(f"size mismatch for {name}")
        if digest.hexdigest() != records[name]["sha256"]:
            raise ValueError(f"SHA-256 mismatch for {name}")
        digests[name] = digest.hexdigest()
    if _inventory(directory) != before:
        raise ValueError("evidence changed during verification")
    return project_id, digests
