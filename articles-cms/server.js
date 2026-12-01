import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { articleMedia } from "./article-media.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 3004);
const BASE_URL = (process.env.SITE_BASE_URL || "https://swiadek-dziejow.pl").replace(/\/+$/, "");
const CMS_SECRET = process.env.MUMRO_CMS_SECRET || "";
const DATA_DIR = process.env.ARTICLES_DATA_DIR || path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "articles.json");
const MAX_BODY_BYTES = 512 * 1024;
const ARTICLES_PATH = "/artykuly-historyczne";
const SITE_NAME = "Świadek Dziejów";
const SITE_IMAGE = "/assets/hero_bg-social.jpg";

function withSecurityHeaders(res, contentType = "application/json; charset=utf-8") {
  res.setHeader("Content-Type", contentType);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "base-uri 'self'",
      "frame-ancestors 'self'",
      "img-src 'self' https: data:",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self'",
      `script-src 'self' https://app.mumro.io 'sha256-${PAGE_SCRIPT_HASH}'`,
      "frame-src https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com https://www.instagram.com https://www.facebook.com https://www.tiktok.com https://www.dailymotion.com",
      "connect-src 'self'",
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

// Keep the site's punctuation consistent for existing and newly imported copy.
function normalizeTypography(value) {
  return String(value ?? "").replace(/\u2014|&mdash;|&#0*8212;|&#x0*2014;/gi, "-");
}

function normalizeArticleText(article) {
  return {
    ...article,
    title: normalizeTypography(article.title),
    excerpt: normalizeTypography(article.excerpt),
    content_html: normalizeTypography(article.content_html),
  };
}

function sanitizeHtml(value) {
  return String(value ?? "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, "")
    .replace(/<embed\b[^>]*>[\s\S]*?<\/embed>/gi, "")
    .replace(/<base\b[^>]*>/gi, "")
    .replace(/<meta\b[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(href|src)\s*=\s*(['"])\s*javascript:[\s\S]*?\2/gi, ' $1="#"')
    .replace(/\s(href|src)\s*=\s*javascript:[^\s>]+/gi, ' $1="#"')
    .replace(/\s(href|src)\s*=\s*(['"])\s*data:text\/html[\s\S]*?\2/gi, ' $1="#"')
    .replace(/\s(href|src)\s*=\s*data:text\/html[^\s>]+/gi, ' $1="#"')
    .replace(/\ssrcdoc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
}

function stripTags(value) {
  return String(value ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// First <img src> in the article body, used as the social/link-preview image
// (og:image) when the article metadata does not set one explicitly.
function firstImageSrc(html) {
  const match = String(html || "").match(/<img\b[^>]*\bsrc\s*=\s*(["'])([\s\S]*?)\1/i);
  const src = match ? match[2].trim().replace(/&amp;/gi, "&") : "";
  return /^(https?:\/\/|\/(?!\/))/i.test(src) ? src : "";
}

function absoluteUrl(url) {
  const value = String(url || "").trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith("/")) return `${BASE_URL}${value}`;
  return `${BASE_URL}/${value}`;
}

function extractYouTubeId(url) {
  const match = String(url || "").match(
    /(?:youtube\.com\/(?:watch\?(?:[^"'\s]*&)?v=|embed\/|v\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i,
  );
  return match ? match[1] : null;
}

function renderYouTube(videoId, caption) {
  const safeId = String(videoId).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 11);
  const thumb = `https://i.ytimg.com/vi/${safeId}/hqdefault.jpg`;
  const label = caption ? `Odtwórz film: ${escapeAttr(caption)}` : "Odtwórz film na YouTube";
  return `<figure class="yt-embed">
  <button type="button" class="yt-frame" data-yt="${safeId}" aria-label="${label}">
    <img class="yt-thumb" src="${thumb}" alt="" loading="lazy" decoding="async">
    <span class="yt-play" aria-hidden="true"><svg viewBox="0 0 68 48" width="72" height="50"><path class="yt-btn" d="M66.5 7.7c-.8-2.9-2.5-5.2-5.4-6C55.8.7 34 .7 34 .7s-21.8 0-27.1 1c-2.9.8-4.6 3.1-5.4 6C.5 13 .5 24 .5 24s0 11 1 16.3c.8 2.9 2.5 5.2 5.4 6 5.3 1 27.1 1 27.1 1s21.8 0 27.1-1c2.9-.8 4.6-3.1 5.4-6 1-5.3 1-16.3 1-16.3s0-11-1-16.3z"/><path d="M27 34.5 45 24 27 13.5z" fill="#fff"/></svg></span>
  </button>${caption ? `\n  <figcaption>${escapeHtml(caption)}</figcaption>` : ""}
</figure>`;
}

// Turns paragraphs/links that point to YouTube into a click-to-play embed.
function embedYouTube(html) {
  // 1) A <p> that contains a YouTube link becomes an embed; surrounding text is the caption.
  let output = String(html).replace(/<p\b[^>]*>([\s\S]*?)<\/p>/gi, (match, inner) => {
    const anchor = inner.match(/<a\b[^>]*\bhref\s*=\s*(["'])([\s\S]*?)\1[^>]*>([\s\S]*?)<\/a>/i);
    if (!anchor) return match;
    const id = extractYouTubeId(anchor[2]);
    if (!id) return match;
    const caption = stripTags(inner.replace(anchor[0], "")).trim();
    return renderYouTube(id, caption);
  });

  // 2) Any remaining standalone YouTube anchors become embeds too.
  output = output.replace(
    /<a\b[^>]*\bhref\s*=\s*(["'])([\s\S]*?)\1[^>]*>([\s\S]*?)<\/a>/gi,
    (match, quote, href, inner) => {
      const id = extractYouTubeId(href);
      if (!id) return match;
      return renderYouTube(id, stripTags(inner).trim());
    },
  );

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
  return String(value || "")
    .trim()
    .replace(/[^a-zA-Z0-9:_.-]+/g, "-")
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

async function ensureDataFile() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    await fs.access(DATA_FILE);
  } catch {
    await fs.writeFile(DATA_FILE, "[]\n", { mode: 0o600 });
  }
}

async function loadArticles() {
  await ensureDataFile();
  const raw = await fs.readFile(DATA_FILE, "utf8");
  const parsed = JSON.parse(raw || "[]");
  return Array.isArray(parsed) ? parsed.map(normalizeArticleText) : [];
}

async function saveArticles(articles) {
  await ensureDataFile();
  const tempFile = `${DATA_FILE}.${process.pid}.tmp`;
  await fs.writeFile(tempFile, `${JSON.stringify(articles, null, 2)}\n`, { mode: 0o600 });
  await fs.rename(tempFile, DATA_FILE);
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Request body too large"), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("error", reject);
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { statusCode: 400 }));
      }
    });
  });
}

function validatePayload(payload) {
  const article = payload?.article;
  const site = payload?.site || {};

  if (!article || typeof article !== "object") {
    return "Missing article object.";
  }
  if (!article.title || typeof article.title !== "string" || article.title.length > 180) {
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
  if (String(article.content_html || "").length > 200_000) {
    return "article.content_html is too long.";
  }
  if (!["draft", "publish", "future"].includes(article.status)) {
    return "Invalid article.status.";
  }
  if (article.status === "future" && !article.scheduled_at) {
    return "future article requires scheduled_at.";
  }
  if (!site.id) {
    return "Missing site.id.";
  }
  return null;
}

function publicArticles(articles) {
  const now = Date.now();
  return articles
    .filter((article) => {
      if (article.status === "published") return true;
      if (article.status !== "scheduled") return false;
      const scheduledAt = article.scheduled_at ? Date.parse(article.scheduled_at) : NaN;
      return Number.isFinite(scheduledAt) && scheduledAt <= now;
    })
    .sort((left, right) => Date.parse(right.published_at || right.updated_at) - Date.parse(left.published_at || left.updated_at));
}

function ensureUniqueSlug(articles, desiredSlug, externalId) {
  const baseSlug = normalizeSlug(desiredSlug);
  let slug = baseSlug;
  let counter = 2;
  const conflicts = () => articles.some((article) => article.slug === slug && article.external_id !== externalId);

  while (conflicts()) {
    slug = `${baseSlug.slice(0, 210)}-${counter}`;
    counter += 1;
  }

  return slug;
}

function toStoredArticle(payload, articles) {
  const now = new Date().toISOString();
  const incoming = payload.article;
  const site = payload.site || {};
  const sourceKey = `${site.id}:${incoming.id}`;
  const incomingExternalId = cleanIdentifier(incoming.external_id);
  const existing = articles.find((article) => article.external_id === incomingExternalId || article.source_key === sourceKey);
  const externalId = existing?.external_id || incomingExternalId || cleanIdentifier(`sd-${sourceKey}`);
  const status = incoming.status === "publish" ? "published" : incoming.status === "future" ? "scheduled" : "draft";
  const slug = ensureUniqueSlug(articles, incoming.slug || incoming.title, externalId);
  const publishedAt = status === "published" ? existing?.published_at || now : existing?.published_at || null;

  return {
    external_id: externalId,
    source_key: sourceKey,
    mumro_article_id: incoming.id,
    mumro_site_id: site.id,
    site_name: site.name || null,
    site_domain: site.domain || null,
    title: normalizeTypography(incoming.title.trim()),
    slug,
    excerpt: normalizeTypography(incoming.excerpt),
    content_html: normalizeTypography(incoming.content_html),
    status,
    scheduled_at: incoming.scheduled_at || null,
    metadata: incoming.metadata || {},
    created_at: existing?.created_at || now,
    updated_at: now,
    published_at: publishedAt,
  };
}

async function upsertArticle(payload) {
  const articles = await loadArticles();
  const stored = toStoredArticle(payload, articles);
  const existingIndex = articles.findIndex(
    (article) => article.external_id === stored.external_id || article.source_key === stored.source_key,
  );

  if (existingIndex >= 0) {
    articles[existingIndex] = stored;
  } else {
    articles.push(stored);
  }

  await saveArticles(articles);
  return stored;
}

/* ----------------------------------------------------------------------------
 * Presentation helpers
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
  return article.metadata?.reading_time || estimateReadingTime(article.content_html);
}

// Adds stable ids + hover anchors to h2/h3 headings and returns a table of contents.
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

      const cleanedAttrs = String(attrs || "").replace(/\sid\s*=\s*(['"]).*?\1/i, "");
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
  const topic = article.metadata?.topic;
  if (!topic) return "";
  const tags = String(topic)
    .split(/[,;]/)
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 6);
  if (!tags.length) return "";
  return `<ul class="tag-row">${tags
    .map((tag) => `<li class="tag">${escapeHtml(tag)}</li>`)
    .join("")}</ul>`;
}

function jsonLd(data) {
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;
}

function articleJsonLd(article, description, image, published, modified) {
  const data = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: article.title,
    description,
    datePublished: published || undefined,
    dateModified: modified || undefined,
    author: { "@type": "Organization", name: SITE_NAME, url: `${BASE_URL}/o-projekcie` },
    publisher: { "@type": "Organization", name: SITE_NAME, url: `${BASE_URL}/` },
    mainEntityOfPage: { "@type": "WebPage", "@id": articleUrl(article) },
    inLanguage: "pl-PL",
  };
  if (image) data.image = [absoluteUrl(image)];
  return jsonLd(data);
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

  // Prefer items sharing a topic keyword, then fall back to the most recent.
  const ownTopics = String(article.metadata?.topic || "")
    .toLowerCase()
    .split(/[,;]/)
    .map((tag) => tag.trim())
    .filter(Boolean);

  const scored = others
    .map((item) => {
      const topics = String(item.metadata?.topic || "").toLowerCase();
      const overlap = ownTopics.filter((tag) => topics.includes(tag)).length;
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

const SITE_LOGO = `<a class="brand" href="/" aria-label="Świadek Dziejów - strona główna">
  <span class="brand-mark" aria-hidden="true">SD</span>
  <span class="brand-name">Świadek Dziejów</span>
</a>`;

function pageShell({ title, description, canonicalUrl, body, extraHead = "", ogType = "article", bodyClass = "", ogImage = SITE_IMAGE }) {
  const pageTitle = title ? `${title} · Świadek Dziejów` : "Artykuły · Świadek Dziejów";
  const metaDescription = description || "Artykuły historyczne Świadka Dziejów.";
  const ogImageUrl = absoluteUrl(ogImage || SITE_IMAGE);
  const ogImageTags = ogImageUrl
    ? `\n  <meta property="og:image" content="${escapeAttr(ogImageUrl)}">\n  <meta name="twitter:image" content="${escapeAttr(ogImageUrl)}">`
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
  ${canonicalUrl ? `<meta property="og:url" content="${escapeAttr(canonicalUrl)}">` : '<meta name="robots" content="noindex">'}
  <meta name="twitter:card" content="summary_large_image">${ogImageTags}
  ${canonicalUrl ? `<link rel="canonical" href="${escapeAttr(canonicalUrl)}">` : ""}
  <link rel="alternate" type="application/rss+xml" title="Świadek Dziejów - artykuły" href="${BASE_URL}${ARTICLES_PATH}/feed.xml">
  <link rel="icon" href="/favicon.ico" sizes="any">
  <link rel="stylesheet" href="/assets/fonts.css?v=75203cbb7a14">
  <link rel="stylesheet" href="/assets/articles.css?v=8f8a248c7815">
  <script async src="https://app.mumro.io/api/website-analytics/script.js?p=wa_DRu7oiXMoXiW117JsnANN4fb"></script>
  ${extraHead}
</head>
<body class="${escapeAttr(bodyClass)}">
  <a class="skip-link" href="#top">Przejdź do treści</a>
  <div class="reading-progress" aria-hidden="true"><span></span></div>
  <header class="site-header">
    <div class="wrap site-header-inner">
      ${SITE_LOGO}
      <nav class="site-links" aria-label="Nawigacja">
        <a href="${ARTICLES_PATH}">Artykuły</a>
        <a href="/historia-polski/">Historia Polski</a>
        <a href="https://atlas.swiadek-dziejow.pl" target="_blank" rel="noopener noreferrer">Atlas</a>
        <a class="site-link-cta" href="/o-projekcie">O projekcie</a>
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
      <nav class="footer-links" aria-label="Stopka">
        <a href="${ARTICLES_PATH}">Wszystkie artykuły</a>
        <a href="https://www.youtube.com/@swiadek_dziejow" target="_blank" rel="noopener noreferrer">YouTube</a>
        <a href="${ARTICLES_PATH}/feed.xml">Kanał RSS</a>
        <a href="/o-projekcie">O projekcie i autorze</a>
        <a href="/warsztat-historyczny">Warsztat czytania źródeł</a>
        <a href="/">Strona główna</a>
      </nav>
    </div>
    <div class="wrap footer-meta">© ${new Date().getFullYear()} Świadek Dziejów · Artykuły historyczne</div>
  </footer>
  <script>${PAGE_SCRIPT}</script>
</body>
</html>`;
}

function renderIndex(articles) {
  const publicItems = publicArticles(articles);
  const [featured, ...rest] = publicItems;

  const featuredBlock = featured
    ? `<a class="featured-card" href="${ARTICLES_PATH}/${encodeURIComponent(featured.slug)}">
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
        .map(
          (article) => `<a class="card" href="${ARTICLES_PATH}/${encodeURIComponent(article.slug)}">
  <div class="card-meta">
    <span class="date">${escapeHtml(formatDate(articleDate(article)))}</span>
    <span class="dot" aria-hidden="true"></span>
    <span>${escapeHtml(readingLabel(article))}</span>
  </div>
  <h3>${escapeHtml(article.title)}</h3>
  <p>${escapeHtml(article.excerpt || "Przeczytaj artykuł historyczny opublikowany przez Świadka Dziejów.")}</p>
  <span class="card-go" aria-hidden="true">→</span>
</a>`,
        )
        .join("\n")
    : "";

  const listBlock = !publicItems.length
    ? `<div class="empty wrap">Nie ma jeszcze opublikowanych artykułów. Zajrzyj wkrótce.</div>`
    : `${featuredBlock ? `<section class="wrap featured-wrap">${featuredBlock}</section>` : ""}
${rest.length ? `<section class="wrap grid-section"><p class="kicker grid-kicker">Wszystkie teksty</p><div class="grid">\n${cards}\n</div></section>` : ""}`;

  return pageShell({
    title: "Artykuły historyczne",
    description: "Dłuższe artykuły historyczne Świadka Dziejów - eseje o ludziach, decyzjach i epokach.",
    canonicalUrl: `${BASE_URL}${ARTICLES_PATH}`,
    ogType: "website",
    bodyClass: "page-index",
    body: `<header class="wrap hero">
  <h1>Artykuły historyczne</h1>
  <p class="lead">Eseje o historii Polski i świata. Przeczytaj o początkach państwa Piastów, potopie szwedzkim, polskich kryptologach i odzyskaniu niepodległości.</p>
</header>
${listBlock}`,
  });
}

function renderArticle(article, articles) {
  const media = articleMedia(article);
  const { html: contentHtml, toc } = processContent(embedYouTube(sanitizeHtml(media.html)));
  const description = article.excerpt || stripTags(media.html).slice(0, 180);
  const image = media.image || firstImageSrc(media.html);
  const published = isoDate(articleDate(article));
  const modified = [published, isoDate(article.updated_at)].sort().at(-1);
  const breadcrumbs = articleBreadcrumbs(article);
  const tocBlock = renderToc(toc);
  const tags = renderTags(article);
  const related = renderRelated(article, articles);
  const shareUrl = encodeURIComponent(articleUrl(article));
  const shareText = encodeURIComponent(article.title);

  return pageShell({
    title: article.title,
    description,
    canonicalUrl: articleUrl(article),
    bodyClass: "page-article",
    ogImage: image,
    extraHead: `${articleJsonLd(article, description, image, published, modified)}
  ${breadcrumbs.schema}
  ${published ? `<meta property="article:published_time" content="${published}">` : ""}
  ${modified ? `<meta property="article:modified_time" content="${modified}">` : ""}`,
    body: `<article class="article">
  <header class="wrap article-head">
    ${breadcrumbs.html}
    <p class="kicker">Artykuł historyczny</p>
    <h1>${escapeHtml(article.title)}</h1>
    ${article.excerpt ? `<p class="article-standfirst">${escapeHtml(article.excerpt)}</p>` : ""}
    <div class="article-meta">
      ${published ? `<time datetime="${published}">${escapeHtml(formatDate(published))}</time>` : ""}
      <span class="dot" aria-hidden="true"></span>
      <span>${escapeHtml(readingLabel(article))}</span>
    </div>
    ${tags}
    <p class="editorial-note">Świadek Dziejów · <a href="/o-projekcie#autor">Poznaj autora projektu</a> · <a href="/o-projekcie#kontakt">Zgłoś uwagę do tekstu</a></p>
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
      const pubDate = new Date(articleDate(article) || article.updated_at).toUTCString();
      return `  <item>
    <title>${escapeHtml(article.title)}</title>
    <link>${escapeHtml(url)}</link>
    <guid isPermaLink="true">${escapeHtml(url)}</guid>
    <pubDate>${escapeHtml(pubDate)}</pubDate>
    <description>${escapeHtml(article.excerpt || stripTags(article.content_html).slice(0, 280))}</description>
  </item>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
  <title>Świadek Dziejów - artykuły historyczne</title>
  <link>${BASE_URL}${ARTICLES_PATH}</link>
  <description>Dłuższe artykuły historyczne Świadka Dziejów.</description>
  <language>pl-PL</language>
${items}
</channel>
</rss>`;
}

function sitemapXml(articles) {
  const urls = [
    { loc: `${BASE_URL}${ARTICLES_PATH}` },
    ...publicArticles(articles).map((article) => ({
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
    sendHtml(res, 200, renderIndex(articles));
    return;
  }

  if (pathname === `${ARTICLES_PATH}/feed.json`) {
    if (redirectCanonical(res, url, pathname)) return;
    res.setHeader("Cache-Control", "no-store");
    sendJson(res, 200, feedPayload(articles));
    return;
  }

  if (pathname === `${ARTICLES_PATH}/feed.xml`) {
    if (redirectCanonical(res, url, pathname)) return;
    res.setHeader("Cache-Control", "public, max-age=600");
    sendXml(res, 200, feedXml(articles));
    return;
  }

  if (pathname === `${ARTICLES_PATH}/sitemap.xml`) {
    if (redirectCanonical(res, url, pathname)) return;
    res.setHeader("Cache-Control", "public, max-age=600");
    sendXml(res, 200, sitemapXml(articles));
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
    const article = publicArticles(articles).find((item) => item.slug === slug);
    if (!article) {
      sendHtml(res, 404, notFoundPage());
      return;
    }
    if (redirectCanonical(res, url, `${ARTICLES_PATH}/${encodeURIComponent(article.slug)}`)) return;
    sendHtml(res, 200, renderArticle(article, articles));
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

    if (pathname === ARTICLES_PATH || pathname.startsWith(`${ARTICLES_PATH}/`)) {
      await handlePublic(req, res, url, pathname);
      return;
    }

    sendJson(res, 404, { error: "not_found" });
  } catch (error) {
    sendJson(res, 500, { error: "internal_error", message: "Internal error." });
  }
}

/* ----------------------------------------------------------------------------
 * Inline styles & progressive-enhancement script
 * ------------------------------------------------------------------------- */

const PAGE_SCRIPT = `
(function () {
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
      iframe.title = "Film YouTube";
      iframe.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture; web-share");
      iframe.setAttribute("allowfullscreen", "");
      iframe.setAttribute("loading", "lazy");
      var figure = button.closest(".yt-embed") || button;
      button.replaceWith(iframe);
      iframe.focus();
      void figure;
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
    }, { rootMargin: "-20% 0px -70% 0px" });
    document.querySelectorAll(".content-heading").forEach(function (heading) {
      observer.observe(heading);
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
