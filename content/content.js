(() => {
  if (window.__redditFocusInitialized) return;
  window.__redditFocusInitialized = true;

  const EXTENSION_BASE_URL = chrome.runtime.getURL("");
  const EXTENSION_ORIGIN = new URL(EXTENSION_BASE_URL).origin;
  const HOST_ID = "reddit-focus-root-host";
  const OVERLAY_ID = "reddit-focus-overlay-host";

  let overlayHost = null;
  let overlayIframe = null;
  let prevOverflow = "";
  let prevBodyOverflow = "";

  function isTrustedExtensionMessage(event) {
    if (!overlayIframe || event.source !== overlayIframe.contentWindow) return false;
    try {
      if ("Origin" in globalThis) {
        let senderOrigin;
        try {
          senderOrigin = Origin.from(event);
        } catch {
          senderOrigin = Origin.from(event.origin);
        }
        return senderOrigin.isSameOrigin(Origin.from(EXTENSION_BASE_URL));
      }
      const candidate = new URL(event.origin);
      return candidate.origin !== "null" && candidate.origin === EXTENSION_ORIGIN;
    } catch {
      return false;
    }
  }

  function pauseUnderlyingMedia() {
    const mediaEls = document.querySelectorAll("video, audio");
    for (const el of mediaEls) {
      try {
        if (!el.paused) el.pause();
      } catch {
        // Ignore cross-origin or restricted elements.
      }
    }
  }

  function scrapeDomPosts() {
    const posts = [];
    const seen = new Set();

    // New Reddit (shreddit-post)
    const shredditPosts = document.querySelectorAll("shreddit-post");
    for (const el of shredditPosts) {
      if (el.hasAttribute("promoted") || el.getAttribute("post-type") === "promoted") continue;
      const id = el.getAttribute("id") || el.getAttribute("permalink") || "";
      if (!id || seen.has(id)) continue;
      seen.add(id);

      const title = el.getAttribute("post-title") || el.querySelector('[slot="title"]')?.textContent?.trim() || "";
      if (!title) continue;

      const authorAttr = el.getAttribute("author") || "[deleted]";
      const author = authorAttr.startsWith("u/") ? authorAttr : `u/${authorAttr}`;
      const subAttr = el.getAttribute("subreddit-prefixed-name") || el.getAttribute("subreddit-name") || "r/reddit";
      const subreddit = subAttr.startsWith("r/") ? subAttr : `r/${subAttr}`;
      const createdTs = el.getAttribute("created-timestamp") || "";
      const createdUtc = createdTs ? Math.floor(Date.parse(createdTs) / 1000) || 0 : 0;
      const permalinkAttr = el.getAttribute("permalink") || "";
      const permalink = permalinkAttr.startsWith("http")
        ? permalinkAttr
        : `https://www.reddit.com${permalinkAttr}`;
      const contentHref = el.getAttribute("content-href") || "";
      const postType = (el.getAttribute("post-type") || "").toLowerCase();

      let media = { type: "text", html: "", markdown: "" };
      const galleryCarousel = el.querySelector("gallery-carousel");
      const player = el.querySelector("shreddit-player, shreddit-player-2");
      const vid = el.querySelector("video source, video");
      const img = el.querySelector('img#post-image, img[slot="post-media-container"], img[src*="i.redd.it"], img[src*="preview.redd.it"]');

      if (galleryCarousel) {
        const galleryImgs = Array.from(galleryCarousel.querySelectorAll("img"))
          .map((gImg) => gImg.getAttribute("src") || gImg.getAttribute("data-lazy-src") || "")
          .filter((u) => u && !u.startsWith("data:"));
        const uniqueUrls = [...new Set(galleryImgs)];
        if (uniqueUrls.length > 1) {
          media = { type: "gallery", items: uniqueUrls.map((u) => ({ url: u, caption: "" })) };
        } else if (uniqueUrls.length === 1) {
          media = { type: "image", url: uniqueUrls[0], fallbackUrl: "" };
        }
      } else if (postType === "video" || player || vid) {
        let videoUrl = vid?.getAttribute("src") || player?.getAttribute("src") || "";
        if (!videoUrl && player) {
          const packaged = player.getAttribute("packaged-media-json");
          if (packaged) {
            try {
              const parsed = JSON.parse(packaged);
              const mp4s = parsed?.playbackMp4s?.permutations || [];
              const best = mp4s[mp4s.length - 1]?.source?.url;
              if (best) videoUrl = best;
            } catch {
              // Ignore malformed packaged JSON.
            }
          }
        }
        if (videoUrl) {
          media = {
            type: "video",
            videoUrl,
            audioUrls: [],
            posterUrl: player?.getAttribute("poster") || img?.src || "",
            isGif: postType === "gif",
            duration: 0
          };
        }
      } else if (postType === "image" || (img && /\.(jpe?g|png|webp|gif)/i.test(contentHref || img.src))) {
        media = { type: "image", url: contentHref || img?.src || "", fallbackUrl: img?.src || "" };
      } else if (postType === "link" && contentHref && !contentHref.includes("reddit.com")) {
        let domain = "";
        try {
          domain = new URL(contentHref).hostname.replace(/^www\./, "");
        } catch {
          domain = "";
        }
        media = { type: "link", url: contentHref, domain, previewUrl: img?.src || "", html: "" };
      } else {
        const textBody = el.querySelector('[slot="text-body"]');
        media = { type: "text", html: textBody ? textBody.innerHTML : "", markdown: textBody?.textContent?.trim() || "" };
      }

      posts.push({
        id,
        title,
        author,
        subreddit,
        createdUtc,
        permalink,
        over18: el.hasAttribute("nsfw"),
        spoiler: el.hasAttribute("spoiler"),
        stickied: false,
        media
      });
    }

    // Old Reddit (.thing.link)
    if (posts.length === 0) {
      const things = document.querySelectorAll(".thing.link:not(.promoted)");
      for (const el of things) {
        const id = el.getAttribute("data-fullname") || "";
        if (!id || seen.has(id)) continue;
        seen.add(id);

        const titleEl = el.querySelector("a.title");
        const title = titleEl?.textContent?.trim() || "";
        if (!title) continue;

        const authorAttr = el.getAttribute("data-author") || "[deleted]";
        const author = authorAttr.startsWith("u/") ? authorAttr : `u/${authorAttr}`;
        const subAttr = el.getAttribute("data-subreddit-prefixed") || el.getAttribute("data-subreddit") || "r/reddit";
        const subreddit = subAttr.startsWith("r/") ? subAttr : `r/${subAttr}`;
        const tsMs = Number(el.getAttribute("data-timestamp")) || 0;
        const createdUtc = tsMs ? Math.floor(tsMs / 1000) : 0;
        const permalinkAttr = el.getAttribute("data-permalink") || "";
        const permalink = `https://www.reddit.com${permalinkAttr}`;
        const href = el.getAttribute("data-url") || titleEl?.href || "";
        const isImage = /\.(jpe?g|png|webp|gif)(?:\?.*)?$/i.test(href);
        const media = isImage
          ? { type: "image", url: href }
          : { type: "link", url: href, domain: el.getAttribute("data-domain") || "", previewUrl: "", html: "" };

        posts.push({
          id,
          title,
          author,
          subreddit,
          createdUtc,
          permalink,
          over18: el.getAttribute("data-nsfw") === "true",
          spoiler: el.getAttribute("data-spoiler") === "true",
          stickied: el.classList.contains("stickied"),
          media
        });
      }
    }

    return posts;
  }

  function isOverlayOpen() {
    return Boolean(overlayHost && overlayHost.isConnected);
  }

  function openOverlay() {
    if (isOverlayOpen()) {
      overlayIframe?.focus();
      return;
    }

    pauseUnderlyingMedia();

    prevOverflow = document.documentElement.style.overflow;
    prevBodyOverflow = document.body ? document.body.style.overflow : "";
    document.documentElement.style.overflow = "hidden";
    if (document.body) document.body.style.overflow = "hidden";

    const viewerUrl = new URL(chrome.runtime.getURL("viewer/viewer.html"));
    viewerUrl.searchParams.set("embed", "1");
    viewerUrl.searchParams.set("url", window.location.href);

    overlayHost = document.createElement("div");
    overlayHost.id = OVERLAY_ID;
    overlayHost.style.cssText =
      "position:fixed;inset:0;width:100vw;height:100dvh;z-index:2147483647;margin:0;padding:0;border:0;background:#09090B;";

    const shadow = overlayHost.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      :host { all: initial; position: fixed; inset: 0; width: 100vw; height: 100dvh; z-index: 2147483647; background: #09090B; }
      iframe { display: block; width: 100%; height: 100%; border: 0; background: #09090B; color-scheme: only dark; }
    `;

    overlayIframe = document.createElement("iframe");
    overlayIframe.src = viewerUrl.href;
    overlayIframe.title = "Reddit Focus Fullscreen Reader";
    overlayIframe.setAttribute("allow", "fullscreen; autoplay");
    overlayIframe.setAttribute("allowfullscreen", "true");

    shadow.append(style, overlayIframe);
    document.documentElement.appendChild(overlayHost);

    overlayIframe.addEventListener("load", () => {
      overlayIframe?.focus();
      // Proactively send scraped DOM fallback posts in case Reddit's JSON endpoint is restricted.
      const fallbackPosts = scrapeDomPosts();
      if (fallbackPosts.length > 0 && overlayIframe?.contentWindow) {
        overlayIframe.contentWindow.postMessage(
          { type: "HOST_DOM_POSTS", posts: fallbackPosts },
          EXTENSION_ORIGIN
        );
      }
    });

    updateLauncherVisibility();
  }

  function closeOverlay() {
    if (!isOverlayOpen()) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    overlayHost.remove();
    overlayHost = null;
    overlayIframe = null;
    document.documentElement.style.overflow = prevOverflow;
    if (document.body) document.body.style.overflow = prevBodyOverflow;
    updateLauncherVisibility();
  }

  function toggleOverlay() {
    if (isOverlayOpen()) closeOverlay();
    else openOverlay();
  }

  // Forward navigation keys if focus ever leaves the iframe while the overlay is open.
  const FORWARDED_KEYS = new Set([
    "ArrowLeft",
    "ArrowRight",
    "ArrowUp",
    "ArrowDown",
    " ",
    "Escape",
    "f",
    "F",
    "m",
    "M",
    "o",
    "O",
    "h",
    "H"
  ]);

  window.addEventListener(
    "keydown",
    (event) => {
      if (!isOverlayOpen()) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (!FORWARDED_KEYS.has(event.key)) return;

      event.preventDefault();
      event.stopImmediatePropagation();

      if (event.key === "Escape") {
        closeOverlay();
        return;
      }

      overlayIframe?.contentWindow?.postMessage(
        { type: "FORWARD_KEY", key: event.key },
        EXTENSION_ORIGIN
      );
      overlayIframe?.focus();
    },
    true
  );

  window.addEventListener("message", async (event) => {
    if (!isTrustedExtensionMessage(event)) return;
    const msg = event.data;
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "CLOSE_OVERLAY") {
      closeOverlay();
    } else if (msg.type === "REQUEST_DOM_POSTS") {
      const posts = scrapeDomPosts();
      overlayIframe?.contentWindow?.postMessage(
        { type: "HOST_DOM_POSTS", posts },
        EXTENSION_ORIGIN
      );
    } else if (msg.type === "HOST_LOAD_MORE_DOM") {
      // Scroll underlying Reddit feed briefly to trigger Reddit's infinite loader
      const prevScroll = window.scrollY;
      window.scrollTo(0, document.documentElement.scrollHeight);
      await new Promise((r) => setTimeout(r, 900));
      const posts = scrapeDomPosts();
      window.scrollTo(0, prevScroll);
      overlayIframe?.contentWindow?.postMessage(
        { type: "HOST_DOM_POSTS", posts },
        EXTENSION_ORIGIN
      );
    } else if (msg.type === "HOST_FETCH_JSON" && msg.requestId && typeof msg.url === "string") {
      try {
        const parsed = new URL(msg.url);
        const sameOriginUrl = `${window.location.origin}${parsed.pathname}${parsed.search}`;
        const res = await fetch(sameOriginUrl, {
          credentials: "include",
          headers: { Accept: "application/json" }
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const ct = res.headers.get("content-type") || "";
        if (!ct.includes("json")) throw new Error("Non-JSON response");
        const data = await res.json();
        overlayIframe?.contentWindow?.postMessage(
          { type: "HOST_FETCH_JSON_RESULT", requestId: msg.requestId, ok: true, data },
          EXTENSION_ORIGIN
        );
      } catch (err) {
        overlayIframe?.contentWindow?.postMessage(
          { type: "HOST_FETCH_JSON_RESULT", requestId: msg.requestId, ok: false, error: String(err?.message || err) },
          EXTENSION_ORIGIN
        );
      }
    } else if (msg.type === "TOGGLE_HOST_FULLSCREEN") {
      if (!document.fullscreenElement && overlayHost?.requestFullscreen) {
        overlayHost.requestFullscreen().catch(() => {});
      } else if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== "object") return false;
    if (message.type === "TOGGLE_OVERLAY") {
      toggleOverlay();
      sendResponse({ ok: true, open: isOverlayOpen() });
      return false;
    }
    if (message.type === "OPEN_OVERLAY") {
      openOverlay();
      sendResponse({ ok: true, open: true });
      return false;
    }
    if (message.type === "CLOSE_OVERLAY") {
      closeOverlay();
      sendResponse({ ok: true, open: false });
      return false;
    }
    if (message.type === "GET_OVERLAY_STATE") {
      sendResponse({ ok: true, open: isOverlayOpen() });
      return false;
    }
    return false;
  });

  // Subtle floating trigger button in bottom-right corner on Reddit pages
  let launcherHost = null;

  function updateLauncherVisibility() {
    if (!launcherHost) return;
    launcherHost.style.display = isOverlayOpen() ? "none" : "block";
  }

  function mountLauncherButton() {
    if (document.getElementById(HOST_ID)) return;
    launcherHost = document.createElement("div");
    launcherHost.id = HOST_ID;
    launcherHost.style.cssText =
      "position:fixed;right:20px;bottom:20px;z-index:2147483640;margin:0;padding:0;";

    const shadow = launcherHost.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      :host { all: initial; }
      button {
        appearance: none;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        height: 40px;
        padding: 0 14px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 10px;
        background: #141418;
        color: #F4F4F6;
        color-scheme: only dark;
        font-family: "Inter", "Segoe UI Variable", system-ui, -apple-system, sans-serif;
        font-size: 13px;
        font-weight: 500;
        letter-spacing: -0.01em;
        cursor: pointer;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
        transition: background-color 160ms cubic-bezier(0.22, 1, 0.36, 1),
                    border-color 160ms cubic-bezier(0.22, 1, 0.36, 1),
                    transform 160ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      button:hover {
        background: #1E1E25;
        border-color: rgba(255, 87, 34, 0.55);
        transform: translateY(-1px);
      }
      button:active {
        transform: translateY(0);
      }
      button:focus-visible {
        outline: 2px solid #FF5722;
        outline-offset: 2px;
      }
      svg {
        width: 16px;
        height: 16px;
        flex: none;
        color: #FF5722;
      }
      @media (prefers-reduced-motion: reduce) {
        button { transition: none; }
      }
    `;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.title = "Open fullscreen focus mode (Alt+Shift+F)";
    btn.setAttribute("aria-label", "Open fullscreen focus mode");

    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2.2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");

    const path = document.createElementNS(svgNS, "path");
    path.setAttribute("d", "M4 9V5h4M16 5h4v4M20 15v4h-4M8 19H4v-4");
    svg.appendChild(path);

    const label = document.createElement("span");
    label.textContent = "Focus mode";

    btn.append(svg, label);
    btn.addEventListener("click", () => openOverlay());

    shadow.append(style, btn);
    document.documentElement.appendChild(launcherHost);
  }

  mountLauncherButton();

  // Check if user enabled auto-open on Reddit pages
  (async () => {
    try {
      const area = chrome.storage?.sync || chrome.storage?.local;
      if (!area) return;
      const { autoOpenOnReddit = false } = await area.get("autoOpenOnReddit");
      if (autoOpenOnReddit) {
        openOverlay();
      }
    } catch {
      // Ignore storage errors if extension reloaded.
    }
  })();
})();
