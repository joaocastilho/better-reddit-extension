import { getSettings, saveSettings, onSettingsChanged } from "../lib/storage.js";
import { parseFeedTarget, fetchListingPage, fetchSinglePost, fetchRedditJson } from "../lib/reddit-api.js";
import { setSanitizedHTML } from "../lib/sanitizer.js";
import { formatPostDate } from "../lib/date-format.js";
import { isTrustedRedditSite } from "../lib/origin-utils.js";

const PRELOAD_AHEAD = 2;
const PAGINATE_THRESHOLD = 5;
const HUD_IDLE_MS = 2200;

const params = new URLSearchParams(window.location.search);
const IS_EMBEDDED = params.get("embed") === "1";

const dom = {
  app: document.getElementById("app"),
  timerTrack: document.getElementById("timer-track"),
  timerFill: document.getElementById("timer-fill"),
  hud: document.getElementById("hud"),
  feedForm: document.getElementById("feed-form"),
  feedInput: document.getElementById("feed-input"),
  btnTimerToggle: document.getElementById("btn-timer-toggle"),
  iconTimerPause: document.getElementById("icon-timer-pause"),
  iconTimerPlay: document.getElementById("icon-timer-play"),
  timerReadout: document.getElementById("timer-readout"),
  intervalSelect: document.getElementById("interval-select"),
  btnMute: document.getElementById("btn-mute"),
  iconMuted: document.getElementById("icon-muted"),
  iconUnmuted: document.getElementById("icon-unmuted"),
  btnFullscreen: document.getElementById("btn-fullscreen"),
  btnClose: document.getElementById("btn-close"),
  btnPrev: document.getElementById("btn-prev"),
  btnNext: document.getElementById("btn-next"),
  statePanel: document.getElementById("state-panel"),
  stateMessage: document.getElementById("state-message"),
  stateActions: document.getElementById("state-actions"),
  btnRetry: document.getElementById("btn-retry"),
  linkOpenReddit: document.getElementById("link-open-reddit"),
  mediaStage: document.getElementById("media-stage"),
  mediaFrame: document.getElementById("media-frame"),
  galleryBar: document.getElementById("gallery-bar"),
  btnGalleryPrev: document.getElementById("btn-gallery-prev"),
  btnGalleryNext: document.getElementById("btn-gallery-next"),
  galleryCounter: document.getElementById("gallery-counter"),
  textStage: document.getElementById("text-stage"),
  textTitle: document.getElementById("text-title"),
  textMeta: document.getElementById("text-meta"),
  textBody: document.getElementById("text-body"),
  postFooter: document.getElementById("post-footer"),
  postTitle: document.getElementById("post-title"),
  postMeta: document.getElementById("post-meta")
};

const state = {
  settings: null,
  feedTarget: null,
  posts: [],
  seenIds: new Set(),
  after: "",
  index: 0,
  galleryIndex: 0,
  loading: false,
  loadingMore: false,
  hasMore: true,
  usingDomFallback: false,
  hostFallbackPosts: [],
  pendingHostFetches: new Map(),
  nextHostFetchId: 1,
  muted: true,
  activeVideo: null,
  activeAudio: null,
  timerPaused: false,
  timerWaitingForVideo: false,
  timerElapsedMs: 0,
  timerLastTick: 0,
  timerRafId: 0,
  hudTimerId: 0,
  preloadedUrls: new Set()
};

function getTrustedHostOrigin() {
  const candidates = [document.referrer, params.get("url") || ""];
  for (const raw of candidates) {
    if (!raw) continue;
    try {
      const origin = new URL(raw).origin;
      if (origin !== "null" && isTrustedRedditSite(origin)) {
        return origin;
      }
    } catch {
      // Try next candidate.
    }
  }
  return "";
}

function notifyHost(message) {
  if (!IS_EMBEDDED || window.parent === window) return;
  const hostOrigin = getTrustedHostOrigin();
  if (!hostOrigin) return;
  try {
    window.parent.postMessage(message, hostOrigin);
  } catch {
    // Ignore if parent frame is unreachable.
  }
}

function showHudTemporarily() {
  dom.app.dataset.hud = "visible";
  clearTimeout(state.hudTimerId);
  state.hudTimerId = setTimeout(() => {
    if (document.activeElement === dom.feedInput || dom.hud.matches(":hover")) {
      return;
    }
    dom.app.dataset.hud = "hidden";
  }, HUD_IDLE_MS);
}

