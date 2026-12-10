const ALLOWED_ELEMENTS = [
  "p", "br", "strong", "b", "em", "i", "u", "s", "del",
  "a", "ul", "ol", "li", "blockquote", "pre", "code",
  "h1", "h2", "h3", "h4", "hr",
  "table", "thead", "tbody", "tr", "th", "td",
  "sup", "sub", "span", "div"
];

const ALLOWED_ELEMENT_SET = new Set(ALLOWED_ELEMENTS);
const ALLOWED_ATTRIBUTES = ["href", "title"];
const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

function isSafeHref(rawHref) {
  if (!rawHref || typeof rawHref !== "string") return false;
  try {
    const parsed = new URL(rawHref, "https://www.reddit.com");
    return ALLOWED_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
}

function decorateSanitizedLinks(container) {
  const links = container.querySelectorAll("a[href]");
  for (const link of links) {
    const raw = link.getAttribute("href");
    if (!isSafeHref(raw)) {
      link.removeAttribute("href");
      continue;
    }
    const resolved = new URL(raw, "https://www.reddit.com").href;
    link.setAttribute("href", resolved);
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener noreferrer");
  }
}

function sanitizeNodeFallback(node, targetDoc) {
  if (node.nodeType === Node.TEXT_NODE) {
    return targetDoc.createTextNode(node.nodeValue || "");
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }
  const tag = node.tagName.toLowerCase();
  if (!ALLOWED_ELEMENT_SET.has(tag)) {
    // Match native Sanitizer API: strip disallowed elements along with their content.
    return null;
  }
  const cleanEl = targetDoc.createElement(tag);
  for (const attr of ALLOWED_ATTRIBUTES) {
    if (!node.hasAttribute(attr)) continue;
    const val = node.getAttribute(attr);
    if (attr === "href" && !isSafeHref(val)) continue;
    cleanEl.setAttribute(attr, val);
  }
  for (const child of node.childNodes) {
    const cleanChild = sanitizeNodeFallback(child, targetDoc);
    if (cleanChild) cleanEl.appendChild(cleanChild);
  }
  return cleanEl;
}

export function setSanitizedHTML(container, untrustedHtml) {
  if (!container) return;
  const html = typeof untrustedHtml === "string" ? untrustedHtml : "";
  if (!html.trim()) {
    container.replaceChildren();
    return;
  }

  if ("setHTML" in Element.prototype) {
    try {
      container.setHTML(html, {
        sanitizer: {
          elements: ALLOWED_ELEMENTS,
          attributes: ALLOWED_ATTRIBUTES
        }
      });
      decorateSanitizedLinks(container);
      return;
    } catch {
      // Fall through to DOMParser allowlist fallback if browser rejects options.
    }
  }

  const parser = new DOMParser();
  const parsedDoc = parser.parseFromString(html, "text/html");
  const frag = document.createDocumentFragment();
  for (const child of parsedDoc.body.childNodes) {
    const cleanChild = sanitizeNodeFallback(child, document);
    if (cleanChild) frag.appendChild(cleanChild);
  }
  container.replaceChildren(frag);
  decorateSanitizedLinks(container);
}
