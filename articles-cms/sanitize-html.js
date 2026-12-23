// Allowlist-based HTML tokenizer & sanitizer for Świadek Dziejów Articles CMS.
// Zero external dependencies. Synthesizes clean HTML exclusively from validated
// tag/attribute tokens so nested tag tricks, entity-obfuscated schemes, event
// handlers, SVG/script payloads, and fixed-overlay styles cannot survive.

const ALLOWED_TAGS = new Set([
  "h2", "h3", "h4", "h5", "h6",
  "p", "ul", "ol", "li", "blockquote",
  "strong", "em", "b", "i", "u", "s", "mark", "small",
  "a", "img", "figure", "figcaption",
  "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption",
  "code", "pre", "hr", "br",
  "details", "summary", "sup", "sub", "cite", "time", "abbr",
  "span", "div", "section", "aside",
  "iframe",
]);

const VOID_TAGS = new Set(["br", "hr", "img"]);

// Elements whose entire inner subtree/raw text must be discarded.
const DROP_WITH_CONTENT = new Set([
  "script", "style", "svg", "math", "object", "embed", "applet",
  "template", "noscript", "textarea", "xmp", "noembed", "noframes",
  "form", "head", "title", "select", "button",
]);

const RESERVED_DOM_IDS = new Set([
  "top",
  "main",
  "main-content",
  "siteheader",
  "sitelinks",
  "navlinks",
  "navtoggle",
  "articlesgrid",
  "articleslistgrid",
  "featuredwrap",
  "articlesearch",
  "filterstatus",
  "marquee",
  "editorialquote",
  "year",
  "printworkshop",
  "swiadekanalytics",
  "sdtrack",
  "mumrotrack",
  "document",
  "window",
  "location",
  "navigator",
  "history",
  "screen",
  "constructor",
  "prototype",
  "__proto__",
]);

const GLOBAL_ATTRS = new Set(["class", "id", "lang", "title", "aria-label", "aria-hidden", "role"]);

const TAG_ATTRS = {
  a: new Set(["href", "target", "rel"]),
  img: new Set(["src", "srcset", "sizes", "alt", "width", "height", "loading", "decoding"]),
  iframe: new Set(["src", "title", "loading", "allow", "allowfullscreen", "referrerpolicy", "width", "height"]),
  th: new Set(["colspan", "rowspan", "scope"]),
  td: new Set(["colspan", "rowspan"]),
  ol: new Set(["start", "reversed", "type"]),
  time: new Set(["datetime"]),
  details: new Set(["open"]),
  abbr: new Set(["title"]),
  blockquote: new Set(["cite"]),
};

const STYLE_ALLOWED_TAGS = new Set(["div", "figure", "figcaption", "img", "span", "table", "th", "td", "p"]);

const SAFE_STYLE_PROPS = new Set([
  "margin", "margin-top", "margin-right", "margin-bottom", "margin-left",
  "margin-inline", "margin-block",
  "max-width", "width", "height", "aspect-ratio", "border-radius", "text-align",
]);

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  colon: ":",
  tab: "\t",
  newline: "\n",
  sol: "/",
  bsol: "\\",
  lpar: "(",
  rpar: ")",
  semi: ";",
};

export function decodeHtmlEntities(input) {
  return String(input ?? "").replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);?/g, (full, entity) => {
    if (entity[0] === "#") {
      const isHex = entity[1] === "x" || entity[1] === "X";
      const code = Number.parseInt(isHex ? entity.slice(2) : entity.slice(1), isHex ? 16 : 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return "";
      try {
        return String.fromCodePoint(code);
      } catch {
        return "";
      }
    }
    const lower = entity.toLowerCase();
    if (Object.hasOwn(NAMED_ENTITIES, lower)) {
      return NAMED_ENTITIES[lower];
    }
    return full;
  });
}