function toggleHudVisibility() {
  if (dom.app.dataset.hud === "visible") {
    clearTimeout(state.hudTimerId);
    dom.app.dataset.hud = "hidden";
  } else {
    showHudTemporarily();
  }
}

function hostFetchJson(url) {
  return new Promise((resolve, reject) => {
    const requestId = `hf-${state.nextHostFetchId++}`;
    const timeoutId = setTimeout(() => {
      state.pendingHostFetches.delete(requestId);
      reject(new Error("Host fetch timed out"));
    }, 8000);

    state.pendingHostFetches.set(requestId, {
      resolve: (data) => {
        clearTimeout(timeoutId);
        resolve(data);
      },
      reject: (err) => {
        clearTimeout(timeoutId);
        reject(err);
      }
    });

    notifyHost({ type: "HOST_FETCH_JSON", requestId, url });
  });
}

async function fetchJsonSmart(url) {
  if (IS_EMBEDDED) {
    try {
      return await hostFetchJson(url);
    } catch {
      // Fall back to direct extension fetch if host fetch is unavailable.
    }
  }
  return await fetchRedditJson(url);
}

function setStatus(message, { loading = false, showRetry = false, redditUrl = "" } = {}) {
  dom.statePanel.hidden = false;
  dom.mediaStage.hidden = true;
  dom.textStage.hidden = true;
  dom.postFooter.hidden = true;
  dom.stateMessage.textContent = message;
  dom.statePanel.querySelector(".spinner").hidden = !loading;
  dom.stateActions.hidden = !showRetry;
  if (redditUrl && !IS_EMBEDDED) {
    dom.linkOpenReddit.href = redditUrl;
    dom.linkOpenReddit.hidden = false;
  } else {
    dom.linkOpenReddit.hidden = true;
  }
}

function clearStatus() {
  dom.statePanel.hidden = true;
}

function renderMetaElement(container, post) {
  const { label: dateLabel, tooltip: dateTooltip } = formatPostDate(post.createdUtc);
  const subSpan = document.createElement("span");
  subSpan.className = "meta-subreddit";
  subSpan.textContent = post.subreddit;

  const sep1 = document.createElement("span");
  sep1.className = "meta-sep";
  sep1.setAttribute("aria-hidden", "true");
  sep1.textContent = "·";

  const authorSpan = document.createElement("span");
  authorSpan.className = "meta-author";
  authorSpan.textContent = post.author;

  const nodes = [subSpan, sep1, authorSpan];

  if (dateLabel) {
    const sep2 = document.createElement("span");
    sep2.className = "meta-sep";
    sep2.setAttribute("aria-hidden", "true");
    sep2.textContent = "·";

    const dateSpan = document.createElement("time");
    dateSpan.className = "meta-date";
    dateSpan.textContent = dateLabel;
    if (dateTooltip) dateSpan.title = dateTooltip;
    if (post.createdUtc > 0) {
      dateSpan.dateTime = new Date(post.createdUtc * 1000).toISOString();
    }
    nodes.push(sep2, dateSpan);
  }

  container.replaceChildren(...nodes);
}

function cleanupActiveMedia() {
  if (state.activeAudio) {
    state.activeAudio.pause();
    state.activeAudio.removeAttribute("src");
    state.activeAudio.load();
    state.activeAudio = null;
  }
  if (state.activeVideo) {
    state.activeVideo.pause();
    state.activeVideo.removeAttribute("src");
    state.activeVideo.load();
    state.activeVideo = null;
  }
  dom.btnMute.hidden = true;
  state.timerWaitingForVideo = false;
}

function updateMuteUi() {
  dom.iconMuted.hidden = !state.muted;
  dom.iconUnmuted.hidden = state.muted;
  dom.btnMute.setAttribute("aria-pressed", String(state.muted));
  if (state.activeVideo) {
    state.activeVideo.muted = state.muted;
  }
  if (state.activeAudio) {
    state.activeAudio.muted = state.muted;
  }
}

