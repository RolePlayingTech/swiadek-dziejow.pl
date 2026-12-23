import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { articleMedia, articleTopicFallback } from "./article-media.js";
import {
  HISTORIA_POLSKI_CHAPTERS,
  HISTORIA_TECHNOLOGII_EPOCHS,
  INTERACTIVE_MODULES,
  SITE_IDENTITY,
} from "./llms-catalog.js";
import { decodeHtmlEntities, sanitizeHtml, sanitizeUrl } from "./sanitize-html.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_HTML_DIR = path.resolve(__dirname, "..", "html");
const STATIC_SITEMAP_FILES = [
  { locPath: "/sitemap-pages.xml", relFile: "sitemap-pages.xml" },
  {
    locPath: "/historia-polski/sitemap-historia-polski.xml",
    relFile: path.join("historia-polski", "sitemap-historia-polski.xml"),
  },
  {
    locPath: "/historia-technologii/sitemap.xml",
    relFile: path.join("historia-technologii", "sitemap.xml"),
  },
];

const DEFAULT_HOST = process.env.HOST || "127.0.0.1";
const DEFAULT_PORT = Number(process.env.PORT || 3004);
const DEFAULT_BASE_URL = (process.env.SITE_BASE_URL || "https://swiadek-dziejow.pl").replace(/\/+$/, "");
const SEED_FILE = path.join(__dirname, "fixtures", "articles.seed.json");

const MAX_BODY_BYTES = 512 * 1024;
const MAX_METRICS_BODY_BYTES = 4096;
const MAX_INLINE_DATA_IMAGE_CHARS = 4096;
const MAX_PENDING_METRICS = 5000;
const METRICS_IMMEDIATE_FLUSH_THRESHOLD = 100;
const ARTICLES_PATH = "/artykuly-historyczne";
const SITE_NAME = "Świadek Dziejów";
const SITE_IMAGE = "/assets/hero_bg-social.jpg";
const ATLAS_CORS_ORIGIN = "https://atlas.swiadek-dziejow.pl";

const ALLOWED_ANALYTICS_HOSTS = new Set(["swiadek-dziejow.pl", "atlas.swiadek-dziejow.pl"]);
const ALLOWED_ANALYTICS_GOALS = new Set([
  "video_embed_play_intent",
  "outbound_youtube_click",
  "outbound_source_click",
  "social_outbound_click",
  "eco_cross_nav",
  "article_read_complete",
  "workshop_engage",
  "hp_timeline_engage",
  "hp_journey_complete",
  "tech_epoch_milestone",
  "atlas_explore_engage",
  "milionerzy_start",
  "milionerzy_complete",
  "trebusz_first_shot",
  "trebusz_complete",
  "game_share_card",
]);
const ALLOWED_METRICS_KEYS = new Set([
  "host",
  "event_type",
  "path",
  "goal",
  "slug",
  "video_id",
  "placement",
  "utm_source",
  "utm_medium",
  "utm_campaign",
]);
const FORBIDDEN_OBJECT_KEYS = new Set([
  "__proto__",
  "prototype",
  "constructor",
  ...Object.getOwnPropertyNames(Object.prototype),
  ...Object.getOwnPropertyNames(Object.prototype).map((k) => k.toLowerCase()),
]);
const BOT_UA_REGEX =
  /bot|crawler|spider|slurp|lighthouse|gtmetrix|facebookexternalhit|meta-externalagent|gptbot|oai-searchbot|chatgpt-user|perplexitybot|perplexity-user|claudebot|claude-searchbot|claude-user|google-extended|applebot|ahrefsbot|semrushbot/i;

/* ----------------------------------------------------------------------------
 * Progressive-enhancement scripts (allowed strictly via SHA-256 CSP hashes)
 * ------------------------------------------------------------------------- */

const HEAD_NAV_SCRIPT = 'document.documentElement.classList.add("js-nav");';
const HEAD_NAV_SCRIPT_HASH = crypto.createHash("sha256").update(HEAD_NAV_SCRIPT).digest("base64");

const PAGE_SCRIPT = `
(function () {
  document.documentElement.classList.add("js-nav");

  function foldPolish(value) {
    return String(value || "")
      .replace(/[łŁ]/g, "l")
      .normalize("NFD")
      .replace(/[\\u0300-\\u036f]/g, "")
      .toLowerCase()
      .replace(/\\s+/g, " ")
      .trim();
  }

  var navToggle = document.querySelector(".nav-toggle");
  var navLinks = document.getElementById("siteLinks");
  if (navToggle && navLinks) {
    var closeMenu = function (restoreFocus) {
      navLinks.classList.remove("open");
      navToggle.setAttribute("aria-expanded", "false");
      navToggle.setAttribute("aria-label", "Otwórz menu");
      if (restoreFocus) navToggle.focus();
    };
    navToggle.addEventListener("click", function () {
      var open = navLinks.classList.toggle("open");
      navToggle.setAttribute("aria-expanded", open ? "true" : "false");
      navToggle.setAttribute("aria-label", open ? "Zamknij menu" : "Otwórz menu");
    });
    navLinks.addEventListener("click", function (event) {
      if (event.target.closest("a")) closeMenu(false);
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && navLinks.classList.contains("open")) closeMenu(true);
    });
    document.addEventListener("click", function (event) {
      if (!event.target.closest(".site-header")) closeMenu(false);
    });
  }

  var bar = document.querySelector(".reading-progress span");
  var article = document.querySelector(".article-body");
  if (bar && article) {
    var update = function () {
      var rect = article.getBoundingClientRect();
      var total = rect.height - window.innerHeight;
      var scrolled = Math.min(Math.max(-rect.top, 0), Math.max(total, 1));
      bar.style.width = (total > 0 ? (scrolled / total) * 100 : 0) + "%";
    };
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update, { passive: true });
    update();
  }

  var ytThumbs = Array.prototype.slice.call(document.querySelectorAll(".yt-thumb[data-yt-fallback]"));
  ytThumbs.forEach(function (img) {
    var swapFallback = function () {
      var fallback = img.getAttribute("data-yt-fallback");
      if (fallback && img.getAttribute("src") !== fallback) {
        img.removeAttribute("data-yt-fallback");
        img.setAttribute("src", fallback);
      }
    };
    img.addEventListener("error", swapFallback, { once: true });
    img.addEventListener("load", function () {
      if (img.naturalWidth && img.naturalWidth <= 120) swapFallback();
    }, { once: true });
    if (img.complete && (!img.naturalWidth || img.naturalWidth <= 120)) swapFallback();
  });

  var ytButtons = Array.prototype.slice.call(document.querySelectorAll(".yt-frame"));
  ytButtons.forEach(function (button) {
    button.addEventListener("click", function () {
      var id = button.getAttribute("data-yt");
      if (!id) return;
      var start = button.getAttribute("data-yt-start");
      var startParam = start && /^\\d{1,6}$/.test(start) ? "&start=" + start : "";
      var iframe = document.createElement("iframe");
      iframe.className = "yt-iframe";
      iframe.src = "https://www.youtube-nocookie.com/embed/" + encodeURIComponent(id) + "?autoplay=1&rel=0" + startParam;
      iframe.title = button.getAttribute("aria-label") || "Film YouTube";
      iframe.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture");
      iframe.setAttribute("allowfullscreen", "");
      iframe.setAttribute("loading", "lazy");
      button.replaceWith(iframe);
      iframe.focus();
    });
  });

  var tocLinks = Array.prototype.slice.call(document.querySelectorAll(".toc-item a"));
  if (tocLinks.length && "IntersectionObserver" in window) {
    var map = Object.create(null);
    tocLinks.forEach(function (link) {
      var id = link.getAttribute("href").slice(1);
      map[id] = link.parentElement;
    });
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          tocLinks.forEach(function (l) { l.parentElement.classList.remove("is-active"); });
          var active = Object.prototype.hasOwnProperty.call(map, entry.target.id) ? map[entry.target.id] : null;
          if (active) active.classList.add("is-active");
        }
      });
    }, { rootMargin: "-18% 0px -68% 0px" });
    document.querySelectorAll(".content-heading").forEach(function (heading) {
      observer.observe(heading);
    });
  }

  var searchInput = document.getElementById("articleSearch");
  var statusEl = document.getElementById("filterStatus");
  var featuredWrap = document.getElementById("featuredWrap");
  var items = Array.prototype.slice.call(document.querySelectorAll("[data-article-item]"));
  var searchForm = searchInput ? searchInput.closest(".articles-filter") : null;
  var isServerFiltered = !!(searchForm && searchForm.getAttribute("data-server-filtered") === "1");
  if (searchInput && (isServerFiltered || items.length)) {
    var activeTagInput = document.querySelector('.articles-filter input[name="tag"]');
    var hasActiveTag = !!(activeTagInput && activeTagInput.value);
    var initialStatus = statusEl ? statusEl.textContent : "";
    var initialQuery = foldPolish(searchInput.value);
    searchInput.addEventListener("input", function () {
      var q = foldPolish(searchInput.value);
      if (isServerFiltered) {
        if (statusEl) {
          if (q === initialQuery) {
            statusEl.textContent = initialStatus;
          } else if (hasActiveTag) {
            statusEl.textContent = "Naciśnij Enter lub kliknij Szukaj, aby przeszukać artykuły w tym temacie";
          } else {
            statusEl.textContent = "Naciśnij Enter lub kliknij Szukaj, aby przeszukać wszystkie artykuły";
          }
        }
        return;
      }
      var visibleCount = 0;
      items.forEach(function (el) {
        var hay = el.getAttribute("data-search") || "";
        var match = !q || hay.indexOf(q) !== -1;
        el.hidden = !match;
        if (match) visibleCount += 1;
      });
      if (featuredWrap) {
        var featuredCard = featuredWrap.querySelector("[data-article-item]");
        if (featuredCard) featuredWrap.hidden = featuredCard.hidden;
      }
      if (statusEl) {
        if (!q) {
          statusEl.textContent = initialStatus;
        } else if (hasActiveTag) {
          statusEl.textContent = "Pasujące artykuły w tym temacie: " + visibleCount;
        } else {
          statusEl.textContent = "Pasujące artykuły: " + visibleCount;
        }
      }
    });
  }
})();
`;

const PAGE_SCRIPT_HASH = crypto.createHash("sha256").update(PAGE_SCRIPT).digest("base64");

/* ----------------------------------------------------------------------------
 * Security headers & response helpers
 * ------------------------------------------------------------------------- */

function withSecurityHeaders(res, contentType = "application/json; charset=utf-8") {
  res.setHeader("Content-Type", contentType);
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "base-uri 'self'",
      "frame-ancestors 'self'",
      "form-action 'self'",
      "img-src 'self' https://app.mumro.io https: data:",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self'",
      `script-src 'self' https://app.mumro.io 'sha256-${HEAD_NAV_SCRIPT_HASH}' 'sha256-${PAGE_SCRIPT_HASH}'`,
      "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
      "connect-src 'self' https://app.mumro.io",
      "object-src 'none'",
    ].join("; "),
  );
}

function computeWeakEtag(payloadStr) {
  const hash = crypto.createHash("sha256").update(payloadStr, "utf8").digest("base64url").slice(0, 16);
  return `W/"${hash}"`;
}

