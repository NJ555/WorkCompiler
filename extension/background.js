// WorkCompiler MV3 Background Service Worker
// Active-tab-only recording + chrome.downloads correlation + batch upload to loopback API.

const API_BASE = "http://127.0.0.1:8000/v1";

let state = {
  recording: false,
  recordingId: null,
  activeTabId: null,
  seq: 0,
  events: []
};

async function uploadEventsBatch(recordingId, events) {
  if (!recordingId || !events.length) return;
  try {
    await fetch(`${API_BASE}/recordings/${encodeURIComponent(recordingId)}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ events })
    });
  } catch (err) {
    console.warn("WorkCompiler batch upload failed:", err);
  }
}

async function startRecording(tabId) {
  state.seq = 0;
  state.events = [];
  state.activeTabId = tabId;
  state.recording = true;

  try {
    const resp = await fetch(`${API_BASE}/recordings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: `rec_${Date.now()}` })
    });
    const data = await resp.json();
    state.recordingId = data.recording_id || `rec_${Date.now()}`;
  } catch {
    state.recordingId = `rec_local_${Date.now()}`;
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content.js"]
  });

  await chrome.storage.local.set({ wc_state: state });
  return state;
}

async function stopRecording() {
  state.recording = false;
  if (state.events.length > 0) {
    await uploadEventsBatch(state.recordingId, state.events);
    state.events = [];
  }
  await chrome.storage.local.set({ wc_state: state });
  return state;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "WC_START") {
    startRecording(msg.tabId).then((s) => sendResponse({ ok: true, state: s }));
    return true;
  }
  if (msg.type === "WC_STOP") {
    stopRecording().then((s) => sendResponse({ ok: true, state: s }));
    return true;
  }
  if (msg.type === "WC_STATUS") {
    sendResponse({ ok: true, state });
    return false;
  }
  if (msg.type === "WC_EVENT") {
    if (!state.recording || !sender.tab || sender.tab.id !== state.activeTabId) {
      return false;
    }
    state.seq += 1;
    const ev = {
      event_schema_version: "1.0.0",
      session_id: state.recordingId,
      seq: state.seq,
      source: "chrome_mv3",
      tab_id: sender.tab.id,
      origin: msg.origin || null,
      kind: msg.kind,
      locator: msg.locator || null,
      payload: msg.payload || {}
    };
    state.events.push(ev);
    if (state.events.length >= 5) {
      const batch = state.events.splice(0, state.events.length);
      uploadEventsBatch(state.recordingId, batch);
    }
    sendResponse({ ok: true });
    return false;
  }
  return false;
});

// Deterministic downloadId correlation (never guesses "newest file in Downloads")
const trackedDownloads = new Map();

chrome.downloads.onCreated.addListener((item) => {
  if (!state.recording) return;
  trackedDownloads.set(item.id, {
    download_id: item.id,
    final_url: item.finalUrl || item.url || null,
    filename: item.filename || null
  });
});

chrome.downloads.onChanged.addListener((delta) => {
  if (!state.recording || !trackedDownloads.has(delta.id)) return;
  if (delta.state && delta.state.current === "complete") {
    const info = trackedDownloads.get(delta.id);
    trackedDownloads.delete(delta.id);
    state.seq += 1;
    const ev = {
      event_schema_version: "1.0.0",
      session_id: state.recordingId,
      seq: state.seq,
      source: "chrome_mv3",
      tab_id: state.activeTabId,
      origin: null,
      kind: "DOWNLOAD_COMPLETED",
      locator: null,
      payload: {
        download_id: info.download_id,
        final_url: info.final_url,
        filename: info.filename,
        is_redacted: false
      }
    };
    state.events.push(ev);
    uploadEventsBatch(state.recordingId, state.events.splice(0, state.events.length));
  }
});
