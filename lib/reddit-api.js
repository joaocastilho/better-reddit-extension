const IMAGE_EXT_RE = /\.(?:jpe?g|png|webp|gif|avif)(?:\?.*)?$/i;
const VIDEO_EXT_RE = /\.(?:mp4|webm|m4v)(?:\?.*)?$/i;
const GIFV_RE = /\.gifv(?:\?.*)?$/i;

function unescapeUrl(url) {
  if (!url || typeof url !== "string") return "";
  return url.replaceAll("&amp;", "&");
}

function normalizeUrlToHttps(url) {
  const clean = unescapeUrl(url).trim();
  if (!clean) return "";
  if (clean.startsWith("//")) return `https:${clean}`;
  if (clean.startsWith("/")) return `https://www.reddit.com${clean}`;
  return clean;
}

export function parseFeedTarget(rawInput) {
  const trimmed = (rawInput || "").trim();
  if (!trimmed || trimmed === "/" || trimmed.toLowerCase() === "home") {
    return {
      kind: "listing",
      jsonUrl: "https://www.reddit.com/.json?raw_json=1&limit=40",
      label: "Home",
      canonicalInput: "home",
      subreddit: ""
    };
  }

  let url;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      url = new URL(trimmed);
    } catch {
      return parseFeedTarget("r/popular");
    }
  } else {
    let path = trimmed;
    if (/^\/?r\//i.test(path)) {
      path = path.startsWith("/") ? path : `/${path}`;
    } else if (/^\/?u(ser)?\//i.test(path)) {
      path = path.startsWith("/") ? path : `/${path}`;
    } else if (path.startsWith("/")) {
      // keep as-is
    } else {
      path = `/r/${path.replace(/^\/+/, "")}`;
    }
    url = new URL(path, "https://www.reddit.com");
  }

  // Always normalize to www.reddit.com for consistent JSON API responses.
  const normalized = new URL(url.pathname + url.search, "https://www.reddit.com");
  const pathname = normalized.pathname.replace(/\/+$/, "") || "/";

  // Check for single post permalink: /r/<sub>/comments/<id>/...
  const postMatch = pathname.match(/^\/r\/([^/]+)\/comments\/([^/]+)/i);
  if (postMatch) {
    const sub = postMatch[1];
    const postId = postMatch[2];
    const postJsonUrl = `https://www.reddit.com/r/${encodeURIComponent(sub)}/comments/${encodeURIComponent(postId)}.json?raw_json=1&limit=1`;
    const listingJsonUrl = `https://www.reddit.com/r/${encodeURIComponent(sub)}.json?raw_json=1&limit=40`;
    return {
      kind: "post",
      postId,
      subreddit: `r/${sub}`,
      postJsonUrl,
      listingJsonUrl,
      label: `r/${sub}`,
      canonicalInput: `r/${sub}`
    };
  }

  const basePath = pathname === "/" ? "/.json" : `${pathname.replace(/\.json$/i, "")}.json`;
  const jsonUrlObj = new URL(basePath, "https://www.reddit.com");
  for (const [key, val] of normalized.searchParams.entries()) {
    if (key !== "after" && key !== "raw_json" && key !== "limit") {
      jsonUrlObj.searchParams.set(key, val);
    }
  }
  jsonUrlObj.searchParams.set("raw_json", "1");
  jsonUrlObj.searchParams.set("limit", "40");

  const subMatch = pathname.match(/^\/r\/([^/]+)/i);
  const userMatch = pathname.match(/^\/u(?:ser)?\/([^/]+)/i);
  let label = "Home";
  let canonicalInput = "home";
  let subreddit = "";

  if (subMatch) {
    subreddit = `r/${subMatch[1]}`;
    label = subreddit;
    canonicalInput = pathname.replace(/^\//, "");
  } else if (userMatch) {
    label = `u/${userMatch[1]}`;
    canonicalInput = pathname.replace(/^\//, "");
  } else if (pathname.startsWith("/search")) {
    const q = normalized.searchParams.get("q") || "";
    label = q ? `Search: ${q}` : "Search";
    canonicalInput = `search?q=${encodeURIComponent(q)}`;
  } else if (pathname !== "/") {
    label = pathname.replace(/^\//, "");
    canonicalInput = label;
  }

  return {
    kind: "listing",
    jsonUrl: jsonUrlObj.href,
    label,
    canonicalInput,
    subreddit
  };
}

function buildAudioCandidates(videoUrl) {
  try {
    const parsed = new URL(videoUrl);
    if (!parsed.hostname.endsWith("redd.it")) return [];
    const baseDir = parsed.pathname.slice(0, parsed.pathname.lastIndexOf("/") + 1);
    const origin = parsed.origin;
    return [
      `${origin}${baseDir}CMAF_AUDIO_128.mp4`,
      `${origin}${baseDir}CMAF_AUDIO_64.mp4`,
      `${origin}${baseDir}DASH_AUDIO_128.mp4`,
      `${origin}${baseDir}DASH_AUDIO_64.mp4`,
      `${origin}${baseDir}DASH_audio.mp4`
    ];
  } catch {
    return [];
  }
}

function extractPreviewImage(source) {
  const image = source?.preview?.images?.[0];
  if (!image) return "";
  if (image.variants?.gif?.source?.url) {
    return normalizeUrlToHttps(image.variants.gif.source.url);
  }
  if (image.source?.url) {
    return normalizeUrlToHttps(image.source.url);
  }
  const resolutions = image.resolutions;
  if (Array.isArray(resolutions) && resolutions.length > 0) {
    return normalizeUrlToHttps(resolutions[resolutions.length - 1].url);
  }
  return "";
}

function extractMedia(source) {
  if (!source) {
    return { type: "text", html: "", markdown: "" };
  }

  // 1. Multi-image Gallery
  if (source.is_gallery && source.gallery_data?.items?.length && source.media_metadata) {
    const items = [];
    for (const item of source.gallery_data.items) {
      const meta = source.media_metadata[item.media_id];
      if (!meta || meta.status === "failed") continue;
      let url = "";
      if (meta.s?.u) url = normalizeUrlToHttps(meta.s.u);
      else if (meta.s?.gif) url = normalizeUrlToHttps(meta.s.gif);
      else if (Array.isArray(meta.p) && meta.p.length > 0) {
        url = normalizeUrlToHttps(meta.p[meta.p.length - 1].u);
      }
      if (!url) continue;
      items.push({
        url,
        caption: item.caption || "",
        width: meta.s?.x || 0,
        height: meta.s?.y || 0
      });
    }
    if (items.length === 1) {
      return {
        type: "image",
        url: items[0].url,
        width: items[0].width,
        height: items[0].height,
        caption: items[0].caption
      };
    }
    if (items.length > 1) {
      return { type: "gallery", items };
    }
  }

  // 2. Native Reddit Video
  const rv = source.secure_media?.reddit_video || source.media?.reddit_video;
  if ((source.is_video || rv) && rv?.fallback_url) {
    const videoUrl = normalizeUrlToHttps(rv.fallback_url);
    const hasAudio = rv.has_audio !== false && !rv.is_gif;
    return {
      type: "video",
      videoUrl,
      audioUrls: hasAudio ? buildAudioCandidates(videoUrl) : [],
      posterUrl: extractPreviewImage(source),
      width: rv.width || 0,
      height: rv.height || 0,
      isGif: Boolean(rv.is_gif),
      duration: Number(rv.duration) || 0
    };
  }

  // 3. Reddit Video Preview (e.g., Gfycat, Imgur GIF, RedGIFs)
  const previewVideo = source.preview?.reddit_video_preview;
  if (previewVideo?.fallback_url) {
    const videoUrl = normalizeUrlToHttps(previewVideo.fallback_url);
    return {
      type: "video",
      videoUrl,
      audioUrls: [],
      posterUrl: extractPreviewImage(source),
      width: previewVideo.width || 0,
      height: previewVideo.height || 0,
      isGif: Boolean(previewVideo.is_gif ?? true),
      duration: Number(previewVideo.duration) || 0
    };
  }

  const destUrl = normalizeUrlToHttps(source.url_overridden_by_dest || source.url || "");

  // 4. Imgur .gifv -> .mp4 or direct video URL
  if (destUrl && GIFV_RE.test(destUrl)) {
    return {
      type: "video",
      videoUrl: destUrl.replace(GIFV_RE, ".mp4"),
      audioUrls: [],
      posterUrl: extractPreviewImage(source),
      width: 0,
      height: 0,
      isGif: true,
      duration: 0
    };
  }
  if (destUrl && VIDEO_EXT_RE.test(destUrl)) {
    return {
      type: "video",
      videoUrl: destUrl,
      audioUrls: [],
      posterUrl: extractPreviewImage(source),
      width: 0,
      height: 0,
      isGif: false,
      duration: 0
    };
  }

  // 5. Direct Image
  if (
    destUrl &&
    (source.post_hint === "image" ||
      IMAGE_EXT_RE.test(destUrl) ||
      /^https?:\/\/i\.redd\.it\//i.test(destUrl))
  ) {
    return {
      type: "image",
      url: destUrl,
      fallbackUrl: extractPreviewImage(source),
      width: source.preview?.images?.[0]?.source?.width || 0,
      height: source.preview?.images?.[0]?.source?.height || 0
    };
  }

  // 6. Self / Text Post
  if (source.is_self || (!destUrl && (source.selftext_html || source.selftext))) {
    const previewImg = extractPreviewImage(source);
    return {
      type: "text",
      html: source.selftext_html || "",
      markdown: source.selftext || "",
      previewUrl: previewImg
    };
  }

  // 7. External Link (with high-res preview if available)
  let domain = source.domain || "";
  if (!domain && destUrl) {
    try {
      domain = new URL(destUrl).hostname.replace(/^www\./, "");
    } catch {
      domain = "";
    }
  }
  return {
    type: "link",
    url: destUrl,
    domain,
    previewUrl: extractPreviewImage(source),
    html: source.selftext_html || ""
  };
}

export function normalizeRedditPost(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (raw.promoted || raw.is_sponsored || raw.ad_business) return null;

  const contentSource =
    Array.isArray(raw.crosspost_parent_list) && raw.crosspost_parent_list.length > 0
      ? raw.crosspost_parent_list[0]
      : raw;

  const subPrefixed =
    raw.subreddit_name_prefixed ||
    (raw.subreddit ? `r/${raw.subreddit}` : "r/reddit");

  const authorRaw = raw.author || "[deleted]";
  const author = authorRaw.startsWith("u/") ? authorRaw : `u/${authorRaw}`;

  const permalink = raw.permalink
    ? `https://www.reddit.com${raw.permalink.startsWith("/") ? "" : "/"}${raw.permalink}`
    : normalizeUrlToHttps(raw.url || "https://www.reddit.com");

  return {
    id: String(raw.id || raw.name || permalink),
    title: String(raw.title || "").trim() || "(Untitled post)",
    author,
    subreddit: subPrefixed,
    createdUtc: Number(raw.created_utc) || 0,
    permalink,
    over18: Boolean(raw.over_18),
    spoiler: Boolean(raw.spoiler),
    stickied: Boolean(raw.stickied),
    media: extractMedia(contentSource)
  };
}

async function fetchJsonDirect(url, credentialsMode) {
  const response = await fetch(url, {
    credentials: credentialsMode,
    headers: {
      Accept: "application/json"
    }
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("json")) {
    throw new Error("Non-JSON response from Reddit");
  }
  return await response.json();
}

export async function fetchRedditJson(url) {
  const attempts = [
    () => fetchJsonDirect(url, "include"),
    () => fetchJsonDirect(url, "omit"),
    () => fetchJsonDirect(url.replace("https://www.reddit.com", "https://old.reddit.com"), "omit")
  ];

  let lastErr = null;
  for (const attempt of attempts) {
    try {
      return await attempt();
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("Failed to load Reddit feed");
}

export async function fetchListingPage(
  baseJsonUrl,
  { after = "", hideNsfw = true, fetcher = fetchRedditJson } = {}
) {
  const urlObj = new URL(baseJsonUrl);
  if (after) {
    urlObj.searchParams.set("after", after);
  } else {
    urlObj.searchParams.delete("after");
  }

  const payload = await fetcher(urlObj.href);
  const listing = Array.isArray(payload) ? payload[0]?.data : payload?.data;
  const children = Array.isArray(listing?.children) ? listing.children : [];

  const posts = [];
  for (const child of children) {
    if (!child || (child.kind && child.kind !== "t3")) continue;
    const normalized = normalizeRedditPost(child.data);
    if (!normalized) continue;
    if (hideNsfw && normalized.over18) continue;
    posts.push(normalized);
  }

  return {
    posts,
    after: listing?.after || ""
  };
}

export async function fetchSinglePost(postJsonUrl, { fetcher = fetchRedditJson } = {}) {
  const payload = await fetcher(postJsonUrl);
  const postData = Array.isArray(payload)
    ? payload[0]?.data?.children?.[0]?.data
    : payload?.data?.children?.[0]?.data;
  return normalizeRedditPost(postData);
}
