import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { articleMedia, articleTopicFallback } from "./article-media.js";
import { sanitizeHtml, sanitizeUrl } from "./sanitize-html.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 3004);
const BASE_URL = (process.env.SITE_BASE_URL || "https://swiadek-dziejow.pl").replace(/\/+$/, "");
const CMS_SECRET = process.env.MUMRO_CMS_SECRET || "";

const EXPLICIT_DATA_FILE = (process.env.ARTICLES_DATA_FILE || "").trim();
const EXPLICIT_DATA_DIR = (process.env.ARTICLES_DATA_DIR || "").trim();
const DATA_DIR = EXPLICIT_DATA_FILE
  ? path.dirname(EXPLICIT_DATA_FILE)
  : EXPLICIT_DATA_DIR || path.join(__dirname, ".local-data");
const DATA_FILE = EXPLICIT_DATA_FILE || path.join(DATA_DIR, "articles.json");
const ROLLUP_FILE = path.join(DATA_DIR, "analytics-rollup.json");
const ROLLUP_LOCK_FILE = `${ROLLUP_FILE}.lock`;
const SEED_FILE = path.join(__dirname, "fixtures", "articles.seed.json");

const MAX_BODY_BYTES = 512 * 1024;
const MAX_METRICS_BODY_BYTES = 4096;
const MAX_INLINE_DATA_IMAGE_CHARS = 4096;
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
const BOT_UA_REGEX =
  /bot|crawler|spider|slurp|lighthouse|gtmetrix|facebookexternalhit|meta-externalagent|gptbot|claudebot|ahrefsbot|semrushbot/i;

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
      `script-src 'self' https://app.mumro.io 'sha256-${PAGE_SCRIPT_HASH}'`,
      "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
      "connect-src 'self' https://app.mumro.io",
      "object-src 'none'",
    ].join("; "),
  );
}

function sendJson(res, statusCode, body) {
  withSecurityHeaders(res);
  res.statusCode = statusCode;
  res.end(JSON.stringify(body));
}

function sendHtml(res, statusCode, html) {
  withSecurityHeaders(res, "text/html; charset=utf-8");
  res.statusCode = statusCode;
  res.end(html);
}

function sendXml(res, statusCode, xml) {
  withSecurityHeaders(res, "application/xml; charset=utf-8");
  res.statusCode = statusCode;
  res.end(xml);
}

/* ----------------------------------------------------------------------------
 * Escaping & text helpers
 * ------------------------------------------------------------------------- */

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
  return normalized;
}