function escapeText(text) {
  // Preserve well-formed character references while escaping raw & < >.
  return String(text ?? "")
    .replace(/&(?!(?:#[0-9]{1,7}|#x[0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});)/g, "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeAttrValue(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;")
    .replaceAll("`", "&#096;");
}

function normalizeUrlForCheck(rawUrl) {
  const decoded = decodeHtmlEntities(rawUrl);
  // Strip ASCII control chars and whitespace obfuscations (e.g. java\tscript:)
  return decoded.replace(/[\u0000-\u0020\u007f]+/g, "");
}

export function sanitizeUrl(rawUrl, { allowHttp = false, allowMailto = false, allowHash = false, allowSafeDataImage = false } = {}) {
  const raw = String(rawUrl ?? "").trim();
  if (!raw) return null;

  const decoded = decodeHtmlEntities(raw).replace(/[\u0000-\u001f\u007f]+/g, "").trim();
  if (!decoded) return null;

  const compact = normalizeUrlForCheck(raw).toLowerCase();

  // Explicitly block dangerous schemes
  if (
    compact.startsWith("javascript:") ||
    compact.startsWith("vbscript:") ||
    compact.startsWith("file:") ||
    compact.startsWith("blob:")
  ) {
    return null;
  }

  if (compact.startsWith("data:")) {
    if (
      allowSafeDataImage &&
      /^data:image\/(?:webp|png|jpeg|jpg|gif);base64,[a-z0-9+/=\s]+$/i.test(decoded)
    ) {
      return decoded.replace(/\s+/g, "");
    }
    return null;
  }

  // Root-relative path (must NOT start with // protocol-relative!)
  if (decoded.startsWith("/") && !decoded.startsWith("//") && !decoded.startsWith("/\\")) {
    return decoded;
  }

  if (allowHash && decoded.startsWith("#")) {
    const fragment = decoded.slice(1).replace(/[^a-zA-Z0-9_-]/g, "");
    return fragment ? `#${fragment}` : null;
  }

  if (allowMailto && compact.startsWith("mailto:")) {
    const addr = decoded.slice(7).trim();
    if (/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(addr)) {
      return `mailto:${addr}`;
    }
    return null;
  }

  try {
    const parsed = new URL(decoded);
    if (parsed.protocol === "https:") return parsed.toString();
    if (allowHttp && parsed.protocol === "http:") return parsed.toString();
  } catch {
    return null;
  }

  return null;
}

function sanitizeSrcset(rawSrcset) {
  const candidates = String(rawSrcset ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

  const valid = [];
  for (const entry of candidates) {
    const parts = entry.split(/\s+/);
    const url = sanitizeUrl(parts[0], { allowHttp: false, allowSafeDataImage: false });
    if (!url) continue;
    const descriptor = parts[1] && /^\d+(?:\.\d+)?[wx]$/.test(parts[1]) ? ` ${parts[1]}` : "";
    valid.push(`${url}${descriptor}`);
  }
  return valid.length ? valid.join(", ") : null;
}

export function sanitizeYouTubeEmbedUrl(rawUrl) {
  const decoded = decodeHtmlEntities(String(rawUrl ?? "")).trim();
  if (!decoded) return null;
  try {
    const parsed = new URL(decoded);
    if (parsed.protocol !== "https:") return null;
    if (parsed.hostname !== "www.youtube.com" && parsed.hostname !== "www.youtube-nocookie.com") {
      return null;
    }
    const match = parsed.pathname.match(/^\/embed\/([A-Za-z0-9_-]{11})\/?$/);
    if (!match) return null;
    const id = match[1];
    const cleanParams = new URLSearchParams();
    const start = parsed.searchParams.get("start");
    if (start && /^\d{1,6}$/.test(start)) cleanParams.set("start", start);
    cleanParams.set("rel", "0");
    const qs = cleanParams.toString();
    return `https://www.youtube-nocookie.com/embed/${id}${qs ? `?${qs}` : ""}`;
  } catch {
    return null;
  }
}

function sanitizeStyle(rawStyle) {
  const decoded = decodeHtmlEntities(String(rawStyle ?? ""))
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\\/g, "");
  const declarations = decoded.split(";");
  const safe = [];

  for (const decl of declarations) {
    const colonIdx = decl.indexOf(":");
    if (colonIdx <= 0) continue;
    const prop = decl.slice(0, colonIdx).trim().toLowerCase();
    const val = decl.slice(colonIdx + 1).trim();
    if (!val || val.length > 80) continue;
    const lowerVal = val.toLowerCase();

    if (
      lowerVal.includes("url(") ||
      lowerVal.includes("expression(") ||
      lowerVal.includes("javascript:") ||
      lowerVal.includes("image-set(") ||
      lowerVal.includes("@import") ||
      lowerVal.includes("behavior") ||
      lowerVal.includes("-moz-binding") ||
      /[<>;"'`]/.test(val)
    ) {
      continue;
    }

    if (prop === "display") {
      if (lowerVal === "block" || lowerVal === "inline-block") {
        safe.push(`display:${lowerVal}`);
      }
      continue;
    }

    if (prop === "border") {
      if (lowerVal === "0" || lowerVal === "none") {
        safe.push(`border:${lowerVal}`);
      }
      continue;
    }

    if (SAFE_STYLE_PROPS.has(prop) && /^[a-zA-Z0-9.%#,\s/-]+$/.test(val)) {
      safe.push(`${prop}:${val}`);
    }
  }

  return safe.length ? safe.join(";") : null;
}

function parseAttributes(attrSource) {
  const attrs = new Map();
  let i = 0;
  const len = attrSource.length;

  while (i < len) {
    // Skip whitespace and stray slashes between attributes
    while (i < len && (/[\s/]/.test(attrSource[i]))) i += 1;
    if (i >= len) break;

    const nameStart = i;
    while (i < len && !/[\s=/>"'`]/.test(attrSource[i])) i += 1;
    const rawName = attrSource.slice(nameStart, i).toLowerCase();

    if (!rawName) {
      i += 1;
      continue;
    }

    while (i < len && /\s/.test(attrSource[i])) i += 1;

    let rawValue = "";
    if (i < len && attrSource[i] === "=") {
      i += 1;
      while (i < len && /\s/.test(attrSource[i])) i += 1;
      if (i < len && (attrSource[i] === '"' || attrSource[i] === "'")) {
        const quote = attrSource[i];
        i += 1;
        const valStart = i;
        while (i < len && attrSource[i] !== quote) i += 1;
        rawValue = attrSource.slice(valStart, i);
        if (i < len && attrSource[i] === quote) i += 1;
      } else {
        const valStart = i;
        while (i < len && !/[\s>]/.test(attrSource[i])) i += 1;
        rawValue = attrSource.slice(valStart, i);
      }
    }

    if (/^[a-z][a-z0-9:-]*$/.test(rawName) && !rawName.startsWith("on")) {
      attrs.set(rawName, rawValue);
    }
  }

  return attrs;
}

function filterAttributes(tag, parsedAttrs) {
  const allowedTagAttrs = TAG_ATTRS[tag];
  const out = [];

  if (tag === "iframe") {
    if (parsedAttrs.has("srcdoc")) return null;
    const safeSrc = sanitizeYouTubeEmbedUrl(parsedAttrs.get("src"));
    if (!safeSrc) return null;
    out.push(["src", safeSrc]);
    const title = decodeHtmlEntities(parsedAttrs.get("title") || "Film YouTube").trim().slice(0, 180) || "Film YouTube";
    out.push(["title", title]);
    out.push(["loading", "lazy"]);
    out.push(["allow", "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"]);
    out.push(["allowfullscreen", ""]);
    out.push(["referrerpolicy", "strict-origin-when-cross-origin"]);
    return out;
  }

  let hasBlankTarget = false;

  for (const [name, rawVal] of parsedAttrs.entries()) {
    const isGlobal = GLOBAL_ATTRS.has(name);
    const isTagAllowed = allowedTagAttrs?.has(name) || false;
    const isStyle = name === "style" && STYLE_ALLOWED_TAGS.has(tag);

    if (!isGlobal && !isTagAllowed && !isStyle) continue;

    const decoded = decodeHtmlEntities(rawVal).trim();

    if (name === "class") {
      const classes = decoded
        .split(/\s+/)
        .filter((token) => /^[a-zA-Z0-9_-]{1,64}$/.test(token));
      if (classes.length) out.push(["class", classes.join(" ")]);
      continue;
    }

    if (name === "id") {
      // Avoid DOM clobbering of page/analytics globals while keeping valid anchor ids
      const cleanId = decoded.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 120);
      const lowerId = cleanId.toLowerCase();
      if (cleanId && !cleanId.startsWith("__") && !RESERVED_DOM_IDS.has(lowerId)) {
        out.push(["id", cleanId]);
      }
      continue;
    }

    if (name === "href") {
      const safeHref = sanitizeUrl(rawVal, { allowHttp: true, allowMailto: true, allowHash: true });
      out.push(["href", safeHref || "#"]);
      continue;
    }

    if (name === "cite") {
      const safeCite = sanitizeUrl(rawVal, { allowHttp: true });
      if (safeCite) out.push(["cite", safeCite]);
      continue;
    }

    if (name === "src" && tag === "img") {
      const safeSrc = sanitizeUrl(rawVal, { allowHttp: false, allowSafeDataImage: true });
      if (!safeSrc) return null; // Drop <img> with unsafe/missing src
      out.push(["src", safeSrc]);
      continue;
    }

    if (name === "srcset" && tag === "img") {
      const safeSrcset = sanitizeSrcset(rawVal);
      if (safeSrcset) out.push(["srcset", safeSrcset]);
      continue;
    }

    if ((name === "width" || name === "height") && (tag === "img" || tag === "th" || tag === "td")) {
      if (/^\d{1,5}$/.test(decoded) && Number(decoded) > 0) {
        out.push([name, decoded]);
      }
      continue;
    }

    if (name === "loading" && tag === "img") {
      if (decoded === "lazy" || decoded === "eager") out.push(["loading", decoded]);
      continue;
    }

    if (name === "decoding" && tag === "img") {
      if (decoded === "async" || decoded === "sync" || decoded === "auto") out.push(["decoding", decoded]);
      continue;
    }

    if (name === "target" && tag === "a") {
      if (decoded === "_blank") {
        hasBlankTarget = true;
        out.push(["target", "_blank"]);
      }
      continue;
    }

    if (name === "rel" && tag === "a") {
      continue; // Handled uniformly below
    }

    if (name === "colspan" || name === "rowspan") {
      if (/^\d{1,2}$/.test(decoded) && Number(decoded) >= 1 && Number(decoded) <= 20) {
        out.push([name, decoded]);
      }
      continue;
    }

    if (name === "scope" && tag === "th") {
      if (["col", "row", "colgroup", "rowgroup"].includes(decoded)) {
        out.push(["scope", decoded]);
      }
      continue;
    }

    if (name === "open" && tag === "details") {
      out.push(["open", ""]);
      continue;
    }

    if (name === "reversed" && tag === "ol") {
      out.push(["reversed", ""]);
      continue;
    }

    if (name === "start" && tag === "ol") {
      if (/^-?\d{1,6}$/.test(decoded)) out.push(["start", decoded]);
      continue;
    }

    if (name === "aria-hidden") {
      if (decoded === "true" || decoded === "false") out.push(["aria-hidden", decoded]);
      continue;
    }

    if (name === "style") {
      const safeCss = sanitizeStyle(rawVal);
      if (safeCss) out.push(["style", safeCss]);
      continue;
    }

    out.push([name, decoded.slice(0, 500)]);
  }

  if (tag === "img" && !out.some(([k]) => k === "src")) {
    return null;
  }
  if (tag === "img" && !out.some(([k]) => k === "alt")) {
    out.push(["alt", ""]);
  }
  if (tag === "a" && hasBlankTarget) {
    out.push(["rel", "noopener noreferrer"]);
  } else if (tag === "a" && parsedAttrs.has("rel")) {
    const safeRels = decodeHtmlEntities(parsedAttrs.get("rel"))
      .toLowerCase()
      .split(/\s+/)
      .filter((r) => ["noopener", "noreferrer", "nofollow", "ugc", "sponsored"].includes(r));
    if (safeRels.length) out.push(["rel", [...new Set(safeRels)].join(" ")]);
  }

  return out;
}

function findTagEnd(html, startIndex) {
  let quote = null;
  for (let i = startIndex; i < html.length; i += 1) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "<") {
      // Malformed unclosed tag before another '<' -> treat earlier '<' as text!
      return -1;
    }
    if (ch === ">") {
      return i;
    }
  }
  return -1;
}

export function sanitizeHtml(input) {
  const html = String(input ?? "");
  if (!html) return "";

  const output = [];
  const openStack = [];
  let i = 0;
  const len = html.length;

  while (i < len) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      output.push(escapeText(html.slice(i)));
      break;
    }

    if (lt > i) {
      output.push(escapeText(html.slice(i, lt)));
    }

    // HTML comment <!-- ... -->
    if (html.startsWith("<!--", lt)) {
      const closeComment = html.indexOf("-->", lt + 4);
      i = closeComment === -1 ? len : closeComment + 3;
      continue;
    }

    // Doctype / CDATA / processing instruction
    if (html[lt + 1] === "!" || html[lt + 1] === "?") {
      const gt = html.indexOf(">", lt + 2);
      i = gt === -1 ? len : gt + 1;
      continue;
    }

    const gt = findTagEnd(html, lt + 1);
    if (gt === -1) {
      // Not a well-formed tag (e.g. "<sc<script>" or trailing unclosed "<script")
      // If it looks like an unclosed dangerous tag at EOF (e.g. "<script src=x"), drop to EOF!
      const tailNameMatch = html.slice(lt + 1, lt + 64).match(/^\/?\s*([a-zA-Z][a-zA-Z0-9:-]*)/);
      if (tailNameMatch && DROP_WITH_CONTENT.has(tailNameMatch[1].toLowerCase())) {
        const nextLt = html.indexOf("<", lt + 1);
        if (nextLt === -1) break;
      }
      output.push("&lt;");
      i = lt + 1;
      continue;
    }

    const inside = html.slice(lt + 1, gt).trim();
    i = gt + 1;

    if (!inside) {
      output.push("&lt;&gt;");
      continue;
    }

    const isClosing = inside.startsWith("/");
    const body = isClosing ? inside.slice(1).trim() : inside;
    const nameMatch = body.match(/^([a-zA-Z][a-zA-Z0-9:-]*)/);

    if (!nameMatch) {
      output.push(escapeText(`<${inside}>`));
      continue;
    }

    let rawTag = nameMatch[1].toLowerCase();
    // Downgrade H1 in body copy to H2 so article page retains a single H1
    if (rawTag === "h1") rawTag = "h2";

    if (DROP_WITH_CONTENT.has(rawTag)) {
      if (!isClosing && !body.endsWith("/")) {
        // Consume everything until matching closing tag </rawTag...>
        const closeRegex = new RegExp(`<\\/\\s*${rawTag}(?:[\\s>/]|$)`, "ig");
        closeRegex.lastIndex = i;
        const closeMatch = closeRegex.exec(html);
        if (closeMatch) {
          const closeGt = html.indexOf(">", closeMatch.index);
          i = closeGt === -1 ? len : closeGt + 1;
        } else {
          // Unclosed <script> / <style> / <svg> -> drop remainder for safety
          break;
        }
      }
      continue;
    }

    if (!ALLOWED_TAGS.has(rawTag)) {
      // Strip disallowed wrapper tag, keep inner text for benign inline wrappers (e.g. <font>, <span>)
      continue;
    }

    if (isClosing) {
      if (VOID_TAGS.has(rawTag)) continue;
      const stackIdx = openStack.lastIndexOf(rawTag);
      if (stackIdx !== -1) {
        while (openStack.length > stackIdx) {
          const closed = openStack.pop();
          output.push(`</${closed}>`);
        }
      }
      continue;
    }

    const attrPart = body.slice(nameMatch[0].length);
    const parsedAttrs = parseAttributes(attrPart);
    const filteredAttrs = filterAttributes(rawTag, parsedAttrs);

    if (filteredAttrs === null) {
      // Disallowed iframe or broken/unsafe img: if iframe, also skip until </iframe>
      if (rawTag === "iframe" && !body.endsWith("/")) {
        const closeIframe = /<\/\s*iframe(?:[\s>/]|$)/gi;
        closeIframe.lastIndex = i;
        const m = closeIframe.exec(html);
        if (m) {
          const closeGt = html.indexOf(">", m.index);
          i = closeGt === -1 ? len : closeGt + 1;
        }
      }
      continue;
    }

    const attrStr = filteredAttrs
      .map(([k, v]) => (v === "" && (k === "allowfullscreen" || k === "open" || k === "reversed") ? ` ${k}` : ` ${k}="${escapeAttrValue(v)}"`))
      .join("");

    output.push(`<${rawTag}${attrStr}>`);

    if (!VOID_TAGS.has(rawTag)) {
      if (rawTag === "iframe") {
        // Consume any fallback inside <iframe>...</iframe> and close immediately
        if (!body.endsWith("/")) {
          const closeIframe = /<\/\s*iframe(?:[\s>/]|$)/gi;
          closeIframe.lastIndex = i;
          const m = closeIframe.exec(html);
          if (m) {
            const closeGt = html.indexOf(">", m.index);
            i = closeGt === -1 ? len : closeGt + 1;
          }
        }
        output.push("</iframe>");
      } else {
        openStack.push(rawTag);
      }
    }
  }

  while (openStack.length > 0) {
    output.push(`</${openStack.pop()}>`);
  }

  return output.join("");
}