async function attachRedditAudio(videoEl, audioUrls) {
  if (!Array.isArray(audioUrls) || audioUrls.length === 0) return;

  for (const audioUrl of audioUrls) {
    if (state.activeVideo !== videoEl) return;
    try {
      const probe = await fetch(audioUrl, { method: "HEAD" });
      if (!probe.ok) continue;
      if (state.activeVideo !== videoEl) return;

      const audio = new Audio(audioUrl);
      audio.muted = state.muted;
      audio.preload = "auto";
      state.activeAudio = audio;
      dom.btnMute.hidden = false;
      updateMuteUi();

      const syncAudio = () => {
        if (state.activeAudio !== audio) return;
        if (Math.abs(audio.currentTime - videoEl.currentTime) > 0.25) {
          audio.currentTime = videoEl.currentTime;
        }
      };

      videoEl.addEventListener("play", () => {
        syncAudio();
        audio.play().catch(() => {});
      });
      videoEl.addEventListener("pause", () => audio.pause());
      videoEl.addEventListener("seeking", syncAudio);
      videoEl.addEventListener("ratechange", () => {
        audio.playbackRate = videoEl.playbackRate;
      });
      videoEl.addEventListener("timeupdate", syncAudio);

      if (!videoEl.paused) {
        syncAudio();
        audio.play().catch(() => {});
      }
      return;
    } catch {
      // Try next audio candidate.
    }
  }
}

function renderImageInFrame(url, fallbackUrl, altText, captionText = "") {
  const img = document.createElement("img");
  img.className = "stage-image";
  img.alt = altText;
  img.decoding = "async";
  img.referrerPolicy = "no-referrer";

  let triedFallback = false;
  img.addEventListener("load", () => {
    img.classList.add("loaded");
  });
  img.addEventListener("error", () => {
    if (!triedFallback && fallbackUrl && fallbackUrl !== url) {
      triedFallback = true;
      img.src = fallbackUrl;
    } else {
      img.classList.add("loaded");
    }
  });
  img.src = url;

  const nodes = [img];
  if (captionText) {
    const cap = document.createElement("p");
    cap.className = "gallery-caption";
    cap.textContent = captionText;
    nodes.push(cap);
  }
  dom.mediaFrame.replaceChildren(...nodes);
}

function renderGallerySlide(post) {
  const items = post.media.items;
  const clamped = Math.max(0, Math.min(state.galleryIndex, items.length - 1));
  state.galleryIndex = clamped;
  const current = items[clamped];

  renderImageInFrame(current.url, "", post.title, current.caption);

  dom.galleryBar.hidden = false;
  dom.galleryCounter.textContent = `${clamped + 1} / ${items.length}`;
  dom.btnGalleryPrev.disabled = clamped <= 0;
  dom.btnGalleryNext.disabled = clamped >= items.length - 1;

  // Preload adjacent slide
  const nextSlide = items[clamped + 1];
  if (nextSlide?.url) preloadImageUrl(nextSlide.url);
}

function renderVideoInFrame(post) {
  const media = post.media;
  const video = document.createElement("video");
  video.className = "stage-video";
  video.src = media.videoUrl;
  if (media.posterUrl) video.poster = media.posterUrl;
  video.autoplay = true;
  video.playsInline = true;
  video.controls = true;
  video.muted = state.muted;
  video.preload = "auto";

  const shouldWaitForEnd =
    Boolean(state.settings?.autoNextEnabled) &&
    !state.timerPaused &&
    Boolean(state.settings?.waitForVideo) &&
    !media.isGif;

  video.loop = !shouldWaitForEnd;
  state.activeVideo = video;
  state.timerWaitingForVideo = shouldWaitForEnd;

  // Show mute toggle if it's not a silent gif
  if (!media.isGif && media.audioUrls.length === 0) {
    dom.btnMute.hidden = false;
    updateMuteUi();
  }

  video.addEventListener("volumechange", () => {
    state.muted = video.muted;
    updateMuteUi();
  });

  video.addEventListener("ended", () => {
    if (
      state.activeVideo === video &&
      state.settings?.autoNextEnabled &&
      !state.timerPaused &&
      state.settings?.waitForVideo
    ) {
      goNext({ fromTimer: true });
    }
  });

  dom.mediaFrame.replaceChildren(video);
  video.play().catch(() => {
    // Autoplay with sound may be blocked; retry muted cleanly.
    state.muted = true;
    video.muted = true;
    updateMuteUi();
    video.play().catch(() => {});
  });

  if (media.audioUrls.length > 0) {
    attachRedditAudio(video, media.audioUrls);
  }
}

