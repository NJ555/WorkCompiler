"""Atomic no-overwrite publisher with fencing and crash reconciliation (PRD v3.1 Section 7.2-7.3)."""

from __future__ import annotations

import errno
import hashlib
import os
import uuid
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .models import CommitJournalEntry, RunState
from .security import validate_safe_destination

_UNSUPPORTED_LINK_ERRNOS: frozenset[int] = frozenset(
    {
        errno.ENOTSUP,
        errno.EOPNOTSUPP,
        errno.ENOSYS,
    }
)


class PublicationError(RuntimeError):
    """Raised when atomic publication fails."""


class UnsupportedFilesystemError(PublicationError):
    """Raised when the destination filesystem lacks atomic hard-link/exclusive-create guarantees."""


@dataclass(frozen=True)
class PublicationResult:
    """Result metadata from a successful atomic no-overwrite publication."""

    target_path: Path
    sha256: str
    size_bytes: int
    published_dev: int
    published_ino: int
    cross_volume: bool


@dataclass(frozen=True)
class ReconciliationResult:
    """Outcome of recovering an interrupted COMMITTING publication."""

    run_state: RunState
    verified: bool
    reason: str
    target_dev: int | None = None
    target_ino: int | None = None
    target_sha256: str | None = None


def compute_file_sha256(path: Path) -> tuple[str, int]:
    """Compute SHA-256 hex digest and byte length by reading the file from disk."""
    h = hashlib.sha256()
    total = 0
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
            total += len(chunk)
    return h.hexdigest(), total


def _create_cross_volume_temp(
    staging_path: Path,
    dest_dir: Path,
    expected_sha256: str,
    expected_size: int,
) -> tuple[Path, int, int]:
    """Copy staged file into a destination-directory temp file via `O_EXCL` + `fsync` + re-read check."""
    temp_name = f".workc_tmp_{uuid.uuid4().hex}"
    temp_path = dest_dir / temp_name
    flags = os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, "O_BINARY", 0)

    try:
        fd = os.open(str(temp_path), flags, 0o600)
    except OSError as exc:
        if exc.errno in _UNSUPPORTED_LINK_ERRNOS:
            raise UnsupportedFilesystemError(
                f"Destination filesystem does not support O_EXCL atomic creation: {dest_dir}"
            ) from exc
        raise PublicationError(f"Failed to create destination temp file: {exc}") from exc

    try:
        with os.fdopen(fd, "wb") as dst, staging_path.open("rb") as src:
            for chunk in iter(lambda: src.read(65536), b""):
                dst.write(chunk)
            dst.flush()
            os.fsync(dst.fileno())
    except BaseException:
        try:
            temp_path.unlink(missing_ok=True)
        except OSError:
            pass
        raise

    # Re-read the written temp file to verify exact byte count and SHA-256 before linking
    actual_sha, actual_size = compute_file_sha256(temp_path)
    if actual_size != expected_size or actual_sha != expected_sha256:
        try:
            temp_path.unlink(missing_ok=True)
        except OSError:
            pass
        raise PublicationError(
            "Cross-volume staged temp file failed integrity re-read verification."
        )

    st = os.stat(temp_path)
    return temp_path, int(st.st_dev), int(st.st_ino)


def _hard_link_no_overwrite(src: Path, dst: Path) -> None:
    """Atomically link `src` to `dst` via `os.link`; never uses `os.replace`."""
    try:
        os.link(str(src), str(dst))
    except FileExistsError:
        raise PublicationError(f"Destination already exists; refusing to overwrite: {dst}")
    except OSError as exc:
        if exc.errno in _UNSUPPORTED_LINK_ERRNOS:
            raise UnsupportedFilesystemError(
                f"Filesystem does not support atomic os.link() (errno={exc.errno}): {dst}"
            ) from exc
        raise PublicationError(f"Atomic os.link() failed for {dst}: {exc}") from exc


