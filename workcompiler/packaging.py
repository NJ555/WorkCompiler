"""Portable verified `.wcpkg` packages & semantic WIR diff (PRD v3.1 Section 3.2 & 7.4)."""

from __future__ import annotations

import hashlib
import json
import stat
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any

from .compiler import canonical_wir_json, validate_wir_plan
from .models import WIRPlan

MAX_COMPRESSED_BYTES = 10 * 1024 * 1024  # 10 MiB
MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024  # 50 MiB
MAX_ENTRY_COUNT = 100
MAX_COMPRESSION_RATIO = 10.0
ALLOWED_EXTENSIONS: frozenset[str] = frozenset({".json", ".yaml", ".yml", ".py", ".md"})


class PackageSecurityError(ValueError):
    """Raised when a `.wcpkg` archive fails integrity, traversal, symlink, or zip-bomb checks."""


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _validate_archive_entry_name(name: str) -> None:
    if not name or "\x00" in name:
        raise PackageSecurityError("Archive contains empty or null-byte entry name.")
    if name.startswith(("/", "\\")) or ":" in name.split("/")[0]:
        raise PackageSecurityError(f"Absolute or drive-letter path rejected in .wcpkg: {name!r}")
    normalized = name.replace("\\", "/")
    parts = PurePosixPath(normalized).parts
    if ".." in parts:
        raise PackageSecurityError(f"Path traversal '..' rejected in .wcpkg: {name!r}")
    if not name.endswith("/"):
        ext = PurePosixPath(normalized).suffix.lower()
        if ext and ext not in ALLOWED_EXTENSIONS:
            raise PackageSecurityError(f"Disallowed file extension in .wcpkg: {name!r}")