function renderLinkInFrame(post) {
  const card = document.createElement("div");
  card.className = "link-card";

  if (post.media.previewUrl) {
    const img = document.createElement("img");
    img.className = "link-preview";
    img.src = post.media.previewUrl;
    img.alt = post.title;
    img.referrerPolicy = "no-referrer";
    card.appendChild(img);
  }

  const link = document.createElement("a");
  link.className = "link-action";
  link.href = post.media.url || post.permalink;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = post.media.domain ? `Open on ${post.media.domain}` : "Open link";
  card.appendChild(link);

  dom.mediaFrame.replaceChildren(card);
}

function preloadImageUrl(url) {
  if (!url || state.preloadedUrls.has(url)) return;
  state.preloadedUrls.add(url);
  if (state.preloadedUrls.size > 60) {
    const first = state.preloadedUrls.values().next().value;
    state.preloadedUrls.delete(first);
  }
  const img = new Image();
  img.referrerPolicy = "no-referrer";
  img.src = url;
}

function preloadUpcoming() {
  for (let offset = 1; offset <= PRELOAD_AHEAD; offset++) {
    const upcoming = state.posts[state.index + offset];
    if (!upcoming) continue;
    if (upcoming.media.type === "image") {
      preloadImageUrl(upcoming.media.url);
    } else if (upcoming.media.type === "gallery" && upcoming.media.items[0]?.url) {
      preloadImageUrl(upcoming.media.items[0].url);
    } else if (upcoming.media.type === "video" && upcoming.media.posterUrl) {
      preloadImageUrl(upcoming.media.posterUrl);
    }
  }
}

function updateNavButtons() {
  dom.btnPrev.disabled = state.index <= 0;
  const hasNextLoaded = state.index < state.posts.length - 1;
  dom.btnNext.disabled = !hasNextLoaded && !state.hasMore;
}

function renderCurrentPost() {
  cleanupActiveMedia();
  clearStatus();

  const post = state.posts[state.index];
  if (!post) {
    setStatus("No posts found in this feed.", { showRetry: true });
    return;
  }

  state.galleryIndex = 0;
  dom.galleryBar.hidden = true;
  document.title = `${post.title} — ${post.subreddit}`;

  if (post.media.type === "text") {
    dom.app.dataset.mode = "text";
    dom.mediaStage.hidden = true;
    dom.postFooter.hidden = true;
    dom.textStage.hidden = false;
    dom.textStage.scrollTop = 0;

    dom.textTitle.textContent = post.title;
    renderMetaElement(dom.textMeta, post);

    if (post.media.html) {
      setSanitizedHTML(dom.textBody, post.media.html);
    } else if (post.media.markdown) {
      const p = document.createElement("p");
      p.textContent = post.media.markdown;
      dom.textBody.replaceChildren(p);
    } else {
      const empty = document.createElement("p");
      empty.className = "text-empty";
      empty.textContent = "Text-only title post.";
      dom.textBody.replaceChildren(empty);
    }
  } else {
    dom.app.dataset.mode = "media";
    dom.textStage.hidden = true;
    dom.mediaStage.hidden = false;
    dom.postFooter.hidden = false;

    dom.postTitle.textContent = post.title;
    dom.postTitle.title = post.title;
    renderMetaElement(dom.postMeta, post);

    if (post.media.type === "image") {
      renderImageInFrame(post.media.url, post.media.fallbackUrl || "", post.title, post.media.caption || "");
    } else if (post.media.type === "gallery") {
      renderGallerySlide(post);
    } else if (post.media.type === "video") {
      renderVideoInFrame(post);
    } else {
      renderLinkInFrame(post);
    }
  }

  updateNavButtons();
  preloadUpcoming();
  maybeLoadMore();
  resetAutoNextTimer();
}

/* Auto-Next Timer Engine */
function getAutoNextDurationMs() {
  const secs = Number(state.settings?.autoNextSeconds) || 10;
  return Math.max(2, Math.min(300, secs)) * 1000;
}