def publish_atomic_no_overwrite(
    staging_path: str | Path,
    target_path: str | Path,
    *,
    allowed_roots: Sequence[str | os.PathLike[str]],
    fence_token: int,
    fence_check: Callable[[int], None] | None = None,
    expected_sha256: str | None = None,
    force_cross_volume: bool = False,
    on_prepared: Callable[[str, int, int, int], Any] | None = None,
    on_linked: Callable[[int, int], Any] | None = None,
    unlink_staging: bool = False,
) -> PublicationResult:
    """Publish `staging_path` to `target_path` atomically without ever overwriting.

    Guarantees:
    - TOCTOU-hardened destination path validation (`validate_safe_destination`).
    - Same-volume direct `os.link`; cross-volume `O_EXCL` temp file + `fsync` + re-read SHA-256 + `os.link`.
    - Monotonic `fence_check(fence_token)` executed immediately before `os.link`.
    - Never calls `os.replace()`.
    - Unsupported filesystems (`ENOTSUP` / `EOPNOTSUPP` / `ENOSYS`) raise `UnsupportedFilesystemError`.
    """
    src = Path(staging_path)
    if not src.is_file():
        raise PublicationError(f"Staging file does not exist: {src}")

    safe_dst = validate_safe_destination(target_path, allowed_roots)
    if os.path.lexists(safe_dst):
        raise PublicationError(f"Destination already exists; refusing to overwrite: {safe_dst}")

    actual_sha, actual_size = compute_file_sha256(src)
    if expected_sha256 is not None and actual_sha != expected_sha256:
        raise PublicationError(
            f"Staging file SHA-256 mismatch: expected {expected_sha256}, got {actual_sha}."
        )

    src_stat = os.stat(src)
    dst_parent_stat = os.stat(safe_dst.parent)
    cross_volume = force_cross_volume or (src_stat.st_dev != dst_parent_stat.st_dev)

    temp_to_cleanup: Path | None = None
    link_source: Path = src
    link_dev = int(src_stat.st_dev)
    link_ino = int(src_stat.st_ino)

    try:
        if cross_volume:
            temp_path, link_dev, link_ino = _create_cross_volume_temp(
                src, safe_dst.parent, actual_sha, actual_size
            )
            link_source = temp_path
            temp_to_cleanup = temp_path

        if on_prepared is not None:
            on_prepared(actual_sha, actual_size, link_dev, link_ino)

        # Final monotonic fence check immediately before atomic link
        if fence_check is not None:
            fence_check(fence_token)

        _hard_link_no_overwrite(link_source, safe_dst)

        pub_stat = os.stat(safe_dst)
        pub_dev = int(pub_stat.st_dev)
        pub_ino = int(pub_stat.st_ino)

        if on_linked is not None:
            on_linked(pub_dev, pub_ino)

        if temp_to_cleanup is not None:
            temp_to_cleanup.unlink(missing_ok=True)
            temp_to_cleanup = None

        if unlink_staging:
            src.unlink(missing_ok=True)

        return PublicationResult(
            target_path=safe_dst,
            sha256=actual_sha,
            size_bytes=actual_size,
            published_dev=pub_dev,
            published_ino=pub_ino,
            cross_volume=cross_volume,
        )
    except BaseException:
        if temp_to_cleanup is not None:
            try:
                temp_to_cleanup.unlink(missing_ok=True)
            except OSError:
                pass
        raise


def reconcile_crashed_publication(entry: CommitJournalEntry) -> ReconciliationResult:
    """Ownership-verified crash recovery for an interrupted publication.

    Marks `RunState.SUCCEEDED` ONLY when BOTH file identity (`st_dev`, `st_ino`) AND
    SHA-256 match the committed/prepared journal entry. Identical bytes planted at the
    destination by another process (different inode/device) MUST result in
    `RunState.FAILED_NEEDS_RECONCILIATION`.
    """
    dst = Path(entry.target_path)
    if not dst.is_file():
        return ReconciliationResult(
            run_state=RunState.FAILED_NEEDS_RECONCILIATION,
            verified=False,
            reason="Target file does not exist at journaled destination path.",
        )

    dst_stat = os.stat(dst)
    actual_dev = int(dst_stat.st_dev)
    actual_ino = int(dst_stat.st_ino)
    actual_sha, actual_size = compute_file_sha256(dst)

    if actual_sha != entry.expected_sha256 or actual_size != entry.expected_size_bytes:
        return ReconciliationResult(
            run_state=RunState.FAILED_NEEDS_RECONCILIATION,
            verified=False,
            reason="Target file SHA-256 or size does not match commit journal.",
            target_dev=actual_dev,
            target_ino=actual_ino,
            target_sha256=actual_sha,
        )

    expected_dev = entry.published_dev if entry.published_dev is not None else entry.staging_dev
    expected_ino = entry.published_ino if entry.published_ino is not None else entry.staging_ino

    if expected_dev is None or expected_ino is None:
        return ReconciliationResult(
            run_state=RunState.FAILED_NEEDS_RECONCILIATION,
            verified=False,
            reason="Commit journal is missing file identity (st_dev, st_ino).",
            target_dev=actual_dev,
            target_ino=actual_ino,
            target_sha256=actual_sha,
        )

    if actual_dev != expected_dev or actual_ino != expected_ino:
        return ReconciliationResult(
            run_state=RunState.FAILED_NEEDS_RECONCILIATION,
            verified=False,
            reason=(
                f"Target file identity mismatch: expected ({expected_dev}, {expected_ino}), "
                f"found ({actual_dev}, {actual_ino}). Possible unrelated file with identical bytes."
            ),
            target_dev=actual_dev,
            target_ino=actual_ino,
            target_sha256=actual_sha,
        )

    return ReconciliationResult(
        run_state=RunState.SUCCEEDED,
        verified=True,
        reason="Target file identity (st_dev, st_ino) and SHA-256 match commit journal.",
        target_dev=actual_dev,
        target_ino=actual_ino,
        target_sha256=actual_sha,
    )