function ifNoneMatchMatches(req, etag) {
  const header = req.headers["if-none-match"];
  if (!header || typeof header !== "string") return false;
  const trimmed = header.trim();
  if (trimmed === "*") return true;
  const normalizedTarget = etag.replace(/^W\//, "");
  return trimmed
    .split(",")
    .map((part) => part.trim())
    .some((tag) => tag === etag || tag.replace(/^W\//, "") === normalizedTarget);
}

function sendCached(req, res, { statusCode = 200, contentType, body, cacheControl = "" }) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const etag = computeWeakEtag(text);
  withSecurityHeaders(res, contentType);
  res.setHeader("ETag", etag);
  if (cacheControl) {
    res.setHeader("Cache-Control", cacheControl);
  }
  if (statusCode === 200 && ifNoneMatchMatches(req, etag)) {
    res.statusCode = 304;
    res.end();
    return;
  }
  res.statusCode = statusCode;
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  res.end(text);
}

function sendJson(res, statusCode, body) {
  withSecurityHeaders(res);
  if (statusCode === 404) {
    res.setHeader("X-Robots-Tag", "noindex");
    res.setHeader("Cache-Control", "no-store");
  }
  res.statusCode = statusCode;
  res.end(JSON.stringify(body));
}

function sendHtml(res, statusCode, html, req = null) {
  withSecurityHeaders(res, "text/html; charset=utf-8");
  if (statusCode === 404) {
    res.setHeader("X-Robots-Tag", "noindex");
    res.setHeader("Cache-Control", "no-store");
  }
  res.statusCode = statusCode;
  if (req && req.method === "HEAD") {
    res.end();
    return;
  }
  res.end(html);
}

/* ----------------------------------------------------------------------------
 * Escaping, typography, Polish folding & text helpers
 * ------------------------------------------------------------------------- */

export function isUnsafeObjectKey(value) {
  if (typeof value !== "string" || !value) return false;
  return FORBIDDEN_OBJECT_KEYS.has(value) || FORBIDDEN_OBJECT_KEYS.has(value.toLowerCase());
}

export function foldPolish(value) {
  return String(value ?? "")
    .replaceAll("ł", "l")
    .replaceAll("Ł", "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeAttr(value) {
  return escapeHtml(value).replaceAll("`", "&#096;");
}

function decodeEntitiesDeep(input) {
  let current = String(input ?? "");
  for (let pass = 0; pass < 3; pass += 1) {
    const next = decodeHtmlEntities(current);
    if (next === current) break;
    current = next;
  }
  return current;
}

// Normalize Polish en-dash (półpauza –) and numeric ranges in plain text fields.
function normalizeTypography(value) {
  return String(value ?? "")
    .replace(/\u2014|&mdash;|&#0*8212;|&#x0*2014;/gi, "\u2013")
    .replace(/([ \t]+)[-\u2013\u2014]([ \t]+)/g, "$1\u2013$2")
    .replace(/(?<![\w/.-])(\d{1,4})-(\d{1,4})(?![\w/.-])/g, "$1\u2013$2");
}

function bindPolishPrepositions(text) {
  return String(text ?? "").replace(/(?<=^|[\s(\u00A0„"«])([wizoauWIZOAU])[ \t]+/g, "$1\u00A0");
}

// Apply Polish dash & single-letter preposition binding strictly to prose text nodes outside HTML tags/code.
function normalizeHtmlTypography(html) {
  const parts = String(html ?? "").split(/(<[^>]+>)/g);
  let skipDepth = 0;
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (i % 2 === 1) {
      if (/^<(?:script|style|code|pre|kbd|samp)\b/i.test(part) && !/\/>$/.test(part)) {
        skipDepth += 1;
      } else if (/^<\/(?:script|style|code|pre|kbd|samp)\b/i.test(part)) {
        skipDepth = Math.max(0, skipDepth - 1);
      }
      continue;
    }
    if (skipDepth === 0 && part) {
      parts[i] = bindPolishPrepositions(normalizeTypography(part));
    }
  }
  return parts.join("");
}

function normalizeMetadata(meta) {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return {};
  const normalized = { ...meta };
  if (typeof normalized.reading_time === "string") {
    normalized.reading_time = normalizeTypography(normalized.reading_time.trim());
  }
  if (Array.isArray(normalized.topic)) {
    normalized.topic = normalized.topic
      .map((item) => normalizeTypography(String(item || "").trim()))
      .filter(Boolean)
      .join(", ");
  } else if (typeof normalized.topic === "string") {
    normalized.topic = normalizeTypography(normalized.topic.trim());
  }
  if (Array.isArray(normalized.tags)) {
    normalized.tags = normalized.tags
      .map((item) => normalizeTypography(String(item || "").trim()))
      .filter(Boolean);
  } else if (typeof normalized.tags === "string") {
    normalized.tags = normalizeTypography(normalized.tags.trim());
  }
  if (typeof normalized.seo_title === "string") {
    normalized.seo_title = normalizeTypography(normalized.seo_title.trim());
  }
  if (typeof normalized.meta_description === "string") {
    normalized.meta_description = normalizeTypography(normalized.meta_description.trim());
  }
  if (typeof normalized.author_name === "string") {
    normalized.author_name = normalizeTypography(normalized.author_name.trim());
  }
  if (typeof normalized.og_image_alt === "string") {
    normalized.og_image_alt = normalizeTypography(normalized.og_image_alt.trim());
  }
  if (typeof normalized.category === "string") {
    normalized.category = normalizeTypography(normalized.category.trim());
  }
  if (Array.isArray(normalized.key_facts)) {
    normalized.key_facts = normalized.key_facts
      .filter((item) => typeof item === "string" && item.trim())
      .map((item) => normalizeTypography(item.trim()))
      .slice(0, 8);
  }
  if (Array.isArray(normalized.sources)) {
    normalized.sources = normalized.sources
      .map((item) => {
        if (typeof item === "string" && item.trim()) {
          return normalizeTypography(item.trim());
        }
        if (item && typeof item === "object" && !Array.isArray(item)) {
          const title = typeof item.title === "string" ? normalizeTypography(item.title.trim()) : "";
          const rawUrl =
            typeof item.url === "string"
              ? sanitizeUrl(item.url, { allowHttp: false, allowSafeDataImage: false })
              : "";
          const url = rawUrl && !isPrivateOrLocalUrl(rawUrl) ? rawUrl : "";
          if (title && url) return { title, url };
          if (title) return title;
          if (url) return url;
        }
        return null;
      })
      .filter(Boolean)
      .slice(0, 25);
  }
  if (typeof normalized.faq_schema === "boolean") {
    normalized.faq_schema = Boolean(normalized.faq_schema);
  }
  if (Array.isArray(normalized.companion_links)) {
    normalized.companion_links = normalized.companion_links
      .filter((item) => item && typeof item === "object" && !Array.isArray(item))
      .map((item) => {
        const cleanUrl = sanitizeCompanionUrl(item.url);
        const cleanLabel = typeof item.label === "string" ? normalizeTypography(item.label.trim()) : "";
        if (!cleanUrl || !cleanLabel) return null;
        const entry = { label: cleanLabel, url: cleanUrl };
        if (typeof item.type === "string" && item.type.trim()) {
          entry.type = normalizeTypography(item.type.trim());
        }
        return entry;
      })
      .filter(Boolean);
  }
  return normalized;
}

function normalizeFeaturedImage(featuredImage) {
  if (featuredImage == null) return null;
  const rawObj = typeof featuredImage === "string" ? { url: featuredImage } : featuredImage;
  if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) return null;
  const safeUrl = sanitizeUrl(rawObj.url, { allowHttp: false, allowSafeDataImage: false });
  if (!safeUrl || hasPresignedUrlParams(rawObj.url) || isPrivateOrLocalUrl(safeUrl)) return null;
  const out = {
    url: safeUrl,
    alt: typeof rawObj.alt === "string" ? normalizeTypography(rawObj.alt.trim()) : "",
    caption:
      typeof rawObj.caption === "string" && rawObj.caption.trim()
        ? normalizeTypography(rawObj.caption.trim())
        : null,
  };
  if (Number.isInteger(rawObj.width) && rawObj.width > 0 && rawObj.width <= 10000) {
    out.width = rawObj.width;
  }
  if (Number.isInteger(rawObj.height) && rawObj.height > 0 && rawObj.height <= 10000) {
    out.height = rawObj.height;
  }
  return out;
}

function normalizeArticleText(article) {
  if (!article || typeof article !== "object") return article;
  const normalized = {
    ...article,
    title: normalizeTypography(article.title),
    excerpt: article.excerpt != null ? normalizeTypography(article.excerpt) : article.excerpt,
    content_html: normalizeHtmlTypography(article.content_html),
    metadata: normalizeMetadata(article.metadata),
    previous_slugs: Array.isArray(article.previous_slugs)
      ? article.previous_slugs.filter((s) => typeof s === "string" && s.length > 0)
      : [],
  };
  if (article.featured_image !== undefined) {
    normalized.featured_image = normalizeFeaturedImage(article.featured_image);
  }
  return normalized;
}

function stripTags(value) {
  return String(value ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:#[0-9]+|#x[0-9a-f]+|[a-z0-9]+);/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function trimMetaDescription(text, maxLen = 160) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  return `${(lastSpace > 90 ? sliced.slice(0, lastSpace) : sliced).replace(/[.,;:!?-]+$/, "")}…`;
}

// First <img src> in the article body, used as the social/link-preview image
// (og:image) when featured_image / metadata.og_image is not set explicitly.
function firstImageSrc(html) {
  const match = String(html || "").match(/<img\b[^>]*\bsrc\s*=\s*(["'])([\s\S]*?)\1/i);
  const src = match ? match[2].trim().replace(/&amp;/gi, "&") : "";
  return /^(https?:\/\/|\/(?!\/))/i.test(src) ? src : "";
}

function absoluteUrl(url, baseUrl = DEFAULT_BASE_URL) {
  const safe = sanitizeUrl(url, { allowHttp: false, allowSafeDataImage: false });
  if (!safe) return "";
  if (/^https:\/\//i.test(safe)) return safe;
  if (safe.startsWith("/")) return `${baseUrl}${safe}`;
  return `${baseUrl}/${safe}`;
}

function parseYouTubeStartSeconds(rawValue) {
  if (rawValue == null) return "";
  const str = String(rawValue).trim();
  if (!str) return "";
  if (/^\d{1,6}$/.test(str)) {
    const n = Number.parseInt(str, 10);
    return n > 0 && n <= 86400 ? String(n) : "";
  }
  const hms = str.match(/^(?:(\d{1,2})h)?(?:(\d{1,3})m)?(?:(\d{1,4})s)?$/i);
  if (hms && (hms[1] || hms[2] || hms[3])) {
    const total =
      Number.parseInt(hms[1] || "0", 10) * 3600 +
      Number.parseInt(hms[2] || "0", 10) * 60 +
      Number.parseInt(hms[3] || "0", 10);
    return total > 0 && total <= 86400 ? String(total) : "";
  }
  return "";
}

function extractYouTubeInfo(rawUrl) {
  const decoded = decodeEntitiesDeep(String(rawUrl || "")).trim();
  const match = decoded.match(
    /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^"'\s]*&)?v=|embed\/|v\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?:[?&/#"'\s]|$)/i,
  );
  if (!match) return null;
  let start = "";
  try {
    const parsed = new URL(decoded);
    start =
      parseYouTubeStartSeconds(parsed.searchParams.get("start")) ||
      parseYouTubeStartSeconds(parsed.searchParams.get("t"));
  } catch {
    const startMatch = decoded.match(/[?&](?:start|t)=([0-9hms]+)/i);
    if (startMatch) start = parseYouTubeStartSeconds(startMatch[1]);
  }
  return { id: match[1], start };
}

function extractYouTubeId(url) {
  return extractYouTubeInfo(url)?.id || null;
}

function extractAllYouTubeIds(html) {
  const ids = new Set();
  const str = String(html || "");
  for (const m of str.matchAll(/data-yt="([A-Za-z0-9_-]{11})"/g)) {
    ids.add(m[1]);
  }
  for (const m of str.matchAll(/(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^"'\s<>]*&)?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/gi)) {
    ids.add(m[1]);
  }
  return [...ids];
}

function extractPrimaryYouTubeId(article, html) {
  const metaVideo = article.metadata?.video || {};
  const ytFromMetaId = /^[A-Za-z0-9_-]{11}$/.test(String(article.metadata?.youtube_id || ""))
    ? article.metadata.youtube_id
    : null;
  const ytFromUrl =
    extractYouTubeId(metaVideo.contentUrl) ||
    extractYouTubeId(metaVideo.embedUrl) ||
    extractYouTubeId(article.metadata?.youtube_url);
  const detectedIds = extractAllYouTubeIds(html);
  return metaVideo.id || ytFromMetaId || ytFromUrl || detectedIds[0] || null;
}

function ytMaxResFallback(url) {
  const match = String(url || "").match(/^https:\/\/i\.ytimg\.com\/vi\/([A-Za-z0-9_-]{11})\/maxresdefault\.jpg$/);
  return match ? `https://i.ytimg.com/vi/${match[1]}/hqdefault.jpg` : "";
}

function resolveArticleLeadImageMeta(article, sanitizedHtml, media) {
  const featured = normalizeFeaturedImage(article.featured_image);
  if (featured?.url) {
    return {
      url: featured.url,
      width: featured.width ?? null,
      height: featured.height ?? null,
      ytFallback: ytMaxResFallback(featured.url),
    };
  }
  if (media.image) {
    const safeMeta = sanitizeUrl(media.image, { allowHttp: false, allowSafeDataImage: false });
    if (safeMeta) {
      return {
        url: safeMeta,
        width: null,
        height: null,
        ytFallback: ytMaxResFallback(safeMeta),
      };
    }
  }
  const bodyImg = firstImageSrc(sanitizedHtml);
  if (bodyImg) {
    const safeBody = sanitizeUrl(bodyImg, { allowHttp: false, allowSafeDataImage: false });
    if (safeBody) {
      return {
        url: safeBody,
        width: null,
        height: null,
        ytFallback: ytMaxResFallback(safeBody),
      };
    }
  }
  const ytId = extractPrimaryYouTubeId(article, sanitizedHtml);
  if (ytId) {
    return {
      url: `https://i.ytimg.com/vi/${ytId}/maxresdefault.jpg`,
      width: 1280,
      height: 720,
      ytFallback: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
    };
  }
  return { url: "", width: null, height: null, ytFallback: "" };
}

function resolveCardCover(article) {
  const media = articleMedia(article);
  const sanitized = sanitizeHtml(media.html);
  const lead = resolveArticleLeadImageMeta(article, sanitized, media);
  return {
    src: lead.url || SITE_IMAGE,
    ytFallback: lead.ytFallback || "",
  };
}

function cleanVideoCaption(rawCaption) {
  const cleaned = normalizeTypography(decodeHtmlEntities(String(rawCaption || "")))
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s*[:\-–]+\s*$/, "")
    .trim();
  if (!cleaned || /^youtube(?:\s+video)?$/i.test(cleaned) || /^film\s+youtube$/i.test(cleaned)) {
    return "";
  }
  return cleaned;
}

function extractYouTubeWatchLinkFromHtml(htmlFragment) {
  const str = String(htmlFragment || "");
  const anchors = [...str.matchAll(/<a\b[^>]*\bhref\s*=\s*(["'])([\s\S]*?)\1[^>]*>([\s\S]*?)<\/a>/gi)];
  for (const anchor of anchors) {
    const yt = extractYouTubeInfo(anchor[2]);
    if (!yt) continue;
    const rawText = normalizeTypography(decodeHtmlEntities(stripTags(anchor[3])))
      .replace(/\s+/g, " ")
      .trim();
    const restHtml = `${str.slice(0, anchor.index)} ${str.slice(anchor.index + anchor[0].length)}`;
    return {
      watchLink: {
        id: yt.id,
        start: yt.start,
        text: rawText || "Obejrzyj na YouTube",
      },
      captionText: stripTags(restHtml),
    };
  }
  return {
    watchLink: null,
    captionText: stripTags(str),
  };
}

function renderYouTube(videoId, caption, startSeconds = "", watchLink = null) {
  const safeId = String(videoId).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 11);
  const safeStart = parseYouTubeStartSeconds(startSeconds);
  const thumbMaxRes = `https://i.ytimg.com/vi/${safeId}/maxresdefault.jpg`;
  const thumbFallback = `https://i.ytimg.com/vi/${safeId}/hqdefault.jpg`;
  const cleanCaption = cleanVideoCaption(caption);
  const watchId = watchLink?.id ? String(watchLink.id).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 11) : "";
  const watchStart = watchId ? parseYouTubeStartSeconds(watchLink.start) : "";
  const watchHref = watchId
    ? `https://www.youtube.com/watch?v=${encodeURIComponent(watchId)}${watchStart ? `&t=${watchStart}` : ""}`
    : "";
  const watchText = watchHref
    ? normalizeTypography(decodeHtmlEntities(String(watchLink.text || "")))
        .replace(/\s+/g, " ")
        .trim() || "Obejrzyj na YouTube"
    : "";
  const label = cleanCaption ? `Odtwórz film: ${escapeAttr(cleanCaption)}` : "Odtwórz film na YouTube";
  const startAttr = safeStart ? ` data-yt-start="${safeStart}"` : "";
  const watchAnchor = watchHref
    ? `<a href="${escapeAttr(watchHref)}" target="_blank" rel="noopener noreferrer">${escapeHtml(watchText)}</a>`
    : "";
  const figcaptionInner = [cleanCaption ? escapeHtml(cleanCaption) : "", watchAnchor].filter(Boolean).join(" ");
  return `<figure class="yt-embed">
  <button type="button" class="yt-frame" data-yt="${safeId}"${startAttr} aria-label="${label}">
    <img class="yt-thumb" src="${thumbMaxRes}" data-yt-fallback="${thumbFallback}" width="1280" height="720" alt="" loading="lazy" decoding="async">
    <span class="yt-play" aria-hidden="true"><svg viewBox="0 0 68 48" width="72" height="50"><path class="yt-btn" d="M66.5 7.7c-.8-2.9-2.5-5.2-5.4-6C55.8.7 34 .7 34 .7s-21.8 0-27.1 1c-2.9.8-4.6 3.1-5.4 6C.5 13 .5 24 .5 24s0 11 1 16.3c.8 2.9 2.5 5.2 5.4 6 5.3 1 27.1 1 27.1 1s21.8 0 27.1-1c2.9-.8 4.6-3.1 5.4-6 1-5.3 1-16.3 1-16.3s0-11-1-16.3z"/><path d="M27 34.5 45 24 27 13.5z" fill="#fff"/></svg></span>
  </button>${figcaptionInner ? `\n  <figcaption>${figcaptionInner}</figcaption>` : ""}
</figure>`;
}

// Turns YouTube figures, wrappers, iframes, and dedicated video paragraphs into a single click-to-play facade.
export function embedYouTube(html) {
  let output = String(html || "");

  // 0) Convert <figure> wrapping a YouTube iframe (with optional <div> and <figcaption>) into a single .yt-embed (no nested <figure>!).
  output = output.replace(/<figure\b[^>]*>([\s\S]*?)<\/figure>/gi, (match, inner) => {
    const iframeMatch = inner.match(/<iframe\b([^>]*)><\/iframe>/i);
    if (!iframeMatch) return match;
    const srcMatch = iframeMatch[1].match(/\bsrc\s*=\s*(["'])([\s\S]*?)\1/i);
    const yt = srcMatch ? extractYouTubeInfo(srcMatch[2]) : null;
    if (!yt) return match;
    const figcapMatch = inner.match(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i);
    const titleMatch = iframeMatch[1].match(/\btitle\s*=\s*(["'])([\s\S]*?)\1/i);
    const wrappedIframeRe = /<div\b[^>]*>\s*<iframe\b[^>]*><\/iframe>\s*<\/div>/i;
    const withoutOneEmbed = wrappedIframeRe.test(inner)
      ? inner.replace(wrappedIframeRe, "")
      : inner.replace(/<iframe\b[^>]*><\/iframe>/i, "");
    const withoutEmbed = withoutOneEmbed.replace(/<figcaption\b[^>]*>[\s\S]*?<\/figcaption>/i, "");
    // Only collapse the outer <figure> when it doesn't contain unrelated media/paragraphs or extra iframes.
    if (/<(?:img|iframe|p|table|ul|ol|blockquote)\b/i.test(withoutEmbed)) {
      return match;
    }
    const figcapParsed = figcapMatch
      ? extractYouTubeWatchLinkFromHtml(figcapMatch[1])
      : { watchLink: null, captionText: "" };
    const titleText = titleMatch ? stripTags(titleMatch[2]) : "";
    const caption = figcapParsed.captionText || titleText;
    return renderYouTube(yt.id, caption, yt.start, figcapParsed.watchLink);
  });

  // 1) Convert div-wrapped YouTube iframes (e.g. Mumro video blocks) into .yt-embed facade.
  output = output.replace(
    /<div\b[^>]*>\s*<iframe\b([^>]*)><\/iframe>\s*<\/div>/gi,
    (match, iframeAttrs) => {
      const srcMatch = iframeAttrs.match(/\bsrc\s*=\s*(["'])([\s\S]*?)\1/i);
      const yt = srcMatch ? extractYouTubeInfo(srcMatch[2]) : null;
      if (!yt) return match;
      const titleMatch = iframeAttrs.match(/\btitle\s*=\s*(["'])([\s\S]*?)\1/i);
      return renderYouTube(yt.id, titleMatch ? stripTags(titleMatch[2]) : "", yt.start);
    },
  );

  // 2) Convert standalone YouTube iframes into .yt-embed facade.
  output = output.replace(/<iframe\b([^>]*)><\/iframe>/gi, (match, iframeAttrs) => {
    const srcMatch = iframeAttrs.match(/\bsrc\s*=\s*(["'])([\s\S]*?)\1/i);
    const yt = srcMatch ? extractYouTubeInfo(srcMatch[2]) : null;
    if (!yt) return match;
    const titleMatch = iframeAttrs.match(/\btitle\s*=\s*(["'])([\s\S]*?)\1/i);
    return renderYouTube(yt.id, titleMatch ? stripTags(titleMatch[2]) : "", yt.start);
  });

  // 3) Convert ONLY dedicated video paragraphs into .yt-embed, NEVER destroying normal editorial prose paragraphs.
  output = output.replace(/<p\b[^>]*>([\s\S]*?)<\/p>/gi, (match, inner) => {
    const anchors = [...inner.matchAll(/<a\b[^>]*\bhref\s*=\s*(["'])([\s\S]*?)\1[^>]*>([\s\S]*?)<\/a>/gi)];
    if (anchors.length !== 1) return match;
    const [anchor] = anchors;
    const yt = extractYouTubeInfo(anchor[2]);
    if (!yt) return match;

    const anchorIdx = anchor.index;
    const beforeRaw = inner.slice(0, anchorIdx);
    const afterRaw = inner.slice(anchorIdx + anchor[0].length);
    const beforeText = stripTags(beforeRaw).trim();
    const afterText = stripTags(afterRaw).replace(/^[.!\s]+$/, "").trim();
    const anchorLabel = stripTags(anchor[3]).trim();

    // If there is prose text after the link, this is an inline mention inside a real paragraph -> preserve <p>.
    if (afterText.length > 0) return match;

    const beforeForSentences = beforeText
      .replace(/[„"«][^”"»]*[”"»]/g, "")
      .replace(/(?:^|\s)(?:św|sw|r|w|ok|np|tzn|tj|dr|prof|gen|kmdr|ks|nr|ul|al)\.\s+/gi, " ");
    const hasMultipleSentences = /[.!?]\s+\S/.test(beforeForSentences);
    const hasVideoIntroFraming =
      /^(?:film|wideo|video|odcinek|materiał\s+wideo|dokument|nagranie|zobacz\s+(?:film|wideo|odcinek)|obejrzyj\s+(?:film|wideo|odcinek))\b/i.test(
        beforeText,
      );

    const isStandaloneLink = beforeText.length === 0;
    const isShortIntroColon = beforeText.length <= 120 && /[:\-–]$/.test(beforeText) && !/[.!?]/.test(beforeText);
    const isDedicatedVideoCta =
      beforeText.length <= 240 &&
      !hasMultipleSentences &&
      hasVideoIntroFraming &&
      /[.!?:–-]$/.test(beforeText) &&
      /^(?:obejrzyj|wideo|youtube|watch|https?:\/\/|zobacz\s+(?:film|wideo|odcinek|na\s+youtube))/i.test(anchorLabel);

    if (!isStandaloneLink && !isShortIntroColon && !isDedicatedVideoCta) {
      return match;
    }

    const caption = beforeText || anchorLabel;
    return renderYouTube(yt.id, caption, yt.start);
  });

  return output;
}

function normalizeSlug(input) {
  const mapped = String(input || "")
    .replaceAll("ą", "a")
    .replaceAll("ć", "c")
    .replaceAll("ę", "e")
    .replaceAll("ł", "l")
    .replaceAll("ń", "n")
    .replaceAll("ó", "o")
    .replaceAll("ś", "s")
    .replaceAll("ź", "z")
    .replaceAll("ż", "z")
    .replaceAll("Ą", "a")
    .replaceAll("Ć", "c")
    .replaceAll("Ę", "e")
    .replaceAll("Ł", "l")
    .replaceAll("Ń", "n")
    .replaceAll("Ó", "o")
    .replaceAll("Ś", "s")
    .replaceAll("Ź", "z")
    .replaceAll("Ż", "z");

  const slug = mapped
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 220);

  return slug || "artykul";
}

function articleUrl(article, baseUrl = DEFAULT_BASE_URL) {
  return `${baseUrl}${ARTICLES_PATH}/${encodeURIComponent(article.slug)}`;
}

function cleanIdentifier(value) {
  return String(value ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9:_.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 128);
}

// Constant-time comparison via SHA-256 digest so secret length is never leaked by timing.
function compareToken(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || !left || !right) {
    return false;
  }
  const leftDigest = crypto.createHash("sha256").update(left, "utf8").digest();
  const rightDigest = crypto.createHash("sha256").update(right, "utf8").digest();
  return crypto.timingSafeEqual(leftDigest, rightDigest);
}

/* ----------------------------------------------------------------------------
 * Strict payload, metadata, metrics & durable-media validation
 * ------------------------------------------------------------------------- */

function isValidIsoTimestamp(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed);
}

function isPrivateIpv4(a, b, c, d) {
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking 198.18.0.0/15
  return false;
}

function parseIpv6Groups(ip6) {
  let addr = String(ip6 || "").toLowerCase();
  if (!addr || addr.includes(":::")) return null;

  const ipv4Tail = addr.match(/^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Tail) {
    const octets = [Number(ipv4Tail[2]), Number(ipv4Tail[3]), Number(ipv4Tail[4]), Number(ipv4Tail[5])];
    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    addr = `${ipv4Tail[1]}${hi}:${lo}`;
  }

  const halves = addr.split("::");
  if (halves.length > 2) return null;

  const parsePart = (part) => {
    if (!part) return [];
    const segs = part.split(":");
    const nums = [];
    for (const seg of segs) {
      if (!/^[0-9a-f]{1,4}$/.test(seg)) return null;
      nums.push(Number.parseInt(seg, 16));
    }
    return nums;
  };

  const left = parsePart(halves[0]);
  if (!left) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;

  const right = parsePart(halves[1]);
  if (!right) return null;

  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...Array(missing).fill(0), ...right];
}

export function isPrivateOrLocalUrl(rawUrl) {
  const str = String(rawUrl || "").trim();
  if (!str || str.startsWith("/")) return false;
  try {
    const parsed = new URL(str);
    const rawHost = parsed.hostname.toLowerCase();
    if (!rawHost) return true;

    // IPv6 literals are bracketed by the WHATWG URL parser (e.g. "[::1]", "[::ffff:7f00:1]").
    if (rawHost.startsWith("[") && rawHost.endsWith("]")) {
      const ip6 = rawHost.slice(1, -1);
      const groups = parseIpv6Groups(ip6);
      if (!groups) return true;
      const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;

      // Unspecified (::), loopback (::1), and deprecated IPv4-compatible IPv6 (::/96, e.g. [::127.0.0.1] / [::7f00:1])
      if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return true;
      // IPv4-mapped IPv6 (::ffff:0:0/96)
      if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
        return isPrivateIpv4((g6 >> 8) & 0xff, g6 & 0xff, (g7 >> 8) & 0xff, g7 & 0xff);
      }
      // IPv4-translated IPv6 (::ffff:0:0:0/96, e.g. [::ffff:0:*])
      if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) return true;
      // Unique Local Addresses (fc00::/7)
      if ((g0 & 0xfe00) === 0xfc00) return true;
      // Link-local (fe80::/10) and deprecated site-local (fec0::/10)
      if ((g0 & 0xff80) === 0xfe80) return true;
      // Multicast (ff00::/8)
      if ((g0 & 0xff00) === 0xff00) return true;
      // NAT64 well-known prefix (64:ff9b::/96) & local-use (64:ff9b:1::/48)
      if (g0 === 0x0064 && g1 === 0xff9b && (g2 === 0 || g2 === 1)) return true;
      return false;
    }

    const host = rawHost.replace(/\.+$/, "");
    if (
      !host ||
      !host.includes(".") ||
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal")
    ) {
      return true;
    }

    const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4Match) {
      return isPrivateIpv4(
        Number(ipv4Match[1]),
        Number(ipv4Match[2]),
        Number(ipv4Match[3]),
        Number(ipv4Match[4]),
      );
    }

    return false;
  } catch {
    return true;
  }
}

export function hasPresignedUrlParams(text) {
  const raw = String(text || "");
  const decoded = decodeEntitiesDeep(raw);
  const re =
    /(?:[?&]|&amp;)(?:X-Amz-Algorithm|X-Amz-Expires|X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token|AWSAccessKeyId|X-Goog-Algorithm|X-Goog-Expires|X-Goog-Signature|X-Goog-Credential)=/i;
  return re.test(raw) || re.test(decoded);
}

export function hasOversizedInlineDataImage(text) {
  const raw = String(text || "");
  const decoded = decodeEntitiesDeep(raw);
  const re = /data:image\/[a-z0-9.+-]+(?:;[a-z0-9.+-]+=[a-z0-9._+-]+)*;base64,[A-Za-z0-9+/=\s]+/gi;
  for (const candidate of [raw, decoded]) {
    for (const m of candidate.matchAll(re)) {
      if (m[0].length > MAX_INLINE_DATA_IMAGE_CHARS) return true;
    }
  }
  return false;
}

export function sanitizeCompanionUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) return null;
  if (hasPresignedUrlParams(trimmed)) return null;
  const safe = sanitizeUrl(trimmed, { allowHttp: false, allowSafeDataImage: false });
  if (!safe) return null;
  if (safe.startsWith("/")) {
    if (safe.includes("..") || safe.startsWith("//") || safe.startsWith("/\\")) return null;
    return safe;
  }
  try {
    const parsed = new URL(safe);
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    if (host === "swiadek-dziejow.pl" || host === "www.swiadek-dziejow.pl" || host === "atlas.swiadek-dziejow.pl") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function validateFeaturedImage(featuredImage) {
  if (featuredImage == null) return null;
  const obj = typeof featuredImage === "string" ? { url: featuredImage } : featuredImage;
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return "article.featured_image must be an object with url or a URL string.";
  }
  if (typeof obj.url !== "string" || !obj.url.trim() || obj.url.length > 500) {
    return "Invalid article.featured_image.url.";
  }
  if (hasPresignedUrlParams(obj.url)) {
    return "article.featured_image.url must not use expiring presigned URLs.";
  }
  const decodedUrl = decodeEntitiesDeep(obj.url).trim();
  if (hasOversizedInlineDataImage(obj.url) || decodedUrl.toLowerCase().startsWith("data:")) {
    return "article.featured_image.url must use a durable https:// or /assets/ URL.";
  }
  const safeUrl = sanitizeUrl(obj.url, { allowHttp: false, allowSafeDataImage: false });
  if (!safeUrl || isPrivateOrLocalUrl(safeUrl)) {
    return "article.featured_image.url must be a valid public https:// or root-relative / URL.";
  }
  if (obj.alt != null && (typeof obj.alt !== "string" || obj.alt.length > 320)) {
    return "Invalid article.featured_image.alt.";
  }
  if (obj.caption != null && (typeof obj.caption !== "string" || obj.caption.length > 500)) {
    return "Invalid article.featured_image.caption.";
  }
  if (obj.width != null && (!Number.isInteger(obj.width) || obj.width <= 0 || obj.width > 10000)) {
    return "Invalid article.featured_image.width.";
  }
  if (obj.height != null && (!Number.isInteger(obj.height) || obj.height <= 0 || obj.height > 10000)) {
    return "Invalid article.featured_image.height.";
  }
  return null;
}

function validateMetadata(metadata) {
  if (metadata == null) return null;
  if (typeof metadata !== "object" || Array.isArray(metadata)) {
    return "article.metadata must be a JSON object.";
  }

  if (metadata.reading_time != null) {
    if (typeof metadata.reading_time !== "string" || metadata.reading_time.length > 80) {
      return "Invalid metadata.reading_time.";
    }
  }

  if (metadata.topic != null) {
    const validString = typeof metadata.topic === "string" && metadata.topic.length <= 240;
    const validArray =
      Array.isArray(metadata.topic) &&
      metadata.topic.length <= 12 &&
      metadata.topic.every((t) => typeof t === "string" && t.length <= 60);
    if (!validString && !validArray) {
      return "Invalid metadata.topic.";
    }
  }

  if (metadata.tags != null) {
    const validString = typeof metadata.tags === "string" && metadata.tags.length <= 240;
    const validArray =
      Array.isArray(metadata.tags) &&
      metadata.tags.length <= 12 &&
      metadata.tags.every((t) => typeof t === "string" && t.length <= 60);
    if (!validString && !validArray) {
      return "Invalid metadata.tags.";
    }
  }

  if (metadata.seo_title != null) {
    if (typeof metadata.seo_title !== "string" || metadata.seo_title.length > 140) {
      return "Invalid metadata.seo_title.";
    }
  }

  if (metadata.meta_description != null) {
    if (typeof metadata.meta_description !== "string" || metadata.meta_description.length > 320) {
      return "Invalid metadata.meta_description.";
    }
  }

  if (metadata.author_name != null) {
    if (typeof metadata.author_name !== "string" || metadata.author_name.length > 120) {
      return "Invalid metadata.author_name.";
    }
  }

  if (metadata.og_image != null && metadata.og_image !== "") {
    if (typeof metadata.og_image !== "string" || metadata.og_image.length > 500) {
      return "Invalid metadata.og_image.";
    }
    if (hasPresignedUrlParams(metadata.og_image)) {
      return "metadata.og_image must not use expiring presigned URLs.";
    }
    const decodedOg = decodeEntitiesDeep(metadata.og_image).trim();
    if (hasOversizedInlineDataImage(metadata.og_image) || decodedOg.toLowerCase().startsWith("data:")) {
      return "metadata.og_image must use a durable https:// or /assets/ URL.";
    }
    const safeOg = sanitizeUrl(metadata.og_image, { allowHttp: false, allowSafeDataImage: false });
    if (!safeOg || isPrivateOrLocalUrl(safeOg)) {
      return "metadata.og_image must be a valid https:// or root-relative / URL.";
    }
  }

  if (metadata.og_image_alt != null) {
    if (typeof metadata.og_image_alt !== "string" || metadata.og_image_alt.length > 320) {
      return "Invalid metadata.og_image_alt.";
    }
  }

  if (metadata.category != null) {
    if (typeof metadata.category !== "string" || metadata.category.trim().length > 60) {
      return "Invalid metadata.category.";
    }
  }

  if (metadata.companion_links != null) {
    if (!Array.isArray(metadata.companion_links) || metadata.companion_links.length > 8) {
      return "metadata.companion_links must be an array of at most 8 items.";
    }
    for (const item of metadata.companion_links) {
      if (
        !item ||
        typeof item !== "object" ||
        Array.isArray(item) ||
        typeof item.label !== "string" ||
        !item.label.trim() ||
        item.label.trim().length > 140 ||
        typeof item.url !== "string" ||
        !sanitizeCompanionUrl(item.url) ||
        (item.type != null && (typeof item.type !== "string" || item.type.trim().length > 40))
      ) {
        return "Each metadata.companion_links item requires valid label and allowed swiadek-dziejow.pl / atlas.swiadek-dziejow.pl / relative url.";
      }
    }
  }

  if (metadata.youtube_id != null && metadata.youtube_id !== "") {
    if (typeof metadata.youtube_id !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(metadata.youtube_id)) {
      return "Invalid metadata.youtube_id.";
    }
  }

  if (metadata.youtube_url != null && metadata.youtube_url !== "") {
    if (typeof metadata.youtube_url !== "string" || !extractYouTubeId(metadata.youtube_url)) {
      return "Invalid metadata.youtube_url.";
    }
  }

  if (metadata.video != null) {
    if (typeof metadata.video !== "object" || Array.isArray(metadata.video)) {
      return "metadata.video must be an object.";
    }
    const v = metadata.video;
    if (v.id != null && (typeof v.id !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(v.id))) {
      return "Invalid metadata.video.id.";
    }
    const vTitle = v.name ?? v.title;
    if (vTitle != null && (typeof vTitle !== "string" || vTitle.length > 240)) {
      return "Invalid metadata.video name/title.";
    }
    if (v.description != null && (typeof v.description !== "string" || v.description.length > 600)) {
      return "Invalid metadata.video.description.";
    }
    if (v.duration != null && (typeof v.duration !== "string" || !/^PT(?:\d+H)?(?:\d+M)?(?:\d+S)?$/.test(v.duration))) {
      return "Invalid metadata.video.duration (expected ISO 8601 duration, e.g. PT12M30S).";
    }
    const vUpload = v.uploadDate ?? v.upload_date;
    if (vUpload != null && !isValidIsoTimestamp(vUpload) && !/^\d{4}-\d{2}-\d{2}$/.test(String(vUpload))) {
      return "Invalid metadata.video uploadDate.";
    }
    const vThumbs = v.thumbnailUrl ?? v.thumbnail_url;
    if (vThumbs != null) {
      const thumbList = Array.isArray(vThumbs) ? vThumbs : [vThumbs];
      if (!thumbList.length || thumbList.length > 10 || thumbList.some((u) => typeof u !== "string" || !sanitizeUrl(u, { allowHttp: false }))) {
        return "Invalid metadata.video thumbnailUrl.";
      }
    }
    if (v.contentUrl != null && (typeof v.contentUrl !== "string" || !sanitizeUrl(v.contentUrl, { allowHttp: false }))) {
      return "Invalid metadata.video.contentUrl.";
    }
    if (v.embedUrl != null && (typeof v.embedUrl !== "string" || !sanitizeUrl(v.embedUrl, { allowHttp: false }))) {
      return "Invalid metadata.video.embedUrl.";
    }
    if (v.hasPart != null) {
      if (!Array.isArray(v.hasPart) || v.hasPart.length > 30) {
        return "metadata.video.hasPart must be an array of at most 30 Clip items.";
      }
      for (const clip of v.hasPart) {
        if (
          !clip ||
          typeof clip !== "object" ||
          typeof clip.name !== "string" ||
          !clip.name.trim() ||
          clip.name.length > 240 ||
          typeof clip.startOffset !== "number" ||
          !Number.isFinite(clip.startOffset) ||
          clip.startOffset < 0 ||
          (clip.endOffset != null && (typeof clip.endOffset !== "number" || clip.endOffset < clip.startOffset)) ||
          (clip.url != null && (typeof clip.url !== "string" || !sanitizeUrl(clip.url, { allowHttp: false })))
        ) {
          return "Invalid Clip entry in metadata.video.hasPart.";
        }
      }
    }
  }

  if (metadata.key_facts != null) {
    if (
      !Array.isArray(metadata.key_facts) ||
      metadata.key_facts.length > 8 ||
      metadata.key_facts.some((f) => typeof f !== "string" || !f.trim() || f.trim().length > 280)
    ) {
      return "metadata.key_facts must be an array of at most 8 non-empty strings (max 280 chars each).";
    }
  }

  if (metadata.sources != null) {
    if (!Array.isArray(metadata.sources) || metadata.sources.length > 25) {
      return "metadata.sources must be an array of at most 25 entries.";
    }
    for (const src of metadata.sources) {
      const validStr = typeof src === "string" && src.trim().length > 0 && src.trim().length <= 400;
      const validObj =
        src &&
        typeof src === "object" &&
        !Array.isArray(src) &&
        typeof src.title === "string" &&
        src.title.trim().length > 0 &&
        src.title.trim().length <= 320 &&
        (src.url == null ||
          (typeof src.url === "string" &&
            src.url.length <= 500 &&
            Boolean(sanitizeUrl(src.url, { allowHttp: false, allowSafeDataImage: false })) &&
            !isPrivateOrLocalUrl(src.url)));
      if (!validStr && !validObj) {
        return "Invalid entry in metadata.sources.";
      }
    }
  }

  if (metadata.faq_schema != null && typeof metadata.faq_schema !== "boolean") {
    return "Invalid metadata.faq_schema (expected boolean).";
  }

  if (metadata.faq != null) {
    if (!Array.isArray(metadata.faq) || metadata.faq.length > 20) {
      return "metadata.faq must be an array of at most 20 items.";
    }
    for (const entry of metadata.faq) {
      if (
        !entry ||
        typeof entry !== "object" ||
        typeof entry.question !== "string" ||
        !entry.question.trim() ||
        entry.question.length > 300 ||
        typeof entry.answer !== "string" ||
        !entry.answer.trim() ||
        entry.answer.length > 2000
      ) {
        return "Each metadata.faq item requires non-empty string question and answer.";
      }
    }
  }

  return null;
}

function validatePayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return "Invalid JSON payload.";
  }
  const article = payload.article;
  const site = payload.site || {};

  if (!article || typeof article !== "object" || Array.isArray(article)) {
    return "Missing article object.";
  }
  if (!site || typeof site !== "object" || Array.isArray(site)) {
    return "Invalid site object.";
  }

  const cleanSiteId = cleanIdentifier(site.id);
  if (!cleanSiteId || cleanSiteId.length > 64) {
    return "Missing or invalid site.id.";
  }

  const cleanArticleId = cleanIdentifier(article.id);
  if (!cleanArticleId) {
    return "Missing or invalid article.id.";
  }

  if (article.external_id != null && article.external_id !== "") {
    if (
      typeof article.external_id !== "string" ||
      article.external_id.length > 128 ||
      !/^[a-zA-Z0-9:_.-]+$/.test(article.external_id.trim())
    ) {
      return "Invalid article.external_id.";
    }
  }

  if (!article.title || typeof article.title !== "string" || !article.title.trim() || article.title.trim().length > 180) {
    return "Invalid article.title.";
  }
  if (article.slug != null && (typeof article.slug !== "string" || article.slug.length > 220)) {
    return "Invalid article.slug.";
  }
  if (article.excerpt != null && (typeof article.excerpt !== "string" || article.excerpt.length > 1000)) {
    return "Invalid article.excerpt.";
  }
  if (article.content_html != null && typeof article.content_html !== "string") {
    return "Invalid article.content_html.";
  }
  const htmlStr = String(article.content_html || "");
  if (htmlStr.length > 200_000) {
    return "article.content_html is too long.";
  }
  if (hasPresignedUrlParams(htmlStr)) {
    return "article.content_html contains expiring presigned media URLs; host images under /assets/articles/ or durable HTTPS.";
  }
  if (hasOversizedInlineDataImage(htmlStr)) {
    return "article.content_html contains oversized inline data:image payload; save images as static WebP files.";
  }

  if (!["draft", "publish", "future"].includes(article.status)) {
    return "Invalid article.status.";
  }
  if (article.status === "future") {
    if (!article.scheduled_at || !isValidIsoTimestamp(article.scheduled_at)) {
      return "future article requires a valid ISO-8601 scheduled_at.";
    }
  } else if (article.scheduled_at != null && article.scheduled_at !== "" && !isValidIsoTimestamp(article.scheduled_at)) {
    return "Invalid article.scheduled_at.";
  }

  if (article.published_at != null && article.published_at !== "" && !isValidIsoTimestamp(article.published_at)) {
    return "Invalid article.published_at.";
  }

  const featuredError = validateFeaturedImage(article.featured_image);
  if (featuredError) return featuredError;

  return validateMetadata(article.metadata);
}

export function validateMetricsPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return "Metrics payload must be a JSON object.";
  }
  for (const [key, val] of Object.entries(payload)) {
    if (!ALLOWED_METRICS_KEYS.has(key) || isUnsafeObjectKey(key)) {
      return `Unexpected field in zero-PII metrics payload: ${key}`;
    }
    if (val != null && typeof val !== "string") {
      return `Field ${key} must be a string.`;
    }
    if (typeof val === "string" && (val.includes("@") || /[\u0000-\u001f]/.test(val))) {
      return `Field ${key} contains disallowed characters.`;
    }
    if (typeof val === "string" && val !== "" && isUnsafeObjectKey(val)) {
      return `Field ${key} contains a reserved property name.`;
    }
  }

  if (!ALLOWED_ANALYTICS_HOSTS.has(payload.host)) {
    return "Invalid host (expected swiadek-dziejow.pl or atlas.swiadek-dziejow.pl).";
  }
  if (payload.event_type !== "pageview" && payload.event_type !== "conversion") {
    return "Invalid event_type (expected pageview or conversion).";
  }
  if (payload.event_type === "conversion") {
    if (!payload.goal || !ALLOWED_ANALYTICS_GOALS.has(payload.goal)) {
      return "Invalid or missing conversion goal.";
    }
  } else if (payload.goal) {
    return "goal must not be set on pageview events.";
  }

  if (
    typeof payload.path !== "string" ||
    !/^\/[A-Za-z0-9_./-]{0,239}$/.test(payload.path) ||
    payload.path.includes("..")
  ) {
    return "Invalid path.";
  }
  if (payload.slug != null && payload.slug !== "" && !/^[a-z0-9-]{1,220}$/.test(payload.slug)) {
    return "Invalid slug.";
  }
  if (payload.video_id != null && payload.video_id !== "" && !/^[A-Za-z0-9_-]{2,32}$/.test(payload.video_id)) {
    return "Invalid video_id.";
  }
  if (payload.placement != null && payload.placement !== "" && !/^[A-Za-z0-9_.:/-]{1,80}$/.test(payload.placement)) {
    return "Invalid placement.";
  }
  for (const utmField of ["utm_source", "utm_medium", "utm_campaign"]) {
    const val = payload[utmField];
    if (val != null && val !== "" && !/^[A-Za-z0-9_.:/-]{1,160}$/.test(val)) {
      return `Invalid ${utmField}.`;
    }
  }
  return null;
}

/* ----------------------------------------------------------------------------
 * Upsert, permalink freezing (301 previous_slugs) & visibility helpers
 * ------------------------------------------------------------------------- */

export function isArticlePublic(article, now = Date.now()) {
  if (!article) return false;
  if (article.status === "published") return true;
  if (article.status !== "scheduled") return false;
  const scheduledAt = article.scheduled_at ? Date.parse(article.scheduled_at) : NaN;
  return Number.isFinite(scheduledAt) && scheduledAt <= now;
}

export function publicArticles(articles, now = Date.now()) {
  return articles
    .filter((article) => isArticlePublic(article, now))
    .sort(
      (left, right) =>
        Date.parse(right.published_at || right.scheduled_at || right.updated_at || 0) -
        Date.parse(left.published_at || left.scheduled_at || left.updated_at || 0),
    );
}

function scheduledVisibilitySignature(articles, now = Date.now()) {
  const activeScheduled = [];
  for (const article of articles) {
    if (article.status !== "scheduled") continue;
    const scheduledAt = article.scheduled_at ? Date.parse(article.scheduled_at) : NaN;
    if (Number.isFinite(scheduledAt) && scheduledAt <= now) {
      activeScheduled.push(article.external_id || article.slug);
    }
  }
  activeScheduled.sort();
  return activeScheduled.join(",");
}

function ensureUniqueSlug(articles, desiredSlug, externalId) {
  const baseSlug = normalizeSlug(desiredSlug);
  let slug = baseSlug;
  let counter = 2;
  const conflicts = () =>
    articles.some(
      (article) =>
        article.external_id !== externalId &&
        (article.slug === slug || (Array.isArray(article.previous_slugs) && article.previous_slugs.includes(slug))),
    );

  while (conflicts()) {
    slug = `${baseSlug.slice(0, 210)}-${counter}`;
    counter += 1;
  }

  return slug;
}

function stableJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(",")}}`;
}

function isMateriallyUnchanged(existing, next) {
  if (!existing) return false;
  return (
    existing.title === next.title &&
    existing.slug === next.slug &&
    (existing.excerpt ?? null) === (next.excerpt ?? null) &&
    (existing.content_html ?? "") === (next.content_html ?? "") &&
    existing.status === next.status &&
    (existing.scheduled_at ?? null) === (next.scheduled_at ?? null) &&
    existing.site_name === next.site_name &&
    existing.site_domain === next.site_domain &&
    stableJson(existing.featured_image || null) === stableJson(next.featured_image || null) &&
    stableJson(existing.metadata || {}) === stableJson(next.metadata || {}) &&
    stableJson(existing.previous_slugs || []) === stableJson(next.previous_slugs || [])
  );
}

function toStoredArticle(payload, articles, nowMs = Date.now()) {
  const now = new Date(nowMs).toISOString();
  const incoming = payload.article;
  const site = payload.site || {};
  const cleanSiteId = cleanIdentifier(site.id);
  const cleanArticleId = cleanIdentifier(incoming.id);
  const sourceKey = `${cleanSiteId}:${cleanArticleId}`;
  const incomingExternalId = cleanIdentifier(incoming.external_id);

  const byExternalId = incomingExternalId
    ? articles.find((article) => article.external_id === incomingExternalId)
    : null;
  const bySourceKey = articles.find((article) => article.source_key === sourceKey);

  // Prevent accidental overwrite of a different site/article record via colliding external_id.
  if (byExternalId && bySourceKey && byExternalId.external_id !== bySourceKey.external_id) {
    throw Object.assign(new Error("Conflicting external_id and source_key."), { statusCode: 422 });
  }
  if (
    byExternalId &&
    !bySourceKey &&
    byExternalId.source_key &&
    !String(byExternalId.source_key).startsWith("manual:") &&
    byExternalId.source_key !== sourceKey
  ) {
    throw Object.assign(new Error("external_id belongs to a different source article."), { statusCode: 422 });
  }

  const existing = byExternalId || bySourceKey || null;
  const externalId = existing?.external_id || incomingExternalId || cleanIdentifier(`sd-${sourceKey}`);
  const status = incoming.status === "publish" ? "published" : incoming.status === "future" ? "scheduled" : "draft";

  const hasExplicitSlug = typeof incoming.slug === "string" && incoming.slug.trim().length > 0;
  const wasEverPublished = Boolean(
    existing &&
      (existing.status === "published" ||
        existing.published_at ||
        isArticlePublic(existing, nowMs)),
  );

  let slug;
  const prevSet = new Set(Array.isArray(existing?.previous_slugs) ? existing.previous_slugs : []);

  if (existing && !hasExplicitSlug) {
    // Freeze existing slug when title changes without an explicit slug override.
    slug = existing.slug;
  } else if (existing && hasExplicitSlug) {
    const requested = ensureUniqueSlug(articles, incoming.slug, externalId);
    if (requested !== existing.slug && wasEverPublished) {
      prevSet.add(existing.slug);
    }
    slug = requested;
  } else {
    slug = ensureUniqueSlug(articles, hasExplicitSlug ? incoming.slug : incoming.title, externalId);
  }
  prevSet.delete(slug);
  const previousSlugs = [...prevSet];

  const publishedAt =
    status === "published"
      ? existing?.published_at || incoming.published_at || now
      : existing?.published_at || null;

  const hasFeaturedField = Object.hasOwn(incoming, "featured_image");
  const featuredImage = hasFeaturedField
    ? normalizeFeaturedImage(incoming.featured_image)
    : existing?.featured_image ?? null;

  const candidate = {
    external_id: externalId,
    source_key: existing?.source_key?.startsWith("manual:") ? existing.source_key : sourceKey,
    mumro_article_id: incoming.id,
    mumro_site_id: site.id,
    site_name: site.name || existing?.site_name || null,
    site_domain: site.domain || existing?.site_domain || null,
    title: normalizeTypography(incoming.title.trim()),
    slug,
    previous_slugs: previousSlugs,
    excerpt: incoming.excerpt != null ? normalizeTypography(incoming.excerpt) : null,
    content_html: normalizeHtmlTypography(incoming.content_html ?? ""),
    featured_image: featuredImage,
    status,
    scheduled_at: incoming.scheduled_at || null,
    metadata: normalizeMetadata(incoming.metadata || {}),
    created_at: existing?.created_at || now,
    updated_at: now,
    published_at: publishedAt,
  };

  if (isMateriallyUnchanged(existing, candidate)) {
    candidate.updated_at = existing.updated_at;
    candidate.published_at = existing.published_at;
  }

  return { stored: candidate, unchanged: isMateriallyUnchanged(existing, candidate) };
}

/* ----------------------------------------------------------------------------
 * Presentation helpers & Schema.org structured data
 * ------------------------------------------------------------------------- */

function formatDate(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "Bez daty";
  return new Intl.DateTimeFormat("pl-PL", { year: "numeric", month: "long", day: "numeric" }).format(date);
}

function isoDate(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  return date.toISOString();
}

function articleDate(article) {
  return article.published_at || article.scheduled_at || article.updated_at;
}

function countWords(html) {
  return stripTags(html).split(/\s+/).filter(Boolean).length;
}

function estimateReadingTime(html) {
  const words = countWords(html);
  const minutes = Math.max(1, Math.round(words / 200));
  return `${minutes} min czytania`;
}

function readingLabel(article) {
  const raw = article.metadata?.reading_time;
  return typeof raw === "string" && raw.trim() ? raw.trim() : estimateReadingTime(article.content_html);
}

function splitTagSource(rawSource) {
  if (!rawSource) return [];
  return Array.isArray(rawSource) ? rawSource : String(rawSource).split(/[,;]/);
}

function extractTags(article) {
  const parts = [
    ...splitTagSource(article.metadata?.tags),
    ...splitTagSource(articleTopicFallback(article)),
  ];
  if (!parts.length) return [];
  const seen = new Set();
  const out = [];
  for (const part of parts) {
    const trimmed = String(part || "").trim();
    if (!trimmed) continue;
    const key = foldPolish(trimmed);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= 6) break;
  }
  return out;
}

// Adds stable ids + hover anchors to h2/h3 headings without duplicating attributes, and returns TOC.
function processContent(html) {
  const toc = [];
  const used = new Set();

  const processed = html.replace(
    /<h([23])((?:\s[^>]*)?)>([\s\S]*?)<\/h\1>/gi,
    (match, level, attrs, inner) => {
      const text = stripTags(inner);
      if (!text) return match;

      const base = normalizeSlug(text);
      let id = base;
      let counter = 2;
      while (used.has(id)) {
        id = `${base}-${counter}`;
        counter += 1;
      }
      used.add(id);
      toc.push({ level: Number(level), text, id });

      let cleanedAttrs = String(attrs || "").replace(/\sid\s*=\s*(?:(['"])[\s\S]*?\1|[^\s>]+)/gi, "");
      if (/\sclass\s*=\s*(["'])([\s\S]*?)\1/i.test(cleanedAttrs)) {
        cleanedAttrs = cleanedAttrs.replace(/\sclass\s*=\s*(["'])([\s\S]*?)\1/i, (_, q, cls) => {
          const tokens = cls.split(/\s+/).filter(Boolean);
          if (!tokens.includes("content-heading")) tokens.push("content-heading");
          return ` class=${q}${tokens.join(" ")}${q}`;
        });
        return `<h${level}${cleanedAttrs} id="${id}"><a class="heading-anchor" href="#${id}" aria-label="Odnośnik do sekcji: ${escapeAttr(text)}">#</a>${inner}</h${level}>`;
      }

      return `<h${level}${cleanedAttrs} id="${id}" class="content-heading"><a class="heading-anchor" href="#${id}" aria-label="Odnośnik do sekcji: ${escapeAttr(text)}">#</a>${inner}</h${level}>`;
    },
  );

  return { html: processed, toc };
}

function htmlContainsImageUrl(html, targetUrl) {
  if (!targetUrl) return false;
  const normalizedTarget = targetUrl.replace(/&amp;/gi, "&").trim();
  for (const m of String(html || "").matchAll(/<img\b[^>]*\bsrc\s*=\s*(["'])([\s\S]*?)\1/gi)) {
    const src = m[2].replace(/&amp;/gi, "&").trim();
    if (src === normalizedTarget) return true;
  }
  return false;
}

function prioritizeFirstBodyImage(html) {
  let upgraded = false;
  return String(html || "").replace(/<img\b([^>]*)>/gi, (match, attrs) => {
    if (upgraded) return match;
    if (/\bclass\s*=\s*["'][^"']*\byt-thumb\b/i.test(attrs)) return match;
    upgraded = true;
    let nextAttrs = attrs
      .replace(/\s+loading\s*=\s*(?:(["'])lazy\1|lazy\b)/gi, "")
      .replace(/\s+fetchpriority\s*=\s*(?:(["'])[^"']*\1|[^\s>]+)/gi, "");
    return `<img${nextAttrs} fetchpriority="high">`;
  });
}

function renderFeaturedImageFigure(featuredImage) {
  const fi = normalizeFeaturedImage(featuredImage);
  if (!fi?.url) return "";
  const wAttr = fi.width ? ` width="${fi.width}"` : "";
  const hAttr = fi.height ? ` height="${fi.height}"` : "";
  const captionHtml = fi.caption ? `\n  <figcaption>${escapeHtml(fi.caption)}</figcaption>` : "";
  return `<figure class="article-featured-image">
  <img src="${escapeAttr(fi.url)}" alt="${escapeAttr(fi.alt)}"${wAttr}${hAttr} fetchpriority="high" decoding="async">${captionHtml}
</figure>\n`;
}

function renderToc(toc) {
  if (toc.length < 3) return "";
  const items = toc
    .map(
      (item) =>
        `<li class="toc-item toc-l${item.level}"><a href="#${item.id}">${escapeHtml(item.text)}</a></li>`,
    )
    .join("");
  return `<nav class="toc" aria-label="Spis treści">
  <p class="toc-title">W tym artykule</p>
  <ul class="toc-list">${items}</ul>
</nav>`;
}

function renderTags(article) {
  const tags = extractTags(article);
  if (!tags.length) return "";
  return `<ul class="tag-row" aria-label="Tematy artykułu">${tags
    .map(
      (tag) =>
        `<li><a class="tag" href="${ARTICLES_PATH}?tag=${encodeURIComponent(tag)}">${escapeHtml(tag)}</a></li>`,
    )
    .join("")}</ul>`;
}

function renderKeyFacts(article) {
  const facts = Array.isArray(article.metadata?.key_facts)
    ? article.metadata.key_facts.filter((item) => typeof item === "string" && item.trim()).slice(0, 8)
    : [];
  if (!facts.length) return "";
  const items = facts
    .map((fact) => `      <li>${bindPolishPrepositions(escapeHtml(normalizeTypography(fact.trim())))}</li>`)
    .join("\n");
  return `\n  <aside class="key-facts wrap" aria-label="Najważniejsze fakty">
    <h2>W skrócie – najważniejsze fakty</h2>
    <ul>
${items}
    </ul>
  </aside>`;
}

export function extractArticleCitations(article, sanitizedHtml) {
  const seen = new Set();
  const citations = [];
  const pushCitation = (raw) => {
    const clean = normalizeTypography(decodeEntitiesDeep(String(raw || "")))
      .replace(/\u00A0/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (clean.length < 6) return;
    const key = foldPolish(clean);
    if (!key || seen.has(key)) return;
    seen.add(key);
    citations.push(clean);
  };

  if (Array.isArray(article.metadata?.sources) && article.metadata.sources.length) {
    for (const src of article.metadata.sources) {
      if (typeof src === "string") {
        pushCitation(src);
      } else if (src && typeof src === "object") {
        const label = [src.title, src.url].filter((v) => typeof v === "string" && v.trim()).join(" – ");
        if (label) pushCitation(label);
      }
      if (citations.length >= 25) break;
    }
  }

  if (!citations.length && sanitizedHtml) {
    const dedicatedBibRe =
      /^(?:\d+\.\s*)?(?:źródła(?:\s+i\s+(?:bibliografia|literatura)|\s+historyczne)?|bibliografia(?:\s+i\s+źródła)?|literatura(?:\s+i\s+źródła)?)\b/i;
    const allSections = [
      ...String(sanitizedHtml).matchAll(
        /<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>([\s\S]*?)(?=<h[23]\b|$)/gi,
      ),
    ]
      .map((m) => ({
        heading: normalizeTypography(decodeEntitiesDeep(stripTags(m[1]))).trim(),
        body: m[2] || "",
      }))
      .filter((s) => /(?:źródł|bibliografi)/i.test(s.heading));

    // Prefer dedicated bibliography headings (terminal first) over earlier prose headings containing "źródłach"
    const dedicated = allSections.filter((s) => dedicatedBibRe.test(s.heading)).reverse();
    const other = allSections.filter((s) => !dedicatedBibRe.test(s.heading)).reverse();
    const ordered = [
      ...dedicated.map((s) => ({ ...s, isDedicated: true })),
      ...other.map((s) => ({ ...s, isDedicated: false })),
    ];

    for (const section of ordered) {
      for (const liMatch of section.body.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
        pushCitation(stripTags(liMatch[1]));
        if (citations.length >= 25) break;
      }
      if (!citations.length && section.isDedicated) {
        for (const aMatch of section.body.matchAll(
          /<a\b[^>]*\bhref\s*=\s*(["'])([\s\S]*?)\1[^>]*>([\s\S]*?)<\/a>/gi,
        )) {
          const safeUrl = sanitizeUrl(aMatch[2], { allowHttp: false, allowSafeDataImage: false });
          if (!safeUrl || !/^https:\/\//i.test(safeUrl) || isPrivateOrLocalUrl(safeUrl)) continue;
          try {
            const host = new URL(safeUrl).hostname.toLowerCase();
            if (host === "swiadek-dziejow.pl" || host === "www.swiadek-dziejow.pl" || host === "atlas.swiadek-dziejow.pl") {
              continue;
            }
          } catch {
            continue;
          }
          const label = normalizeTypography(decodeEntitiesDeep(stripTags(aMatch[3]))).replace(/\s+/g, " ").trim();
          pushCitation(label ? `${label} – ${safeUrl}` : safeUrl);
          if (citations.length >= 25) break;
        }
      }
      if (citations.length) break;
    }
  }

  return citations;
}

function jsonLd(data) {
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;
}

function organizationSchemaNode(baseUrl) {
  return {
    "@type": "Organization",
    "@id": `${baseUrl}/#organization`,
    name: SITE_NAME,
    url: `${baseUrl}/`,
    description: SITE_IDENTITY.summary,
    publishingPrinciples: `${baseUrl}${SITE_IDENTITY.sourcesPath}`,
    knowsAbout: SITE_IDENTITY.knowsAbout,
    logo: {
      "@type": "ImageObject",
      url: `${baseUrl}${SITE_IMAGE}`,
      width: 1200,
      height: 630,
    },
    sameAs: SITE_IDENTITY.sameAs,
  };
}

function extractEmbeddedVideoLabels(html) {
  const labels = new Map();
  for (const m of String(html || "").matchAll(
    /<button\b[^>]*\bdata-yt="([A-Za-z0-9_-]{11})"[^>]*\baria-label="([^"]+)"/gi,
  )) {
    const id = m[1];
    const clean = decodeEntitiesDeep(m[2])
      .replace(/^Odtwórz film:\s*/i, "")
      .trim();
    if (clean && !/^Odtwórz film na YouTube$/i.test(clean) && !labels.has(id)) {
      labels.set(id, normalizeTypography(clean));
    }
  }
  return labels;
}

function articleVideoNodes(article, mediaHtml, fallbackDescription, published, baseUrl) {
  const metaVideo = article.metadata?.video || {};
  const primaryId = extractPrimaryYouTubeId(article, mediaHtml);
  const embeddedIds = extractAllYouTubeIds(mediaHtml);
  const videoIds = [];
  const seen = new Set();
  if (primaryId) {
    seen.add(primaryId);
    videoIds.push(primaryId);
  }
  for (const id of embeddedIds) {
    if (!seen.has(id)) {
      seen.add(id);
      videoIds.push(id);
    }
  }

  if (!videoIds.length && !metaVideo.name && !metaVideo.title) return [];

  const pageUrl = articleUrl(article, baseUrl);
  const labels = extractEmbeddedVideoLabels(mediaHtml);
  const nodes = [];

  const idsToBuild = videoIds.length ? videoIds : [null];
  idsToBuild.forEach((videoId, idx) => {
    const isPrimary = idx === 0;
    const rawUpload = isPrimary ? metaVideo.uploadDate ?? metaVideo.upload_date : null;
    const uploadDate =
      isoDate(rawUpload) || (typeof rawUpload === "string" && rawUpload.trim() ? rawUpload.trim() : "") || published;

    const rawThumbs = isPrimary ? metaVideo.thumbnailUrl ?? metaVideo.thumbnail_url : null;
    const thumbArray = Array.isArray(rawThumbs)
      ? rawThumbs.map((u) => absoluteUrl(u, baseUrl)).filter(Boolean)
      : rawThumbs
        ? [absoluteUrl(rawThumbs, baseUrl)].filter(Boolean)
        : videoId
          ? [
              `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
              `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            ]
          : [];

    const embedUrl =
      (isPrimary && metaVideo.embedUrl && absoluteUrl(metaVideo.embedUrl, baseUrl)) ||
      (videoId ? `https://www.youtube-nocookie.com/embed/${videoId}` : undefined);
    const contentUrl =
      (isPrimary && metaVideo.contentUrl && absoluteUrl(metaVideo.contentUrl, baseUrl)) ||
      (videoId ? `https://www.youtube.com/watch?v=${videoId}` : undefined);

    const clips =
      isPrimary && Array.isArray(metaVideo.hasPart)
        ? metaVideo.hasPart
            .filter((c) => c && typeof c.name === "string" && typeof c.startOffset === "number")
            .map((c) => {
              const clip = {
                "@type": "Clip",
                name: normalizeTypography(c.name.trim()),
                startOffset: c.startOffset,
              };
              if (typeof c.endOffset === "number") clip.endOffset = c.endOffset;
              if (c.url) {
                const safeClipUrl = absoluteUrl(c.url, baseUrl);
                if (safeClipUrl) clip.url = safeClipUrl;
              }
              return clip;
            })
        : [];

    const name = isPrimary
      ? normalizeTypography(metaVideo.name || metaVideo.title || article.title)
      : labels.get(videoId) || `${article.title} – wideo ${idx + 1}`;
    const description = isPrimary
      ? normalizeTypography(metaVideo.description || fallbackDescription)
      : fallbackDescription;

    const node = {
      "@type": "VideoObject",
      "@id": isPrimary ? `${pageUrl}#video` : `${pageUrl}#video-${idx + 1}`,
      name,
      description,
      thumbnailUrl: thumbArray.length ? thumbArray : undefined,
      uploadDate: uploadDate || undefined,
      embedUrl,
      contentUrl,
      inLanguage: "pl-PL",
      mainEntityOfPage: { "@id": pageUrl },
      publisher: { "@id": `${baseUrl}/#organization` },
    };
    if (isPrimary && metaVideo.duration) node.duration = metaVideo.duration;
    if (clips.length) {
      node.hasPart = clips;
    } else if (contentUrl) {
      node.potentialAction = {
        "@type": "SeekToAction",
        target: `${contentUrl}${contentUrl.includes("?") ? "&" : "?"}t={seek_to_second_number}`,
        "startOffset-input": "required name=seek_to_second_number",
      };
    }
    nodes.push(node);
  });

  return nodes;
}

// Opt-in FAQPage JSON-LD: emitted ONLY when metadata.faq_schema === true AND metadata.faq has valid entries.
function articleFaqNode(article, baseUrl) {
  if (article.metadata?.faq_schema !== true) return null;
  const faq = article.metadata?.faq;
  if (!Array.isArray(faq) || !faq.length) return null;
  const valid = faq.filter(
    (entry) =>
      entry &&
      typeof entry.question === "string" &&
      entry.question.trim() &&
      typeof entry.answer === "string" &&
      entry.answer.trim(),
  );
  if (!valid.length) return null;
  return {
    "@type": "FAQPage",
    "@id": `${articleUrl(article, baseUrl)}#faq`,
    mainEntity: valid.map((entry) => ({
      "@type": "Question",
      name: normalizeTypography(entry.question.trim()),
      acceptedAnswer: {
        "@type": "Answer",
        text: normalizeTypography(entry.answer.trim()),
      },
    })),
  };
}

function articleGraphJsonLd({
  article,
  description,
  image,
  published,
  modified,
  sanitizedHtml,
  contentHtml,
  articleSection,
  breadcrumbNode,
  baseUrl,
}) {
  const url = articleUrl(article, baseUrl);
  const authorName = article.metadata?.author_name || "Grzegorz Stuczyński";
  const tags = extractTags(article);
  const wordCount = countWords(sanitizedHtml);
  const citations = extractArticleCitations(article, sanitizedHtml);
  const videos = articleVideoNodes(article, contentHtml, description, published, baseUrl);
  const faq = articleFaqNode(article, baseUrl);

  const articleNode = {
    "@type": "Article",
    "@id": `${url}#article`,
    url,
    headline: article.title,
    description,
    wordCount: wordCount > 0 ? wordCount : undefined,
    articleSection,
    isAccessibleForFree: true,
    isPartOf: { "@id": `${baseUrl}${ARTICLES_PATH}#collection` },
    datePublished: published || undefined,
    dateModified: modified || undefined,
    author: {
      "@type": "Person",
      "@id": `${baseUrl}/o-projekcie#autor`,
      name: authorName,
      alternateName: "roleplayinglife",
      url: `${baseUrl}/o-projekcie#autor`,
    },
    publisher: { "@id": `${baseUrl}/#organization` },
    mainEntityOfPage: { "@type": "WebPage", "@id": url },
    inLanguage: "pl-PL",
    speakable: {
      "@type": "SpeakableSpecification",
      cssSelector: [".article-head h1", ".article-standfirst", ".key-facts"],
    },
  };
  if (image) {
    const absImg = absoluteUrl(image, baseUrl);
    if (absImg) articleNode.image = [absImg];
  }
  if (tags.length) {
    articleNode.keywords = tags.join(", ");
    articleNode.about = tags.map((tag) => ({ "@type": "Thing", name: tag }));
  }
  if (citations.length) {
    articleNode.citation = citations;
  }
  if (videos.length === 1) {
    articleNode.video = { "@id": videos[0]["@id"] };
  } else if (videos.length > 1) {
    articleNode.video = videos.map((v) => ({ "@id": v["@id"] }));
  }

  const graph = [organizationSchemaNode(baseUrl), articleNode, breadcrumbNode, ...videos];
  if (faq) graph.push(faq);

  return jsonLd({
    "@context": "https://schema.org",
    "@graph": graph,
  });
}

function collectionIndexJsonLd(publicItems, baseUrl) {
  return jsonLd({
    "@context": "https://schema.org",
    "@graph": [
      organizationSchemaNode(baseUrl),
      {
        "@type": "CollectionPage",
        "@id": `${baseUrl}${ARTICLES_PATH}#collection`,
        name: "Artykuły historyczne · Świadek Dziejów",
        description: "Dłuższe artykuły historyczne Świadka Dziejów – eseje o ludziach, decyzjach i epokach.",
        url: `${baseUrl}${ARTICLES_PATH}`,
        inLanguage: "pl-PL",
        isPartOf: { "@id": `${baseUrl}/#website` },
        publisher: { "@id": `${baseUrl}/#organization` },
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: publicItems.length,
          itemListElement: publicItems.slice(0, 50).map((item, idx) => ({
            "@type": "ListItem",
            position: idx + 1,
            url: articleUrl(item, baseUrl),
            name: item.title,
          })),
        },
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${baseUrl}${ARTICLES_PATH}#breadcrumb`,
        itemListElement: [
          { "@type": "ListItem", position: 1, name: SITE_NAME, item: `${baseUrl}/` },
          { "@type": "ListItem", position: 2, name: "Artykuły historyczne", item: `${baseUrl}${ARTICLES_PATH}` },
        ],
      },
    ],
  });
}

function articleBreadcrumbs(article, baseUrl) {
  const url = articleUrl(article, baseUrl);
  const links = [
    { name: SITE_NAME, path: "/" },
    { name: "Artykuły historyczne", path: ARTICLES_PATH },
  ];
  const node = {
    "@type": "BreadcrumbList",
    "@id": `${url}#breadcrumb`,
    itemListElement: [...links, { name: article.title }].map(({ name, path: linkPath }, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name,
      item: linkPath ? `${baseUrl}${linkPath}` : url,
    })),
  };
  const html = `<nav class="breadcrumb breadcrumbs" aria-label="Ścieżka nawigacji">
      <ol>
        ${links.map(({ name, path: linkPath }) => `<li><a href="${linkPath}">${escapeHtml(name)}</a></li>`).join("\n        ")}
        <li><span aria-current="page">${escapeHtml(article.title)}</span></li>
      </ol>
    </nav>`;
  return { node, html };
}

const COMPANION_TYPE_LABELS = new Map([
  ["atlas", "Atlas 3D"],
  ["historia-polski", "Historia Polski"],
  ["technologia", "Historia Technologii"],
  ["historia-technologii", "Historia Technologii"],
  ["gra", "Symulacja / Gra"],
  ["symulacja", "Symulacja"],
  ["warsztat", "Warsztat źródłowy"],
  ["artykul", "Artykuł"],
  ["esej", "Esej"],
]);

function formatCompanionTypeLabel(rawType) {
  const clean = String(rawType || "").trim();
  if (!clean) return "Ekosystem Świadka Dziejów";
  return COMPANION_TYPE_LABELS.get(foldPolish(clean)) || clean;
}

function renderCompanionLinks(article) {
  const rawLinks = article.metadata?.companion_links;
  if (!Array.isArray(rawLinks) || !rawLinks.length) return "";
  const valid = [];
  for (const item of rawLinks.slice(0, 8)) {
    if (!item || typeof item !== "object") continue;
    const safeUrl = sanitizeCompanionUrl(item.url);
    const label = typeof item.label === "string" ? normalizeTypography(item.label.trim()) : "";
    if (!safeUrl || !label) continue;
    valid.push({
      url: safeUrl,
      label,
      typeLabel: formatCompanionTypeLabel(item.type),
      isExternal: /^https:\/\/atlas\.swiadek-dziejow\.pl/i.test(safeUrl),
    });
  }
  if (!valid.length) return "";

  const cards = valid
    .map(
      (item) => `<a class="related-card companion-card" href="${escapeAttr(item.url)}"${
        item.isExternal ? ' target="_blank" rel="noopener noreferrer"' : ""
      } data-sd-goal="eco_cross_nav" data-sd-placement="article_companion">
  <span class="related-date companion-type">${escapeHtml(item.typeLabel)}</span>
  <span class="related-title companion-label">${escapeHtml(item.label)}</span>
</a>`,
    )
    .join("\n");

  return `<aside class="related companion-box wrap" aria-label="Odkryj dalej w ekosystemie">
  <p class="kicker">Odkryj dalej w ekosystemie</p>
  <div class="related-grid companion-grid">${cards}</div>
</aside>`;
}

function renderRelated(article, articles, nowMs) {
  const others = publicArticles(articles, nowMs).filter((item) => item.slug !== article.slug);
  if (!others.length) return "";

  const ownTopics = extractTags(article).map((t) => foldPolish(t));

  const scored = others
    .map((item) => {
      const itemTopics = extractTags(item).map((t) => foldPolish(t));
      const overlap = ownTopics.filter((tag) =>
        itemTopics.some((other) => other === tag || other.includes(tag) || tag.includes(other)),
      ).length;
      return { item, overlap };
    })
    .sort((a, b) => b.overlap - a.overlap);

  const picks = scored.slice(0, 3).map((entry) => entry.item);
  if (!picks.length) return "";

  const cards = picks
    .map(
      (item) => `<a class="related-card" href="${ARTICLES_PATH}/${encodeURIComponent(item.slug)}">
  <span class="related-date">${escapeHtml(formatDate(articleDate(item)))}</span>
  <span class="related-title">${escapeHtml(item.title)}</span>
</a>`,
    )
    .join("\n");

  return `<aside class="related wrap">
  <p class="kicker">Czytaj dalej</p>
  <div class="related-grid">${cards}</div>
</aside>`;
}

const SITE_LOGO = `<a class="brand" href="/">
  <span class="brand-mark" aria-hidden="true">SD</span>
  <span class="brand-name">Świadek Dziejów</span>
</a>`;

export function formatPageTitle(title, seoTitle) {
  if (seoTitle && seoTitle.trim()) {
    const cleanSeo = seoTitle.trim();
    if (/świadek dziejów/i.test(cleanSeo) || cleanSeo.length > 70) {
      return cleanSeo;
    }
    return `${cleanSeo} · Świadek Dziejów`;
  }
  if (title && title.trim()) {
    const cleanTitle = title.trim();
    if (/świadek dziejów/i.test(cleanTitle) || cleanTitle.length > 65) {
      return cleanTitle;
    }
    return `${cleanTitle} · Świadek Dziejów`;
  }
  return "Artykuły · Świadek Dziejów";
}

function pageShell({
  title,
  seoTitle = "",
  description,
  canonicalUrl,
  robotsMeta = "",
  body,
  extraHead = "",
  ogType = "article",
  bodyClass = "",
  ogImage = SITE_IMAGE,
  ogImageWidth = null,
  ogImageHeight = null,
  ogImageAlt = "",
  activeSection = "articles",
  includeAnalytics = true,
  baseUrl = DEFAULT_BASE_URL,
  nowMs = Date.now(),
}) {
  const pageTitle = formatPageTitle(title, seoTitle);
  const metaDescription = description || "Artykuły historyczne Świadka Dziejów.";
  const ogImageUrl = absoluteUrl(ogImage, baseUrl) || `${baseUrl}${SITE_IMAGE}`;
  const isDefaultOgImage = ogImageUrl === `${baseUrl}${SITE_IMAGE}`;
  const resolvedOgWidth =
    Number.isInteger(ogImageWidth) && ogImageWidth > 0 ? ogImageWidth : isDefaultOgImage ? 1200 : null;
  const resolvedOgHeight =
    Number.isInteger(ogImageHeight) && ogImageHeight > 0 ? ogImageHeight : isDefaultOgImage ? 630 : null;
  const ogImageDimTags = [
    resolvedOgWidth ? `<meta property="og:image:width" content="${resolvedOgWidth}">` : "",
    resolvedOgHeight ? `<meta property="og:image:height" content="${resolvedOgHeight}">` : "",
  ]
    .filter(Boolean)
    .map((tag) => `\n  ${tag}`)
    .join("");
  const ogImageAltTags = ogImageAlt
    ? `\n  <meta property="og:image:alt" content="${escapeAttr(ogImageAlt)}">\n  <meta name="twitter:image:alt" content="${escapeAttr(ogImageAlt)}">`
    : "";
  const robotsTag = robotsMeta
    ? `<meta name="robots" content="${escapeAttr(robotsMeta)}">`
    : canonicalUrl
      ? '<meta name="robots" content="index, follow, max-image-preview:large">'
      : '<meta name="robots" content="noindex">';
  const analyticsTags = includeAnalytics
    ? `\n  <script async src="https://app.mumro.io/api/website-analytics/script.js?p=wa_DRu7oiXMoXiW117JsnANN4fb"></script>\n  <script defer src="/assets/sd-analytics.js?v=20261222"></script>`
    : "";
  const currentYear = new Date(nowMs).getUTCFullYear();

  return `<!doctype html>
<html lang="pl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(pageTitle)}</title>
  <meta name="description" content="${escapeAttr(metaDescription)}">
  <meta name="theme-color" content="#08070a">
  <meta property="og:title" content="${escapeAttr(pageTitle)}">
  <meta property="og:description" content="${escapeAttr(metaDescription)}">
  <meta property="og:type" content="${escapeAttr(ogType)}">
  <meta property="og:site_name" content="Świadek Dziejów">
  <meta property="og:locale" content="pl_PL">
  ${canonicalUrl ? `<meta property="og:url" content="${escapeAttr(canonicalUrl)}">` : ""}
  ${robotsTag}
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeAttr(pageTitle)}">
  <meta name="twitter:description" content="${escapeAttr(metaDescription)}">
  <meta property="og:image" content="${escapeAttr(ogImageUrl)}">${ogImageDimTags}
  <meta name="twitter:image" content="${escapeAttr(ogImageUrl)}">${ogImageAltTags}
  ${canonicalUrl ? `<link rel="canonical" href="${escapeAttr(canonicalUrl)}">` : ""}
  <link rel="alternate" type="application/rss+xml" title="Świadek Dziejów – artykuły" href="${baseUrl}${ARTICLES_PATH}/feed.xml">
  <link rel="alternate" type="text/markdown" title="Świadek Dziejów – llms.txt" href="${baseUrl}/llms.txt">
  <link rel="icon" href="/favicon.ico" sizes="any">
  <script>${HEAD_NAV_SCRIPT}</script>
  <link rel="preload" href="/assets/fonts/fraunces-normal-pl.woff2" as="font" type="font/woff2" crossorigin="anonymous">
  <link rel="preload" href="/assets/fonts/inter-normal-pl.woff2" as="font" type="font/woff2" crossorigin="anonymous">
  <link rel="stylesheet" href="/assets/fonts.css?v=75203cbb7a14">
  <link rel="stylesheet" href="/assets/articles.css?v=20261223">${analyticsTags}
  ${extraHead}
</head>
<body class="${escapeAttr(bodyClass)}">
  <a class="skip-link" href="#top">Przejdź do treści</a>
  <div class="reading-progress" aria-hidden="true"><span></span></div>
  <header class="site-header" id="siteHeader">
    <div class="wrap site-header-inner">
      ${SITE_LOGO}
      <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="siteLinks" aria-label="Otwórz menu"><span></span></button>
      <nav class="site-links" id="siteLinks" aria-label="Główna nawigacja">
        <a href="${ARTICLES_PATH}"${activeSection === "articles" ? ' aria-current="page"' : ""}>Artykuły</a>
        <a href="/historia-polski/">Historia Polski</a>
        <a href="https://atlas.swiadek-dziejow.pl" target="_blank" rel="noopener noreferrer">Atlas</a>
        <a href="/historia-technologii">Technologia</a>
        <a href="/milionerzy-1923">Milionerzy 1923</a>
        <a href="/wielki-trebusz">Wielki Trebusz</a>
        <a href="/warsztat-historyczny">Warsztat</a>
        <a href="/o-projekcie">O projekcie</a>
        <a class="site-link-cta" href="https://www.youtube.com/@swiadek_dziejow" target="_blank" rel="noopener noreferrer">YouTube</a>
      </nav>
    </div>
  </header>
  <main id="top">
${body}
  </main>
  <footer class="site-footer">
    <div class="wrap site-footer-inner">
      <div>
        <p class="footer-brand">Świadek Dziejów</p>
        <p class="footer-note">Historia opowiedziana z perspektywy kogoś, kto tam był.</p>
        <div class="footer-social">
          <a href="https://www.youtube.com/@swiadek_dziejow" target="_blank" rel="noopener noreferrer" aria-label="YouTube"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.5 12 3.5 12 3.5s-7.5 0-9.4.6A3 3 0 0 0 .5 6.2 31 31 0 0 0 0 12a31 31 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.6 9.4.6 9.4.6s7.5 0 9.4-.6a3 3 0 0 0 2.1-2.1A31 31 0 0 0 24 12a31 31 0 0 0-.5-5.8zM9.5 15.5v-7l6.3 3.5-6.3 3.5z"/></svg></a>
          <a href="https://www.instagram.com/swiadek_dziejow/" target="_blank" rel="noopener noreferrer" aria-label="Instagram"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="2" width="20" height="20" rx="5.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="17.6" cy="6.4" r="1.3" fill="currentColor" stroke="none"/></svg></a>
          <a href="https://www.facebook.com/profile.php?id=61588448017737" target="_blank" rel="noopener noreferrer" aria-label="Facebook"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M22 12a10 10 0 1 0-11.6 9.9v-7H7.9V12h2.5V9.8c0-2.5 1.5-3.9 3.8-3.9 1.1 0 2.2.2 2.2.2v2.5h-1.3c-1.2 0-1.6.8-1.6 1.6V12h2.8l-.4 2.9h-2.4v7A10 10 0 0 0 22 12z"/></svg></a>
        </div>
      </div>
      <nav class="footer-columns" aria-label="Stopka">
        <div class="footer-col">
          <p class="footer-heading">Aplikacje i mapy</p>
          <a href="/historia-polski/">Historia Polski</a>
          <a href="https://atlas.swiadek-dziejow.pl" target="_blank" rel="noopener noreferrer">Atlas świata</a>
          <a href="/historia-technologii">Historia technologii</a>
          <a href="/milionerzy-1923">Milionerzy bez chleba (1923)</a>
          <a href="/wielki-trebusz">Wielki Trebusz 3D</a>
        </div>
        <div class="footer-col">
          <p class="footer-heading">Czytaj i ćwicz</p>
          <a href="${ARTICLES_PATH}">Wszystkie artykuły</a>
          <a href="/warsztat-historyczny">Warsztat czytania źródeł</a>
          <a href="/o-projekcie">O projekcie i autorze</a>
          <a href="/o-projekcie#prywatnosc">Prywatność i analityka</a>
          <a href="/">Strona główna</a>
        </div>
        <div class="footer-col">
          <p class="footer-heading">Obserwuj</p>
          <a href="https://www.youtube.com/@swiadek_dziejow" target="_blank" rel="noopener noreferrer">YouTube (@swiadek_dziejow)</a>
          <a href="https://www.instagram.com/swiadek_dziejow/" target="_blank" rel="noopener noreferrer">Instagram</a>
          <a href="https://www.facebook.com/profile.php?id=61588448017737" target="_blank" rel="noopener noreferrer">Facebook</a>
          <a href="${ARTICLES_PATH}/feed.xml">Kanał RSS artykułów</a>
        </div>
      </nav>
    </div>
    <div class="wrap footer-meta">© ${currentYear} Świadek Dziejów · Grzegorz Stuczyński / roleplayinglife</div>
  </footer>
  <script>${PAGE_SCRIPT}</script>
</body>
</html>`;
}

function collectTopTags(items, limit = 10) {
  const counts = new Map();
  const labels = new Map();
  for (const item of items) {
    for (const tag of extractTags(item)) {
      const key = foldPolish(tag);
      if (!key) continue;
      counts.set(key, (counts.get(key) || 0) + 1);
      if (!labels.has(key)) labels.set(key, tag);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "pl"))
    .slice(0, limit)
    .map(([key]) => labels.get(key));
}

function renderIndex(articles, queryParams = new URLSearchParams(), { baseUrl = DEFAULT_BASE_URL, nowMs = Date.now() } = {}) {
  const allPublic = publicArticles(articles, nowMs);
  const rawQuery = (queryParams.get("q") || "").trim().slice(0, 100);
  const rawTag = (queryParams.get("tag") || "").trim().slice(0, 60);
  const hasFilter = Boolean(rawQuery || rawTag);

  const qFolded = foldPolish(rawQuery);
  const tagFolded = foldPolish(rawTag);

  const filtered = hasFilter
    ? allPublic.filter((article) => {
        const tags = extractTags(article);
        const matchesTag = !tagFolded || tags.some((t) => foldPolish(t) === tagFolded);
        if (!matchesTag) return false;
        if (!qFolded) return true;
        const haystack = foldPolish(`${article.title} ${article.excerpt || ""} ${article.metadata?.category || ""} ${tags.join(" ")}`);
        return haystack.includes(qFolded);
      })
    : allPublic;

  const topTags = collectTopTags(allPublic, 10);
  const filterBar = allPublic.length
    ? `<section class="wrap filter-section" aria-label="Wyszukiwanie i filtrowanie artykułów">
  <form class="articles-filter" method="get" action="${ARTICLES_PATH}" role="search"${rawQuery ? ' data-server-filtered="1"' : ""}>
    <label class="sr-only" for="articleSearch">Szukaj w artykułach</label>
    <input id="articleSearch" class="filter-input" type="search" name="q" value="${escapeAttr(rawQuery)}" placeholder="Szukaj epoki lub tematu…" autocomplete="off">
    ${rawTag ? `<input type="hidden" name="tag" value="${escapeAttr(rawTag)}">` : ""}
    <button class="filter-submit" type="submit">Szukaj</button>
    ${hasFilter ? `<a class="filter-reset" href="${ARTICLES_PATH}">Wyczyść filtr</a>` : ""}
  </form>
  ${
    topTags.length
      ? `<div class="filter-tags" role="navigation" aria-label="Filtruj po temacie">
    <a class="tag${!rawTag ? " is-active" : ""}" href="${ARTICLES_PATH}${rawQuery ? `?q=${encodeURIComponent(rawQuery)}` : ""}">Wszystkie (${allPublic.length})</a>
    ${topTags
      .map((tag) => {
        const isActive = foldPolish(tag) === tagFolded;
        const href = isActive
          ? `${ARTICLES_PATH}${rawQuery ? `?q=${encodeURIComponent(rawQuery)}` : ""}`
          : `${ARTICLES_PATH}?tag=${encodeURIComponent(tag)}${rawQuery ? `&q=${encodeURIComponent(rawQuery)}` : ""}`;
        return `<a class="tag${isActive ? " is-active" : ""}" href="${href}" data-filter-tag="${escapeAttr(foldPolish(tag))}">${escapeHtml(tag)}</a>`;
      })
      .join("\n    ")}
  </div>`
      : ""
  }
  <p class="filter-status" id="filterStatus" aria-live="polite">${
    hasFilter
      ? `Znaleziono wpisów: ${filtered.length}${rawTag ? ` · temat: „${escapeHtml(rawTag)}”` : ""}${rawQuery ? ` · fraza: „${escapeHtml(rawQuery)}”` : ""}`
      : ""
  }</p>
</section>`
    : "";

  const showFeatured = !hasFilter && filtered.length > 0;
  const featured = showFeatured ? filtered[0] : null;
  const rest = showFeatured ? filtered.slice(1) : filtered;

  const featuredTagsRaw = featured ? extractTags(featured) : [];
  const featuredCategory = featured?.metadata?.category ? String(featured.metadata.category).trim() : "";
  const featuredTags = featuredTagsRaw.map((t) => foldPolish(t)).join("|");
  const featuredSearch = featured
    ? foldPolish(`${featured.title} ${featured.excerpt || ""} ${featuredCategory} ${featuredTagsRaw.join(" ")}`)
    : "";
  const featuredCover = featured ? resolveCardCover(featured) : { src: "", ytFallback: "" };
  const featuredThumbAttrs = featuredCover.ytFallback
    ? ` class="yt-thumb" data-yt-fallback="${escapeAttr(featuredCover.ytFallback)}"`
    : "";
  const featuredBlock = featured
    ? `<a class="featured-card" href="${ARTICLES_PATH}/${encodeURIComponent(featured.slug)}" data-article-item data-tags="${escapeAttr(featuredTags)}" data-search="${escapeAttr(featuredSearch)}">
  <div class="featured-media">
    <img src="${escapeAttr(featuredCover.src)}"${featuredThumbAttrs} alt="" width="1200" height="630" fetchpriority="high" decoding="async">
  </div>
  <div class="featured-body">
    <span class="featured-flag">Najnowszy artykuł${featuredCategory ? ` · <span class="card-category">${escapeHtml(featuredCategory)}</span>` : ""}</span>
    <h2>${escapeHtml(featured.title)}</h2>
    <p>${escapeHtml(featured.excerpt || "Przeczytaj najnowszy tekst Świadka Dziejów.")}</p>
    <div class="featured-meta">
      <span>${escapeHtml(formatDate(articleDate(featured)))}</span>
      <span>${escapeHtml(readingLabel(featured))}</span>
    </div>
    <span class="featured-go">Czytaj artykuł <span aria-hidden="true">→</span></span>
  </div>
</a>`
    : "";

  const cards = rest.length
    ? rest
        .map((article) => {
          const itemTagsRaw = extractTags(article);
          const itemCategory = article.metadata?.category ? String(article.metadata.category).trim() : "";
          const itemTags = itemTagsRaw.map((t) => foldPolish(t)).join("|");
          const itemSearch = foldPolish(`${article.title} ${article.excerpt || ""} ${itemCategory} ${itemTagsRaw.join(" ")}`);
          const cover = resolveCardCover(article);
          const coverThumbAttrs = cover.ytFallback
            ? ` class="yt-thumb" data-yt-fallback="${escapeAttr(cover.ytFallback)}"`
            : "";
          return `<a class="card" href="${ARTICLES_PATH}/${encodeURIComponent(article.slug)}" data-article-item data-tags="${escapeAttr(itemTags)}" data-search="${escapeAttr(itemSearch)}">
  <div class="card-media">
    <img src="${escapeAttr(cover.src)}"${coverThumbAttrs} alt="" width="1200" height="630" loading="lazy" decoding="async">
  </div>
  <div class="card-body">
    <div class="card-meta">
      <span class="date">${escapeHtml(formatDate(articleDate(article)))}</span>
      <span class="dot" aria-hidden="true"></span>
      <span>${escapeHtml(readingLabel(article))}</span>${
        itemCategory ? `\n      <span class="dot" aria-hidden="true"></span>\n      <span class="card-category">${escapeHtml(itemCategory)}</span>` : ""
      }
    </div>
    <h3>${escapeHtml(article.title)}</h3>
    <p>${escapeHtml(article.excerpt || "Przeczytaj artykuł historyczny opublikowany przez Świadka Dziejów.")}</p>
    <span class="card-go" aria-hidden="true">→</span>
  </div>
</a>`;
        })
        .join("\n")
    : "";

  const listBlock = !allPublic.length
    ? `<div class="empty wrap">Nie ma jeszcze opublikowanych artykułów. Zajrzyj wkrótce.</div>`
    : !filtered.length
      ? `<div class="empty wrap">Brak artykułów pasujących do wybranego filtra. <a href="${ARTICLES_PATH}">Pokaż wszystkie artykuły</a>.</div>`
      : `${featuredBlock ? `<section class="wrap featured-wrap" id="featuredWrap">${featuredBlock}</section>` : ""}
${rest.length ? `<section class="wrap grid-section"><h2 class="kicker grid-kicker">${hasFilter ? "Wyniki wyszukiwania" : "Wszystkie teksty"}</h2><div class="grid" id="articlesListGrid">\n${cards}\n</div></section>` : ""}`;

  return pageShell({
    title: "Artykuły historyczne",
    description: "Dłuższe artykuły historyczne Świadka Dziejów – eseje o ludziach, decyzjach i epokach.",
    canonicalUrl: `${baseUrl}${ARTICLES_PATH}`,
    robotsMeta: hasFilter ? "noindex, follow" : "",
    ogType: "website",
    bodyClass: "page-index",
    extraHead: collectionIndexJsonLd(allPublic, baseUrl),
    baseUrl,
    nowMs,
    body: `<header class="wrap hero">
  <h1>Artykuły historyczne</h1>
  <p class="lead">Eseje o historii Polski i świata. Odkrywaj źródła, losy ludzi, przełomy technologiczne i decyzje, które zmieniały bieg dziejów.</p>
</header>
${filterBar}
${listBlock}`,
  });
}

function renderArticle(article, articles, { baseUrl = DEFAULT_BASE_URL, nowMs = Date.now() } = {}) {
  const media = articleMedia(article);
  const sanitized = sanitizeHtml(media.html);
  const { html: processedHtml, toc } = processContent(embedYouTube(sanitized));

  const featuredImg = normalizeFeaturedImage(article.featured_image);
  const shouldInjectFeatured = Boolean(featuredImg?.url && !htmlContainsImageUrl(processedHtml, featuredImg.url));
  const contentHtml = shouldInjectFeatured
    ? `${renderFeaturedImageFigure(featuredImg)}${processedHtml}`
    : prioritizeFirstBodyImage(processedHtml);

  const rawDescription =
    article.metadata?.meta_description ||
    article.excerpt ||
    stripTags(sanitized).slice(0, 180);
  const description = trimMetaDescription(rawDescription, 165);
  const leadImage = resolveArticleLeadImageMeta(article, sanitized, media);
  const image = leadImage.url;
  const ogImageAlt = article.metadata?.og_image_alt || featuredImg?.alt || "";
  const published = isoDate(articleDate(article));
  const modified = [published, isoDate(article.updated_at)].filter(Boolean).sort().at(-1) || "";
  const showUpdatedDate = Boolean(published && modified && modified.slice(0, 10) > published.slice(0, 10));
  const breadcrumbs = articleBreadcrumbs(article, baseUrl);
  const tocBlock = renderToc(toc);
  const tagsList = extractTags(article);
  const tags = renderTags(article);
  const keyFactsBlock = renderKeyFacts(article);
  const companion = renderCompanionLinks(article);
  const related = renderRelated(article, articles, nowMs);
  const category = article.metadata?.category ? String(article.metadata.category).trim() : "";
  const articleSection = category || tagsList[0] || "Historia";
  const shareUrl = encodeURIComponent(articleUrl(article, baseUrl));
  const shareText = encodeURIComponent(article.title);
  const authorName = article.metadata?.author_name || "Grzegorz Stuczyński";

  const extraSchemas = [
    `<meta name="author" content="${escapeAttr(authorName)}">`,
    `<meta property="article:author" content="${escapeAttr(`${baseUrl}/o-projekcie#autor`)}">`,
    `<meta property="article:section" content="${escapeAttr(articleSection)}">`,
    ...tagsList.map((tag) => `<meta property="article:tag" content="${escapeAttr(tag)}">`),
    published ? `<meta property="article:published_time" content="${escapeAttr(published)}">` : "",
    modified ? `<meta property="article:modified_time" content="${escapeAttr(modified)}">` : "",
    articleGraphJsonLd({
      article,
      description,
      image,
      published,
      modified,
      sanitizedHtml: sanitized,
      contentHtml,
      articleSection,
      breadcrumbNode: breadcrumbs.node,
      baseUrl,
    }),
  ]
    .filter(Boolean)
    .join("\n  ");

  return pageShell({
    title: article.title,
    seoTitle: article.metadata?.seo_title || "",
    description,
    canonicalUrl: articleUrl(article, baseUrl),
    bodyClass: "page-article",
    ogImage: image || SITE_IMAGE,
    ogImageWidth: leadImage.width,
    ogImageHeight: leadImage.height,
    ogImageAlt,
    extraHead: extraSchemas,
    baseUrl,
    nowMs,
    body: `<article class="article">
  <header class="wrap article-head">
    ${breadcrumbs.html}
    ${category ? `<p class="kicker article-category-badge">${escapeHtml(category)}</p>` : `<p class="kicker">Artykuł historyczny</p>`}
    <h1>${bindPolishPrepositions(escapeHtml(article.title))}</h1>
    ${article.excerpt ? `<p class="article-standfirst">${bindPolishPrepositions(escapeHtml(article.excerpt))}</p>` : ""}
    <div class="article-meta">
      ${published ? `<time datetime="${escapeAttr(published)}">${escapeHtml(formatDate(published))}</time>` : ""}${
        showUpdatedDate
          ? `\n      <span class="dot" aria-hidden="true"></span>\n      <span>Zaktualizowano: <time datetime="${escapeAttr(modified)}">${escapeHtml(formatDate(modified))}</time></span>`
          : ""
      }
      <span class="dot" aria-hidden="true"></span>
      <span>${escapeHtml(readingLabel(article))}</span>
    </div>
    ${tags}
    <p class="editorial-note">Autor: <a href="/o-projekcie#autor">${escapeHtml(authorName)}</a> · Świadek Dziejów · <a href="/o-projekcie#zrodla">Metodologia i źródła</a> · <a href="https://www.youtube.com/@swiadek_dziejow" target="_blank" rel="noopener noreferrer" data-sd-goal="outbound_youtube_click" data-sd-video="channel" data-sd-placement="article_head">Kanał YouTube</a> · <a href="/o-projekcie#kontakt">Zgłoś uwagę do tekstu</a></p>
  </header>${keyFactsBlock}
  <div class="article-body wrap${tocBlock ? " has-toc" : ""}">
    ${tocBlock ? `<div class="toc-col">${tocBlock}</div>` : ""}
    <div class="content">${contentHtml}<p class="end-mark" aria-hidden="true">❧</p></div>
  </div>
  <div class="wrap article-foot">
    <div class="share">
      <span class="share-label">Udostępnij</span>
      <a class="share-link" href="https://www.facebook.com/sharer/sharer.php?u=${shareUrl}" target="_blank" rel="noopener noreferrer">Facebook</a>
      <a class="share-link" href="https://twitter.com/intent/tweet?url=${shareUrl}&text=${shareText}" target="_blank" rel="noopener noreferrer">X</a>
      <a class="share-link" href="https://www.youtube.com/@swiadek_dziejow" target="_blank" rel="noopener noreferrer" data-sd-goal="outbound_youtube_click" data-sd-video="channel" data-sd-placement="article_share">Subskrybuj na YouTube</a>
      <a class="share-link" href="${ARTICLES_PATH}">← Wszystkie artykuły</a>
    </div>
  </div>
</article>
${companion}
${related}`,
  });
}

function notFoundPage({ baseUrl = DEFAULT_BASE_URL, nowMs = Date.now() } = {}) {
  return pageShell({
    title: "Nie znaleziono artykułu",
    description: "Nie znaleziono artykułu historycznego.",
    ogType: "website",
    bodyClass: "page-error",
    activeSection: "",
    includeAnalytics: false,
    baseUrl,
    nowMs,
    body: `<section class="wrap hero error-hero">
  <p class="kicker">404</p>
  <h1>Nie znaleziono artykułu.</h1>
  <p class="lead">Ten wpis nie istnieje albo nie został jeszcze opublikowany.</p>
  <p><a class="back-cta" href="${ARTICLES_PATH}">Przejdź do listy artykułów</a></p>
</section>`,
  });
}

function feedPayload(articles, { baseUrl = DEFAULT_BASE_URL, nowMs = Date.now() } = {}) {
  return {
    items: publicArticles(articles, nowMs)
      .slice(0, 6)
      .map((article) => ({
        title: article.title,
        slug: article.slug,
        excerpt: article.excerpt,
        url: articleUrl(article, baseUrl),
        published_at: articleDate(article),
      })),
  };
}

function guessImageMimeType(url) {
  const clean = String(url || "").split(/[?#]/)[0].toLowerCase();
  if (clean.endsWith(".webp")) return "image/webp";
  if (clean.endsWith(".png")) return "image/png";
  if (clean.endsWith(".avif")) return "image/avif";
  if (clean.endsWith(".gif")) return "image/gif";
  return "image/jpeg";
}

function feedXml(articles, { baseUrl = DEFAULT_BASE_URL, nowMs = Date.now() } = {}) {
  const pub = publicArticles(articles, nowMs);
  const latestIso = latestPublicLastmod(articles, nowMs);
  const buildDateObj = latestIso ? new Date(latestIso) : new Date(nowMs);
  const lastBuildDate = !Number.isNaN(buildDateObj.getTime()) ? buildDateObj.toUTCString() : new Date(nowMs).toUTCString();

  const items = pub
    .slice(0, 20)
    .map((article) => {
      const url = articleUrl(article, baseUrl);
      const rawDate = articleDate(article) || article.updated_at;
      const parsedDate = rawDate ? new Date(rawDate) : null;
      const pubDate = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toUTCString() : "";
      const authorName = article.metadata?.author_name || "Grzegorz Stuczyński";
      const tags = extractTags(article);
      const cover = resolveCardCover(article);
      const enclosureUrl = cover.src ? absoluteUrl(cover.src, baseUrl) : "";
      const enclosureTag = enclosureUrl
        ? `\n    <enclosure url="${escapeAttr(enclosureUrl)}" length="0" type="${escapeAttr(guessImageMimeType(enclosureUrl))}"/>`
        : "";
      const categoryTags = tags.map((tag) => `\n    <category>${escapeHtml(tag)}</category>`).join("");
      return `  <item>
    <title>${escapeHtml(article.title)}</title>
    <link>${escapeHtml(url)}</link>
    <guid isPermaLink="true">${escapeHtml(url)}</guid>${pubDate ? `\n    <pubDate>${escapeHtml(pubDate)}</pubDate>` : ""}
    <dc:creator>${escapeHtml(authorName)}</dc:creator>${categoryTags}
    <description>${escapeHtml(article.excerpt || stripTags(article.content_html).slice(0, 280))}</description>${enclosureTag}
  </item>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">
<channel>
  <title>Świadek Dziejów – artykuły historyczne</title>
  <link>${escapeHtml(`${baseUrl}${ARTICLES_PATH}`)}</link>
  <atom:link href="${escapeHtml(`${baseUrl}${ARTICLES_PATH}/feed.xml`)}" rel="self" type="application/rss+xml"/>
  <description>Dłuższe artykuły historyczne Świadka Dziejów.</description>
  <language>pl-PL</language>
  <lastBuildDate>${escapeHtml(lastBuildDate)}</lastBuildDate>
${items}
</channel>
</rss>`;
}

function latestPublicLastmod(articles, nowMs = Date.now()) {
  const pub = publicArticles(articles, nowMs);
  return (
    pub
      .map((article) => isoDate(article.updated_at || articleDate(article)))
      .filter(Boolean)
      .sort()
      .at(-1) || ""
  );
}

function sitemapXml(articles, { baseUrl = DEFAULT_BASE_URL, nowMs = Date.now() } = {}) {
  const pub = publicArticles(articles, nowMs);
  const latestLastmod = latestPublicLastmod(articles, nowMs);

  const urls = [
    { loc: `${baseUrl}${ARTICLES_PATH}`, lastmod: latestLastmod },
    ...pub.map((article) => ({
      loc: articleUrl(article, baseUrl),
      lastmod: isoDate(article.updated_at || articleDate(article)),
    })),
  ];

  const body = urls
    .map(
      (entry) => `  <url>
    <loc>${escapeHtml(entry.loc)}</loc>${entry.lastmod ? `\n    <lastmod>${escapeHtml(entry.lastmod)}</lastmod>` : ""}
  </url>`,
    )
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${body}
</urlset>`;
}

function extractMaxSitemapLastmod(xmlContent) {
  const dates = [];
  for (const m of String(xmlContent || "").matchAll(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/gi)) {
    const raw = m[1].trim();
    if (!/^\d{4}-\d{2}-\d{2}(?:T[0-9:.+-]+Z?)?$/i.test(raw)) continue;
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) {
      dates.push({ raw, ms });
    }
  }
  if (!dates.length) return "";
  dates.sort((a, b) => a.ms - b.ms || a.raw.localeCompare(b.raw));
  return dates.at(-1).raw;
}

function sitemapIndexXml(
  articles,
  { baseUrl = DEFAULT_BASE_URL, nowMs = Date.now(), staticLastmods = {} } = {},
) {
  const articlesLastmod = latestPublicLastmod(articles, nowMs);
  const entries = [
    ...STATIC_SITEMAP_FILES.map(({ locPath }) => ({
      loc: `${baseUrl}${locPath}`,
      lastmod: staticLastmods[locPath] || "",
    })),
    { loc: `${baseUrl}${ARTICLES_PATH}/sitemap.xml`, lastmod: articlesLastmod },
  ];

  const body = entries
    .map(
      (entry) =>
        `  <sitemap><loc>${escapeHtml(entry.loc)}</loc>${entry.lastmod ? `<lastmod>${escapeHtml(entry.lastmod)}</lastmod>` : ""}</sitemap>`,
    )
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${body}
</sitemapindex>\n`;
}

/* ----------------------------------------------------------------------------
 * GEO / AI Search endpoints: htmlToMarkdown, /llms.txt and /llms-full.txt
 * ------------------------------------------------------------------------- */

function neutralizeMarkdownHtml(text) {
  return String(text || "")
    .replace(/<(?=\/?(?:script|style|iframe|noscript)\b)/gi, "&lt;")
    .replace(/\u00A0/g, " ");
}

function inlineHtmlToMarkdown(fragment, baseUrl = DEFAULT_BASE_URL, sharedStash = null) {
  const isRootCall = sharedStash === null;
  const inlineStash = sharedStash || [];
  const stashInline = (value) => {
    if (!value) return "";
    const id = inlineStash.length;
    inlineStash.push(value);
    return `\uE002SDIN${id}\uE003`;
  };

  let out = isRootCall ? String(fragment || "").replace(/[\uE002\uE003]/g, "") : String(fragment || "");
  out = out.replace(/<br\s*\/?>/gi, "  \n");
  out = out.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, inner) => {
    const clean = decodeEntitiesDeep(String(inner || "").replace(/<[^>]+>/g, ""))
      .replace(/`/g, "'")
      .replace(/\s+/g, " ")
      .trim();
    return clean ? stashInline(`\`${clean}\``) : "";
  });
  out = out.replace(
    /<a\b[^>]*\bhref\s*=\s*(["'])([\s\S]*?)\1[^>]*>([\s\S]*?)<\/a>/gi,
    (_, _q, rawHref, inner) => {
      const label = normalizeTypography(
        decodeEntitiesDeep(String(inner || "").replace(/<[^>]+>/g, " ")),
      )
        .replace(/\s+/g, " ")
        .trim();
      const abs = absoluteUrl(rawHref, baseUrl);
      if (!label) return abs ? stashInline(abs) : "";
      if (!abs) return stashInline(label);
      if (label === abs) return stashInline(abs);
      return stashInline(`[${label}](${abs})`);
    },
  );
  out = out.replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, (_, inner) => {
    const clean = inlineHtmlToMarkdown(inner, baseUrl, inlineStash).trim();
    return clean ? stashInline(`**${clean}**`) : "";
  });
  out = out.replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, (_, inner) => {
    const clean = inlineHtmlToMarkdown(inner, baseUrl, inlineStash).trim();
    return clean ? stashInline(`*${clean}*`) : "";
  });
  out = out.replace(/<[^>]+>/g, " ");
  out = normalizeTypography(decodeEntitiesDeep(out));
  if (isRootCall) {
    let guard = inlineStash.length + 1;
    while (/\uE002SDIN\d+\uE003/.test(out) && guard > 0) {
      out = out.replace(/\uE002SDIN(\d+)\uE003/g, (_, idx) => inlineStash[Number(idx)] ?? "");
      guard -= 1;
    }
  }
  return neutralizeMarkdownHtml(out).replace(/[ \t]{2,}/g, " ").trim();
}

export function htmlToMarkdown(rawHtml, { baseUrl = DEFAULT_BASE_URL, headingOffset = 2 } = {}) {
  const blockStash = [];
  const stashBlock = (md) => {
    if (!md) return "";
    const id = blockStash.length;
    blockStash.push(md);
    return `\n\n\uE000SDMD${id}\uE001\n\n`;
  };

  // Strip non-content / executable blocks before sanitizing & converting
  let html = String(rawHtml || "")
    .replace(/[\uE000\uE001\uE002\uE003]/g, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, "")
    .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, "")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, "");

  html = sanitizeHtml(html);

  // 1) Convert YouTube embeds (<figure> with iframe, standalone iframe) to clean watch URLs
  html = html.replace(/<figure\b[^>]*>([\s\S]*?)<\/figure>/gi, (match, inner) => {
    const iframeMatch = inner.match(/<iframe\b([^>]*)><\/iframe>/i);
    if (iframeMatch) {
      const srcMatch = iframeMatch[1].match(/\bsrc\s*=\s*(["'])([\s\S]*?)\1/i);
      const yt = srcMatch ? extractYouTubeInfo(srcMatch[2]) : null;
      if (yt) {
        const figcapMatch = inner.match(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i);
        const titleMatch = iframeMatch[1].match(/\btitle\s*=\s*(["'])([\s\S]*?)\1/i);
        const cap = cleanVideoCaption(figcapMatch ? stripTags(figcapMatch[1]) : titleMatch ? stripTags(titleMatch[2]) : "");
        const watchUrl = `https://www.youtube.com/watch?v=${yt.id}${yt.start ? `&t=${yt.start}` : ""}`;
        return stashBlock(`Film YouTube${cap ? ` (${cap})` : ""}: ${watchUrl}`);
      }
    }
    const figcapMatch = inner.match(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i);
    if (figcapMatch) {
      const cap = inlineHtmlToMarkdown(figcapMatch[1], baseUrl);
      return cap ? stashBlock(`*Ilustracja: ${cap}*`) : "\n\n";
    }
    const imgAltMatch = inner.match(/<img\b[^>]*\balt\s*=\s*(["'])([\s\S]*?)\1/i);
    if (imgAltMatch) {
      const alt = normalizeTypography(decodeEntitiesDeep(imgAltMatch[2])).replace(/\s+/g, " ").trim();
      return alt ? stashBlock(`*Ilustracja: ${alt}*`) : "\n\n";
    }
    return "\n\n";
  });

  html = html.replace(/<iframe\b([^>]*)><\/iframe>/gi, (_, attrs) => {
    const srcMatch = attrs.match(/\bsrc\s*=\s*(["'])([\s\S]*?)\1/i);
    const yt = srcMatch ? extractYouTubeInfo(srcMatch[2]) : null;
    if (!yt) return "";
    const titleMatch = attrs.match(/\btitle\s*=\s*(["'])([\s\S]*?)\1/i);
    const cap = cleanVideoCaption(titleMatch ? stripTags(titleMatch[2]) : "");
    const watchUrl = `https://www.youtube.com/watch?v=${yt.id}${yt.start ? `&t=${yt.start}` : ""}`;
    return stashBlock(`Film YouTube${cap ? ` (${cap})` : ""}: ${watchUrl}`);
  });

  // 2) Tables -> Markdown pipe tables
  html = html.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_, tableInner) => {
    const rows = [];
    for (const tr of tableInner.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const cells = [];
      for (const cell of tr[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)) {
        cells.push(inlineHtmlToMarkdown(cell[1], baseUrl).replace(/\|/g, "\\|").replace(/\n+/g, " "));
      }
      if (cells.length) rows.push(cells);
    }
    if (!rows.length) return "";
    const colCount = Math.max(...rows.map((r) => r.length));
    const padRow = (r) => {
      const padded = [...r];
      while (padded.length < colCount) padded.push("");
      return `| ${padded.join(" | ")} |`;
    };
    const header = padRow(rows[0]);
    const sep = `| ${Array(colCount).fill("---").join(" | ")} |`;
    const body = rows.slice(1).map(padRow);
    return stashBlock([header, sep, ...body].join("\n"));
  });

  // 3) Details / Summary blocks
  html = html.replace(/<details\b[^>]*>([\s\S]*?)<\/details>/gi, (_, inner) => {
    const sumMatch = inner.match(/<summary\b[^>]*>([\s\S]*?)<\/summary>/i);
    const summary = sumMatch ? inlineHtmlToMarkdown(sumMatch[1], baseUrl) : "";
    const rest = sumMatch ? inner.replace(sumMatch[0], "") : inner;
    const body = inlineHtmlToMarkdown(rest, baseUrl);
    return stashBlock(`${summary ? `**${summary}**\n\n` : ""}${body}`.trim());
  });

  // 4) Blockquotes
  html = html.replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => {
    const text = inlineHtmlToMarkdown(inner, baseUrl);
    if (!text) return "";
    const quoted = text
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => `> ${line}`)
      .join("\n");
    return stashBlock(quoted);
  });

  // 5) Ordered and unordered lists
  html = html.replace(/<ol\b[^>]*>([\s\S]*?)<\/ol>/gi, (_, inner) => {
    let idx = 0;
    const items = [];
    for (const li of inner.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
      const text = inlineHtmlToMarkdown(li[1], baseUrl).replace(/\n+/g, " ");
      if (text) {
        idx += 1;
        items.push(`${idx}. ${text}`);
      }
    }
    return items.length ? stashBlock(items.join("\n")) : "";
  });

  html = html.replace(/<ul\b[^>]*>([\s\S]*?)<\/ul>/gi, (_, inner) => {
    const items = [];
    for (const li of inner.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
      const text = inlineHtmlToMarkdown(li[1], baseUrl).replace(/\n+/g, " ");
      if (text) items.push(`- ${text}`);
    }
    return items.length ? stashBlock(items.join("\n")) : "";
  });

  // 6) Headings
  html = html.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, lvl, inner) => {
    const text = inlineHtmlToMarkdown(inner, baseUrl).replace(/\n+/g, " ");
    if (!text) return "";
    const depth = Math.min(6, Math.max(1, Number(lvl) + headingOffset));
    return stashBlock(`${"#".repeat(depth)} ${text}`);
  });

  // 7) Horizontal rules & paragraphs
  html = html.replace(/<hr\s*\/?>/gi, () => stashBlock("---"));
  html = html.replace(/<p\b[^>]*>([\s\S]*?)<\/p>/gi, (_, inner) => {
    const text = inlineHtmlToMarkdown(inner, baseUrl);
    return text ? stashBlock(text) : "";
  });

  // 8) Process ONLY leftover top-level HTML outside stashed blocks, then restore placeholders
  const assembled = html
    .split(/(\uE000SDMD\d+\uE001)/g)
    .map((segment) => {
      const m = segment.match(/^\uE000SDMD(\d+)\uE001$/);
      if (m) return blockStash[Number(m[1])] ?? "";
      if (!segment.trim()) return segment;
      const cleaned = segment.replace(/<\/?(?:div|section|article|header|footer|aside|main|span)\b[^>]*>/gi, "\n");
      return cleaned
        .split(/\n+/)
        .map((line) => inlineHtmlToMarkdown(line, baseUrl))
        .filter(Boolean)
        .join("\n\n");
    })
    .join("");

  return neutralizeMarkdownHtml(assembled)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function moduleCanonicalUrl(mod, baseUrl) {
  if (mod.url) return mod.url;
  return `${baseUrl}${mod.path}`;
}

export function renderLlmsTxt(articles, { baseUrl = DEFAULT_BASE_URL, nowMs = Date.now() } = {}) {
  const pub = publicArticles(articles, nowMs);
  const lines = [
    `# ${SITE_IDENTITY.name}`,
    "",
    `> ${SITE_IDENTITY.summary}`,
    "",
    `- Autor: ${SITE_IDENTITY.author} (${baseUrl}${SITE_IDENTITY.authorPath})`,
    `- Język: ${SITE_IDENTITY.language}`,
    `- Metodologia i źródła: ${baseUrl}${SITE_IDENTITY.sourcesPath}`,
    `- Prywatność (bez plików cookie): ${baseUrl}${SITE_IDENTITY.privacyPath}`,
    "",
    "## Metodologia i transparentność redakcyjna",
    "",
    SITE_IDENTITY.methodology,
    "",
    `- [Opowieść a świadectwo historyczne – zasady źródłowe](${baseUrl}${SITE_IDENTITY.sourcesPath}): Wyjaśnienie roli fikcyjnego narratora oraz sposobu weryfikacji faktów w oparciu o literaturę naukową, archiwa i muzea.`,
    `- [Warsztat czytania źródeł „Skąd to wiemy?”](${baseUrl}/warsztat-historyczny): Praktyczny zestaw pytań do krytycznej oceny twierdzeń i źródeł historycznych.`,
    "",
    "## Aplikacje i moduły interaktywne",
    "",
    ...INTERACTIVE_MODULES.map((mod) => `- [${mod.title}](${moduleCanonicalUrl(mod, baseUrl)}): ${mod.summary}`),
    "",
    `## Artykuły historyczne (${pub.length})`,
    "",
  ];

  if (pub.length) {
    for (const article of pub) {
      const url = articleUrl(article, baseUrl);
      const category = article.metadata?.category ? String(article.metadata.category).trim() : "";
      const nonDefaultCategory = category && !/^historia/i.test(category) && !/^artykuł historyczny$/i.test(category);
      const catSuffix = nonDefaultCategory ? ` [${category}]` : "";
      const excerpt = normalizeTypography(
        article.excerpt || trimMetaDescription(stripTags(article.content_html), 180) || "",
      )
        .replace(/\s+/g, " ")
        .trim();
      lines.push(`- [${article.title}](${url})${catSuffix}${excerpt ? `: ${excerpt}` : ""}`);
    }
  } else {
    lines.push("- Brak opublikowanych artykułów.");
  }

  lines.push(
    "",
    `## Historia Polski (${HISTORIA_POLSKI_CHAPTERS.length} rozdziały, V–X w. – 1989)`,
    "",
    ...HISTORIA_POLSKI_CHAPTERS.map(
      (ch) => `- [${ch.title}](${baseUrl}/historia-polski/${ch.slug}/): ${ch.summary}`,
    ),
    "",
    `## Historia Technologii (${HISTORIA_TECHNOLOGII_EPOCHS.length} epok)`,
    "",
    ...HISTORIA_TECHNOLOGII_EPOCHS.map(
      (ep) => `- [${ep.title}](${baseUrl}/historia-technologii/${ep.slug}): ${ep.summary}`,
    ),
    "",
    "## Formaty maszynowe i kanały",
    "",
    `- [Pełny korpus Markdown (llms-full.txt)](${baseUrl}/llms-full.txt): Kompletny opis portalu oraz pełne treści opublikowanych artykułów z kluczowymi faktami, FAQ i bibliografią w czystym Markdown.`,
    `- [Mapa witryny (sitemap.xml)](${baseUrl}/sitemap.xml): Dynamiczny indeks wszystkich pod-map XML portalu.`,
    `- [Kanał RSS 2.0 artykułów (feed.xml)](${baseUrl}${ARTICLES_PATH}/feed.xml): Bieżące publikacje z metadanymi autora, kategoriami i okładkami.`,
    `- [Kanał JSON artykułów (feed.json)](${baseUrl}${ARTICLES_PATH}/feed.json): Najnowsze publikacje w formacie JSON.`,
    `- [YouTube @swiadek_dziejow](https://www.youtube.com/@swiadek_dziejow): Oficjalny kanał wideo Świadka Dziejów.`,
    "",
  );

  return neutralizeMarkdownHtml(lines.join("\n"));
}

export function renderLlmsFullTxt(articles, { baseUrl = DEFAULT_BASE_URL, nowMs = Date.now() } = {}) {
  const pub = publicArticles(articles, nowMs);
  const sections = [
    `# ${SITE_IDENTITY.name} – pełny korpus wiedzy (llms-full.txt)`,
    "",
    `> ${SITE_IDENTITY.summary}`,
    "",
    "## Tożsamość i metodologia",
    "",
    `- Portal: ${baseUrl}/`,
    `- Autor: ${SITE_IDENTITY.author} (${baseUrl}${SITE_IDENTITY.authorPath})`,
    `- Zasady źródłowe: ${baseUrl}${SITE_IDENTITY.sourcesPath}`,
    `- Język: ${SITE_IDENTITY.language}`,
    `- Zakres tematyczny: ${SITE_IDENTITY.knowsAbout.join(", ")}`,
    `- Profile oficjalne: ${SITE_IDENTITY.sameAs.join(", ")}`,
    "",
    SITE_IDENTITY.methodology,
    "",
    "## Aplikacje i moduły interaktywne",
    "",
    ...INTERACTIVE_MODULES.map((mod) => `- **${mod.title}** (${moduleCanonicalUrl(mod, baseUrl)}): ${mod.summary}`),
    "",
    `## Historia Polski – ${HISTORIA_POLSKI_CHAPTERS.length} rozdziały (V–X w. – 1989)`,
    "",
    ...HISTORIA_POLSKI_CHAPTERS.map(
      (ch, idx) => `${idx + 1}. **${ch.title}** (${baseUrl}/historia-polski/${ch.slug}/) – ${ch.summary}`,
    ),
    "",
    `## Historia Technologii – ${HISTORIA_TECHNOLOGII_EPOCHS.length} epok`,
    "",
    ...HISTORIA_TECHNOLOGII_EPOCHS.map(
      (ep, idx) => `${idx + 1}. **${ep.title}** (${baseUrl}/historia-technologii/${ep.slug}) – ${ep.summary}`,
    ),
    "",
    `## Pełne teksty artykułów (${pub.length})`,
    "",
  ];

  for (const article of pub) {
    const media = articleMedia(article);
    const sanitized = sanitizeHtml(media.html);
    const url = articleUrl(article, baseUrl);
    const published = isoDate(articleDate(article));
    const modified = [published, isoDate(article.updated_at)].filter(Boolean).sort().at(-1) || "";
    const authorName = article.metadata?.author_name || "Grzegorz Stuczyński";
    const tags = extractTags(article);
    const category = article.metadata?.category ? String(article.metadata.category).trim() : "";
    const articleSection = category || tags[0] || "Historia";
    const ytIds = extractAllYouTubeIds(sanitized);
    const primaryYt = extractPrimaryYouTubeId(article, sanitized);
    const allYt = [...new Set([primaryYt, ...ytIds].filter(Boolean))];
    const keyFacts = Array.isArray(article.metadata?.key_facts)
      ? article.metadata.key_facts.filter((f) => typeof f === "string" && f.trim()).slice(0, 8)
      : [];
    const faq = Array.isArray(article.metadata?.faq)
      ? article.metadata.faq.filter(
          (e) => e && typeof e.question === "string" && e.question.trim() && typeof e.answer === "string" && e.answer.trim(),
        )
      : [];
    const explicitSources = Array.isArray(article.metadata?.sources) ? article.metadata.sources : [];
    const bodyMd = htmlToMarkdown(sanitized, { baseUrl, headingOffset: 2 });

    sections.push(`### ${article.title}`, "");
    sections.push(`- URL: ${url}`);
    if (published) sections.push(`- Data publikacji: ${published}`);
    if (published && modified && modified.slice(0, 10) > published.slice(0, 10)) {
      sections.push(`- Data aktualizacji: ${modified}`);
    }
    sections.push(`- Autor: ${authorName}`);
    sections.push(`- Kategoria: ${articleSection}`);
    if (tags.length) sections.push(`- Tagi: ${tags.join(", ")}`);
    if (allYt.length) {
      sections.push(`- Wideo YouTube: ${allYt.map((id) => `https://www.youtube.com/watch?v=${id}`).join(", ")}`);
    }
    if (article.excerpt) {
      sections.push("", `> ${normalizeTypography(article.excerpt).replace(/\s+/g, " ").trim()}`);
    }

    if (keyFacts.length) {
      sections.push("", "#### Najważniejsze fakty", "");
      for (const fact of keyFacts) {
        sections.push(`- ${normalizeTypography(fact.trim())}`);
      }
    }

    if (bodyMd) {
      sections.push("", bodyMd);
    }

    const bodyHasFaqSection = /^#{2,6}\s+.*(?:\(FAQ\)|\bFAQ\b|Najczę(?:stsz|ściej)\s+(?:zadawane\s+)?pytania)/im.test(
      bodyMd,
    );
    if (faq.length && !bodyHasFaqSection) {
      sections.push("", "#### Najczęstsze pytania (FAQ)", "");
      for (const entry of faq) {
        sections.push(`- **${normalizeTypography(entry.question.trim())}** ${normalizeTypography(entry.answer.trim())}`);
      }
    }

    if (explicitSources.length) {
      sections.push("", "#### Źródła (metadane)", "");
      for (const src of explicitSources) {
        if (typeof src === "string" && src.trim()) {
          sections.push(`- ${normalizeTypography(src.trim())}`);
        } else if (src && typeof src === "object") {
          const title = typeof src.title === "string" ? normalizeTypography(src.title.trim()) : "";
          const safeSrcUrl = typeof src.url === "string" ? absoluteUrl(src.url, baseUrl) : "";
          if (title && safeSrcUrl) sections.push(`- [${title}](${safeSrcUrl})`);
          else if (title) sections.push(`- ${title}`);
          else if (safeSrcUrl) sections.push(`- ${safeSrcUrl}`);
        }
      }
    }

    sections.push("", "---", "");
  }

  return neutralizeMarkdownHtml(sections.join("\n"));
}

/* ----------------------------------------------------------------------------
 * Safe prototype-free metrics rollup helpers
 * ------------------------------------------------------------------------- */

function createNullMap() {
  return Object.create(null);
}

function createEmptyHostBucket() {
  return {
    pageviews: 0,
    conversions: 0,
    goals: createNullMap(),
    by_day: createNullMap(),
    by_article: createNullMap(),
    by_video: createNullMap(),
    by_path: createNullMap(),
    by_utm_source: createNullMap(),
  };
}

function createEmptyRollup() {
  const hosts = createNullMap();
  hosts["swiadek-dziejow.pl"] = createEmptyHostBucket();
  hosts["atlas.swiadek-dziejow.pl"] = createEmptyHostBucket();
  return {
    schema_version: 1,
    updated_at: null,
    hosts,
  };
}

function getOrCreateOwn(parent, key, factory, maxKeys = Infinity) {
  if (!key || isUnsafeObjectKey(key)) return null;
  if (Object.hasOwn(parent, key)) {
    const existing = parent[key];
    if (existing && typeof existing === "object" && !Array.isArray(existing)) {
      return existing;
    }
    parent[key] = factory();
    return parent[key];
  }
  if (Object.keys(parent).length >= maxKeys) return null;
  parent[key] = factory();
  return parent[key];
}

function incOwnCounter(mapObj, key, maxKeys = Infinity) {
  if (!key || isUnsafeObjectKey(key)) return;
  const has = Object.hasOwn(mapObj, key);
  if (!has && Object.keys(mapObj).length >= maxKeys) return;
  const prev = has && typeof mapObj[key] === "number" && Number.isFinite(mapObj[key]) ? mapObj[key] : 0;
  mapObj[key] = prev + 1;
}

function applyMetricsEventToRollup(rollup, event, nowIso) {
  const dayKey = nowIso.slice(0, 10);
  const bucket = getOrCreateOwn(rollup.hosts, event.host, createEmptyHostBucket);
  if (!bucket) return;

  if (!Object.hasOwn(bucket.by_day, dayKey)) {
    const days = Object.keys(bucket.by_day).sort();
    while (days.length >= 366) {
      delete bucket.by_day[days.shift()];
    }
    bucket.by_day[dayKey] = { pageviews: 0, conversions: 0, goals: createNullMap() };
  }
  const dayEntry = bucket.by_day[dayKey];
  if (!dayEntry.goals || typeof dayEntry.goals !== "object") {
    dayEntry.goals = createNullMap();
  }

  if (event.event_type === "pageview") {
    bucket.pageviews = (typeof bucket.pageviews === "number" ? bucket.pageviews : 0) + 1;
    dayEntry.pageviews = (typeof dayEntry.pageviews === "number" ? dayEntry.pageviews : 0) + 1;
    incOwnCounter(bucket.by_path, event.path, 500);
    if (event.utm_source) {
      incOwnCounter(bucket.by_utm_source, event.utm_source, 100);
    }
  } else {
    bucket.conversions = (typeof bucket.conversions === "number" ? bucket.conversions : 0) + 1;
    dayEntry.conversions = (typeof dayEntry.conversions === "number" ? dayEntry.conversions : 0) + 1;
    incOwnCounter(bucket.goals, event.goal);
    incOwnCounter(dayEntry.goals, event.goal);
  }

  if (event.slug) {
    const art = getOrCreateOwn(
      bucket.by_article,
      event.slug,
      () => ({
        pageviews: 0,
        conversions: 0,
        goals: createNullMap(),
        videos: createNullMap(),
      }),
      300,
    );
    if (art) {
      if (!art.goals || typeof art.goals !== "object") art.goals = createNullMap();
      if (!art.videos || typeof art.videos !== "object") art.videos = createNullMap();
      if (event.event_type === "pageview") {
        art.pageviews = (typeof art.pageviews === "number" ? art.pageviews : 0) + 1;
      } else {
        art.conversions = (typeof art.conversions === "number" ? art.conversions : 0) + 1;
        incOwnCounter(art.goals, event.goal);
        if (event.video_id) {
          const av = getOrCreateOwn(art.videos, event.video_id, createNullMap, 30);
          if (av) incOwnCounter(av, event.goal);
        }
      }
    }
  }

  if (event.event_type === "conversion" && event.video_id) {
    const vid = getOrCreateOwn(bucket.by_video, event.video_id, createNullMap, 200);
    if (vid) incOwnCounter(vid, event.goal);
  }

  rollup.updated_at = nowIso;
}

/* ----------------------------------------------------------------------------
 * File lock, atomic fsync write & JSON body parsing
 * ------------------------------------------------------------------------- */

async function acquireFileLock(lockPath, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      const handle = await fs.open(lockPath, "wx", 0o660);
      await handle.writeFile(`${process.pid}:${Date.now()}\n`, "utf8");
      await handle.close();
      return async () => {
        await fs.unlink(lockPath).catch(() => {});
      };
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      try {
        const stat = await fs.stat(lockPath);
        if (Date.now() - stat.mtimeMs > 30000) {
          await fs.unlink(lockPath).catch(() => {});
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error("Timed out waiting for articles lock.");
      }
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
  }
}

async function atomicWriteText(targetPath, content, mode = 0o660) {
  await fs.mkdir(path.dirname(targetPath), { recursive: true, mode: 0o770 });
  const tempFile = `${targetPath}.${process.pid}.${Date.now()}.${crypto.randomUUID()}.tmp`;
  let handle = null;
  try {
    handle = await fs.open(tempFile, "wx", mode);
    await handle.writeFile(content, "utf8");
    await handle.sync();
    await handle.close();
    handle = null;
    await fs.rename(tempFile, targetPath);
    try {
      const dirHandle = await fs.open(path.dirname(targetPath), "r");
      try {
        await dirHandle.sync();
      } finally {
        await dirHandle.close();
      }
    } catch {
      // Directory fsync is best-effort across filesystems.
    }
  } catch (err) {
    if (handle) {
      await handle.close().catch(() => {});
    }
    await fs.unlink(tempFile).catch(() => {});
    throw err;
  }
}

function parseBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];

    req.on("data", (chunk) => {
      size += chunk.length;
      if (settled) {
        if (size > MAX_BODY_BYTES * 2) req.destroy();
        return;
      }
      if (size > maxBytes) {
        settled = true;
        chunks.length = 0;
        req.resume();
        reject(Object.assign(new Error("Request body too large"), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });

    req.on("error", (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { statusCode: 400 }));
      }
    });
  });
}

/* ----------------------------------------------------------------------------
 * CMS Server Factory (isolated state, injectable clock, buffered metrics, graceful shutdown)
 * ------------------------------------------------------------------------- */

export function createCmsServer(options = {}) {
  const explicitDataFile = (options.dataFile ?? process.env.ARTICLES_DATA_FILE ?? "").trim();
  const explicitDataDir = (options.dataDir ?? process.env.ARTICLES_DATA_DIR ?? "").trim();
  const dataDir = explicitDataFile
    ? path.dirname(explicitDataFile)
    : explicitDataDir || path.join(__dirname, ".local-data");
  const dataFile = explicitDataFile || path.join(dataDir, "articles.json");
  const rollupFile = path.join(dataDir, "analytics-rollup.json");
  const rollupLockFile = `${rollupFile}.lock`;
  const baseUrl = String(options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const cmsSecret = String(options.cmsSecret ?? process.env.MUMRO_CMS_SECRET ?? "");
  const htmlDir = String(options.htmlDir ?? process.env.SITE_HTML_DIR ?? DEFAULT_HTML_DIR).trim() || DEFAULT_HTML_DIR;
  const fallbackStaticLastmod = String(options.sitemapStaticLastmod ?? process.env.SITEMAP_STATIC_LASTMOD ?? "").trim();
  const staticSitemapCache = new Map();
  const nowFn = typeof options.nowFn === "function" ? options.nowFn : () => Date.now();
  const metricsFlushMs = Math.max(
    0,
    Number(options.metricsFlushMs ?? process.env.METRICS_FLUSH_MS ?? 1200) || 0,
  );
  const allowLocalhostCors =
    options.allowLocalhostCors !== undefined
      ? Boolean(options.allowLocalhostCors)
      : process.env.ALLOW_LOCALHOST_CORS === "1" ||
        (process.env.NODE_ENV !== "production" && process.env.ALLOW_LOCALHOST_CORS !== "0");
  const seedOnEmpty =
    options.seedOnEmpty !== undefined
      ? Boolean(options.seedOnEmpty)
      : !explicitDataDir && !explicitDataFile && process.env.ARTICLES_SEED_ON_EMPTY !== "0";

  let writeQueue = Promise.resolve();
  let metricsWriteQueue = Promise.resolve();
  let articlesCache = null;
  let renderCache = { versionKey: "", entries: new Map() };
  let rollupCache = null;
  let pendingMetricsEvents = [];
  let metricsFlushTimer = null;
  let isShuttingDown = false;
  let renderCacheHits = 0;
  let renderCacheMisses = 0;

  function isAuthorized(req) {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
    return compareToken(token, cmsSecret);
  }

  function withWriteLock(fn) {
    const next = writeQueue.then(fn, fn);
    writeQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function withMetricsWriteLock(fn) {
    const next = metricsWriteQueue.then(fn, fn);
    metricsWriteQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function getCachedRender(routeKey, articles, computeFn, nowMs = nowFn()) {
    const year = new Date(nowMs).getUTCFullYear();
    const schedSig = scheduledVisibilitySignature(articles, nowMs);
    const vKey = articlesCache
      ? `${articlesCache.file}:${articlesCache.mtimeMs}:${articlesCache.size}:${year}:${schedSig}`
      : "";
    if (!vKey) {
      renderCacheMisses += 1;
      return computeFn();
    }
    if (renderCache.versionKey !== vKey) {
      renderCache = { versionKey: vKey, entries: new Map() };
    }
    if (renderCache.entries.has(routeKey)) {
      renderCacheHits += 1;
      return renderCache.entries.get(routeKey);
    }
    renderCacheMisses += 1;
    const rendered = computeFn();
    if (renderCache.entries.size < 512) {
      renderCache.entries.set(routeKey, rendered);
    }
    return rendered;
  }

  async function ensureDataFile() {
    await fs.mkdir(dataDir, { recursive: true, mode: 0o770 });
    try {
      await fs.access(dataFile);
    } catch (err) {
      if (err?.code !== "ENOENT") throw err;
      if (seedOnEmpty) {
        try {
          const seedRaw = await fs.readFile(SEED_FILE, "utf8");
          JSON.parse(seedRaw);
          await atomicWriteText(dataFile, seedRaw, 0o660);
          return;
        } catch {
          // Fall back to empty array if seed file is absent.
        }
      }
      await atomicWriteText(dataFile, "[]\n", 0o660);
    }
  }

  async function loadArticles({ bypassCache = false } = {}) {
    await ensureDataFile();
    const stat = await fs.stat(dataFile);

    if (
      !bypassCache &&
      articlesCache &&
      articlesCache.file === dataFile &&
      articlesCache.mtimeMs === stat.mtimeMs &&
      articlesCache.size === stat.size
    ) {
      return articlesCache.items;
    }

    const raw = await fs.readFile(dataFile, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      throw new Error("Invalid articles store: root value must be an array.");
    }

    const items = parsed.map(normalizeArticleText);
    articlesCache = {
      file: dataFile,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      items,
    };
    return items;
  }

  async function saveArticles(articles) {
    await ensureDataFile();
    const serialized = `${JSON.stringify(articles, null, 2)}\n`;
    await atomicWriteText(dataFile, serialized, 0o660);
    const stat = await fs.stat(dataFile);
    articlesCache = {
      file: dataFile,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      items: articles.map(normalizeArticleText),
    };
    renderCache = { versionKey: "", entries: new Map() };
  }

  async function loadMetricsRollup({ bypassCache = false } = {}) {
    await fs.mkdir(dataDir, { recursive: true, mode: 0o770 });
    let stat = null;
    try {
      stat = await fs.stat(rollupFile);
    } catch (err) {
      if (err?.code !== "ENOENT") throw err;
      return createEmptyRollup();
    }

    if (
      !bypassCache &&
      rollupCache &&
      rollupCache.file === rollupFile &&
      rollupCache.mtimeMs === stat.mtimeMs &&
      rollupCache.size === stat.size
    ) {
      return rollupCache.data;
    }

    const raw = await fs.readFile(rollupFile, "utf8");
    const parsed = JSON.parse(raw);
    const data =
      parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.hosts && typeof parsed.hosts === "object"
        ? parsed
        : createEmptyRollup();
    for (const host of ALLOWED_ANALYTICS_HOSTS) {
      if (!Object.hasOwn(data.hosts, host) || !data.hosts[host] || typeof data.hosts[host] !== "object") {
        data.hosts[host] = createEmptyHostBucket();
      }
    }
    rollupCache = { file: rollupFile, mtimeMs: stat.mtimeMs, size: stat.size, data };
    return data;
  }

  function scheduleMetricsFlush(delayMs = metricsFlushMs) {
    if (isShuttingDown || metricsFlushTimer || !pendingMetricsEvents.length) return;
    metricsFlushTimer = setTimeout(() => {
      metricsFlushTimer = null;
      flushMetricsBuffer().catch(() => {});
    }, Math.max(1, delayMs));
    if (typeof metricsFlushTimer.unref === "function") {
      metricsFlushTimer.unref();
    }
  }

  async function flushMetricsBuffer() {
    if (metricsFlushTimer) {
      clearTimeout(metricsFlushTimer);
      metricsFlushTimer = null;
    }

    return withMetricsWriteLock(async () => {
      const batch = pendingMetricsEvents.splice(0, pendingMetricsEvents.length);
      if (!batch.length) return;
      try {
        await fs.mkdir(dataDir, { recursive: true, mode: 0o770 });
        const release = await acquireFileLock(rollupLockFile);
        try {
          const rollup = await loadMetricsRollup({ bypassCache: true });
          for (const { event, nowIso } of batch) {
            applyMetricsEventToRollup(rollup, event, nowIso);
          }
          const serialized = `${JSON.stringify(rollup, null, 2)}\n`;
          await atomicWriteText(rollupFile, serialized, 0o660);
          const stat = await fs.stat(rollupFile);
          rollupCache = { file: rollupFile, mtimeMs: stat.mtimeMs, size: stat.size, data: rollup };
        } finally {
          await release();
        }
      } catch (err) {
        if (pendingMetricsEvents.length + batch.length <= MAX_PENDING_METRICS) {
          pendingMetricsEvents = [...batch, ...pendingMetricsEvents];
        }
        if (!isShuttingDown && pendingMetricsEvents.length > 0) {
          scheduleMetricsFlush(metricsFlushMs > 0 ? metricsFlushMs : 100);
        }
        throw err;
      }
    });
  }

  function enqueueMetricsEvent(event) {
    const nowIso = new Date(nowFn()).toISOString();
    if (pendingMetricsEvents.length < MAX_PENDING_METRICS) {
      pendingMetricsEvents.push({ event, nowIso });
    }
    if (metricsFlushMs === 0 || pendingMetricsEvents.length >= METRICS_IMMEDIATE_FLUSH_THRESHOLD) {
      return flushMetricsBuffer();
    }
    scheduleMetricsFlush(metricsFlushMs);
    return Promise.resolve();
  }

  async function upsertArticle(payload) {
    return withWriteLock(async () => {
      const releaseLock = await acquireFileLock(`${dataFile}.lock`);
      try {
        const articles = await loadArticles({ bypassCache: true });
        const { stored, unchanged } = toStoredArticle(payload, articles, nowFn());
        const existingIndex = articles.findIndex(
          (article) => article.external_id === stored.external_id || article.source_key === stored.source_key,
        );

        if (existingIndex >= 0) {
          if (unchanged) {
            return articles[existingIndex];
          }
          articles[existingIndex] = stored;
        } else {
          articles.push(stored);
        }

        await saveArticles(articles);
        return stored;
      } finally {
        await releaseLock();
      }
    });
  }

  function checkAndApplyMetricsCors(req, res) {
    const origin = (req.headers.origin || "").trim();
    res.setHeader("Vary", "Origin");
    if (!origin) return true;
    if (origin === ATLAS_CORS_ORIGIN) {
      res.setHeader("Access-Control-Allow-Origin", ATLAS_CORS_ORIGIN);
      res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      res.setHeader("Access-Control-Max-Age", "86400");
      return true;
    }
    if (origin === baseUrl || origin === "https://swiadek-dziejow.pl") {
      return true;
    }
    if (allowLocalhostCors && /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(origin)) {
      return true;
    }
    return false;
  }

  async function handleArticleMetrics(req, res) {
    res.setHeader("Cache-Control", "no-store");

    if (!checkAndApplyMetricsCors(req, res)) {
      sendJson(res, 403, { error: "forbidden_origin" });
      return;
    }

    if (req.method === "OPTIONS") {
      withSecurityHeaders(res, "text/plain; charset=utf-8");
      res.statusCode = 204;
      res.end();
      return;
    }

    if (req.method === "GET") {
      if (!cmsSecret) {
        sendJson(res, 503, { error: "cms_secret_not_configured" });
        return;
      }
      if (!isAuthorized(req)) {
        sendJson(res, 401, { error: "unauthorized" });
        return;
      }
      await flushMetricsBuffer();
      const rollup = await loadMetricsRollup();
      sendJson(res, 200, rollup);
      return;
    }

    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST, OPTIONS");
      sendJson(res, 405, { error: "method_not_allowed" });
      return;
    }

    if (BOT_UA_REGEX.test(req.headers["user-agent"] || "")) {
      sendJson(res, 202, { ok: true, ignored: "bot" });
      return;
    }

    try {
      const payload = await parseBody(req, MAX_METRICS_BODY_BYTES);
      const validationError = validateMetricsPayload(payload);
      if (validationError) {
        sendJson(res, 422, { error: "validation_error", message: validationError });
        return;
      }
      await enqueueMetricsEvent(payload);
      sendJson(res, 202, { ok: true });
    } catch (error) {
      const statusCode = error.statusCode || 500;
      sendJson(res, statusCode, {
        error: statusCode === 500 ? "internal_error" : "request_error",
        message: statusCode === 500 ? "Internal error." : error.message,
      });
    }
  }

  async function handleCms(req, res) {
    if (!cmsSecret) {
      sendJson(res, 503, { error: "cms_secret_not_configured" });
      return;
    }
    if (!isAuthorized(req)) {
      sendJson(res, 401, { error: "unauthorized" });
      return;
    }

    if (req.method === "GET") {
      sendJson(res, 200, { ok: true, service: "swiadek-dziejow-articles-cms" });
      return;
    }

    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      sendJson(res, 405, { error: "method_not_allowed" });
      return;
    }

    try {
      const payload = await parseBody(req);
      const validationError = validatePayload(payload);
      if (validationError) {
        sendJson(res, 422, { error: "validation_error", message: validationError });
        return;
      }

      const saved = await upsertArticle(payload);
      sendJson(res, 200, {
        external_id: saved.external_id,
        external_url: saved.status === "draft" ? null : articleUrl(saved, baseUrl),
        status: saved.status,
      });
    } catch (error) {
      const statusCode = error.statusCode || 500;
      sendJson(res, statusCode, {
        error: statusCode === 500 ? "internal_error" : "request_error",
        message: statusCode === 500 ? "Internal error." : error.message,
      });
    }
  }

  function redirectCanonical(res, url, pathname) {
    if (url.pathname === pathname) return false;
    withSecurityHeaders(res, "text/plain; charset=utf-8");
    res.setHeader("Location", pathname + url.search);
    res.statusCode = 301;
    res.end();
    return true;
  }

  async function resolveStaticSitemapLastmods() {
    const out = {};
    for (const { locPath, relFile } of STATIC_SITEMAP_FILES) {
      const fullPath = path.join(htmlDir, relFile);
      try {
        const stat = await fs.stat(fullPath);
        const cached = staticSitemapCache.get(fullPath);
        if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
          out[locPath] = cached.lastmod;
          continue;
        }
        const xmlText = await fs.readFile(fullPath, "utf8");
        const maxDate = extractMaxSitemapLastmod(xmlText) || stat.mtime.toISOString().slice(0, 10);
        staticSitemapCache.set(fullPath, { mtimeMs: stat.mtimeMs, size: stat.size, lastmod: maxDate });
        out[locPath] = maxDate;
      } catch {
        out[locPath] = fallbackStaticLastmod;
      }
    }
    return out;
  }

  async function handlePublic(req, res, url, pathname) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.setHeader("Allow", "GET, HEAD");
      sendJson(res, 405, { error: "method_not_allowed" });
      return;
    }

    const nowMs = nowFn();
    const articles = await loadArticles();

    if (pathname === "/sitemap.xml") {
      if (redirectCanonical(res, url, pathname)) return;
      const staticLastmods = await resolveStaticSitemapLastmods();
      const staticSig = STATIC_SITEMAP_FILES.map(({ locPath }) => staticLastmods[locPath] || "").join("|");
      const xml = getCachedRender(
        `sitemap-index.xml:${staticSig}`,
        articles,
        () => sitemapIndexXml(articles, { baseUrl, nowMs, staticLastmods }),
        nowMs,
      );
      sendCached(req, res, {
        contentType: "application/xml; charset=utf-8",
        body: xml,
        cacheControl: "public, max-age=600",
      });
      return;
    }

    if (pathname === "/llms.txt") {
      if (redirectCanonical(res, url, pathname)) return;
      const md = getCachedRender(
        "llms.txt",
        articles,
        () => renderLlmsTxt(articles, { baseUrl, nowMs }),
        nowMs,
      );
      sendCached(req, res, {
        contentType: "text/markdown; charset=utf-8",
        body: md,
        cacheControl: "public, max-age=600, stale-while-revalidate=3600",
      });
      return;
    }

    if (pathname === "/llms-full.txt") {
      if (redirectCanonical(res, url, pathname)) return;
      const md = getCachedRender(
        "llms-full.txt",
        articles,
        () => renderLlmsFullTxt(articles, { baseUrl, nowMs }),
        nowMs,
      );
      sendCached(req, res, {
        contentType: "text/markdown; charset=utf-8",
        body: md,
        cacheControl: "public, max-age=1800, stale-while-revalidate=3600",
      });
      return;
    }

    if (pathname === ARTICLES_PATH) {
      if (redirectCanonical(res, url, pathname)) return;
      const hasFilter = Boolean(
        (url.searchParams.get("q") || "").trim() || (url.searchParams.get("tag") || "").trim(),
      );
      const html = hasFilter
        ? renderIndex(articles, url.searchParams, { baseUrl, nowMs })
        : getCachedRender(
            "index",
            articles,
            () => renderIndex(articles, new URLSearchParams(), { baseUrl, nowMs }),
            nowMs,
          );
      sendCached(req, res, {
        contentType: "text/html; charset=utf-8",
        body: html,
      });
      return;
    }

    if (pathname === `${ARTICLES_PATH}/feed.json`) {
      if (redirectCanonical(res, url, pathname)) return;
      const data = getCachedRender(
        "feed.json",
        articles,
        () => feedPayload(articles, { baseUrl, nowMs }),
        nowMs,
      );
      sendCached(req, res, {
        contentType: "application/json; charset=utf-8",
        body: data,
        cacheControl: "no-store",
      });
      return;
    }

    if (pathname === `${ARTICLES_PATH}/feed.xml`) {
      if (redirectCanonical(res, url, pathname)) return;
      const xml = getCachedRender(
        "feed.xml",
        articles,
        () => feedXml(articles, { baseUrl, nowMs }),
        nowMs,
      );
      sendCached(req, res, {
        contentType: "application/xml; charset=utf-8",
        body: xml,
        cacheControl: "public, max-age=600",
      });
      return;
    }

    if (pathname === `${ARTICLES_PATH}/sitemap.xml`) {
      if (redirectCanonical(res, url, pathname)) return;
      const xml = getCachedRender(
        "sitemap.xml",
        articles,
        () => sitemapXml(articles, { baseUrl, nowMs }),
        nowMs,
      );
      sendCached(req, res, {
        contentType: "application/xml; charset=utf-8",
        body: xml,
        cacheControl: "public, max-age=600",
      });
      return;
    }

    const slugMatch = pathname.match(/^\/artykuly-historyczne\/([^/]+)$/);
    if (slugMatch) {
      let slug;
      try {
        slug = decodeURIComponent(slugMatch[1]);
      } catch (error) {
        if (!(error instanceof URIError)) throw error;
        sendHtml(res, 404, notFoundPage({ baseUrl, nowMs }), req);
        return;
      }

      const pub = publicArticles(articles, nowMs);
      const article = pub.find((item) => item.slug === slug);
      if (article) {
        if (redirectCanonical(res, url, `${ARTICLES_PATH}/${encodeURIComponent(article.slug)}`)) return;
        const html = getCachedRender(
          `article:${article.slug}`,
          articles,
          () => renderArticle(article, articles, { baseUrl, nowMs }),
          nowMs,
        );
        sendCached(req, res, {
          contentType: "text/html; charset=utf-8",
          body: html,
        });
        return;
      }

      // 301 redirect from historical permalinks preserved in previous_slugs
      const movedArticle = pub.find(
        (item) => Array.isArray(item.previous_slugs) && item.previous_slugs.includes(slug),
      );
      if (movedArticle) {
        withSecurityHeaders(res, "text/plain; charset=utf-8");
        res.setHeader("Location", `${ARTICLES_PATH}/${encodeURIComponent(movedArticle.slug)}${url.search}`);
        res.statusCode = 301;
        res.end();
        return;
      }

      sendHtml(res, 404, notFoundPage({ baseUrl, nowMs }), req);
      return;
    }

    sendJson(res, 404, { error: "not_found" });
  }

  async function handler(req, res) {
    try {
      const rawHost = String(req.headers.host || "localhost").trim();
      if (!rawHost || /[\s/\\<>]/.test(rawHost)) {
        sendJson(res, 400, { error: "bad_request", message: "Invalid Host header." });
        return;
      }
      let url;
      try {
        url = new URL(req.url || "/", `http://${rawHost}`);
      } catch {
        sendJson(res, 400, { error: "bad_request", message: "Invalid request URL or Host header." });
        return;
      }

      const pathname = url.pathname.replace(/\/+$/, "") || "/";

      if (pathname === "/api/mumro/articles") {
        await handleCms(req, res);
        return;
      }

      if (pathname === "/api/mumro/article-metrics") {
        await handleArticleMetrics(req, res);
        return;
      }

      if (
        pathname === "/sitemap.xml" ||
        pathname === "/llms.txt" ||
        pathname === "/llms-full.txt" ||
        pathname === ARTICLES_PATH ||
        pathname.startsWith(`${ARTICLES_PATH}/`)
      ) {
        await handlePublic(req, res, url, pathname);
        return;
      }

      sendJson(res, 404, { error: "not_found" });
    } catch {
      sendJson(res, 500, { error: "internal_error", message: "Internal error." });
    }
  }

  const server = http.createServer(handler);
  let closingPromise = null;

  async function close() {
    if (closingPromise) return closingPromise;
    isShuttingDown = true;
    if (metricsFlushTimer) {
      clearTimeout(metricsFlushTimer);
      metricsFlushTimer = null;
    }
    closingPromise = (async () => {
      if (server.listening) {
        await new Promise((resolve) => server.close(() => resolve()));
      }
      await flushMetricsBuffer().catch(() => {});
      await Promise.allSettled([writeQueue, metricsWriteQueue]);
    })();
    return closingPromise;
  }

  return {
    server,
    ensureDataFile,
    flushMetricsBuffer,
    close,
    getStats: () => ({
      renderCacheHits,
      renderCacheMisses,
      pendingMetricsCount: pendingMetricsEvents.length,
    }),
  };
}

const isDirectMain =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectMain) {
  const cms = createCmsServer();
  await cms.ensureDataFile();

  const onSignal = () => {
    cms
      .close()
      .then(() => process.exit(0))
      .catch(() => process.exit(1));
  };
  process.once("SIGTERM", onSignal);
  process.once("SIGINT", onSignal);

  cms.server.listen(DEFAULT_PORT, DEFAULT_HOST, () => {
    console.log(`Articles CMS listening on http://${DEFAULT_HOST}:${cms.server.address().port}`);
  });
}