function updateTimerUi(remainingMs = null) {
  const enabled = Boolean(state.settings?.autoNextEnabled);
  const active = enabled && !state.timerPaused;
  const durationMs = getAutoNextDurationMs();

  dom.btnTimerToggle.dataset.active = String(active);
  dom.iconTimerPause.hidden = !active;
  dom.iconTimerPlay.hidden = active;

  if (!enabled) {
    dom.timerTrack.hidden = true;
    dom.timerReadout.textContent = "Off";
    return;
  }

  dom.timerTrack.hidden = false;

  if (state.timerPaused) {
    dom.timerReadout.textContent = "Paused";
    return;
  }

  if (state.timerWaitingForVideo) {
    dom.timerReadout.textContent = "Video";
    if (state.activeVideo && state.activeVideo.duration > 0) {
      const frac = Math.min(1, state.activeVideo.currentTime / state.activeVideo.duration);
      dom.timerFill.style.transform = `scaleX(${frac})`;
      dom.timerTrack.setAttribute("aria-valuenow", String(Math.round(frac * 100)));
    } else {
      dom.timerFill.style.transform = "scaleX(0)";
    }
    return;
  }

  const left = remainingMs === null ? Math.max(0, durationMs - state.timerElapsedMs) : remainingMs;
  const secsLeft = Math.max(1, Math.ceil(left / 1000));
  dom.timerReadout.textContent = `${secsLeft}s`;
}

function stopTimerLoop() {
  if (state.timerRafId) {
    cancelAnimationFrame(state.timerRafId);
    state.timerRafId = 0;
  }
}

function resetAutoNextTimer() {
  stopTimerLoop();
  state.timerElapsedMs = 0;
  state.timerLastTick = performance.now();
  dom.timerFill.style.transform = "scaleX(0)";
  dom.timerTrack.setAttribute("aria-valuenow", "0");
  updateTimerUi();
  startTimerLoop();
}

function startTimerLoop() {
  stopTimerLoop();
  if (!state.settings?.autoNextEnabled || state.timerPaused || state.posts.length === 0) {
    updateTimerUi();
    return;
  }

  state.timerLastTick = performance.now();

  const tick = (now) => {
    if (!state.settings?.autoNextEnabled || state.timerPaused) {
      state.timerRafId = 0;
      updateTimerUi();
      return;
    }

    if (document.hidden || document.activeElement === dom.feedInput) {
      state.timerLastTick = now;
      state.timerRafId = requestAnimationFrame(tick);
      return;
    }

    if (state.timerWaitingForVideo) {
      updateTimerUi();
      state.timerLastTick = now;
      state.timerRafId = requestAnimationFrame(tick);
      return;
    }

    const delta = Math.max(0, now - state.timerLastTick);
    state.timerLastTick = now;
    state.timerElapsedMs += delta;

    const durationMs = getAutoNextDurationMs();
    const progress = Math.min(1, state.timerElapsedMs / durationMs);
    dom.timerFill.style.transform = `scaleX(${progress})`;
    dom.timerTrack.setAttribute("aria-valuenow", String(Math.round(progress * 100)));
    updateTimerUi(Math.max(0, durationMs - state.timerElapsedMs));

    if (state.timerElapsedMs >= durationMs) {
      state.timerRafId = 0;
      goNext({ fromTimer: true });
      return;
    }

    state.timerRafId = requestAnimationFrame(tick);
  };

  state.timerRafId = requestAnimationFrame(tick);
}

function toggleAutoNextPause() {
  if (!state.settings.autoNextEnabled) {
    state.settings.autoNextEnabled = true;
    state.timerPaused = false;
    saveSettings({ autoNextEnabled: true });
    if (state.activeVideo && state.settings.waitForVideo) {
      state.activeVideo.loop = false;
      state.timerWaitingForVideo = true;
    }
    resetAutoNextTimer();
    return;
  }

  state.timerPaused = !state.timerPaused;
  if (state.activeVideo) {
    state.activeVideo.loop = state.timerPaused || !state.settings.waitForVideo;
    state.timerWaitingForVideo = !state.timerPaused && Boolean(state.settings.waitForVideo);
  }
  if (state.timerPaused) {
    stopTimerLoop();
    updateTimerUi();
  } else {
    startTimerLoop();
  }
}

/* Navigation */
function goPrev() {
  if (state.index > 0) {
    state.index -= 1;
    renderCurrentPost();
  }
}

