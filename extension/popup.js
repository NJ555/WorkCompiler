const startBtn = document.getElementById("start");
const stopBtn = document.getElementById("stop");
const statusEl = document.getElementById("status");

function refreshUI(state) {
  const active = Boolean(state && state.recording);
  startBtn.disabled = active;
  stopBtn.disabled = !active;
  statusEl.textContent = active
    ? `Recording (${state.recordingId || "active"})`
    : "Status: Idle";
}

chrome.runtime.sendMessage({ type: "WC_STATUS" }, (resp) => {
  if (resp && resp.state) refreshUI(resp.state);
});

startBtn.addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || tab.id == null) return;
  chrome.runtime.sendMessage({ type: "WC_START", tabId: tab.id }, (resp) => {
    if (resp && resp.state) refreshUI(resp.state);
  });
});

stopBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "WC_STOP" }, (resp) => {
    if (resp && resp.state) refreshUI(resp.state);
  });
});
