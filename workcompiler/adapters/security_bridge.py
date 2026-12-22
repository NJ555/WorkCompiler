"""Thin bridge so `windows_desktop.py` reuses the TOCTOU-hardened validator in `security.py`."""

from __future__ import annotations

import os
from collections.abc import Sequence
from pathlib import Path

from ..security import validate_safe_destination


def validate_selected_output_folder(
    selected_folder: str | os.PathLike[str],
    allowed_roots: Sequence[str | os.PathLike[str]],
) -> Path:
    """Validate a user-selected directory via `validate_safe_destination`."""
    probe = Path(selected_folder) / ".workcompiler_probe"
    validated = validate_safe_destination(probe, allowed_roots)
    return validated.parent