async function goNext({ fromTimer = false } = {}) {
  if (state.index < state.posts.length - 1) {
    state.index += 1;
    renderCurrentPost();
    return;
  }

  if (state.hasMore && !state.loadingMore) {
    const added = await loadMorePosts();
    if (added > 0) {
      state.index += 1;
      renderCurrentPost();
      return;
    }
  }

  if (fromTimer && state.posts.length > 1) {
    // Wrap back to the first post cleanly when auto-next reaches the end
    state.index = 0;
    renderCurrentPost();
  }
}

function stepGallery(delta) {
  const post = state.posts[state.index];
  if (!post || post.media.type !== "gallery") return false;
  const next = state.galleryIndex + delta;
  if (next < 0 || next >= post.media.items.length) return false;
  state.galleryIndex = next;
  renderGallerySlide(post);
  resetAutoNextTimer();
  return true;
}

/* Feed loading & pagination */
function appendPosts(newPosts) {
  let added = 0;
  for (const post of newPosts) {
    if (!post || state.seenIds.has(post.id)) continue;
    state.seenIds.add(post.id);
    state.posts.push(post);
    added += 1;
  }
  return added;
}

async function loadMorePosts() {
  if (state.loadingMore || !state.hasMore || !state.feedTarget) return 0;

  if (state.usingDomFallback && IS_EMBEDDED) {
    state.loadingMore = true;
    const beforeCount = state.posts.length;
    notifyHost({ type: "HOST_LOAD_MORE_DOM" });
    await new Promise((r) => setTimeout(r, 1100));
    state.loadingMore = false;
    return Math.max(0, state.posts.length - beforeCount);
  }

  const listingUrl =
    state.feedTarget.kind === "post" ? state.feedTarget.listingJsonUrl : state.feedTarget.jsonUrl;
  if (!listingUrl || !state.after) {
    state.hasMore = false;
    updateNavButtons();
    return 0;
  }

  state.loadingMore = true;
  try {
    const { posts, after } = await fetchListingPage(listingUrl, {
      after: state.after,
      hideNsfw: state.settings.hideNsfw,
      fetcher: fetchJsonSmart
    });
    state.after = after;
    state.hasMore = Boolean(after);
    const added = appendPosts(posts);
    updateNavButtons();
    return added;
  } catch (err) {
    console.warn("[Reddit Focus] Failed to paginate feed:", err);
    return 0;
  } finally {
    state.loadingMore = false;
  }
}

function maybeLoadMore() {
  if (state.posts.length - 1 - state.index <= PAGINATE_THRESHOLD) {
    loadMorePosts();
  }
}

async function loadFeed(rawInput) {
  cleanupActiveMedia();
  stopTimerLoop();

  const target = parseFeedTarget(rawInput);
  state.feedTarget = target;
  state.posts = [];
  state.seenIds.clear();
  state.after = "";
  state.index = 0;
  state.hasMore = true;
  state.usingDomFallback = false;
  state.loading = true;

  dom.feedInput.value = target.canonicalInput || target.label;
  setStatus(`Loading ${target.label}…`, { loading: true });

  if (!IS_EMBEDDED && target.canonicalInput) {
    saveSettings({ lastFeed: target.canonicalInput });
  }

  const fallbackRedditPageUrl =
    target.canonicalInput === "home"
      ? "https://www.reddit.com/"
      : `https://www.reddit.com/${target.canonicalInput.replace(/^\/+/, "")}`;

  try {
    if (target.kind === "post") {
      const [singlePost, listingRes] = await Promise.allSettled([
        fetchSinglePost(target.postJsonUrl, { fetcher: fetchJsonSmart }),
        fetchListingPage(target.listingJsonUrl, {
          hideNsfw: state.settings.hideNsfw,
          fetcher: fetchJsonSmart
        })
      ]);

      if (singlePost.status === "fulfilled" && singlePost.value) {
        appendPosts([singlePost.value]);
      }
      if (listingRes.status === "fulfilled" && listingRes.value) {
        appendPosts(listingRes.value.posts);
        state.after = listingRes.value.after;
        state.hasMore = Boolean(listingRes.value.after);
      } else {
        state.hasMore = false;
      }
    } else {
      const { posts, after } = await fetchListingPage(target.jsonUrl, {
        hideNsfw: state.settings.hideNsfw,
        fetcher: fetchJsonSmart
      });
      appendPosts(posts);
      state.after = after;
      state.hasMore = Boolean(after);
    }

    if (state.posts.length === 0 && state.hostFallbackPosts.length > 0) {
      const filtered = state.settings.hideNsfw
        ? state.hostFallbackPosts.filter((p) => !p.over18)
        : state.hostFallbackPosts;
      appendPosts(filtered);
      state.usingDomFallback = true;
      state.hasMore = IS_EMBEDDED;
    }

    if (state.posts.length === 0) {
      if (IS_EMBEDDED) {
        notifyHost({ type: "REQUEST_DOM_POSTS" });
      }
      setStatus(`No posts available for ${target.label}. Try another subreddit or open on Reddit.`, {
        showRetry: true,
        redditUrl: fallbackRedditPageUrl
      });
      return;
    }

    renderCurrentPost();
  } catch (err) {
    console.warn("[Reddit Focus] Feed load failed:", err);
    if (state.hostFallbackPosts.length > 0) {
      const filtered = state.settings.hideNsfw
        ? state.hostFallbackPosts.filter((p) => !p.over18)
        : state.hostFallbackPosts;
      appendPosts(filtered);
      state.usingDomFallback = true;
      state.hasMore = IS_EMBEDDED;
      if (state.posts.length > 0) {
        renderCurrentPost();
        return;
      }
    }
    if (IS_EMBEDDED) {
      notifyHost({ type: "REQUEST_DOM_POSTS" });
    }
    setStatus(
      `Reddit blocked direct loading for ${target.label} (${err.message || "network error"}). Open it on Reddit and click Focus mode there.`,
      { showRetry: true, redditUrl: fallbackRedditPageUrl }
    );
  } finally {
    state.loading = false;
  }
}

