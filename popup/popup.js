import { getSettings, saveSettings } from "../lib/storage.js";
import { parseFeedTarget } from "../lib/reddit-api.js";

const dom = {
  tabContext: document.getElementById("tab-context"),
  btnToggleReddit: document.getElementById("btn-toggle-reddit"),
  launchForm: document.getElementById("launch-form"),
  subredditInput: document.getElementById("subreddit-input"),
  btnOpenViewer: document.getElementById("btn-open-viewer"),
  intervalValue: document.getElementById("interval-value"),
  optAutoNext: document.getElementById("opt-auto-next"),
  timerControls: document.getElementById("timer-controls"),
  intervalRange: document.getElementById("interval-range"),
  presetRadios: Array.from(document.querySelectorAll('input[name="preset"]')),
  optWaitVideo: document.getElementById("opt-wait-video"),
  optAutoOpen: document.getElementById("opt-auto-open"),
  optHideNsfw: document.getElementById("opt-hide-nsfw"),
  optStartMuted: document.getElementById("opt-start-muted")
};

let activeTabInfo = { tabId: null, url: "", isReddit: false, overlayOpen: false };

function syncTimerUi(enabled, seconds) {
  dom.optAutoNext.checked = Boolean(enabled);
  dom.timerControls.classList.toggle("disabled", !enabled);
  dom.intervalRange.value = String(seconds);
  dom.intervalValue.textContent = enabled ? `${seconds}s` : "Off";

  for (const radio of dom.presetRadios) {
    radio.checked = Number(radio.value) === Number(seconds);
  }
}

function updateRedditButton() {
  if (!activeTabInfo.isReddit) {
    dom.btnToggleReddit.hidden = true;
    dom.btnOpenViewer.classList.add("primary");
    dom.tabContext.textContent = "";
    return;
  }

  const parsed = parseFeedTarget(activeTabInfo.url);
  dom.tabContext.textContent = parsed.label;
  dom.btnToggleReddit.hidden = false;
  dom.btnOpenViewer.classList.remove("primary");
  dom.btnToggleReddit.dataset.active = String(activeTabInfo.overlayOpen);
  dom.btnToggleReddit.textContent = activeTabInfo.overlayOpen
    ? "Exit fullscreen mode"
    : "Enter fullscreen mode";
}

async function queryActiveTab() {
  if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
    return;
  }
  try {
    const res = await chrome.runtime.sendMessage({ type: "GET_ACTIVE_TAB_INFO" });
    if (res?.ok) {
      activeTabInfo = res;
    }
  } catch (err) {
    console.warn("[Reddit Focus] Could not read active tab:", err);
  }
  updateRedditButton();
}

function bindEvents() {
  dom.btnToggleReddit.addEventListener("click", async () => {
    if (!activeTabInfo.tabId) return;
    try {
      const res = await chrome.tabs.sendMessage(activeTabInfo.tabId, { type: "TOGGLE_OVERLAY" });
      if (res?.ok) {
        activeTabInfo.overlayOpen = Boolean(res.open);
        updateRedditButton();
        window.close();
      }
    } catch {
      // Fallback: open standalone viewer for the current Reddit tab URL
      await chrome.runtime.sendMessage({
        type: "OPEN_STANDALONE_VIEWER",
        url: activeTabInfo.url
      });
      window.close();
    }
  });

  dom.launchForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = dom.subredditInput.value.trim() || "r/popular";
    await saveSettings({ lastFeed: input });
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      await chrome.runtime.sendMessage({ type: "OPEN_STANDALONE_VIEWER", url: input });
      window.close();
    } else {
      window.open(`../viewer/viewer.html?url=${encodeURIComponent(input)}`, "_blank");
    }
  });

  dom.optAutoNext.addEventListener("change", async () => {
    const enabled = dom.optAutoNext.checked;
    const secs = Number(dom.intervalRange.value) || 10;
    syncTimerUi(enabled, secs);
    await saveSettings({ autoNextEnabled: enabled });
  });

  dom.intervalRange.addEventListener("input", () => {
    const secs = Number(dom.intervalRange.value) || 10;
    syncTimerUi(dom.optAutoNext.checked, secs);
  });

  dom.intervalRange.addEventListener("change", async () => {
    const secs = Number(dom.intervalRange.value) || 10;
    await saveSettings({ autoNextSeconds: secs });
  });

  for (const radio of dom.presetRadios) {
    radio.addEventListener("change", async () => {
      if (!radio.checked) return;
      const secs = Number(radio.value);
      syncTimerUi(dom.optAutoNext.checked, secs);
      await saveSettings({ autoNextSeconds: secs });
    });
  }

  dom.optWaitVideo.addEventListener("change", async () => {
    await saveSettings({ waitForVideo: dom.optWaitVideo.checked });
  });

  dom.optAutoOpen.addEventListener("change", async () => {
    await saveSettings({ autoOpenOnReddit: dom.optAutoOpen.checked });
  });

  dom.optHideNsfw.addEventListener("change", async () => {
    await saveSettings({ hideNsfw: dom.optHideNsfw.checked });
  });

  dom.optStartMuted.addEventListener("change", async () => {
    await saveSettings({ startMuted: dom.optStartMuted.checked });
  });
}

async function init() {
  const settings = await getSettings();
  dom.subredditInput.value = settings.lastFeed || "r/popular";
  syncTimerUi(settings.autoNextEnabled, settings.autoNextSeconds);
  dom.optWaitVideo.checked = Boolean(settings.waitForVideo);
  dom.optAutoOpen.checked = Boolean(settings.autoOpenOnReddit);
  dom.optHideNsfw.checked = Boolean(settings.hideNsfw);
  dom.optStartMuted.checked = Boolean(settings.startMuted);

  bindEvents();
  await queryActiveTab();
}

init();
