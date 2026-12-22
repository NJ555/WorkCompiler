// WorkCompiler MV3 Content Script (active tab only)
// Redacts password/OTP/sensitive fields BEFORE any event leaves the page.

(() => {
  if (window.__workcompilerInstalled) return;
  window.__workcompilerInstalled = true;

  const SENSITIVE_RE = /(password|passwd|pwd|secret|token|otp|mfa|pin|cvv|card|ssn|pan)/i;

  function isSensitive(el) {
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (type === "password") return true;
    const hint = `${el.name || ""} ${el.id || ""} ${el.getAttribute("aria-label") || ""} ${el.getAttribute("autocomplete") || ""}`;
    return SENSITIVE_RE.test(hint);
  }

  function buildLocator(el) {
    const id = el.id ? `#${CSS.escape(el.id)}` : null;
    const label = el.id
      ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent?.trim() || null
      : null;
    return {
      primary_css: id || (el.name ? `[name="${el.name}"]` : el.tagName.toLowerCase()),
      aria_role: el.getAttribute("role") || null,
      aria_name: el.getAttribute("aria-label") || null,
      label_text: label
    };
  }

  function emit(kind, el, value) {
    const redacted = isSensitive(el);
    chrome.runtime.sendMessage({
      type: "WC_EVENT",
      origin: window.location.origin,
      kind,
      locator: buildLocator(el),
      payload: {
        value: redacted ? "[REDACTED]" : value,
        is_redacted: redacted,
        input_type: (el.getAttribute("type") || "").toLowerCase() || undefined
      }
    });
  }

  document.addEventListener("change", (e) => {
    const el = e.target;
    if (!el || !el.tagName) return;
    const tag = el.tagName.toLowerCase();
    if (tag === "select") emit("DOM_SELECT", el, el.value);
    else if (tag === "input" || tag === "textarea") emit("DOM_FILL", el, el.value);
  }, true);

  document.addEventListener("click", (e) => {
    const btn = e.target?.closest("button, a, [role='button']");
    if (!btn) return;
    emit("DOM_CLICK", btn, btn.textContent?.trim() || "");
  }, true);
})();
