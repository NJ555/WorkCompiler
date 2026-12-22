"""Security controls: redaction, TOCTOU path checks, grant authorization, default-off flags."""

from __future__ import annotations

import os
import re
import stat
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from .models import GrantRecord

# PRD v3.1 Section 7.5: MCP and external AI are strictly disabled by default.
ENABLE_MCP_SERVER: bool = False
ENABLE_EXTERNAL_AI: bool = False

REDACTED_PLACEHOLDER = "[REDACTED]"

_SENSITIVE_KEY_PATTERN = re.compile(
    r"(password|passwd|pwd|secret|token|api[_-]?key|authorization|cookie|session[_-]?id|otp|mfa|pin|cvv|card[_-]?number|ssn|pan)",
    re.IGNORECASE,
)

_SENSITIVE_VALUE_PATTERNS = (
    re.compile(r"Bearer\s+[A-Za-z0-9\-._~+/]+=*", re.IGNORECASE),
)

# Windows FILE_ATTRIBUTE_REPARSE_POINT
_FILE_ATTRIBUTE_REPARSE_POINT = 0x0400


class SecurityError(PermissionError):
    """Raised when a security policy or path validation check fails."""


class GrantAuthorizationError(SecurityError):
    """Raised when a grant is missing, expired, revoked, or out of scope."""


def _is_reparse_or_symlink(path: Path) -> bool:
    """Return True if path is a symlink or Windows junction/reparse point."""
    try:
        st = os.lstat(path)
    except OSError:
        return False
    if stat.S_ISLNK(st.st_mode):
        return True
    file_attrs = getattr(st, "st_file_attributes", 0)
    if file_attrs & _FILE_ATTRIBUTE_REPARSE_POINT:
        return True
    # Python 3.12+ exposes os.path.isjunction
    isjunction = getattr(os.path, "isjunction", None)
    if isjunction is not None and isjunction(path):
        return True
    return False


def redact_value(key: str, value: Any) -> tuple[Any, bool]:
    """Redact sensitive values based on field name or value pattern."""
    if _SENSITIVE_KEY_PATTERN.search(key):
        return REDACTED_PLACEHOLDER, True
    if isinstance(value, str):
        for pat in _SENSITIVE_VALUE_PATTERNS:
            if pat.search(value):
                return pat.sub(REDACTED_PLACEHOLDER, value), True
    return value, False


def redact_mapping(data: Mapping[str, Any]) -> tuple[dict[str, Any], bool]:
    """Recursively redact sensitive keys/values in a dictionary."""
    redacted: dict[str, Any] = {}
    any_redacted = False
    for key, val in data.items():
        if isinstance(val, Mapping):
            nested, nested_flag = redact_mapping(val)
            redacted[key] = nested
            any_redacted = any_redacted or nested_flag
        elif isinstance(val, list):
            new_list: list[Any] = []
            for item in val:
                if isinstance(item, Mapping):
                    nested, nested_flag = redact_mapping(item)
                    new_list.append(nested)
                    any_redacted = any_redacted or nested_flag
                else:
                    r_item, flag = redact_value(key, item)
                    new_list.append(r_item)
                    any_redacted = any_redacted or flag
            redacted[key] = new_list
        else:
            r_val, flag = redact_value(key, val)
            redacted[key] = r_val
            any_redacted = any_redacted or flag
    return redacted, any_redacted


def redact_event_payload(
    payload: Mapping[str, Any],
    *,
    field_hint: str | None = None,
) -> dict[str, Any]:
    """Redact sensitive fields inside a RecordingEvent payload at capture/log time."""
    cleaned, was_redacted = redact_mapping(payload)
    if field_hint and _SENSITIVE_KEY_PATTERN.search(field_hint):
        if "value" in cleaned:
            cleaned["value"] = REDACTED_PLACEHOLDER
        was_redacted = True
    if cleaned.get("input_type", "").lower() == "password":
        if "value" in cleaned:
            cleaned["value"] = REDACTED_PLACEHOLDER
        was_redacted = True
    if was_redacted:
        cleaned["is_redacted"] = True
    else:
        cleaned.setdefault("is_redacted", False)
    return cleaned


