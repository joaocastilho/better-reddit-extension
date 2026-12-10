import { DEFAULT_SETTINGS } from "../lib/storage.js";
import { isTrustedRedditSite } from "../lib/origin-utils.js";

chrome.runtime.onInstalled.addListener(async () => {
  try {
    const area = chrome.storage.sync || chrome.storage.local;
    const current = await area.get(null);
    const missing = {};
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      if (!(key in current)) {
        missing[key] = value;
      }
    }
    if (Object.keys(missing).length > 0) {
      await area.set(missing);
    }
  } catch (err) {
    console.error("[Reddit Focus] Failed to initialize default settings:", err);
  }
});

async function openStandaloneViewer(feedOrUrl) {
  const viewerUrl = new URL(chrome.runtime.getURL("viewer/viewer.html"));
  if (feedOrUrl) {
    viewerUrl.searchParams.set("url", feedOrUrl);
  }
  await chrome.tabs.create({ url: viewerUrl.href });
}

async function toggleFocusOnTab(tab) {
  if (!tab?.id) return;
  if (tab.url && isTrustedRedditSite(tab.url)) {
    try {
      await chrome.tabs.sendMessage(tab.id, { type: "TOGGLE_OVERLAY" });
      return;
    } catch {
      // Content script may not be active on an older open tab; open standalone viewer for that URL.
      await openStandaloneViewer(tab.url);
      return;
    }
  }
  const area = chrome.storage.sync || chrome.storage.local;
  const { lastFeed = DEFAULT_SETTINGS.lastFeed } = await area.get("lastFeed");
  await openStandaloneViewer(lastFeed);
}

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "toggle-focus-mode") return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await toggleFocusOnTab(tab);
  } catch (err) {
    console.error("[Reddit Focus] Command handler failed:", err);
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.type === "OPEN_STANDALONE_VIEWER") {
    (async () => {
      try {
        await openStandaloneViewer(message.url || "");
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  if (message.type === "GET_ACTIVE_TAB_INFO") {
    (async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const url = tab?.url || "";
        const isReddit = Boolean(url && isTrustedRedditSite(url));
        let overlayOpen = false;
        if (isReddit && tab?.id) {
          try {
            const state = await chrome.tabs.sendMessage(tab.id, { type: "GET_OVERLAY_STATE" });
            overlayOpen = Boolean(state?.open);
          } catch {
            overlayOpen = false;
          }
        }
        sendResponse({ ok: true, tabId: tab?.id || null, url, isReddit, overlayOpen });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();
    return true;
  }

  return false;
});