function toggleFullscreen() {
  if (IS_EMBEDDED) {
    notifyHost({ type: "TOGGLE_HOST_FULLSCREEN" });
    return;
  }
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
}

function handleActionKey(key) {
  switch (key) {
    case "ArrowRight":
      goNext();
      return true;
    case "ArrowLeft":
      goPrev();
      return true;
    case "ArrowDown":
      return stepGallery(1);
    case "ArrowUp":
      return stepGallery(-1);
    case " ":
      toggleAutoNextPause();
      showHudTemporarily();
      return true;
    case "f":
    case "F":
      toggleFullscreen();
      return true;
    case "m":
    case "M":
      if (state.activeVideo) {
        state.muted = !state.muted;
        updateMuteUi();
        showHudTemporarily();
      }
      return true;
    case "o":
    case "O": {
      const post = state.posts[state.index];
      if (post?.permalink) {
        window.open(post.permalink, "_blank", "noopener,noreferrer");
      }
      return true;
    }
    case "h":
    case "H":
      toggleHudVisibility();
      return true;
    case "Escape":
      if (IS_EMBEDDED) {
        notifyHost({ type: "CLOSE_OVERLAY" });
      } else if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
      return true;
    case "]":
    case "+":
    case "=": {
      const nextSecs = Math.min(60, (Number(state.settings.autoNextSeconds) || 10) + 2);
      state.settings.autoNextSeconds = nextSecs;
      syncIntervalSelect(nextSecs);
      saveSettings({ autoNextSeconds: nextSecs });
      resetAutoNextTimer();
      showHudTemporarily();
      return true;
    }
    case "[":
    case "-": {
      const nextSecs = Math.max(3, (Number(state.settings.autoNextSeconds) || 10) - 2);
      state.settings.autoNextSeconds = nextSecs;
      syncIntervalSelect(nextSecs);
      saveSettings({ autoNextSeconds: nextSecs });
      resetAutoNextTimer();
      showHudTemporarily();
      return true;
    }
    default:
      return false;
  }
}

function syncIntervalSelect(seconds) {
  const val = String(seconds);
  let found = false;
  for (const opt of dom.intervalSelect.options) {
    if (opt.value === val) {
      found = true;
      break;
    }
  }
  if (!found) {
    const custom = document.createElement("option");
    custom.value = val;
    custom.textContent = `${val}s`;
    dom.intervalSelect.appendChild(custom);
  }
  dom.intervalSelect.value = val;
}

