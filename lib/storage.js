export const DEFAULT_SETTINGS = Object.freeze({
  autoNextEnabled: true,
  autoNextSeconds: 10,
  waitForVideo: true,
  hideNsfw: true,
  startMuted: true,
  autoOpenOnReddit: false,
  lastFeed: "r/popular"
});

function getStorageArea() {
  if (typeof chrome !== "undefined" && chrome.storage) {
    return chrome.storage.sync || chrome.storage.local;
  }
  return null;
}

export async function getSettings() {
  const area = getStorageArea();
  if (!area) return { ...DEFAULT_SETTINGS };
  try {
    const stored = await area.get(DEFAULT_SETTINGS);
    return { ...DEFAULT_SETTINGS, ...stored };
  } catch (err) {
    console.warn("[Reddit Focus] Failed to read settings:", err);
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(partial) {
  const area = getStorageArea();
  const next = {};
  for (const [key, value] of Object.entries(partial)) {
    if (key in DEFAULT_SETTINGS) {
      next[key] = value;
    }
  }
  if (!area || Object.keys(next).length === 0) return;
  try {
    await area.set(next);
  } catch (err) {
    console.warn("[Reddit Focus] Failed to save settings:", err);
  }
}

export function onSettingsChanged(callback) {
  if (typeof chrome === "undefined" || !chrome.storage?.onChanged) {
    return () => {};
  }
  const listener = (changes) => {
    const patch = {};
    for (const [key, change] of Object.entries(changes)) {
      if (key in DEFAULT_SETTINGS) {
        patch[key] = change.newValue;
      }
    }
    if (Object.keys(patch).length > 0) {
      callback(patch);
    }
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
