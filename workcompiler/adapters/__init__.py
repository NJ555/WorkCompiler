"""Adapters for external automation boundaries (Playwright, etc.)."""

from .browser_playwright import BrowserCaptureResult, run_portal_browser_steps

__all__ = ["BrowserCaptureResult", "run_portal_browser_steps"]