function bindEvents() {
  window.addEventListener("keydown", (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (document.activeElement === dom.feedInput) {
      if (event.key === "Escape") {
        dom.feedInput.blur();
        event.preventDefault();
      }
      return;
    }
    if (document.activeElement === dom.intervalSelect && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      return;
    }
    const handled = handleActionKey(event.key);
    if (handled) {
      event.preventDefault();
    }
  });

  window.addEventListener("mousemove", showHudTemporarily, { passive: true });
  window.addEventListener("touchstart", showHudTemporarily, { passive: true });

  dom.btnPrev.addEventListener("click", () => goPrev());
  dom.btnNext.addEventListener("click", () => goNext());
  dom.btnGalleryPrev.addEventListener("click", () => stepGallery(-1));
  dom.btnGalleryNext.addEventListener("click", () => stepGallery(1));
  dom.btnTimerToggle.addEventListener("click", () => toggleAutoNextPause());
  dom.btnFullscreen.addEventListener("click", () => toggleFullscreen());
  dom.btnClose.addEventListener("click", () => notifyHost({ type: "CLOSE_OVERLAY" }));
  dom.btnRetry.addEventListener("click", () => {
    if (state.feedTarget) loadFeed(dom.feedInput.value || state.feedTarget.canonicalInput);
  });

  dom.btnMute.addEventListener("click", () => {
    state.muted = !state.muted;
    updateMuteUi();
  });

  dom.intervalSelect.addEventListener("change", () => {
    const secs = Number(dom.intervalSelect.value) || 10;
    state.settings.autoNextSeconds = secs;
    saveSettings({ autoNextSeconds: secs });
    resetAutoNextTimer();
    dom.intervalSelect.blur();
  });

  dom.feedForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const val = dom.feedInput.value.trim();
    dom.feedInput.blur();
    if (val) {
      loadFeed(val);
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      state.timerLastTick = performance.now();
    }
  });

  // Messages from parent Reddit content script (when embedded)
  window.addEventListener("message", (event) => {
    if (!IS_EMBEDDED || event.source !== window.parent) return;
    if (!isTrustedRedditSite(event)) return;
    const msg = event.data;
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "FORWARD_KEY" && typeof msg.key === "string") {
      handleActionKey(msg.key);
    } else if (msg.type === "HOST_FETCH_JSON_RESULT" && msg.requestId) {
      const pending = state.pendingHostFetches.get(msg.requestId);
      if (pending) {
        state.pendingHostFetches.delete(msg.requestId);
        if (msg.ok) pending.resolve(msg.data);
        else pending.reject(new Error(msg.error || "Host fetch failed"));
      }
    } else if (msg.type === "HOST_DOM_POSTS" && Array.isArray(msg.posts)) {
      state.hostFallbackPosts = msg.posts;
      const filtered = state.settings?.hideNsfw
        ? msg.posts.filter((p) => !p.over18)
        : msg.posts;
      const wasEmpty = state.posts.length === 0;
      const added = appendPosts(filtered);
      if (added > 0) {
        state.usingDomFallback = true;
        state.hasMore = IS_EMBEDDED;
        if (wasEmpty && !state.loading) {
          renderCurrentPost();
        } else {
          updateNavButtons();
        }
      }
    }
  });

  onSettingsChanged((patch) => {
    Object.assign(state.settings, patch);
    if ("autoNextSeconds" in patch) {
      syncIntervalSelect(state.settings.autoNextSeconds);
      resetAutoNextTimer();
    }
    if ("autoNextEnabled" in patch) {
      state.timerPaused = false;
      resetAutoNextTimer();
    }
    if ("waitForVideo" in patch && state.activeVideo) {
      const shouldWait =
        Boolean(state.settings.autoNextEnabled) &&
        !state.timerPaused &&
        Boolean(state.settings.waitForVideo);
      state.activeVideo.loop = !shouldWait;
      state.timerWaitingForVideo = shouldWait;
    }
    if ("startMuted" in patch) {
      state.muted = Boolean(state.settings.startMuted);
      updateMuteUi();
    }
  });
}

async function init() {
  state.settings = await getSettings();
  state.muted = Boolean(state.settings.startMuted);
  syncIntervalSelect(state.settings.autoNextSeconds);
  updateTimerUi();

  if (IS_EMBEDDED) {
    dom.btnClose.hidden = false;
  }

  bindEvents();
  showHudTemporarily();

  const initialUrl = params.get("url") || state.settings.lastFeed || "r/popular";
  await loadFeed(initialUrl);
}

init();