def export_wcpkg(
    plan: WIRPlan,
    output_path: str | Path,
    *,
    extra_files: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Export a validated `WIRPlan` as a content-addressed, portable `.wcpkg` ZIP archive."""
    validate_wir_plan(plan)
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    wir_bytes = canonical_wir_json(plan).encode("utf-8")
    invariants_bytes = json.dumps(plan.verification_rules, sort_keys=True, indent=2).encode("utf-8")
    grants_template = {
        "workflow_id": plan.workflow_id,
        "revision": plan.revision,
        "required_origins": plan.declarative_permissions.get("origins", []),
        "required_write_paths": plan.declarative_permissions.get("write_paths", []),
        "note": "Fresh local user grants are required after import.",
    }
    grants_bytes = json.dumps(grants_template, sort_keys=True, indent=2).encode("utf-8")

    payload_files: dict[str, bytes] = {
        "workflow.ir.json": wir_bytes,
        "invariants.json": invariants_bytes,
        "grants.template.json": grants_bytes,
    }
    for rel_name, content in (extra_files or {}).items():
        _validate_archive_entry_name(rel_name)
        payload_files[rel_name.replace("\\", "/")] = content.encode("utf-8")

    file_hashes = {name: _sha256_bytes(data) for name, data in sorted(payload_files.items())}
    manifest = {
        "package_schema_version": "1.0.0",
        "workflow_id": plan.workflow_id,
        "slug": plan.slug,
        "revision": plan.revision,
        "wir_schema_version": plan.wir_schema_version,
        "plan_sha256": plan.plan_sha256 or _sha256_bytes(wir_bytes),
        "files": file_hashes,
        "execute_imported_code": False,
    }
    manifest_bytes = json.dumps(manifest, sort_keys=True, indent=2).encode("utf-8")

    with zipfile.ZipFile(out, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("manifest.json", manifest_bytes)
        for name, data in sorted(payload_files.items()):
            zf.writestr(name, data)

    pkg_sha = _sha256_bytes(out.read_bytes())
    return {
        "package_path": str(out),
        "package_sha256": pkg_sha,
        "size_bytes": out.stat().st_size,
        "workflow_id": plan.workflow_id,
        "revision": plan.revision,
        "file_count": len(payload_files) + 1,
    }


def inspect_wcpkg(package_path: str | Path) -> dict[str, Any]:
    """Inertly inspect and validate a `.wcpkg` archive without executing any imported code.

    Returns the parsed `WIRPlan` dictionary tagged with `import_state: "DRAFT"` (requiring
    explicit operator approval and fresh local grants).
    """
    pkg = Path(package_path)
    if not pkg.is_file():
        raise PackageSecurityError(f"Package file does not exist: {pkg}")
    compressed_size = pkg.stat().st_size
    if compressed_size > MAX_COMPRESSED_BYTES:
        raise PackageSecurityError(
            f"Package exceeds max compressed size ({MAX_COMPRESSED_BYTES} bytes)."
        )

    try:
        with zipfile.ZipFile(pkg, mode="r") as zf:
            infos = zf.infolist()
            if len(infos) > MAX_ENTRY_COUNT:
                raise PackageSecurityError(
                    f"Package exceeds max entry count ({MAX_ENTRY_COUNT})."
                )

            total_uncompressed = 0
            for info in infos:
                _validate_archive_entry_name(info.filename)
                # Reject Unix symlink entries encoded in external_attr
                mode = (info.external_attr >> 16) & 0o170000
                if mode == stat.S_IFLNK:
                    raise PackageSecurityError(f"Symlink entry rejected in .wcpkg: {info.filename!r}")
                total_uncompressed += info.file_size
                if total_uncompressed > MAX_UNCOMPRESSED_BYTES:
                    raise PackageSecurityError(
                        f"Package exceeds max uncompressed size ({MAX_UNCOMPRESSED_BYTES} bytes)."
                    )
                if info.compress_size > 0:
                    ratio = info.file_size / float(info.compress_size)
                    if ratio > MAX_COMPRESSION_RATIO and info.file_size > 1024 * 1024:
                        raise PackageSecurityError(
                            f"Zip-bomb compression ratio detected in {info.filename!r}."
                        )

            names = set(zf.namelist())
            if "manifest.json" not in names or "workflow.ir.json" not in names:
                raise PackageSecurityError("Package missing required manifest.json or workflow.ir.json.")

            manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
            expected_files: dict[str, str] = manifest.get("files", {})
            for rel_name, expected_sha in expected_files.items():
                if rel_name not in names:
                    raise PackageSecurityError(f"Manifest references missing file: {rel_name!r}")
                actual_sha = _sha256_bytes(zf.read(rel_name))
                if actual_sha != expected_sha:
                    raise PackageSecurityError(
                        f"SHA-256 mismatch for {rel_name!r}: expected {expected_sha}, got {actual_sha}."
                    )

            raw_wir = zf.read("workflow.ir.json").decode("utf-8")
            plan = WIRPlan.model_validate_json(raw_wir)
            validate_wir_plan(plan)

            python_files = sorted(n for n in names if n.lower().endswith(".py"))
            return {
                "valid": True,
                "import_state": "DRAFT",
                "requires_fresh_grants": True,
                "executed_code": False,
                "untrusted_python_files": python_files,
                "manifest": manifest,
                "plan": plan.model_dump(mode="json"),
            }
    except zipfile.BadZipFile as exc:
        raise PackageSecurityError(f"Corrupt or invalid ZIP archive: {exc}") from exc


def diff_wir_plans(plan_a: WIRPlan, plan_b: WIRPlan) -> dict[str, Any]:
    """Compute a structured semantic diff between two `WIRPlan` revisions."""
    inputs_a = set(plan_a.inputs.keys())
    inputs_b = set(plan_b.inputs.keys())
    changed_inputs = sorted(
        k
        for k in (inputs_a & inputs_b)
        if plan_a.inputs[k].model_dump(mode="json") != plan_b.inputs[k].model_dump(mode="json")
    )

    nodes_a = {n.node_id: n for n in plan_a.nodes}
    nodes_b = {n.node_id: n for n in plan_b.nodes}
    added_nodes = sorted(set(nodes_b) - set(nodes_a))
    removed_nodes = sorted(set(nodes_a) - set(nodes_b))
    modified_nodes = sorted(
        nid
        for nid in (set(nodes_a) & set(nodes_b))
        if nodes_a[nid].model_dump(mode="json") != nodes_b[nid].model_dump(mode="json")
    )

    origins_a = sorted(plan_a.declarative_permissions.get("origins", []))
    origins_b = sorted(plan_b.declarative_permissions.get("origins", []))
    writes_a = sorted(plan_a.declarative_permissions.get("write_paths", []))
    writes_b = sorted(plan_b.declarative_permissions.get("write_paths", []))

    ev_a = plan_a.verification_rules.get("minimum_evidence_level")
    ev_b = plan_b.verification_rules.get("minimum_evidence_level")

    return {
        "workflow_id": plan_b.workflow_id,
        "from_revision": plan_a.revision,
        "to_revision": plan_b.revision,
        "parameters": {
            "added": sorted(inputs_b - inputs_a),
            "removed": sorted(inputs_a - inputs_b),
            "changed": changed_inputs,
        },
        "nodes": {
            "added": added_nodes,
            "removed": removed_nodes,
            "modified": modified_nodes,
        },
        "scope_changes": {
            "origins_added": sorted(set(origins_b) - set(origins_a)),
            "origins_removed": sorted(set(origins_a) - set(origins_b)),
            "write_paths_added": sorted(set(writes_b) - set(writes_a)),
            "write_paths_removed": sorted(set(writes_a) - set(writes_b)),
        },
        "evidence_level_shift": {
            "from": ev_a,
            "to": ev_b,
            "changed": ev_a != ev_b,
        },
        "plan_sha256_changed": plan_a.plan_sha256 != plan_b.plan_sha256,
    }
