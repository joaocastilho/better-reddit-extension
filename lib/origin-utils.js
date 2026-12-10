const REDDIT_REFERENCE_URL = "https://www.reddit.com";
const REDDIT_SITE_DOMAIN = "reddit.com";

function extractUrlString(candidate) {
  if (typeof candidate === "string") return candidate;
  if (typeof MessageEvent !== "undefined" && candidate instanceof MessageEvent) {
    return candidate.origin;
  }
  if (candidate === globalThis) {
    return globalThis.location?.href ?? "";
  }
  return candidate?.href ?? "";
}

function extractOrigin(candidate) {
  try {
    return Origin.from(candidate);
  } catch (err) {
    if (typeof MessageEvent !== "undefined" && candidate instanceof MessageEvent) {
      return Origin.from(candidate.origin);
    }
    throw err;
  }
}

export function isTrustedSameOrigin(candidate, trustedUrl) {
  try {
    if ("Origin" in globalThis) {
      return extractOrigin(candidate).isSameOrigin(Origin.from(trustedUrl));
    }
    const candidateUrl = new URL(extractUrlString(candidate));
    const trusted = new URL(trustedUrl);
    return candidateUrl.origin !== "null" && candidateUrl.origin === trusted.origin;
  } catch {
    return false;
  }
}

export function isTrustedRedditSite(candidate) {
  try {
    if ("Origin" in globalThis) {
      return extractOrigin(candidate).isSameSite(Origin.from(REDDIT_REFERENCE_URL));
    }
    const candidateUrl = new URL(extractUrlString(candidate));
    const trusted = new URL(REDDIT_REFERENCE_URL);
    return (
      candidateUrl.origin !== "null" &&
      candidateUrl.protocol === trusted.protocol &&
      (candidateUrl.hostname === REDDIT_SITE_DOMAIN ||
        candidateUrl.hostname.endsWith(`.${REDDIT_SITE_DOMAIN}`))
    );
  } catch {
    return false;
  }
}
