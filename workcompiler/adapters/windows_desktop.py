"""Windows Desktop helpers: Job Object lifecycle, Excel COM capability check, folder validation."""

from __future__ import annotations

import os
import sys
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

from .security_bridge import validate_selected_output_folder


@dataclass(frozen=True)
class ExcelComCapability:
    """Result of probing whether attended Tier-B Excel COM is available."""

    available: bool
    reason: str
    platform: str


class JobObjectHandle:
    """Windows Job Object configured with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`.

    Ensures any child worker/browser processes assigned to the job terminate cleanly
    when the parent handle closes. Acts as a safe no-op guard on Linux/Docker.
    """

    def __init__(self, name: str | None = None) -> None:
        self.name = name
        self._is_windows = sys.platform == "win32"
        self._handle: int | None = None
        self.closed = False

        if self._is_windows:
            import ctypes
            from ctypes import wintypes

            kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
            kernel32.CreateJobObjectW.restype = wintypes.HANDLE
            handle = kernel32.CreateJobObjectW(None, name)
            if not handle:
                raise OSError("CreateJobObjectW failed.")

            # Configure JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE (0x2000)
            class _BasicLimitInfo(ctypes.Structure):
                _fields_ = [
                    ("PerProcessUserTimeLimit", ctypes.c_int64),
                    ("PerJobUserTimeLimit", ctypes.c_int64),
                    ("LimitFlags", wintypes.DWORD),
                    ("MinimumWorkingSetSize", ctypes.c_size_t),
                    ("MaximumWorkingSetSize", ctypes.c_size_t),
                    ("ActiveProcessLimit", wintypes.DWORD),
                    ("Affinity", ctypes.c_size_t),
                    ("PriorityClass", wintypes.DWORD),
                    ("SchedulingClass", wintypes.DWORD),
                ]

            class _IoCounters(ctypes.Structure):
                _fields_ = [
                    ("ReadOperationCount", ctypes.c_uint64),
                    ("WriteOperationCount", ctypes.c_uint64),
                    ("OtherOperationCount", ctypes.c_uint64),
                    ("ReadTransferCount", ctypes.c_uint64),
                    ("WriteTransferCount", ctypes.c_uint64),
                    ("OtherTransferCount", ctypes.c_uint64),
                ]

            class _ExtendedLimitInfo(ctypes.Structure):
                _fields_ = [
                    ("BasicLimitInformation", _BasicLimitInfo),
                    ("IoInfo", _IoCounters),
                    ("ProcessMemoryLimit", ctypes.c_size_t),
                    ("JobMemoryLimit", ctypes.c_size_t),
                    ("PeakProcessMemoryUsed", ctypes.c_size_t),
                    ("PeakJobMemoryUsed", ctypes.c_size_t),
                ]

            info = _ExtendedLimitInfo()
            info.BasicLimitInformation.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            job_object_extended_limit_info = 9
            ok = kernel32.SetInformationJobObject(
                handle,
                job_object_extended_limit_info,
                ctypes.byref(info),
                ctypes.sizeof(info),
            )
            if not ok:
                kernel32.CloseHandle(handle)
                raise OSError("SetInformationJobObject failed.")
            self._handle = int(handle)

    @property
    def active(self) -> bool:
        return not self.closed and (self._handle is not None if self._is_windows else True)

    def close(self) -> None:
        if self.closed:
            return
        if self._is_windows and self._handle is not None:
            import ctypes

            ctypes.windll.kernel32.CloseHandle(self._handle)  # type: ignore[attr-defined]
            self._handle = None
        self.closed = True

    def __enter__(self) -> JobObjectHandle:
        return self

    def __exit__(self, *_args: object) -> None:
        self.close()


def check_excel_com_capability() -> ExcelComCapability:
    """Probe whether attended Tier-B `Excel.Application` COM is available on this host."""
    if sys.platform != "win32":
        return ExcelComCapability(
            available=False,
            reason="Excel COM is only supported on interactive Windows desktops.",
            platform=sys.platform,
        )
    try:
        import win32com.client  # type: ignore[import-not-found] # noqa: F401
    except ImportError:
        return ExcelComCapability(
            available=False,
            reason="pywin32 is not installed; Tier-A Office-independent engine remains active.",
            platform=sys.platform,
        )
    return ExcelComCapability(
        available=True,
        reason="Excel COM adapter libraries available (requires attended unlocked session).",
        platform=sys.platform,
    )


def validate_dialog_folder_selection(
    selected_folder: str | os.PathLike[str],
    allowed_roots: Sequence[str | os.PathLike[str]],
) -> Path:
    """Validate a folder chosen via a native Windows folder dialog against allowed roots."""
    return validate_selected_output_folder(selected_folder, allowed_roots)