def validate_safe_destination(
    target_path: str | os.PathLike[str],
    allowed_roots: Sequence[str | os.PathLike[str]],
) -> Path:
    """TOCTOU-hardened validation for publication target paths.

    Checks:
    1. Rejects empty paths, null bytes, and parent-directory traversal segments ('..').
    2. Checks every existing path component from filesystem root to target for symlinks,
       Windows junctions, or reparse points.
    3. Ensures the canonical parent directory exists and resides strictly inside one of
       the canonicalized `allowed_roots`.
    4. Rejects targets that themselves are symlinks or junctions.
    """
    raw = str(target_path)
    if not raw or "\x00" in raw:
        raise SecurityError("Destination path is empty or contains null bytes.")

    candidate = Path(raw)
    if ".." in candidate.parts:
        raise SecurityError(f"Path traversal segment '..' rejected in destination: {raw}")

    if not allowed_roots:
        raise SecurityError("No allowed write root directories configured.")

    parent = candidate.parent
    # Walk from anchor down through every component of the parent path to catch symlinks/junctions
    abs_parent = Path(os.path.abspath(parent))
    current = Path(abs_parent.anchor) if abs_parent.anchor else Path(".")
    for part in abs_parent.parts[1:] if abs_parent.anchor else abs_parent.parts:
        current = current / part
        if current.exists() or os.path.lexists(current):
            if _is_reparse_or_symlink(current):
                raise SecurityError(
                    f"Symlink/junction/reparse point blocked in destination path: {current}"
                )

    try:
        canonical_parent = Path(os.path.realpath(str(abs_parent), strict=True))
    except OSError as exc:
        raise SecurityError(
            f"Destination parent directory does not exist or cannot be resolved: {abs_parent}"
        ) from exc

    if _is_reparse_or_symlink(canonical_parent):
        raise SecurityError(f"Canonical destination parent is a reparse point: {canonical_parent}")

    canonical_target = canonical_parent / candidate.name
    if os.path.lexists(canonical_target) and _is_reparse_or_symlink(canonical_target):
        raise SecurityError(f"Destination target is a symlink or junction: {canonical_target}")

    # Verify containment inside at least one approved root (checking root itself is not a symlink)
    for root in allowed_roots:
        root_path = Path(os.path.abspath(str(root)))
        if _is_reparse_or_symlink(root_path):
            continue
        try:
            canonical_root = Path(os.path.realpath(str(root_path), strict=True))
        except OSError:
            continue
        try:
            canonical_target.relative_to(canonical_root)
            return canonical_target
        except ValueError:
            continue

    raise SecurityError(
        f"Destination '{canonical_target}' is outside all approved write roots."
    )


def authorize_grant(
    grant: GrantRecord | None,
    *,
    owner_id: str,
    workflow_id: str,
    revision: int,
    required_scope: str | None = None,
    now: datetime | None = None,
) -> GrantRecord:
    """Validate grant owner, workflow, revision, scope, expiry, and revocation."""
    if grant is None:
        raise GrantAuthorizationError("Missing authorization grant.")

    check_time = now or datetime.now(UTC)
    expires = grant.expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=UTC)
    if check_time.tzinfo is None:
        check_time = check_time.replace(tzinfo=UTC)

    if grant.revoked:
        raise GrantAuthorizationError(f"Grant '{grant.grant_id}' has been revoked.")
    if grant.owner_id != owner_id:
        raise GrantAuthorizationError(
            f"Grant owner mismatch: expected '{owner_id}', got '{grant.owner_id}'."
        )
    if grant.workflow_id != workflow_id:
        raise GrantAuthorizationError(
            f"Grant workflow mismatch: expected '{workflow_id}', got '{grant.workflow_id}'."
        )
    if grant.revision != revision:
        raise GrantAuthorizationError(
            f"Grant revision mismatch: expected v{revision}, got v{grant.revision}."
        )
    if expires <= check_time:
        raise GrantAuthorizationError(f"Grant '{grant.grant_id}' has expired at {expires.isoformat()}.")
    if required_scope and required_scope not in grant.scopes:
        raise GrantAuthorizationError(
            f"Grant '{grant.grant_id}' lacks required scope '{required_scope}'."
        )

    return grant