function normalizeArticleText(article) {
  if (!article || typeof article !== "object") return article;
  return {
    ...article,
    title: normalizeTypography(article.title),
    excerpt: article.excerpt != null ? normalizeTypography(article.excerpt) : article.excerpt,
    content_html: normalizeHtmlTypography(article.content_html),
    metadata: normalizeMetadata(article.metadata),
    previous_slugs: Array.isArray(article.previous_slugs)
      ? article.previous_slugs.filter((s) => typeof s === "string" && s.length > 0)
      : [],
  };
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
// (og:image) when the article metadata does not set one explicitly.
function firstImageSrc(html) {
  const match = String(html || "").match(/<img\b[^>]*\bsrc\s*=\s*(["'])([\s\S]*?)\1/i);
  const src = match ? match[2].trim().replace(/&amp;/gi, "&") : "";
  return /^(https?:\/\/|\/(?!\/))/i.test(src) ? src : "";
}

function resolveCardCover(article) {
  const media = articleMedia(article);
  const candidate = media.image || firstImageSrc(sanitizeHtml(media.html)) || SITE_IMAGE;
  return sanitizeUrl(candidate, { allowHttp: false, allowSafeDataImage: false }) || SITE_IMAGE;
}

function absoluteUrl(url) {
  const safe = sanitizeUrl(url, { allowHttp: false, allowSafeDataImage: false });
  if (!safe) return "";
  if (/^https:\/\//i.test(safe)) return safe;
  if (safe.startsWith("/")) return `${BASE_URL}${safe}`;
  return `${BASE_URL}/${safe}`;
}

function extractYouTubeId(url) {
  const match = String(url || "").match(
    /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^"'\s]*&)?v=|embed\/|v\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?:[?&/#"'\s]|$)/i,
  );
  return match ? match[1] : null;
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

function cleanVideoCaption(rawCaption) {
  const cleaned = String(rawCaption || "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s*[:\-–]+\s*$/, "")
    .trim();
  if (!cleaned || /^youtube(?:\s+video)?$/i.test(cleaned) || /^film\s+youtube$/i.test(cleaned)) {
    return "";
  }
  return cleaned;
}

function renderYouTube(videoId, caption) {
  const safeId = String(videoId).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 11);
  const thumb = `https://i.ytimg.com/vi/${safeId}/hqdefault.jpg`;
  const cleanCaption = cleanVideoCaption(caption);
  const label = cleanCaption ? `Odtwórz film: ${escapeAttr(cleanCaption)}` : "Odtwórz film na YouTube";
  return `<figure class="yt-embed">
  <button type="button" class="yt-frame" data-yt="${safeId}" aria-label="${label}">
    <img class="yt-thumb" src="${thumb}" width="1280" height="720" alt="" loading="lazy" decoding="async">
    <span class="yt-play" aria-hidden="true"><svg viewBox="0 0 68 48" width="72" height="50"><path class="yt-btn" d="M66.5 7.7c-.8-2.9-2.5-5.2-5.4-6C55.8.7 34 .7 34 .7s-21.8 0-27.1 1c-2.9.8-4.6 3.1-5.4 6C.5 13 .5 24 .5 24s0 11 1 16.3c.8 2.9 2.5 5.2 5.4 6 5.3 1 27.1 1 27.1 1s21.8 0 27.1-1c2.9-.8 4.6-3.1 5.4-6 1-5.3 1-16.3 1-16.3s0-11-1-16.3z"/><path d="M27 34.5 45 24 27 13.5z" fill="#fff"/></svg></span>
  </button>${cleanCaption ? `\n  <figcaption>${escapeHtml(cleanCaption)}</figcaption>` : ""}
</figure>`;
}

// Turns YouTube wrappers, iframes, and dedicated video paragraphs into a lightweight click-to-play facade.
function embedYouTube(html) {
  let output = String(html || "");

  // 1) Convert div-wrapped YouTube iframes (e.g. Mumro video blocks) into .yt-embed facade.
  output = output.replace(
    /<div\b[^>]*>\s*<iframe\b([^>]*)><\/iframe>\s*<\/div>/gi,
    (match, iframeAttrs) => {
      const srcMatch = iframeAttrs.match(/\bsrc\s*=\s*(["'])([\s\S]*?)\1/i);
      const id = srcMatch ? extractYouTubeId(srcMatch[2]) : null;
      if (!id) return match;
      const titleMatch = iframeAttrs.match(/\btitle\s*=\s*(["'])([\s\S]*?)\1/i);
      return renderYouTube(id, titleMatch ? stripTags(titleMatch[2]) : "");
    },
  );

  // 2) Convert standalone YouTube iframes into .yt-embed facade.
  output = output.replace(/<iframe\b([^>]*)><\/iframe>/gi, (match, iframeAttrs) => {
    const srcMatch = iframeAttrs.match(/\bsrc\s*=\s*(["'])([\s\S]*?)\1/i);
    const id = srcMatch ? extractYouTubeId(srcMatch[2]) : null;
    if (!id) return match;
    const titleMatch = iframeAttrs.match(/\btitle\s*=\s*(["'])([\s\S]*?)\1/i);
    return renderYouTube(id, titleMatch ? stripTags(titleMatch[2]) : "");
  });

  // 3) Convert <p> whose ONLY link is a YouTube video link into .yt-embed (never breaking <p> with multiple links!).
  output = output.replace(/<p\b[^>]*>([\s\S]*?)<\/p>/gi, (match, inner) => {
    const anchors = [...inner.matchAll(/<a\b[^>]*\bhref\s*=\s*(["'])([\s\S]*?)\1[^>]*>([\s\S]*?)<\/a>/gi)];
    if (anchors.length !== 1) return match;
    const [anchor] = anchors;
    const id = extractYouTubeId(anchor[2]);
    if (!id) return match;
    const surrounding = stripTags(inner.replace(anchor[0], "")).trim();
    const anchorLabel = stripTags(anchor[3]).trim();
    const caption = surrounding || anchorLabel;
    return renderYouTube(id, caption);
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

function articleUrl(article) {
  return `${BASE_URL}${ARTICLES_PATH}/${encodeURIComponent(article.slug)}`;
}

function cleanIdentifier(value) {
  return String(value ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9:_.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 128);
}

function compareToken(left, right) {
  const leftBuffer = Buffer.from(left || "", "utf8");
  const rightBuffer = Buffer.from(right || "", "utf8");
  if (!leftBuffer.length || leftBuffer.length !== rightBuffer.length) {
    return false;
  }
  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function isAuthorized(req) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
  return compareToken(token, CMS_SECRET);
}

/* ----------------------------------------------------------------------------
 * Durable storage, mutex, atomic fsync write & mtime-aware read cache
 * ------------------------------------------------------------------------- */

let writeQueue = Promise.resolve();
let metricsWriteQueue = Promise.resolve();
let articlesCache = null;
let renderCache = { versionKey: "", entries: new Map() };
let rollupCache = null;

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

function getCachedRender(routeKey, computeFn) {
  const vKey = articlesCache ? `${articlesCache.file}:${articlesCache.mtimeMs}:${articlesCache.size}` : "";
  if (!vKey) return computeFn();
  if (renderCache.versionKey !== vKey) {
    renderCache = { versionKey: vKey, entries: new Map() };
  }
  if (renderCache.entries.has(routeKey)) {
    return renderCache.entries.get(routeKey);
  }
  const rendered = computeFn();
  if (renderCache.entries.size < 512) {
    renderCache.entries.set(routeKey, rendered);
  }
  return rendered;
}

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

async function ensureDataFile() {
  await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o770 });
  try {
    await fs.access(DATA_FILE);
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
    const useSeed =
      !EXPLICIT_DATA_DIR &&
      !EXPLICIT_DATA_FILE &&
      process.env.ARTICLES_SEED_ON_EMPTY !== "0";
    if (useSeed) {
      try {
        const seedRaw = await fs.readFile(SEED_FILE, "utf8");
        JSON.parse(seedRaw);
        await atomicWriteText(DATA_FILE, seedRaw, 0o660);
        return;
      } catch {
        // Fall back to empty array if seed file is absent.
      }
    }
    await atomicWriteText(DATA_FILE, "[]\n", 0o660);
  }
}

async function loadArticles({ bypassCache = false } = {}) {
  await ensureDataFile();
  const stat = await fs.stat(DATA_FILE);

  if (
    !bypassCache &&
    articlesCache &&
    articlesCache.file === DATA_FILE &&
    articlesCache.mtimeMs === stat.mtimeMs &&
    articlesCache.size === stat.size
  ) {
    return articlesCache.items;
  }

  const raw = await fs.readFile(DATA_FILE, "utf8");
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error("Invalid articles store: root value must be an array.");
  }

  const items = parsed.map(normalizeArticleText);
  articlesCache = {
    file: DATA_FILE,
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    items,
  };
  return items;
}

async function saveArticles(articles) {
  await ensureDataFile();
  const serialized = `${JSON.stringify(articles, null, 2)}\n`;
  await atomicWriteText(DATA_FILE, serialized, 0o660);
  const stat = await fs.stat(DATA_FILE);
  articlesCache = {
    file: DATA_FILE,
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    items: articles.map(normalizeArticleText),
  };
  renderCache = { versionKey: "", entries: new Map() };
}

function createEmptyHostBucket() {
  return {
    pageviews: 0,
    conversions: 0,
    goals: {},
    by_day: {},
    by_article: {},
    by_video: {},
    by_path: {},
    by_utm_source: {},
  };
}

function createEmptyRollup() {
  return {
    schema_version: 1,
    updated_at: null,
    hosts: {
      "swiadek-dziejow.pl": createEmptyHostBucket(),
      "atlas.swiadek-dziejow.pl": createEmptyHostBucket(),
    },
  };
}

async function loadMetricsRollup({ bypassCache = false } = {}) {
  await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o770 });
  let stat = null;
  try {
    stat = await fs.stat(ROLLUP_FILE);
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
    return createEmptyRollup();
  }

  if (
    !bypassCache &&
    rollupCache &&
    rollupCache.file === ROLLUP_FILE &&
    rollupCache.mtimeMs === stat.mtimeMs &&
    rollupCache.size === stat.size
  ) {
    return rollupCache.data;
  }

  const raw = await fs.readFile(ROLLUP_FILE, "utf8");
  const parsed = JSON.parse(raw);
  const data =
    parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.hosts
      ? parsed
      : createEmptyRollup();
  for (const host of ALLOWED_ANALYTICS_HOSTS) {
    if (!data.hosts[host] || typeof data.hosts[host] !== "object") {
      data.hosts[host] = createEmptyHostBucket();
    }
  }
  rollupCache = { file: ROLLUP_FILE, mtimeMs: stat.mtimeMs, size: stat.size, data };
  return data;
}

function validateMetricsPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return "Metrics payload must be a JSON object.";
  }
  for (const [key, val] of Object.entries(payload)) {
    if (!ALLOWED_METRICS_KEYS.has(key)) {
      return `Unexpected field in zero-PII metrics payload: ${key}`;
    }
    if (val != null && typeof val !== "string") {
      return `Field ${key} must be a string.`;
    }
    if (typeof val === "string" && (val.includes("@") || /[\u0000-\u001f]/.test(val))) {
      return `Field ${key} contains disallowed characters.`;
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

function incBoundedCounter(mapObj, key, maxKeys) {
  if (!key) return;
  if (Object.hasOwn(mapObj, key) || Object.keys(mapObj).length < maxKeys) {
    mapObj[key] = (mapObj[key] || 0) + 1;
  }
}

async function recordMetricsEvent(event) {
  return withMetricsWriteLock(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o770 });
    const release = await acquireFileLock(ROLLUP_LOCK_FILE);
    try {
      const rollup = await loadMetricsRollup({ bypassCache: true });
      const nowIso = new Date().toISOString();
      const dayKey = nowIso.slice(0, 10);
      const bucket = rollup.hosts[event.host] || (rollup.hosts[event.host] = createEmptyHostBucket());

      if (!Object.hasOwn(bucket.by_day, dayKey)) {
        const days = Object.keys(bucket.by_day).sort();
        while (days.length >= 366) {
          delete bucket.by_day[days.shift()];
        }
        bucket.by_day[dayKey] = { pageviews: 0, conversions: 0, goals: {} };
      }
      const dayEntry = bucket.by_day[dayKey];

      if (event.event_type === "pageview") {
        bucket.pageviews += 1;
        dayEntry.pageviews += 1;
        incBoundedCounter(bucket.by_path, event.path, 500);
        if (event.utm_source) {
          incBoundedCounter(bucket.by_utm_source, event.utm_source, 100);
        }
      } else {
        bucket.conversions += 1;
        dayEntry.conversions += 1;
        bucket.goals[event.goal] = (bucket.goals[event.goal] || 0) + 1;
        dayEntry.goals[event.goal] = (dayEntry.goals[event.goal] || 0) + 1;
      }

      if (event.slug && (Object.hasOwn(bucket.by_article, event.slug) || Object.keys(bucket.by_article).length < 300)) {
        const art =
          bucket.by_article[event.slug] ||
          (bucket.by_article[event.slug] = {
            pageviews: 0,
            conversions: 0,
            goals: {},
            videos: {},
          });
        if (event.event_type === "pageview") {
          art.pageviews += 1;
        } else {
          art.conversions += 1;
          art.goals[event.goal] = (art.goals[event.goal] || 0) + 1;
          if (event.video_id && (Object.hasOwn(art.videos, event.video_id) || Object.keys(art.videos).length < 30)) {
            const av = art.videos[event.video_id] || (art.videos[event.video_id] = {});
            av[event.goal] = (av[event.goal] || 0) + 1;
          }
        }
      }

      if (
        event.event_type === "conversion" &&
        event.video_id &&
        (Object.hasOwn(bucket.by_video, event.video_id) || Object.keys(bucket.by_video).length < 200)
      ) {
        const vid = bucket.by_video[event.video_id] || (bucket.by_video[event.video_id] = {});
        vid[event.goal] = (vid[event.goal] || 0) + 1;
      }

      rollup.updated_at = nowIso;
      const serialized = `${JSON.stringify(rollup, null, 2)}\n`;
      await atomicWriteText(ROLLUP_FILE, serialized, 0o660);
      const stat = await fs.stat(ROLLUP_FILE);
      rollupCache = { file: ROLLUP_FILE, mtimeMs: stat.mtimeMs, size: stat.size, data: rollup };
    } finally {
      await release();
    }
  });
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
 * Strict payload, metadata & durable-media validation
 * ------------------------------------------------------------------------- */

function isValidIsoTimestamp(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed);
}

function hasPresignedUrlParams(text) {
  return /[?&](?:X-Amz-Expires|X-Amz-Signature|X-Amz-Credential|AWSAccessKeyId|X-Goog-Expires|X-Goog-Signature)=/i.test(
    String(text || ""),
  );
}

function hasOversizedInlineDataImage(text) {
  const str = String(text || "");
  for (const m of str.matchAll(/data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/gi)) {
    if (m[0].length > MAX_INLINE_DATA_IMAGE_CHARS) return true;
  }
  return false;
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
    if (hasOversizedInlineDataImage(metadata.og_image) || String(metadata.og_image).trim().toLowerCase().startsWith("data:")) {
      return "metadata.og_image must use a durable https:// or /assets/ URL.";
    }
    if (!sanitizeUrl(metadata.og_image, { allowHttp: false, allowSafeDataImage: false })) {
      return "metadata.og_image must be a valid https:// or root-relative / URL.";
    }
  }

  if (metadata.og_image_alt != null) {
    if (typeof metadata.og_image_alt !== "string" || metadata.og_image_alt.length > 320) {
      return "Invalid metadata.og_image_alt.";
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

  return validateMetadata(article.metadata);
}

/* ----------------------------------------------------------------------------
 * Upsert, permalink freezing (301 previous_slugs) & idempotency
 * ------------------------------------------------------------------------- */

function publicArticles(articles) {
  const now = Date.now();
  return articles
    .filter((article) => {
      if (article.status === "published") return true;
      if (article.status !== "scheduled") return false;
      const scheduledAt = article.scheduled_at ? Date.parse(article.scheduled_at) : NaN;
      return Number.isFinite(scheduledAt) && scheduledAt <= now;
    })
    .sort(
      (left, right) =>
        Date.parse(right.published_at || right.scheduled_at || right.updated_at || 0) -
        Date.parse(left.published_at || left.scheduled_at || left.updated_at || 0),
    );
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
    stableJson(existing.metadata || {}) === stableJson(next.metadata || {}) &&
    stableJson(existing.previous_slugs || []) === stableJson(next.previous_slugs || [])
  );
}

function toStoredArticle(payload, articles) {
  const now = new Date().toISOString();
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
  if (
    byExternalId &&
    bySourceKey &&
    byExternalId.external_id !== bySourceKey.external_id
  ) {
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
  const wasEverPublished = Boolean(existing && (existing.status === "published" || existing.published_at));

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

async function upsertArticle(payload) {
  return withWriteLock(async () => {
    const releaseLock = await acquireFileLock(`${DATA_FILE}.lock`);
    try {
      const articles = await loadArticles({ bypassCache: true });
      const { stored, unchanged } = toStoredArticle(payload, articles);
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

function estimateReadingTime(html) {
  const words = stripTags(html).split(/\s+/).filter(Boolean).length;
  const minutes = Math.max(1, Math.round(words / 200));
  return `${minutes} min czytania`;
}

function readingLabel(article) {
  const raw = article.metadata?.reading_time;
  return typeof raw === "string" && raw.trim() ? raw.trim() : estimateReadingTime(article.content_html);
}

function extractTags(article) {
  const rawTopic = articleTopicFallback(article);
  if (!rawTopic) return [];
  const parts = Array.isArray(rawTopic) ? rawTopic : String(rawTopic).split(/[,;]/);
  const seen = new Set();
  const out = [];
  for (const part of parts) {
    const trimmed = String(part || "").trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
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

function jsonLd(data) {
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;
}

function articleJsonLd(article, description, image, published, modified) {
  const authorName = article.metadata?.author_name || "Grzegorz Stuczyński";
  const tags = extractTags(article);
  const data = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: article.title,
    description,
    datePublished: published || undefined,
    dateModified: modified || undefined,
    author: {
      "@type": "Person",
      "@id": `${BASE_URL}/o-projekcie#autor`,
      name: authorName,
      alternateName: "roleplayinglife",
      url: `${BASE_URL}/o-projekcie#autor`,
    },
    publisher: {
      "@type": "Organization",
      "@id": `${BASE_URL}/#organization`,
      name: SITE_NAME,
      url: `${BASE_URL}/`,
      logo: {
        "@type": "ImageObject",
        url: `${BASE_URL}${SITE_IMAGE}`,
      },
    },
    mainEntityOfPage: { "@type": "WebPage", "@id": articleUrl(article) },
    inLanguage: "pl-PL",
  };
  if (image) data.image = [absoluteUrl(image)];
  if (tags.length) data.keywords = tags.join(", ");
  return jsonLd(data);
}

function articleVideoJsonLd(article, mediaHtml, fallbackDescription, published) {
  const metaVideo = article.metadata?.video || {};
  const ytFromMetaId = /^[A-Za-z0-9_-]{11}$/.test(String(article.metadata?.youtube_id || ""))
    ? article.metadata.youtube_id
    : null;
  const ytFromUrl =
    extractYouTubeId(metaVideo.contentUrl) ||
    extractYouTubeId(metaVideo.embedUrl) ||
    extractYouTubeId(article.metadata?.youtube_url);
  const detectedIds = extractAllYouTubeIds(mediaHtml);
  const videoId = metaVideo.id || ytFromMetaId || ytFromUrl || detectedIds[0] || null;

  if (!videoId && !metaVideo.name && !metaVideo.title) return "";

  const rawUpload = metaVideo.uploadDate ?? metaVideo.upload_date;
  const uploadDate =
    isoDate(rawUpload) || (typeof rawUpload === "string" && rawUpload.trim() ? rawUpload.trim() : "") || published;

  const rawThumbs = metaVideo.thumbnailUrl ?? metaVideo.thumbnail_url;
  const thumbArray = Array.isArray(rawThumbs)
    ? rawThumbs.map(absoluteUrl).filter(Boolean)
    : rawThumbs
      ? [absoluteUrl(rawThumbs)].filter(Boolean)
      : videoId
        ? [`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`]
        : [];

  const embedUrl =
    (metaVideo.embedUrl && absoluteUrl(metaVideo.embedUrl)) ||
    (videoId ? `https://www.youtube-nocookie.com/embed/${videoId}` : undefined);
  const contentUrl =
    (metaVideo.contentUrl && absoluteUrl(metaVideo.contentUrl)) ||
    (videoId ? `https://www.youtube.com/watch?v=${videoId}` : undefined);

  const clips = Array.isArray(metaVideo.hasPart)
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
            const safeClipUrl = absoluteUrl(c.url);
            if (safeClipUrl) clip.url = safeClipUrl;
          }
          return clip;
        })
    : [];

  const data = {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    "@id": `${articleUrl(article)}#video`,
    name: normalizeTypography(metaVideo.name || metaVideo.title || article.title),
    description: normalizeTypography(metaVideo.description || fallbackDescription),
    thumbnailUrl: thumbArray.length ? thumbArray : undefined,
    uploadDate: uploadDate || undefined,
    embedUrl,
    contentUrl,
    inLanguage: "pl-PL",
    publisher: {
      "@type": "Organization",
      name: SITE_NAME,
      url: "https://www.youtube.com/@swiadek_dziejow",
    },
  };
  if (metaVideo.duration) data.duration = metaVideo.duration;
  if (clips.length) data.hasPart = clips;
  return jsonLd(data);
}

function articleFaqJsonLd(article) {
  const faq = article.metadata?.faq;
  if (!Array.isArray(faq) || !faq.length) return "";
  const valid = faq.filter(
    (entry) => entry && typeof entry.question === "string" && entry.question.trim() && typeof entry.answer === "string" && entry.answer.trim(),
  );
  if (!valid.length) return "";
  return jsonLd({
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "@id": `${articleUrl(article)}#faq`,
    mainEntity: valid.map((entry) => ({
      "@type": "Question",
      name: normalizeTypography(entry.question.trim()),
      acceptedAnswer: {
        "@type": "Answer",
        text: normalizeTypography(entry.answer.trim()),
      },
    })),
  });
}

function collectionIndexJsonLd(publicItems) {
  const collection = jsonLd({
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Artykuły historyczne · Świadek Dziejów",
    description: "Dłuższe artykuły historyczne Świadka Dziejów - eseje o ludziach, decyzjach i epokach.",
    url: `${BASE_URL}${ARTICLES_PATH}`,
    inLanguage: "pl-PL",
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: `${BASE_URL}/` },
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: publicItems.length,
      itemListElement: publicItems.slice(0, 20).map((item, idx) => ({
        "@type": "ListItem",
        position: idx + 1,
        url: articleUrl(item),
        name: item.title,
      })),
    },
  });
  const breadcrumbs = jsonLd({
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: SITE_NAME, item: `${BASE_URL}/` },
      { "@type": "ListItem", position: 2, name: "Artykuły historyczne", item: `${BASE_URL}${ARTICLES_PATH}` },
    ],
  });
  return `${collection}\n  ${breadcrumbs}`;
}

function articleBreadcrumbs(article) {
  const links = [
    { name: SITE_NAME, path: "/" },
    { name: "Artykuły historyczne", path: ARTICLES_PATH },
  ];
  const schema = jsonLd({
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [...links, { name: article.title }].map(({ name, path }, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name,
      item: path ? `${BASE_URL}${path}` : articleUrl(article),
    })),
  });
  const html = `<nav class="breadcrumbs" aria-label="Ścieżka nawigacji">
    ${links.map(({ name, path }) => `<a href="${path}">${escapeHtml(name)}</a>`).join('<span aria-hidden="true">›</span>')}
  </nav>`;
  return { schema, html };
}

function renderRelated(article, articles) {
  const others = publicArticles(articles).filter((item) => item.slug !== article.slug);
  if (!others.length) return "";

  const ownTopics = extractTags(article).map((t) => t.toLowerCase());

  const scored = others
    .map((item) => {
      const itemTopics = extractTags(item).map((t) => t.toLowerCase());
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

function formatPageTitle(title, seoTitle) {
  if (seoTitle && seoTitle.trim()) {
    const cleanSeo = seoTitle.trim();
    return /świadek dziejów/i.test(cleanSeo) ? cleanSeo : `${cleanSeo} · Świadek Dziejów`;
  }
  return title ? `${title} · Świadek Dziejów` : "Artykuły · Świadek Dziejów";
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
  ogImageAlt = "",
  activeSection = "articles",
  includeAnalytics = true,
}) {
  const pageTitle = formatPageTitle(title, seoTitle);
  const metaDescription = description || "Artykuły historyczne Świadka Dziejów.";
  const ogImageUrl = absoluteUrl(ogImage) || `${BASE_URL}${SITE_IMAGE}`;
  const ogImageAltTags = ogImageAlt
    ? `\n  <meta property="og:image:alt" content="${escapeAttr(ogImageAlt)}">\n  <meta name="twitter:image:alt" content="${escapeAttr(ogImageAlt)}">`
    : "";
  const robotsTag = robotsMeta
    ? `<meta name="robots" content="${escapeAttr(robotsMeta)}">`
    : canonicalUrl
      ? '<meta name="robots" content="index, follow, max-image-preview:large">'
      : '<meta name="robots" content="noindex">';
  const analyticsTags = includeAnalytics
    ? `\n  <script async src="https://app.mumro.io/api/website-analytics/script.js?p=wa_DRu7oiXMoXiW117JsnANN4fb"></script>\n  <script defer src="/assets/sd-analytics.js?v=20261201"></script>`
    : "";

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
  <meta property="og:image" content="${escapeAttr(ogImageUrl)}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:image" content="${escapeAttr(ogImageUrl)}">${ogImageAltTags}
  ${canonicalUrl ? `<link rel="canonical" href="${escapeAttr(canonicalUrl)}">` : ""}
  <link rel="alternate" type="application/rss+xml" title="Świadek Dziejów – artykuły" href="${BASE_URL}${ARTICLES_PATH}/feed.xml">
  <link rel="icon" href="/favicon.ico" sizes="any">
  <link rel="stylesheet" href="/assets/fonts.css?v=75203cbb7a14">
  <link rel="stylesheet" href="/assets/articles.css?v=20261201c">${analyticsTags}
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
    <div class="wrap footer-meta">© ${new Date().getFullYear()} Świadek Dziejów · Grzegorz Stuczyński / roleplayinglife</div>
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
      const key = tag.toLowerCase();
      counts.set(key, (counts.get(key) || 0) + 1);
      if (!labels.has(key)) labels.set(key, tag);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "pl"))
    .slice(0, limit)
    .map(([key]) => labels.get(key));
}

function renderIndex(articles, queryParams = new URLSearchParams()) {
  const allPublic = publicArticles(articles);
  const rawQuery = (queryParams.get("q") || "").trim().slice(0, 100);
  const rawTag = (queryParams.get("tag") || "").trim().slice(0, 60);
  const hasFilter = Boolean(rawQuery || rawTag);

  const qLower = rawQuery.toLowerCase();
  const tagLower = rawTag.toLowerCase();

  const filtered = hasFilter
    ? allPublic.filter((article) => {
        const tags = extractTags(article);
        const matchesTag = !tagLower || tags.some((t) => t.toLowerCase() === tagLower);
        if (!matchesTag) return false;
        if (!qLower) return true;
        const haystack = `${article.title} ${article.excerpt || ""} ${tags.join(" ")}`.toLowerCase();
        return haystack.includes(qLower);
      })
    : allPublic;

  const topTags = collectTopTags(allPublic, 10);
  const filterBar = allPublic.length
    ? `<section class="wrap filter-section" aria-label="Wyszukiwanie i filtrowanie artykułów">
  <form class="articles-filter" method="get" action="${ARTICLES_PATH}" role="search">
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
        const isActive = tag.toLowerCase() === tagLower;
        const href = isActive
          ? `${ARTICLES_PATH}${rawQuery ? `?q=${encodeURIComponent(rawQuery)}` : ""}`
          : `${ARTICLES_PATH}?tag=${encodeURIComponent(tag)}${rawQuery ? `&q=${encodeURIComponent(rawQuery)}` : ""}`;
        return `<a class="tag${isActive ? " is-active" : ""}" href="${href}" data-filter-tag="${escapeAttr(tag.toLowerCase())}">${escapeHtml(tag)}</a>`;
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

  const featuredTags = featured ? extractTags(featured).map((t) => t.toLowerCase()).join("|") : "";
  const featuredCover = featured ? resolveCardCover(featured) : "";
  const featuredBlock = featured
    ? `<a class="featured-card" href="${ARTICLES_PATH}/${encodeURIComponent(featured.slug)}" data-article-item data-tags="${escapeAttr(featuredTags)}" data-search="${escapeAttr(`${featured.title} ${featured.excerpt || ""} ${featuredTags}`.toLowerCase())}">
  <div class="featured-media">
    <img src="${escapeAttr(featuredCover)}" alt="" width="1200" height="630" loading="lazy" decoding="async">
  </div>
  <div class="featured-body">
    <span class="featured-flag">Najnowszy artykuł</span>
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
          const itemTags = extractTags(article).map((t) => t.toLowerCase()).join("|");
          const coverSrc = resolveCardCover(article);
          return `<a class="card" href="${ARTICLES_PATH}/${encodeURIComponent(article.slug)}" data-article-item data-tags="${escapeAttr(itemTags)}" data-search="${escapeAttr(`${article.title} ${article.excerpt || ""} ${itemTags}`.toLowerCase())}">
  <div class="card-media">
    <img src="${escapeAttr(coverSrc)}" alt="" width="1200" height="630" loading="lazy" decoding="async">
  </div>
  <div class="card-body">
    <div class="card-meta">
      <span class="date">${escapeHtml(formatDate(articleDate(article)))}</span>
      <span class="dot" aria-hidden="true"></span>
      <span>${escapeHtml(readingLabel(article))}</span>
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
    canonicalUrl: `${BASE_URL}${ARTICLES_PATH}`,
    robotsMeta: hasFilter ? "noindex, follow" : "",
    ogType: "website",
    bodyClass: "page-index",
    extraHead: collectionIndexJsonLd(allPublic),
    body: `<header class="wrap hero">
  <h1>Artykuły historyczne</h1>
  <p class="lead">Eseje o historii Polski i świata. Odkrywaj źródła, losy ludzi, przełomy technologiczne i decyzje, które zmieniały bieg dziejów.</p>
</header>
${filterBar}
${listBlock}`,
  });
}

function renderArticle(article, articles) {
  const media = articleMedia(article);
  const sanitized = sanitizeHtml(media.html);
  const { html: contentHtml, toc } = processContent(embedYouTube(sanitized));
  const rawDescription =
    article.metadata?.meta_description ||
    article.excerpt ||
    stripTags(sanitized).slice(0, 180);
  const description = trimMetaDescription(rawDescription, 165);
  const image = media.image || firstImageSrc(sanitized);
  const published = isoDate(articleDate(article));
  const modified = [published, isoDate(article.updated_at)].filter(Boolean).sort().at(-1) || "";
  const breadcrumbs = articleBreadcrumbs(article);
  const tocBlock = renderToc(toc);
  const tags = renderTags(article);
  const related = renderRelated(article, articles);
  const shareUrl = encodeURIComponent(articleUrl(article));
  const shareText = encodeURIComponent(article.title);
  const videoSchema = articleVideoJsonLd(article, contentHtml, description, published);
  const faqSchema = articleFaqJsonLd(article);
  const authorName = article.metadata?.author_name || "Grzegorz Stuczyński";

  const extraSchemas = [
    articleJsonLd(article, description, image, published, modified),
    breadcrumbs.schema,
    videoSchema,
    faqSchema,
    published ? `<meta property="article:published_time" content="${escapeAttr(published)}">` : "",
    modified ? `<meta property="article:modified_time" content="${escapeAttr(modified)}">` : "",
  ]
    .filter(Boolean)
    .join("\n  ");

  return pageShell({
    title: article.title,
    seoTitle: article.metadata?.seo_title || "",
    description,
    canonicalUrl: articleUrl(article),
    bodyClass: "page-article",
    ogImage: image,
    ogImageAlt: article.metadata?.og_image_alt || "",
    extraHead: extraSchemas,
    body: `<article class="article">
  <header class="wrap article-head">
    ${breadcrumbs.html}
    <p class="kicker">Artykuł historyczny</p>
    <h1>${bindPolishPrepositions(escapeHtml(article.title))}</h1>
    ${article.excerpt ? `<p class="article-standfirst">${bindPolishPrepositions(escapeHtml(article.excerpt))}</p>` : ""}
    <div class="article-meta">
      ${published ? `<time datetime="${escapeAttr(published)}">${escapeHtml(formatDate(published))}</time>` : ""}
      <span class="dot" aria-hidden="true"></span>
      <span>${escapeHtml(readingLabel(article))}</span>
    </div>
    ${tags}
    <p class="editorial-note">Autor: <a href="/o-projekcie#autor">${escapeHtml(authorName)}</a> · Świadek Dziejów · <a href="https://www.youtube.com/@swiadek_dziejow" target="_blank" rel="noopener noreferrer" data-sd-placement="article_head">Kanał YouTube</a> · <a href="/o-projekcie#kontakt">Zgłoś uwagę do tekstu</a></p>
  </header>
  <div class="article-body wrap${tocBlock ? " has-toc" : ""}">
    ${tocBlock ? `<div class="toc-col">${tocBlock}</div>` : ""}
    <div class="content">${contentHtml}<p class="end-mark" aria-hidden="true">❧</p></div>
  </div>
  <div class="wrap article-foot">
    <div class="share">
      <span class="share-label">Udostępnij</span>
      <a class="share-link" href="https://www.facebook.com/sharer/sharer.php?u=${shareUrl}" target="_blank" rel="noopener noreferrer">Facebook</a>
      <a class="share-link" href="https://twitter.com/intent/tweet?url=${shareUrl}&text=${shareText}" target="_blank" rel="noopener noreferrer">X</a>
      <a class="share-link" href="https://www.youtube.com/@swiadek_dziejow" target="_blank" rel="noopener noreferrer" data-sd-placement="article_share">Subskrybuj na YouTube</a>
      <a class="share-link" href="${ARTICLES_PATH}">← Wszystkie artykuły</a>
    </div>
  </div>
</article>
${related}`,
  });
}

function notFoundPage() {
  return pageShell({
    title: "Nie znaleziono artykułu",
    description: "Nie znaleziono artykułu historycznego.",
    ogType: "website",
    bodyClass: "page-error",
    activeSection: "",
    includeAnalytics: false,
    body: `<section class="wrap hero error-hero">
  <p class="kicker">404</p>
  <h1>Nie znaleziono artykułu.</h1>
  <p class="lead">Ten wpis nie istnieje albo nie został jeszcze opublikowany.</p>
  <p><a class="back-cta" href="${ARTICLES_PATH}">Przejdź do listy artykułów</a></p>
</section>`,
  });
}

function feedPayload(articles) {
  return {
    items: publicArticles(articles)
      .slice(0, 6)
      .map((article) => ({
        title: article.title,
        slug: article.slug,
        excerpt: article.excerpt,
        url: articleUrl(article),
        published_at: articleDate(article),
      })),
  };
}

function feedXml(articles) {
  const items = publicArticles(articles)
    .slice(0, 20)
    .map((article) => {
      const url = articleUrl(article);
      const rawDate = articleDate(article) || article.updated_at;
      const parsedDate = rawDate ? new Date(rawDate) : null;
      const pubDate = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toUTCString() : "";
      return `  <item>
    <title>${escapeHtml(article.title)}</title>
    <link>${escapeHtml(url)}</link>
    <guid isPermaLink="true">${escapeHtml(url)}</guid>${pubDate ? `\n    <pubDate>${escapeHtml(pubDate)}</pubDate>` : ""}
    <description>${escapeHtml(article.excerpt || stripTags(article.content_html).slice(0, 280))}</description>
  </item>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
  <title>Świadek Dziejów – artykuły historyczne</title>
  <link>${BASE_URL}${ARTICLES_PATH}</link>
  <description>Dłuższe artykuły historyczne Świadka Dziejów.</description>
  <language>pl-PL</language>
${items}
</channel>
</rss>`;
}

function sitemapXml(articles) {
  const pub = publicArticles(articles);
  const latestLastmod = pub
    .map((article) => isoDate(article.updated_at || articleDate(article)))
    .filter(Boolean)
    .sort()
    .at(-1);

  const urls = [
    { loc: `${BASE_URL}${ARTICLES_PATH}`, lastmod: latestLastmod || "" },
    ...pub.map((article) => ({
      loc: articleUrl(article),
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

/* ----------------------------------------------------------------------------
 * Request handling
 * ------------------------------------------------------------------------- */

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
  if (
    origin === BASE_URL ||
    origin === "https://swiadek-dziejow.pl" ||
    /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(origin)
  ) {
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
    if (!CMS_SECRET) {
      sendJson(res, 503, { error: "cms_secret_not_configured" });
      return;
    }
    if (!isAuthorized(req)) {
      sendJson(res, 401, { error: "unauthorized" });
      return;
    }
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
    await recordMetricsEvent(payload);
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
  if (!CMS_SECRET) {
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
      external_url: saved.status === "draft" ? null : articleUrl(saved),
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
  res.writeHead(301, { Location: pathname + url.search }).end();
  return true;
}

async function handlePublic(req, res, url, pathname) {
  const articles = await loadArticles();

  if (pathname === ARTICLES_PATH) {
    if (redirectCanonical(res, url, pathname)) return;
    const html = url.search
      ? renderIndex(articles, url.searchParams)
      : getCachedRender("index", () => renderIndex(articles, url.searchParams));
    sendHtml(res, 200, html);
    return;
  }

  if (pathname === `${ARTICLES_PATH}/feed.json`) {
    if (redirectCanonical(res, url, pathname)) return;
    res.setHeader("Cache-Control", "no-store");
    sendJson(res, 200, getCachedRender("feed.json", () => feedPayload(articles)));
    return;
  }

  if (pathname === `${ARTICLES_PATH}/feed.xml`) {
    if (redirectCanonical(res, url, pathname)) return;
    res.setHeader("Cache-Control", "public, max-age=600");
    sendXml(res, 200, getCachedRender("feed.xml", () => feedXml(articles)));
    return;
  }

  if (pathname === `${ARTICLES_PATH}/sitemap.xml`) {
    if (redirectCanonical(res, url, pathname)) return;
    res.setHeader("Cache-Control", "public, max-age=600");
    sendXml(res, 200, getCachedRender("sitemap.xml", () => sitemapXml(articles)));
    return;
  }

  const slugMatch = pathname.match(/^\/artykuly-historyczne\/([^/]+)$/);
  if (slugMatch) {
    let slug;
    try {
      slug = decodeURIComponent(slugMatch[1]);
    } catch (error) {
      if (!(error instanceof URIError)) throw error;
      sendHtml(res, 404, notFoundPage());
      return;
    }

    const pub = publicArticles(articles);
    const article = pub.find((item) => item.slug === slug);
    if (article) {
      if (redirectCanonical(res, url, `${ARTICLES_PATH}/${encodeURIComponent(article.slug)}`)) return;
      sendHtml(
        res,
        200,
        getCachedRender(`article:${article.slug}`, () => renderArticle(article, articles)),
      );
      return;
    }

    // 301 redirect from historical permalinks preserved in previous_slugs
    const movedArticle = pub.find(
      (item) => Array.isArray(item.previous_slugs) && item.previous_slugs.includes(slug),
    );
    if (movedArticle) {
      res
        .writeHead(301, {
          Location: `${ARTICLES_PATH}/${encodeURIComponent(movedArticle.slug)}${url.search}`,
        })
        .end();
      return;
    }

    sendHtml(res, 404, notFoundPage());
    return;
  }

  sendJson(res, 404, { error: "not_found" });
}

async function handler(req, res) {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";

    if (pathname === "/api/mumro/articles") {
      await handleCms(req, res);
      return;
    }

    if (pathname === "/api/mumro/article-metrics") {
      await handleArticleMetrics(req, res);
      return;
    }

    if (pathname === ARTICLES_PATH || pathname.startsWith(`${ARTICLES_PATH}/`)) {
      await handlePublic(req, res, url, pathname);
      return;
    }

    sendJson(res, 404, { error: "not_found" });
  } catch {
    sendJson(res, 500, { error: "internal_error", message: "Internal error." });
  }
}

/* ----------------------------------------------------------------------------
 * Progressive-enhancement script (allowed via SHA-256 CSP hash)
 * ------------------------------------------------------------------------- */

const PAGE_SCRIPT = `
(function () {
  document.documentElement.classList.add("js-nav");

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

  var ytButtons = Array.prototype.slice.call(document.querySelectorAll(".yt-frame"));
  ytButtons.forEach(function (button) {
    button.addEventListener("click", function () {
      var id = button.getAttribute("data-yt");
      if (!id) return;
      var iframe = document.createElement("iframe");
      iframe.className = "yt-iframe";
      iframe.src = "https://www.youtube-nocookie.com/embed/" + encodeURIComponent(id) + "?autoplay=1&rel=0";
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
    var map = {};
    tocLinks.forEach(function (link) {
      var id = link.getAttribute("href").slice(1);
      map[id] = link.parentElement;
    });
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          tocLinks.forEach(function (l) { l.parentElement.classList.remove("is-active"); });
          var active = map[entry.target.id];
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
  var items = Array.prototype.slice.call(document.querySelectorAll("[data-article-item]"));
  if (searchInput && items.length) {
    searchInput.addEventListener("input", function () {
      var q = searchInput.value.trim().toLowerCase();
      var visibleCount = 0;
      items.forEach(function (el) {
        var hay = el.getAttribute("data-search") || "";
        var match = !q || hay.indexOf(q) !== -1;
        el.hidden = !match;
        if (match) visibleCount += 1;
      });
      if (statusEl) {
        statusEl.textContent = q ? "Pasujące artykuły: " + visibleCount : "";
      }
    });
  }
})();
`;

const PAGE_SCRIPT_HASH = crypto.createHash("sha256").update(PAGE_SCRIPT).digest("base64");

await ensureDataFile();

const server = http.createServer(handler);
server.listen(PORT, HOST, () => {
  console.log(`Articles CMS listening on http://${HOST}:${server.address().port}`);
});
