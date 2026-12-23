import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";
import { sanitizeHtml } from "./sanitize-html.js";
import {
  createCmsServer,
  embedYouTube,
  extractArticleCitations,
  foldPolish,
  htmlToMarkdown,
  isPrivateOrLocalUrl,
} from "./server.js";

function extractJsonLdNodes(html) {
  const scripts = [...html.matchAll(/<script type="application\/ld\+json">([^<]+)<\/script>/g)].map((m) =>
    JSON.parse(m[1]),
  );
  const nodes = [];
  for (const doc of scripts) {
    if (Array.isArray(doc["@graph"])) {
      nodes.push(...doc["@graph"]);
    } else {
      nodes.push(doc);
    }
  }
  return { scripts, nodes };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_PATH = path.join(__dirname, "server.js");
const BACKUP_SCRIPT = path.resolve(__dirname, "..", "scripts", "backup-articles.mjs");

async function startTestCms(t, initialArticles = [], extraEnv = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "sd-cms-test-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dataDir, "articles.json"), `${JSON.stringify(initialArticles, null, 2)}\n`);

  const child = spawn(process.execPath, [SERVER_PATH], {
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: "0",
      ARTICLES_DATA_DIR: dataDir,
      MUMRO_CMS_SECRET: "test-only-secret",
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  t.after(async () => {
    if (child.exitCode === null) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
  });

  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("CMS startup timed out")), 7000);
    child.once("error", reject);
    child.once("exit", () => {
      clearTimeout(timer);
      reject(new Error("CMS exited before startup"));
    });
    child.stdout.on("data", (data) => {
      const match = String(data).match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    });
  });

  return { base, dataDir };
}

test("public copy, imports, structured data, search/tags and CSP hash work end-to-end", { timeout: 15000 }, async (t) => {
  const { base, dataDir } = await startTestCms(t, [
    {
      external_id: "existing",
      source_key: "test:existing",
      slug: "existing",
      title: "Historia \u2014 pamięć",
      excerpt: "Opis &mdash; kontekst",
      content_html:
        "<h2 class=\"lead-h\">Rozdział 1</h2><p>Fakt &#8212; interpretacja</p><h2>Rozdział 2</h2><h3>Podrozdział</h3><p>Zobacz film: <a href='https://www.youtube.com/watch?v=7BHBd5FdgeM'>Film</a></p>",
      status: "published",
      published_at: "2026-01-01T12:00:00Z",
      updated_at: "2026-01-01T12:00:00Z",
      metadata: {
        topic: "Polska, XX wiek",
        seo_title: "Historia i pamięć - opracowanie",
        meta_description: "Dedykowany opis meta niezależny od leadu artykułu.",
        faq_schema: true,
        faq: [
          { question: "Kiedy wydano dokument?", answer: "W styczniu 2026 roku." },
        ],
      },
    },
  ]);

  const response = await fetch(`${base}/artykuly-historyczne/existing`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "SAMEORIGIN");

  const html = await response.text();
  assert.match(html, /<h1>Historia – pamięć<\/h1>/);
  assert.match(html, /<title>Historia i pamięć – opracowanie · Świadek Dziejów<\/title>/);
  assert.match(html, /<meta name="description" content="Dedykowany opis meta niezależny od leadu artykułu\.">/);
  assert.match(html, /<meta name="robots" content="index, follow, max-image-preview:large">/);
  // YouTube-only article cover fallback emits 1280x720 OG image dimensions
  assert.match(html, /<meta property="og:image" content="https:\/\/i\.ytimg\.com\/vi\/7BHBd5FdgeM\/maxresdefault\.jpg">/);
  assert.match(html, /<meta property="og:image:width" content="1280">/);
  assert.match(html, /<meta property="og:image:height" content="720">/);
  assert.match(html, /<p class="article-standfirst">Opis – kontekst<\/p>/);
  assert.match(html, /Fakt – interpretacja/);
  assert.match(html, /href="\/assets\/articles\.css\?v=20261223"/);
  assert.match(html, /src="\/assets\/sd-analytics\.js\?v=20261222"/);
  assert.match(html, /<link rel="alternate" type="text\/markdown" title="Świadek Dziejów – llms\.txt" href="https:\/\/swiadek-dziejow\.pl\/llms\.txt">/);
  assert.match(html, /<meta name="author" content="Grzegorz Stuczyński">/);
  assert.match(html, /<meta property="article:author" content="https:\/\/swiadek-dziejow\.pl\/o-projekcie#autor">/);
  assert.match(html, /<meta property="article:section" content="Polska">/);
  assert.match(html, /<meta property="article:tag" content="Polska">/);
  assert.match(html, /<a href="\/o-projekcie#prywatnosc">Prywatność i analityka<\/a>/);
  assert.doesNotMatch(html, /Prywatność i statystyki/);
  assert.doesNotMatch(html, /class="brand"[^>]*aria-label=/);
  assert.doesNotMatch(html, /\u2014|&mdash;|&#8212;/);
  assert.match(html, /data-yt="7BHBd5FdgeM"/);
  assert.match(html, /width="1280" height="720"/);
  // No trailing colon on video figcaption and no duplicate class attribute on h2
  assert.match(html, /<figcaption>Zobacz film<\/figcaption>/);
  assert.match(html, /<h2 class="lead-h content-heading" id="rozdzial-1">/);

  const cspHeader = response.headers.get("content-security-policy") || "";
  assert.match(cspHeader, /connect-src 'self' https:\/\/app\.mumro\.io/);
  assert.match(cspHeader, /frame-src https:\/\/www\.youtube\.com https:\/\/www\.youtube-nocookie\.com(?:;|$)/);

  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
  const hash = createHash("sha256").update(script).digest("base64");
  const scriptPolicy = cspHeader
    .split(";")
    .find((part) => part.trim().startsWith("script-src "));
  assert.ok(scriptPolicy.includes(`'sha256-${hash}'`));
  assert.ok(!scriptPolicy.includes("'unsafe-inline'"));

  const { scripts, nodes } = extractJsonLdNodes(html);
  assert.equal(scripts.length, 1, "Article page must emit a single consolidated JSON-LD @graph script");
  assert.equal(scripts[0]["@context"], "https://schema.org");
  const types = nodes.map((item) => item["@type"]);
  assert.deepEqual(types, ["Organization", "Article", "BreadcrumbList", "VideoObject", "FAQPage"]);
  const [orgSchema, articleSchema, breadcrumbs, videoSchema, faqSchema] = nodes;
  assert.equal(orgSchema["@id"], "https://swiadek-dziejow.pl/#organization");
  assert.equal(orgSchema.publishingPrinciples, "https://swiadek-dziejow.pl/o-projekcie#zrodla");
  assert.equal(articleSchema.datePublished, "2026-01-01T12:00:00.000Z");
  assert.equal(articleSchema.author["@type"], "Person");
  assert.equal(articleSchema.author["@id"], "https://swiadek-dziejow.pl/o-projekcie#autor");
  assert.equal(articleSchema.publisher["@id"], "https://swiadek-dziejow.pl/#organization");
  assert.equal(articleSchema.isAccessibleForFree, true);
  assert.ok(articleSchema.wordCount > 0);
  assert.equal(breadcrumbs.itemListElement.at(-1).item, articleSchema.mainEntityOfPage["@id"]);
  assert.equal(videoSchema.embedUrl, "https://www.youtube-nocookie.com/embed/7BHBd5FdgeM");
  assert.equal(videoSchema.publisher["@id"], "https://swiadek-dziejow.pl/#organization");
  assert.equal(faqSchema.mainEntity[0].name, "Kiedy wydano dokument?");

  for (const [alias, canonical] of [
    ["/artykuly-historyczne/?utm_source=test", "/artykuly-historyczne?utm_source=test"],
    ["/artykuly-historyczne/existing/", "/artykuly-historyczne/existing"],
    ["/artykuly-historyczne/%65xisting", "/artykuly-historyczne/existing"],
  ]) {
    const redirect = await fetch(base + alias, { redirect: "manual" });
    assert.equal(redirect.status, 301);
    assert.equal(redirect.headers.get("location"), canonical);
    assert.equal(redirect.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
    assert.equal(redirect.headers.get("x-content-type-options"), "nosniff");
    assert.equal(redirect.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.ok(redirect.headers.get("content-security-policy"));
  }

  // Index CollectionPage JSON-LD, default 1200x630 OG card and tag/query filter
  const indexHtml = await (await fetch(`${base}/artykuly-historyczne`)).text();
  assert.match(indexHtml, /"@type":"CollectionPage"/);
  assert.match(indexHtml, /<meta property="og:image:width" content="1200">/);
  assert.match(indexHtml, /<meta property="og:image:height" content="630">/);
  assert.match(indexHtml, /<meta name="robots" content="index, follow, max-image-preview:large">/);
  const filteredHtml = await (await fetch(`${base}/artykuly-historyczne?tag=Polska&q=pamięć`)).text();
  assert.match(filteredHtml, /<meta name="robots" content="noindex, follow">/);
  assert.match(filteredHtml, /<h2 class="kicker grid-kicker">Wyniki wyszukiwania<\/h2>/);
  assert.match(filteredHtml, /Znaleziono wpisów: 1/);

  const sitemap1 = await (await fetch(`${base}/artykuly-historyczne/sitemap.xml`)).text();
  const sitemap2 = await (await fetch(`${base}/artykuly-historyczne/sitemap.xml`)).text();
  assert.equal(sitemap1, sitemap2, "Sitemap must be deterministic across fetches");
  assert.match(sitemap1, /<loc>https:\/\/swiadek-dziejow\.pl\/artykuly-historyczne<\/loc>\s*<lastmod>2026-01-01T12:00:00\.000Z<\/lastmod>/);
  assert.match(sitemap1, /<loc>https:\/\/swiadek-dziejow\.pl\/artykuly-historyczne\/existing<\/loc>\s*<lastmod>2026-01-01T12:00:00\.000Z<\/lastmod>/);

  const feed = await (await fetch(`${base}/artykuly-historyczne/feed.json`)).json();
  assert.equal(feed.items[0].title, "Historia – pamięć");
  assert.equal(feed.items[0].excerpt, "Opis – kontekst");
  const xml = await (await fetch(`${base}/artykuly-historyczne/feed.xml`)).text();
  assert.match(xml, /Historia – pamięć/);

  const result = await fetch(`${base}/api/mumro/articles`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
    body: JSON.stringify({
      site: { id: "test" },
      article: {
        id: "new",
        title: "Nowy \u2014 tekst 1904-1905",
        slug: "nowy-tekst",
        status: "draft",
        excerpt: "Opis &#x2014; dalej",
        content_html: '<p>Treść &mdash; w cieniu i z <a href="https://swiadek-dziejow.pl/1904-1905">lat 1904-1905</a>.</p>',
      },
    }),
  });
  assert.equal(result.status, 200);
  const saved = JSON.parse(await fs.readFile(path.join(dataDir, "articles.json"), "utf8"));
  const imported = saved.find((item) => item.slug === "nowy-tekst");
  assert.equal(imported.title, "Nowy – tekst 1904–1905");
  assert.equal(imported.excerpt, "Opis – dalej");
  assert.equal(
    imported.content_html,
    '<p>Treść – w\u00A0cieniu i\u00A0z\u00A0<a href="https://swiadek-dziejow.pl/1904-1905">lat 1904–1905</a>.</p>',
  );
  assert.equal(imported.status, "draft");

  const draft = await fetch(`${base}/artykuly-historyczne/nowy-tekst/`, { redirect: "manual" });
  assert.equal(draft.status, 404);
  assert.equal(draft.headers.get("x-robots-tag"), "noindex");
  assert.equal(draft.headers.get("cache-control"), "no-store");
  const errorPage = await draft.text();
  assert.match(errorPage, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(errorPage, /rel="canonical"/);
  assert.doesNotMatch(errorPage, /website-analytics\/script\.js|sd-analytics\.js/);
  assert.doesNotMatch(await (await fetch(`${base}/artykuly-historyczne/sitemap.xml`)).text(), /nowy-tekst/);
});

test("allowlist HTML sanitizer and metadata escaping block XSS, entity schemes, SVG, fixed overlays and rogue iframes", { timeout: 15000 }, async (t) => {
  // Direct unit assertions on tokenizer
  const dirty = [
    '<sc<script>evil()</script>ript>alert(1)</script>',
    '<svg/onload="alert(2)"><circle cx="1"/></svg>',
    '<img/src="https://swiadek-dziejow.pl/assets/enigma.webp"/onerror=alert(3)>',
    '<a href="&#106;avascript:alert(4)">Klik 1</a>',
    '<a href="java&#x09;script:alert(5)" target="_blank">Klik 2</a>',
    '<div style="position:fixed;inset:0;z-index:99999;max-width:600px;margin:1rem 0">Nakładka</div>',
    '<form action="https://evil.example/steal"><input name="pw"></form>',
    '<link rel="stylesheet" href="https://evil.example/x.css">',
    '<iframe src="https://evil.example/embed/DEkShMN4F-A"></iframe>',
    '<iframe src="https://www.youtube-nocookie.com/embed/DEkShMN4F-A?autoplay=1" srcdoc="<script>alert(6)</script>"></iframe>',
    '<iframe src="https://www.youtube.com/embed/DEkShMN4F-A?start=45"></iframe>',
    '<table><thead><tr><th scope="col" colspan="2">Rok</th></tr></thead><tbody><tr><td>966</td><td>Chrzest</td></tr></tbody></table>',
  ].join("\n");

  const clean = sanitizeHtml(dirty);
  assert.doesNotMatch(clean, /<script/i);
  assert.doesNotMatch(clean, /<svg/i);
  assert.doesNotMatch(clean, /onerror/i);
  assert.doesNotMatch(clean, /onload/i);
  assert.doesNotMatch(clean, /javascript:/i);
  assert.doesNotMatch(clean, /position\s*:\s*fixed/i);
  assert.doesNotMatch(clean, /z-index/i);
  assert.doesNotMatch(clean, /<form/i);
  assert.doesNotMatch(clean, /<link/i);
  assert.doesNotMatch(clean, /evil\.example/i);
  assert.doesNotMatch(clean, /srcdoc/i);
  assert.match(clean, /style="max-width:600px;margin:1rem 0"/);
  assert.match(clean, /rel="noopener noreferrer"/);
  assert.match(clean, /https:\/\/www\.youtube-nocookie\.com\/embed\/DEkShMN4F-A\?start=45&amp;rel=0/);
  assert.match(clean, /<table><thead><tr><th scope="col" colspan="2">Rok<\/th><\/tr><\/thead>/);

  // End-to-end check with malicious metadata payloads in reading_time, topic, seo_title, meta_description, author_name
  const { base } = await startTestCms(t, [
    {
      external_id: "xss-meta",
      source_key: "test:xss",
      slug: "xss-meta",
      title: 'Tytuł <img src=x onerror=alert(1)>',
      excerpt: 'Zajawka "><script>alert(2)</script>',
      content_html: `<p>Bezpieczny akapit z <a href="https://swiadek-dziejow.pl/o-projekcie">pierwszym linkiem</a> i <a href="https://youtu.be/7BHBd5FdgeM">drugim linkiem w tym samym akapicie</a>.</p>${dirty}`,
      status: "published",
      published_at: "2026-02-01T10:00:00Z",
      metadata: {
        reading_time: '<script>alert("rt")</script>5 min',
        topic: '"><img src=x onerror=alert("tag")>, Polska',
        seo_title: '</title><script>alert("seo")</script>',
        meta_description: '"><script>alert("desc")</script>',
        author_name: '<b>Autor</b><script>alert("au")</script>',
      },
    },
  ]);

  for (const route of ["/artykuly-historyczne", "/artykuly-historyczne/xss-meta", "/artykuly-historyczne/feed.xml"]) {
    const body = await (await fetch(`${base}${route}`)).text();
    assert.doesNotMatch(body, /<script>alert\(/i, `Unescaped script tag leaked on ${route}`);
    assert.doesNotMatch(body, /<img\b[^>]*onerror=/i, `Unescaped event handler leaked on ${route}`);
    assert.match(body, /&lt;img src=x onerror=alert\(1\)&gt;/, `Expected escaped title on ${route}`);
  }

  const articleBody = await (await fetch(`${base}/artykuly-historyczne/xss-meta`)).text();
  // Paragraph with two links must stay a valid <p> without injecting a block <figure> inside it (with Polish \u00A0 preposition binding)
  assert.match(
    articleBody,
    /<p>Bezpieczny akapit z\u00A0<a href="https:\/\/swiadek-dziejow\.pl\/o-projekcie">pierwszym linkiem<\/a> i\u00A0<a href="https:\/\/youtu\.be\/7BHBd5FdgeM">drugim linkiem w\u00A0tym samym akapicie<\/a>\.<\/p>/,
  );
});

test("concurrency stress: 65 parallel distinct POSTs + 20 parallel updates to same article lose zero writes and leave zero .tmp files", { timeout: 25000 }, async (t) => {
  const { base, dataDir } = await startTestCms(t, []);

  // 1) 65 simultaneous distinct article imports
  const totalDistinct = 65;
  const responses = await Promise.all(
    Array.from({ length: totalDistinct }, (_, idx) =>
      fetch(`${base}/api/mumro/articles`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
        body: JSON.stringify({
          site: { id: "stress" },
          article: {
            id: `item-${idx}`,
            title: `Artykuł równoległy nr ${idx}`,
            status: "publish",
            excerpt: `Opis artykułu ${idx}`,
            content_html: `<h2>Sekcja ${idx}</h2><p>Treść testu obciążeniowego ${idx}.</p>`,
          },
        }),
      }),
    ),
  );

  for (const res of responses) {
    assert.equal(res.status, 200);
  }

  const storedAfterDistinct = JSON.parse(await fs.readFile(path.join(dataDir, "articles.json"), "utf8"));
  assert.equal(storedAfterDistinct.length, totalDistinct, "Every parallel POST must persist without lost updates");
  const uniqueIds = new Set(storedAfterDistinct.map((a) => a.external_id));
  assert.equal(uniqueIds.size, totalDistinct, "No duplicate records allowed");

  // 2) 20 simultaneous updates to the exact same article ID
  const updateResponses = await Promise.all(
    Array.from({ length: 20 }, (_, rev) =>
      fetch(`${base}/api/mumro/articles`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
        body: JSON.stringify({
          site: { id: "stress" },
          article: {
            id: "item-0",
            title: `Artykuł równoległy nr 0 (rewizja ${rev})`,
            status: "publish",
            excerpt: `Zaktualizowany opis ${rev}`,
            content_html: `<p>Wersja ${rev}</p>`,
          },
        }),
      }),
    ),
  );

  for (const res of updateResponses) {
    assert.equal(res.status, 200);
  }

  const storedFinal = JSON.parse(await fs.readFile(path.join(dataDir, "articles.json"), "utf8"));
  assert.equal(storedFinal.length, totalDistinct, "Concurrent updates to same ID must not create duplicates");

  const dirEntries = await fs.readdir(dataDir);
  const leftoverTmp = dirEntries.filter((name) => name.endsWith(".tmp") || name.endsWith(".lock"));
  assert.deepEqual(leftoverTmp, [], "No leftover .tmp or .lock files allowed");
});

test("permalink freezing, 301 previous_slugs redirects, idempotent updated_at and strict 422 validation", { timeout: 15000 }, async (t) => {
  const { base, dataDir } = await startTestCms(t, []);

  // 1) Initial publish
  const createRes = await fetch(`${base}/api/mumro/articles`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
    body: JSON.stringify({
      site: { id: "s1" },
      article: {
        id: "a1",
        title: "Bitwa pod Cuszimą 1905",
        slug: "bitwa-pod-cuszima-1905",
        status: "publish",
        excerpt: "Historia rejsu II Eskadry Pacyfiku.",
        content_html: "<h2>Wyprawa</h2><p>Treść historyczna.</p>",
        metadata: { topic: "Cuszima, Marynarka" },
      },
    }),
  });
  assert.equal(createRes.status, 200);

  const afterCreate = JSON.parse(await fs.readFile(path.join(dataDir, "articles.json"), "utf8"))[0];
  const initialUpdatedAt = afterCreate.updated_at;

  // Wait 25ms and re-POST identical content -> updated_at and sitemap <lastmod> MUST NOT change
  await new Promise((r) => setTimeout(r, 25));
  const idempotentRes = await fetch(`${base}/api/mumro/articles`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
    body: JSON.stringify({
      site: { id: "s1" },
      article: {
        id: "a1",
        title: "Bitwa pod Cuszimą 1905",
        slug: "bitwa-pod-cuszima-1905",
        status: "publish",
        excerpt: "Historia rejsu II Eskadry Pacyfiku.",
        content_html: "<h2>Wyprawa</h2><p>Treść historyczna.</p>",
        metadata: { topic: "Cuszima, Marynarka" },
      },
    }),
  });
  assert.equal(idempotentRes.status, 200);
  const afterIdempotent = JSON.parse(await fs.readFile(path.join(dataDir, "articles.json"), "utf8"))[0];
  assert.equal(afterIdempotent.updated_at, initialUpdatedAt, "Idempotent re-import must preserve updated_at");

  // 2) Edit title WITHOUT passing slug -> published slug stays frozen!
  const titleEditRes = await fetch(`${base}/api/mumro/articles`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
    body: JSON.stringify({
      site: { id: "s1" },
      article: {
        id: "a1",
        title: "Klęska pod Cuszimą: 33 000 kilometrów",
        status: "publish",
        excerpt: "Historia rejsu II Eskadry Pacyfiku.",
        content_html: "<h2>Wyprawa</h2><p>Zaktualizowana treść.</p>",
      },
    }),
  });
  assert.equal(titleEditRes.status, 200);
  const titleEditBody = await titleEditRes.json();
  assert.equal(titleEditBody.external_url, "https://swiadek-dziejow.pl/artykuly-historyczne/bitwa-pod-cuszima-1905");

  // 3) Explicit slug rename -> old slug stored in previous_slugs and serves 301 to new slug!
  const slugRenameRes = await fetch(`${base}/api/mumro/articles`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
    body: JSON.stringify({
      site: { id: "s1" },
      article: {
        id: "a1",
        title: "Klęska pod Cuszimą: 33 000 kilometrów",
        slug: "ii-eskadra-pacyfiku-bitwa-pod-cuszima",
        status: "publish",
        excerpt: "Historia rejsu II Eskadry Pacyfiku.",
        content_html: "<h2>Wyprawa</h2><p>Zaktualizowana treść.</p>",
      },
    }),
  });
  assert.equal(slugRenameRes.status, 200);

  const oldSlugResp = await fetch(`${base}/artykuly-historyczne/bitwa-pod-cuszima-1905?ref=old`, { redirect: "manual" });
  assert.equal(oldSlugResp.status, 301);
  assert.equal(oldSlugResp.headers.get("location"), "/artykuly-historyczne/ii-eskadra-pacyfiku-bitwa-pod-cuszima?ref=old");

  const newSlugResp = await fetch(`${base}/artykuly-historyczne/ii-eskadra-pacyfiku-bitwa-pod-cuszima`);
  assert.equal(newSlugResp.status, 200);

  // 4) Strict 422 validation checks (missing article.id, presigned URLs, oversized base64, invalid metadata, cross-site external_id hijack)
  const invalidPayloads = [
    { site: { id: "s1" }, article: { title: "Brak ID", status: "publish" } },
    {
      site: { id: "s1" },
      article: {
        id: "bad-presigned",
        title: "Wygasający obraz",
        status: "publish",
        content_html: '<p><img src="https://app.mumro.io/smm/img.png?X-Amz-Expires=3600&X-Amz-Signature=abc"></p>',
      },
    },
    {
      site: { id: "s1" },
      article: {
        id: "bad-base64",
        title: "Wielki base64",
        status: "publish",
        content_html: `<p><img src="data:image/webp;base64,${"A".repeat(6000)}"></p>`,
      },
    },
    {
      site: { id: "s1" },
      article: {
        id: "bad-meta",
        title: "Błędne metadane",
        status: "publish",
        metadata: { faq: [{ question: "Tylko pytanie bez odpowiedzi" }] },
      },
    },
    {
      site: { id: "other-site" },
      article: {
        id: "other-id",
        external_id: "sd-s1:a1",
        title: "Próba nadpisania cudzego external_id",
        status: "publish",
      },
    },
  ];

  for (const bad of invalidPayloads) {
    const badRes = await fetch(`${base}/api/mumro/articles`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
      body: JSON.stringify(bad),
    });
    assert.equal(badRes.status, 422, `Expected 422 for payload ${JSON.stringify(bad.article.id)}`);
  }
});

test("legacy broken Mumro illustrations resolve to durable local WebP/JPG assets and backup script verifies restore", { timeout: 15000 }, async (t) => {
  const { base, dataDir } = await startTestCms(t, [
    {
      external_id: "sd-2:2",
      source_key: "2:2",
      slug: "zdrajcy-polski-targowica-kiejdany-radziejowski-ujscie-komunisci",
      title: "Zdrajcy Polski?",
      status: "published",
      published_at: "2026-06-21T16:24:48.280Z",
      content_html:
        '<figure><img src="https://app.mumro.io/smm-originals/4/2d7e321f-35af-4764-91d8-21a3275879a6/swiadek-dziejow-zdrady.png?X-Amz-Expires=3600" alt="Stary"></figure>',
      metadata: {},
    },
    {
      external_id: "sd-2:4",
      source_key: "2:4",
      slug: "polska-przed-chrztem-jak-powstawalo-panstwo-piastow",
      title: "Polska przed chrztem",
      status: "published",
      published_at: "2026-06-23T10:05:02.989Z",
      content_html:
        '<figure><img src="https://app.mumro.io/api/public/media/6b61ced1-c126-4e3e-b1d2-8e829118f1de" alt="Stary"></figure>',
      metadata: {},
    },
  ]);

  const zdradyHtml = await (
    await fetch(`${base}/artykuly-historyczne/zdrajcy-polski-targowica-kiejdany-radziejowski-ujscie-komunisci`)
  ).text();
  assert.match(zdradyHtml, /src="\/assets\/articles\/zdrajcy-polski-rejtan\.webp"/);
  assert.match(
    zdradyHtml,
    /og:image" content="https:\/\/swiadek-dziejow\.pl\/assets\/articles\/zdrajcy-polski-targowica-kiejdany-radziejowski-ujscie-komunisci-social\.jpg"/,
  );

  const chrzestHtml = await (
    await fetch(`${base}/artykuly-historyczne/polska-przed-chrztem-jak-powstawalo-panstwo-piastow`)
  ).text();
  assert.match(chrzestHtml, /src="\/assets\/articles\/polska-przed-chrztem-matejko\.webp"/);
  assert.match(
    chrzestHtml,
    /og:image" content="https:\/\/swiadek-dziejow\.pl\/assets\/articles\/polska-przed-chrztem-jak-powstawalo-panstwo-piastow-social\.jpg"/,
  );

  // Exercise backup + verify + restore CLI
  const backupDir = path.join(dataDir, "backups");
  const migratedFile = path.join(dataDir, "migrated", "articles.json");
  const out = JSON.parse(
    execFileSync(
      process.execPath,
      [
        BACKUP_SCRIPT,
        "--source",
        path.join(dataDir, "articles.json"),
        "--backup-dir",
        backupDir,
        "--migrate-to",
        migratedFile,
      ],
      { encoding: "utf8" },
    ),
  );
  assert.equal(out.ok, true);
  assert.equal(out.records, 2);

  const verifyOut = JSON.parse(
    execFileSync(process.execPath, [BACKUP_SCRIPT, "--verify", out.backupPath], { encoding: "utf8" }),
  );
  assert.equal(verifyOut.checksumVerified, true);

  const restoredFile = path.join(dataDir, "restored", "articles.json");
  const restoreOut = JSON.parse(
    execFileSync(process.execPath, [BACKUP_SCRIPT, "--restore", out.backupPath, "--target", restoredFile], {
      encoding: "utf8",
    }),
  );
  assert.equal(restoreOut.records, 2);
});

test("merged 12-article dataset renders all 12 essays with VideoObject Clip chapters, FAQPage, og:image:alt and accepts API round-trip", { timeout: 20000 }, async (t) => {
  const seedPath = path.join(__dirname, "fixtures", "articles.seed.json");
  const mergedArticles = JSON.parse(await fs.readFile(seedPath, "utf8"));
  assert.equal(mergedArticles.length, 12, "Seed fixture must contain all 12 enriched + new SEO articles");

  const { base } = await startTestCms(t, mergedArticles);

  const indexRes = await fetch(`${base}/artykuly-historyczne`);
  assert.equal(indexRes.status, 200);
  const indexHtml = await indexRes.text();
  assert.match(indexHtml, /ii-eskadra-pacyfiku-bitwa-pod-cuszima-1904-1905/);
  assert.match(indexHtml, /5-najbardziej-pechowych-miejsc-na-swiecie/);

  // Every single one of the 12 articles must return 200 OK with zero unescaped em-dashes
  for (const record of mergedArticles) {
    const res = await fetch(`${base}/artykuly-historyczne/${encodeURIComponent(record.slug)}`);
    assert.equal(res.status, 200, `Expected 200 OK for ${record.slug}`);
    const body = await res.text();
    assert.doesNotMatch(body, /\u2014|&mdash;|&#8212;/, `Unexpected em-dash on ${record.slug}`);
  }

  // Deep check on new SEO articles (unified @graph: Organization, Article w/ citation & wordCount, VideoObject Clip chapters, opt-in FAQPage)
  for (const [slug, ytId] of [
    ["ii-eskadra-pacyfiku-bitwa-pod-cuszima-1904-1905", "Bd5HwWzBNY0"],
    ["5-najbardziej-pechowych-miejsc-na-swiecie", "YEE7k9hQVOI"],
  ]) {
    const html = await (await fetch(`${base}/artykuly-historyczne/${slug}`)).text();
    assert.match(html, new RegExp(`data-yt="${ytId}"`));
    assert.match(html, /property="og:image:alt" content="[^"]{15,}"/);

    const { scripts, nodes } = extractJsonLdNodes(html);
    assert.equal(scripts.length, 1, `Expected single @graph JSON-LD script on ${slug}`);
    const articleSchema = nodes.find((s) => s["@type"] === "Article");
    const videoSchema = nodes.find((s) => s["@type"] === "VideoObject");
    const faqSchema = nodes.find((s) => s["@type"] === "FAQPage");
    assert.ok(articleSchema, `Missing Article on ${slug}`);
    assert.ok(articleSchema.wordCount > 100, `Expected wordCount > 100 on ${slug}`);
    assert.ok(Array.isArray(articleSchema.citation) && articleSchema.citation.length >= 6, `Expected citations on ${slug}`);
    assert.ok(videoSchema, `Missing VideoObject on ${slug}`);
    // FAQPage is strictly opt-in via metadata.faq_schema === true (seed articles keep faq for llms-full.txt without FAQPage schema)
    assert.equal(faqSchema, undefined, `FAQPage must be omitted without faq_schema: true on ${slug}`);
    assert.ok(Array.isArray(videoSchema.thumbnailUrl) && videoSchema.thumbnailUrl.length >= 2);
    assert.ok(Array.isArray(videoSchema.hasPart) && videoSchema.hasPart.length >= 4, `Expected Clip chapters on ${slug}`);
    assert.equal(videoSchema.hasPart[0]["@type"], "Clip");
    assert.equal(typeof videoSchema.hasPart[0].startOffset, "number");
    assert.equal(videoSchema.publisher["@id"], "https://swiadek-dziejow.pl/#organization");
  }

  // Verify POST /api/mumro/articles accepts an enriched payload with metadata.video.hasPart + metadata.faq + faq_schema: true
  const cuszima = mergedArticles.find((a) => a.slug === "ii-eskadra-pacyfiku-bitwa-pod-cuszima-1904-1905");
  const apiRes = await fetch(`${base}/api/mumro/articles`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
    body: JSON.stringify({
      site: { id: "2" },
      article: {
        id: "seo-bd5hwwzbny0",
        external_id: cuszima.external_id,
        slug: cuszima.slug,
        title: cuszima.title,
        excerpt: cuszima.excerpt,
        content_html: cuszima.content_html,
        status: "publish",
        published_at: cuszima.published_at,
        metadata: { ...cuszima.metadata, faq_schema: true },
      },
    }),
  });
  assert.equal(apiRes.status, 200);
  const cuszimaOptInHtml = await (
    await fetch(`${base}/artykuly-historyczne/ii-eskadra-pacyfiku-bitwa-pod-cuszima-1904-1905`)
  ).text();
  const cuszimaOptInFaq = extractJsonLdNodes(cuszimaOptInHtml).nodes.find((n) => n["@type"] === "FAQPage");
  assert.ok(cuszimaOptInFaq && cuszimaOptInFaq.mainEntity.length >= 5, "Expected FAQPage when faq_schema: true");
});

test("zero-PII analytics rollup /api/mumro/article-metrics: allowlist, Atlas CORS, bot guard, auth GET, render cache invalidation & 65 concurrent POSTs", { timeout: 25000 }, async (t) => {
  const { base, dataDir } = await startTestCms(t, [
    {
      external_id: "cache-test",
      source_key: "test:cache",
      slug: "cache-test",
      title: "Wersja pierwsza",
      content_html: "<p>Treść początkowa.</p>",
      status: "published",
      published_at: "2026-06-01T12:00:00Z",
    },
  ]);

  // 1) Verify render cache serves initial HTML and invalidates immediately upon CMS update
  const cachedHtml1 = await (await fetch(`${base}/artykuly-historyczne/cache-test`)).text();
  assert.match(cachedHtml1, /Treść początkowa\./);
  const updateRes = await fetch(`${base}/api/mumro/articles`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
    body: JSON.stringify({
      site: { id: "test" },
      article: {
        id: "cache",
        external_id: "cache-test",
        slug: "cache-test",
        title: "Wersja druga",
        content_html: "<p>Treść zaktualizowana natychmiast.</p>",
        status: "publish",
      },
    }),
  });
  assert.equal(updateRes.status, 200);
  const cachedHtml2 = await (await fetch(`${base}/artykuly-historyczne/cache-test`)).text();
  assert.match(cachedHtml2, /Treść zaktualizowana natychmiast\./);

  // 2) GET /api/mumro/article-metrics requires Bearer MUMRO_CMS_SECRET
  const unauthGet = await fetch(`${base}/api/mumro/article-metrics`);
  assert.equal(unauthGet.status, 401);
  const authGetEmpty = await fetch(`${base}/api/mumro/article-metrics`, {
    headers: { Authorization: "Bearer test-only-secret" },
  });
  assert.equal(authGetEmpty.status, 200);
  assert.equal(authGetEmpty.headers.get("cache-control"), "no-store");
  const initialRollup = await authGetEmpty.json();
  assert.equal(initialRollup.hosts["swiadek-dziejow.pl"].pageviews, 0);
  assert.equal(initialRollup.hosts["atlas.swiadek-dziejow.pl"].pageviews, 0);

  // 3) CORS strict allowlist: ONLY https://atlas.swiadek-dziejow.pl gets ACAO; foreign origins get 403
  const atlasPreflight = await fetch(`${base}/api/mumro/article-metrics`, {
    method: "OPTIONS",
    headers: { Origin: "https://atlas.swiadek-dziejow.pl" },
  });
  assert.equal(atlasPreflight.status, 204);
  assert.equal(atlasPreflight.headers.get("access-control-allow-origin"), "https://atlas.swiadek-dziejow.pl");

  const evilOriginPost = await fetch(`${base}/api/mumro/article-metrics`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
    body: JSON.stringify({ host: "swiadek-dziejow.pl", event_type: "pageview", path: "/" }),
  });
  assert.equal(evilOriginPost.status, 403);
  assert.equal(evilOriginPost.headers.get("access-control-allow-origin"), null);

  // 4) Bot User-Agent is ignored cleanly (202) without incrementing counters
  const botPost = await fetch(`${base}/api/mumro/article-metrics`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" },
    body: JSON.stringify({ host: "swiadek-dziejow.pl", event_type: "pageview", path: "/" }),
  });
  assert.equal(botPost.status, 202);
  assert.deepEqual(await botPost.json(), { ok: true, ignored: "bot" });

  // 5) Strict 422 / 413 validation against PII fields, unknown goals, email chars & oversized bodies
  for (const invalidBody of [
    { host: "swiadek-dziejow.pl", event_type: "pageview", path: "/", ip: "1.2.3.4" },
    { host: "swiadek-dziejow.pl", event_type: "pageview", path: "/user@example.com" },
    { host: "evil.example", event_type: "pageview", path: "/" },
    { host: "swiadek-dziejow.pl", event_type: "conversion", goal: "not_in_allowlist", path: "/" },
    { host: "swiadek-dziejow.pl", event_type: "pageview", goal: "article_read_complete", path: "/" },
    { host: "swiadek-dziejow.pl", event_type: "pageview", path: "/../etc/passwd" },
  ]) {
    const res = await fetch(`${base}/api/mumro/article-metrics`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 Chrome/131.0" },
      body: JSON.stringify(invalidBody),
    });
    assert.equal(res.status, 422);
  }

  const oversizedRes = await fetch(`${base}/api/mumro/article-metrics`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 Chrome/131.0" },
    body: JSON.stringify({ host: "swiadek-dziejow.pl", event_type: "pageview", path: `/${"a".repeat(5000)}` }),
  });
  assert.equal(oversizedRes.status, 413);

  // 6) 65 concurrent POSTs across swiadek-dziejow.pl and atlas.swiadek-dziejow.pl lose zero events
  const concurrentEvents = [
    ...Array.from({ length: 25 }, () => ({
      origin: "https://swiadek-dziejow.pl",
      body: {
        host: "swiadek-dziejow.pl",
        event_type: "pageview",
        path: "/artykuly-historyczne/ii-eskadra-pacyfiku-bitwa-pod-cuszima-1904-1905",
        slug: "ii-eskadra-pacyfiku-bitwa-pod-cuszima-1904-1905",
        utm_source: "youtube",
      },
    })),
    ...Array.from({ length: 15 }, () => ({
      origin: "https://swiadek-dziejow.pl",
      body: {
        host: "swiadek-dziejow.pl",
        event_type: "conversion",
        goal: "video_embed_play_intent",
        path: "/artykuly-historyczne/ii-eskadra-pacyfiku-bitwa-pod-cuszima-1904-1905",
        slug: "ii-eskadra-pacyfiku-bitwa-pod-cuszima-1904-1905",
        video_id: "Bd5HwWzBNY0",
        placement: "embed_facade",
      },
    })),
    ...Array.from({ length: 10 }, () => ({
      origin: "https://swiadek-dziejow.pl",
      body: {
        host: "swiadek-dziejow.pl",
        event_type: "conversion",
        goal: "outbound_youtube_click",
        path: "/artykuly-historyczne/5-najbardziej-pechowych-miejsc-na-swiecie",
        slug: "5-najbardziej-pechowych-miejsc-na-swiecie",
        video_id: "YEE7k9hQVOI",
        placement: "home_films",
      },
    })),
    ...Array.from({ length: 15 }, () => ({
      origin: "https://atlas.swiadek-dziejow.pl",
      body: {
        host: "atlas.swiadek-dziejow.pl",
        event_type: "conversion",
        goal: "atlas_explore_engage",
        path: "/",
        placement: "globe_pin",
      },
    })),
  ];

  const postResults = await Promise.all(
    concurrentEvents.map((ev) =>
      fetch(`${base}/api/mumro/article-metrics`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: ev.origin,
          "User-Agent": "Mozilla/5.0 Chrome/131.0",
        },
        body: JSON.stringify(ev.body),
      }),
    ),
  );
  for (const res of postResults) {
    assert.equal(res.status, 202);
  }

  const finalRollup = await (
    await fetch(`${base}/api/mumro/article-metrics`, {
      headers: { Authorization: "Bearer test-only-secret" },
    })
  ).json();

  const mainHost = finalRollup.hosts["swiadek-dziejow.pl"];
  const atlasHost = finalRollup.hosts["atlas.swiadek-dziejow.pl"];
  assert.equal(mainHost.pageviews, 25);
  assert.equal(mainHost.conversions, 25);
  assert.equal(mainHost.goals.video_embed_play_intent, 15);
  assert.equal(mainHost.goals.outbound_youtube_click, 10);
  assert.equal(mainHost.by_utm_source.youtube, 25);
  assert.equal(mainHost.by_video.Bd5HwWzBNY0.video_embed_play_intent, 15);
  assert.equal(mainHost.by_video.YEE7k9hQVOI.outbound_youtube_click, 10);
  assert.equal(
    mainHost.by_article["ii-eskadra-pacyfiku-bitwa-pod-cuszima-1904-1905"].videos.Bd5HwWzBNY0.video_embed_play_intent,
    15,
  );
  assert.equal(atlasHost.pageviews, 0);
  assert.equal(atlasHost.conversions, 15);
  assert.equal(atlasHost.goals.atlas_explore_engage, 15);

  const dirEntries = await fs.readdir(dataDir);
  assert.deepEqual(
    dirEntries.filter((name) => name.endsWith(".tmp") || name.endsWith(".lock")),
    [],
    "No leftover .tmp or .lock files allowed after concurrent metrics writes",
  );
});

async function startInProcessCms(t, initialArticles = [], options = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "sd-cms-inproc-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dataDir, "articles.json"), `${JSON.stringify(initialArticles, null, 2)}\n`);

  const cms = createCmsServer({
    dataDir,
    cmsSecret: "test-only-secret",
    baseUrl: "https://swiadek-dziejow.pl",
    metricsFlushMs: 1200,
    ...options,
  });
  await cms.ensureDataFile();
  await new Promise((resolve) => cms.server.listen(0, "127.0.0.1", resolve));
  t.after(() => cms.close());

  const { port } = cms.server.address();
  return { cms, base: `http://127.0.0.1:${port}`, port, dataDir };
}

test("P0 security: prototype pollution keys in /api/mumro/article-metrics return 422 and never mutate Object.prototype", { timeout: 15000 }, async (t) => {
  const { base } = await startInProcessCms(t, []);

  const attackPayloads = [
    '{"host":"swiadek-dziejow.pl","event_type":"conversion","goal":"video_embed_play_intent","path":"/","video_id":"__proto__"}',
    '{"host":"swiadek-dziejow.pl","event_type":"conversion","goal":"video_embed_play_intent","path":"/","slug":"constructor","video_id":"Bd5HwWzBNY0"}',
    '{"host":"swiadek-dziejow.pl","event_type":"pageview","path":"/","slug":"constructor"}',
    '{"host":"swiadek-dziejow.pl","event_type":"pageview","path":"/","utm_source":"toString"}',
    '{"host":"swiadek-dziejow.pl","event_type":"pageview","path":"/","utm_medium":"valueOf"}',
    '{"host":"swiadek-dziejow.pl","event_type":"pageview","path":"/","utm_campaign":"hasOwnProperty"}',
    '{"host":"swiadek-dziejow.pl","event_type":"conversion","goal":"eco_cross_nav","path":"/","placement":"prototype"}',
    '{"host":"swiadek-dziejow.pl","event_type":"pageview","path":"/","__proto__":{"polluted":"yes"}}',
    '{"host":"swiadek-dziejow.pl","event_type":"conversion","goal":"video_embed_play_intent","path":"/","video_id":"__PROTO__"}',
  ];

  for (const rawJson of attackPayloads) {
    const res = await fetch(`${base}/api/mumro/article-metrics`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 Chrome/131.0" },
      body: rawJson,
    });
    assert.equal(res.status, 422, `Expected 422 for payload ${rawJson}`);
  }

  assert.equal(Object.prototype.video_embed_play_intent, undefined, "Object.prototype must never be polluted");
  assert.equal(Object.prototype.polluted, undefined, "Object.prototype must never be polluted");
  assert.equal(Object.pageviews, undefined, "Object constructor must never be mutated");
  assert.equal(Object.conversions, undefined, "Object constructor must never be mutated");

  // Legitimate metrics must still record clean integer counts
  const okRes = await fetch(`${base}/api/mumro/article-metrics`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 Chrome/131.0" },
    body: JSON.stringify({
      host: "swiadek-dziejow.pl",
      event_type: "conversion",
      goal: "video_embed_play_intent",
      path: "/artykuly-historyczne/test",
      slug: "test",
      video_id: "Bd5HwWzBNY0",
    }),
  });
  assert.equal(okRes.status, 202);
  const rollup = await (
    await fetch(`${base}/api/mumro/article-metrics`, {
      headers: { Authorization: "Bearer test-only-secret" },
    })
  ).json();
  assert.equal(rollup.hosts["swiadek-dziejow.pl"].goals.video_embed_play_intent, 1);
  assert.equal(rollup.hosts["swiadek-dziejow.pl"].by_video.Bd5HwWzBNY0.video_embed_play_intent, 1);
});

test("P1 security: SigV4 &amp; presigned URLs, entity/MIME base64, SSRF featured_image, DOM clobbering & sanitizer O(n) latency", { timeout: 15000 }, async (t) => {
  // 1) DOM clobbering blocklist + fast O(n) handling of pathological '<' input
  const clobberHtml = [
    '<a id="__SWIADEK_METRICS_URL__" href="/api/evil">A</a>',
    '<div id="SwiadekAnalytics">B</div>',
    '<div id="siteLinks">C</div>',
    '<div id="articleSearch">D</div>',
    '<div id="filterStatus">E</div>',
    '<div id="sdTrack">F</div>',
    '<div id="navToggle">G</div>',
    '<div id="main-content">H</div>',
    '<div id="__customGlobal">I</div>',
    '<h2 id="sekcja-1">Legalny nagłówek</h2>',
  ].join("");
  const cleanedClobber = sanitizeHtml(clobberHtml);
  for (const blocked of [
    "__SWIADEK_METRICS_URL__",
    "SwiadekAnalytics",
    "siteLinks",
    "articleSearch",
    "filterStatus",
    "sdTrack",
    "navToggle",
    "main-content",
    "__customGlobal",
  ]) {
    assert.doesNotMatch(cleanedClobber, new RegExp(`id="${blocked}"`, "i"), `Blocked id ${blocked} must be stripped`);
  }
  assert.match(cleanedClobber, /<h2 id="sekcja-1">Legalny nagłówek<\/h2>/);

  const t0 = performance.now();
  const pathologicalOut = sanitizeHtml("<".repeat(60000));
  const elapsedMs = performance.now() - t0;
  assert.equal(pathologicalOut.length, 60000 * 4);
  assert.ok(elapsedMs < 500, `Expected linear sanitizeHtml on 60k '<' (<500ms), got ${elapsedMs.toFixed(1)}ms`);

  // 2) SigV4 &amp; presigned URL bypasses, entity-encoded/MIME-param base64 & SSRF URLs in POST /api/mumro/articles
  const { base } = await startInProcessCms(t, []);

  const blockedArticles = [
    {
      id: "sigv4-html-amp",
      title: "SigV4 HTML amp",
      status: "publish",
      content_html:
        '<figure><img src="https://app.mumro.io/smm-originals/4/x.png?X-Amz-Algorithm=AWS4-HMAC-SHA256&amp;X-Amz-Credential=abc&amp;X-Amz-Expires=3600&amp;X-Amz-Signature=def"></figure>',
    },
    {
      id: "sigv4-only-alg",
      title: "SigV4 only algorithm",
      status: "publish",
      content_html: '<p><img src="https://app.mumro.io/img.png?X-Amz-Algorithm=AWS4-HMAC-SHA256"></p>',
    },
    {
      id: "sigv4-featured",
      title: "SigV4 featured",
      status: "publish",
      featured_image: {
        url: "https://app.mumro.io/img.png?X-Amz-Algorithm=AWS4-HMAC-SHA256&amp;X-Amz-Expires=3600",
        alt: "Test",
      },
    },
    {
      id: "entity-base64",
      title: "Entity encoded base64",
      status: "publish",
      content_html: `<p><img src="data:image/png;base64,${"&#65;".repeat(4500)}"></p>`,
    },
    {
      id: "mime-param-base64",
      title: "MIME param base64",
      status: "publish",
      content_html: `<p><img src="data:image/png;charset=utf-8;base64,${"A".repeat(4500)}"></p>`,
    },
    {
      id: "ssrf-featured-loopback",
      title: "SSRF loopback",
      status: "publish",
      featured_image: { url: "https://127.0.0.1/secret.png", alt: "Internal" },
    },
    {
      id: "ssrf-featured-metadata",
      title: "SSRF cloud metadata",
      status: "publish",
      featured_image: { url: "https://169.254.169.254/latest/meta-data/", alt: "Meta" },
    },
    {
      id: "ssrf-ipv6-mapped-loopback",
      title: "SSRF IPv6-mapped loopback",
      status: "publish",
      featured_image: { url: "https://[::ffff:127.0.0.1]/secret.png", alt: "Internal" },
    },
    {
      id: "ssrf-ipv6-mapped-metadata",
      title: "SSRF IPv6-mapped metadata",
      status: "publish",
      featured_image: { url: "https://[::ffff:169.254.169.254]/latest/meta-data/", alt: "Meta" },
    },
    {
      id: "ssrf-ipv6-mapped-rfc1918",
      title: "SSRF IPv6-mapped 10.0.0.1",
      status: "publish",
      featured_image: { url: "https://[::ffff:10.0.0.1]/a.png", alt: "Internal" },
    },
    {
      id: "ssrf-ipv6-unspec",
      title: "SSRF IPv6 unspecified",
      status: "publish",
      featured_image: { url: "https://[::]/a.png", alt: "Internal" },
    },
    {
      id: "ssrf-ipv6-linklocal-fe90",
      title: "SSRF IPv6 link-local fe90",
      status: "publish",
      featured_image: { url: "https://[fe90::1]/a.png", alt: "Internal" },
    },
    {
      id: "ssrf-ipv6-ula",
      title: "SSRF IPv6 ULA",
      status: "publish",
      featured_image: { url: "https://[fd12:3456::1]/a.png", alt: "Internal" },
    },
    {
      id: "ssrf-ipv4-zero-net",
      title: "SSRF IPv4 0/8",
      status: "publish",
      featured_image: { url: "https://0.1.2.3/a.png", alt: "Internal" },
    },
    {
      id: "ssrf-ipv4-cgnat",
      title: "SSRF IPv4 CGNAT",
      status: "publish",
      featured_image: { url: "https://100.64.0.1/a.png", alt: "Internal" },
    },
    {
      id: "ssrf-ipv4-multicast",
      title: "SSRF IPv4 multicast",
      status: "publish",
      featured_image: { url: "https://224.0.0.1/a.png", alt: "Internal" },
    },
    {
      id: "ssrf-trailing-dot-localhost",
      title: "SSRF localhost trailing dot",
      status: "publish",
      featured_image: { url: "https://localhost./a.png", alt: "Internal" },
    },
    {
      id: "ssrf-google-internal",
      title: "SSRF metadata.google.internal",
      status: "publish",
      featured_image: { url: "https://metadata.google.internal/computeMetadata/v1/", alt: "Internal" },
    },
    {
      id: "ssrf-mdns-local",
      title: "SSRF .local",
      status: "publish",
      featured_image: { url: "https://printer.local/a.png", alt: "Internal" },
    },
    {
      id: "js-featured",
      title: "JS featured",
      status: "publish",
      featured_image: { url: "javascript:alert(1)", alt: "XSS" },
    },
  ];

  for (const article of blockedArticles) {
    const res = await fetch(`${base}/api/mumro/articles`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
      body: JSON.stringify({ site: { id: "sec" }, article }),
    });
    assert.equal(res.status, 422, `Expected 422 for ${article.id}`);
  }

  // Public domains starting with "fc" or "fd" must NOT be false-positived as IPv6 ULA!
  for (const [id, url] of [
    ["pub-fcdn", "https://fcdn.example.com/img.webp"],
    ["pub-fc", "https://fc.example.com/img.jpg"],
    ["pub-fdn", "https://fdn.example.com/a.jpg"],
  ]) {
    const okRes = await fetch(`${base}/api/mumro/articles`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
      body: JSON.stringify({
        site: { id: "sec" },
        article: {
          id,
          title: `Public CDN ${id}`,
          status: "publish",
          featured_image: { url, alt: "Public CDN image" },
        },
      }),
    });
    assert.equal(okRes.status, 200, `Expected 200 for public domain ${url}`);
  }
});

test("P1 #42 & P2 #35: controlled-clock scheduled_at cache invalidation, ETag/304, /sitemap.xml lastmod, previous_slugs & UTM cache hit", { timeout: 15000 }, async (t) => {
  let mockNow = Date.parse("2026-12-25T11:59:50Z");

  const { cms, base } = await startInProcessCms(
    t,
    [
      {
        external_id: "existing-pub",
        source_key: "s1:pub1",
        slug: "istniejacy-artykul",
        title: "Istniejący artykuł",
        excerpt: "Opis istniejącego artykułu.",
        content_html: "<p>Treść istniejąca.</p>",
        status: "published",
        published_at: "2026-12-10T10:00:00Z",
        updated_at: "2026-12-10T10:00:00Z",
        metadata: { topic: "Historia Polski" },
      },
      {
        external_id: "sched-1",
        source_key: "s1:sched1",
        slug: "zaplanowany-artykul",
        title: "Zaplanowany artykuł na święta",
        excerpt: "Pojawi się punktualnie w południe.",
        content_html: "<p>Treść zaplanowana.</p>",
        status: "scheduled",
        scheduled_at: "2026-12-25T12:00:00Z",
        published_at: null,
        updated_at: "2026-12-24T18:00:00Z",
        metadata: { topic: "Historia Polski" },
      },
      {
        external_id: "draft-1",
        source_key: "s1:draft1",
        slug: "szkic-ukryty",
        title: "Szkic ukryty",
        content_html: "<p>Niepubliczny.</p>",
        status: "draft",
        updated_at: "2026-12-26T20:00:00Z",
      },
    ],
    { nowFn: () => mockNow },
  );

  // BEFORE scheduled_at: scheduled article returns 404 + noindex and is absent from index, feeds, sitemaps & related
  const beforeDetail = await fetch(`${base}/artykuly-historyczne/zaplanowany-artykul`);
  assert.equal(beforeDetail.status, 404);
  assert.match(await beforeDetail.text(), /<meta name="robots" content="noindex">/);

  const idxBeforeResp = await fetch(`${base}/artykuly-historyczne`);
  assert.equal(idxBeforeResp.status, 200);
  const idxBeforeEtag = idxBeforeResp.headers.get("etag");
  assert.ok(idxBeforeEtag, "Index must emit ETag");
  const idxBeforeHtml = await idxBeforeResp.text();
  assert.doesNotMatch(idxBeforeHtml, /zaplanowany-artykul/);

  // Conditional HTTP 304 on matching ETag
  const idx304 = await fetch(`${base}/artykuly-historyczne`, {
    headers: { "If-None-Match": idxBeforeEtag },
  });
  assert.equal(idx304.status, 304);

  // UTM query params must HIT render cache (not bypass cache!)
  const hitsBeforeUtm = cms.getStats().renderCacheHits;
  const utmResp = await fetch(`${base}/artykuly-historyczne?utm_source=youtube&utm_medium=video_desc&utm_campaign=abc`);
  assert.equal(utmResp.status, 200);
  assert.equal(cms.getStats().renderCacheHits, hitsBeforeUtm + 1, "UTM query params must hit index renderCache");

  // Warm cache on feed.json, feed.xml, articles sitemap, root /sitemap.xml and existing article (related)
  const feedBefore = await (await fetch(`${base}/artykuly-historyczne/feed.json`)).json();
  assert.equal(feedBefore.items.length, 1);

  const rssBefore = await (await fetch(`${base}/artykuly-historyczne/feed.xml`)).text();
  assert.doesNotMatch(rssBefore, /zaplanowany-artykul/);

  const artSmBefore = await (await fetch(`${base}/artykuly-historyczne/sitemap.xml`)).text();
  assert.doesNotMatch(artSmBefore, /zaplanowany-artykul/);
  assert.doesNotMatch(artSmBefore, /szkic-ukryty/);

  const rootSmBeforeResp = await fetch(`${base}/sitemap.xml`);
  assert.equal(rootSmBeforeResp.status, 200);
  const rootSmBeforeEtag = rootSmBeforeResp.headers.get("etag");
  const rootSmBefore = await rootSmBeforeResp.text();
  assert.match(rootSmBefore, /<sitemapindex xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(rootSmBefore, /sitemap-pages\.xml/);
  assert.match(rootSmBefore, /\/historia-polski\/sitemap-historia-polski\.xml/);
  assert.match(rootSmBefore, /\/historia-technologii\/sitemap\.xml/);
  assert.match(
    rootSmBefore,
    /<loc>https:\/\/swiadek-dziejow\.pl\/artykuly-historyczne\/sitemap\.xml<\/loc><lastmod>2026-12-10T10:00:00\.000Z<\/lastmod>/,
  );
  // Draft updated_at (2026-12-26) and future scheduled updated_at (2026-12-24) must NOT bump /sitemap.xml lastmod
  assert.doesNotMatch(rootSmBefore, /2026-12-26/);
  assert.doesNotMatch(rootSmBefore, /2026-12-24/);

  const existingBefore = await (await fetch(`${base}/artykuly-historyczne/istniejacy-artykul`)).text();
  assert.doesNotMatch(existingBefore, /zaplanowany-artykul/);

  // ADVANCE CLOCK past scheduled_at WITHOUT touching articles.json on disk!
  mockNow = Date.parse("2026-12-25T12:00:01Z");

  const afterDetail = await fetch(`${base}/artykuly-historyczne/zaplanowany-artykul`);
  assert.equal(afterDetail.status, 200);
  assert.match(await afterDetail.text(), /Zaplanowany artykuł na święta/);

  // Old ETag must now return 200 with fresh content & new ETag across all cached endpoints
  const idxAfterResp = await fetch(`${base}/artykuly-historyczne`, {
    headers: { "If-None-Match": idxBeforeEtag },
  });
  assert.equal(idxAfterResp.status, 200);
  assert.notEqual(idxAfterResp.headers.get("etag"), idxBeforeEtag);
  assert.match(await idxAfterResp.text(), /zaplanowany-artykul/);

  const feedAfter = await (await fetch(`${base}/artykuly-historyczne/feed.json`)).json();
  assert.equal(feedAfter.items.length, 2);
  assert.ok(feedAfter.items.some((i) => i.slug === "zaplanowany-artykul"));

  const rssAfter = await (await fetch(`${base}/artykuly-historyczne/feed.xml`)).text();
  assert.match(rssAfter, /zaplanowany-artykul/);

  const artSmAfter = await (await fetch(`${base}/artykuly-historyczne/sitemap.xml`)).text();
  assert.match(artSmAfter, /zaplanowany-artykul/);

  const rootSmAfterResp = await fetch(`${base}/sitemap.xml`, {
    headers: { "If-None-Match": rootSmBeforeEtag },
  });
  assert.equal(rootSmAfterResp.status, 200);
  const rootSmAfterEtag = rootSmAfterResp.headers.get("etag");
  assert.notEqual(rootSmAfterEtag, rootSmBeforeEtag);
  const rootSmAfter = await rootSmAfterResp.text();
  assert.match(
    rootSmAfter,
    /<loc>https:\/\/swiadek-dziejow\.pl\/artykuly-historyczne\/sitemap\.xml<\/loc><lastmod>2026-12-24T18:00:00\.000Z<\/lastmod>/,
  );
  // Deterministic 304 on new ETag
  assert.equal(
    (await fetch(`${base}/sitemap.xml`, { headers: { "If-None-Match": rootSmAfterEtag } })).status,
    304,
  );

  // Existing article's related block must also invalidate and now link to the scheduled article
  const existingAfter = await (await fetch(`${base}/artykuly-historyczne/istniejacy-artykul`)).text();
  assert.match(existingAfter, /zaplanowany-artykul/);

  // Renaming slug of now-public scheduled article (with published_at === null) must preserve 301 previous_slugs
  const renameRes = await fetch(`${base}/api/mumro/articles`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
    body: JSON.stringify({
      site: { id: "s1" },
      article: {
        id: "sched1",
        slug: "nowy-slug-swiateczny",
        title: "Zaplanowany artykuł na święta",
        status: "future",
        scheduled_at: "2026-12-25T12:00:00Z",
        content_html: "<p>Treść zaplanowana.</p>",
      },
    }),
  });
  assert.equal(renameRes.status, 200);
  const redir = await fetch(`${base}/artykuly-historyczne/zaplanowany-artykul`, { redirect: "manual" });
  assert.equal(redir.status, 301);
  assert.equal(redir.headers.get("location"), "/artykuly-historyczne/nowy-slug-swiateczny");
});

test("P1 #34 & #14: Mumro featured_image, YouTube HD maxresdefault fallback, nested figure dedupe, iframe[title] dash normalization & editorial paragraph preservation", { timeout: 15000 }, async (t) => {
  const { base } = await startInProcessCms(t, []);

  // 1) Article with featured_image.{url, alt, caption} (swiety-mikolaj scenario) + nested Mumro <figure><iframe>
  const res1 = await fetch(`${base}/api/mumro/articles`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
    body: JSON.stringify({
      site: { id: "2" },
      article: {
        id: "mikolaj-17",
        slug: "swiety-mikolaj-z-miry-historia-biskupa",
        title: "Święty Mikołaj z Miry – historia biskupa",
        excerpt: "Jak historyczny biskup z IV wieku stał się ikoną kultury.",
        featured_image: {
          url: "/assets/articles/enigma-social.jpg",
          alt: "Ikona św. Mikołaja z Miry",
          caption: "Wizerunek — tradycja ikonograficzna",
          width: 1200,
          height: 630,
        },
        content_html: [
          "<p>W IV wieku Mikołaj był biskupem Miry w Licji.</p>",
          '<figure class="wp-block-embed"><div><iframe src="https://www.youtube.com/embed/Bd5HwWzBNY0?start=95" title="Mikołaj — dokument historyczny"></iframe></div><figcaption>Film dokumentalny — analiza źródeł</figcaption></figure>',
          '<p>W dalszej części badań historycy odwołują się do <a href="https://youtu.be/YEE7k9hQVOI?t=1m30s">nagrania z analizą mapy</a>, co pozwala lepiej zrozumieć kontekst.</p>',
          '<p>Podsumowanie tej epoki zawiera również <a href="https://www.youtube.com/watch?v=7BHBd5FdgeM">archiwalny komentarz redakcji</a>.</p>',
          '<p>Ten tekst omawia także bardzo szczegółowo bitwę morską, a dodatkowo poleca <a href="https://youtu.be/DEkShMN4F-A">film dokumentalny</a>.</p>',
        ].join("\n"),
        status: "publish",
      },
    }),
  });
  assert.equal(res1.status, 200);

  const html1 = await (await fetch(`${base}/artykuly-historyczne/swiety-mikolaj-z-miry-historia-biskupa`)).text();
  assert.match(html1, /property="og:image" content="https:\/\/swiadek-dziejow\.pl\/assets\/articles\/enigma-social\.jpg"/);
  assert.match(html1, /name="twitter:image" content="https:\/\/swiadek-dziejow\.pl\/assets\/articles\/enigma-social\.jpg"/);
  assert.match(html1, /property="og:image:alt" content="Ikona św\. Mikołaja z Miry"/);
  assert.match(html1, /<figure class="article-featured-image">\s*<img src="\/assets\/articles\/enigma-social\.jpg" alt="Ikona św\. Mikołaja z Miry" width="1200" height="630" fetchpriority="high" decoding="async">\s*<figcaption>Wizerunek – tradycja ikonograficzna<\/figcaption>/);

  // Zero nested <figure><figure class="yt-embed"> and single normalized <figcaption> with preserved start=95
  assert.doesNotMatch(html1, /<figure[^>]*>\s*<figure/i, "Must never nest <figure> inside <figure>");
  assert.match(html1, /data-yt="Bd5HwWzBNY0" data-yt-start="95"/);
  assert.match(html1, /src="https:\/\/i\.ytimg\.com\/vi\/Bd5HwWzBNY0\/maxresdefault\.jpg" data-yt-fallback="https:\/\/i\.ytimg\.com\/vi\/Bd5HwWzBNY0\/hqdefault\.jpg"/);
  assert.doesNotMatch(html1, /\bonerror=/i, "Must not use inline onerror attribute under strict CSP");
  assert.match(html1, /<figcaption>Film dokumentalny – analiza źródeł<\/figcaption>/);
  assert.doesNotMatch(html1, /\u2014/, "No em-dash allowed in rendered HTML");

  // Editorial paragraphs containing inline YouTube links must NOT be destroyed into <figure class="yt-embed">
  assert.match(html1, /<p>W\u00A0dalszej części badań historycy odwołują się do <a href="https:\/\/youtu\.be\/YEE7k9hQVOI\?t=1m30s">nagrania z\u00A0analizą mapy<\/a>, co pozwala lepiej zrozumieć kontekst\.<\/p>/);
  assert.match(html1, /<p>Podsumowanie tej epoki zawiera również <a href="https:\/\/www\.youtube\.com\/watch\?v=7BHBd5FdgeM">archiwalny komentarz redakcji<\/a>\.<\/p>/);
  assert.match(html1, /<p>Ten tekst omawia także bardzo szczegółowo bitwę morską, a\u00A0dodatkowo poleca <a href="https:\/\/youtu\.be\/DEkShMN4F-A">film dokumentalny<\/a>\.<\/p>/);

  // Article JSON-LD @graph must include featured image and VideoObject must prefer maxresdefault + hqdefault
  const { nodes: schemas1 } = extractJsonLdNodes(html1);
  const artSchema1 = schemas1.find((s) => s["@type"] === "Article");
  const vidSchema1 = schemas1.find((s) => s["@type"] === "VideoObject");
  assert.deepEqual(artSchema1.image, ["https://swiadek-dziejow.pl/assets/articles/enigma-social.jpg"]);
  assert.deepEqual(vidSchema1.thumbnailUrl, [
    "https://i.ytimg.com/vi/Bd5HwWzBNY0/maxresdefault.jpg",
    "https://i.ytimg.com/vi/Bd5HwWzBNY0/hqdefault.jpg",
  ]);
  // No FAQPage JSON-LD when metadata.faq is omitted (#36)
  assert.equal(schemas1.find((s) => s["@type"] === "FAQPage"), undefined);

  // 2) Article without featured_image or body <img>, but with YouTube video -> fallback og:image & Article.image to YT maxresdefault
  const res2 = await fetch(`${base}/api/mumro/articles`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
    body: JSON.stringify({
      site: { id: "2" },
      article: {
        id: "yt-fallback-18",
        slug: "artykul-z-samym-filmem-yt",
        title: "Artykuł z samym filmem YouTube",
        content_html: '<figure><iframe src="https://www.youtube.com/embed/YEE7k9hQVOI" title="Pechowe miejsca — odcinek"></iframe></figure>',
        status: "publish",
      },
    }),
  });
  assert.equal(res2.status, 200);
  const html2 = await (await fetch(`${base}/artykuly-historyczne/artykul-z-samym-filmem-yt`)).text();
  assert.match(html2, /property="og:image" content="https:\/\/i\.ytimg\.com\/vi\/YEE7k9hQVOI\/maxresdefault\.jpg"/);
  assert.match(html2, /<figcaption>Pechowe miejsca – odcinek<\/figcaption>/);
  const { nodes: schemas2 } = extractJsonLdNodes(html2);
  assert.deepEqual(schemas2.find((s) => s["@type"] === "Article").image, [
    "https://i.ytimg.com/vi/YEE7k9hQVOI/maxresdefault.jpg",
  ]);

  // Direct unit check on embedYouTube nested figure without figcaption normalizing iframe[title] em-dash
  const directYt = embedYouTube(
    '<figure><div><iframe src="https://www.youtube-nocookie.com/embed/DEkShMN4F-A?start=42" title="Enigma — złamanie szyfru"></iframe></div></figure>',
  );
  assert.doesNotMatch(directYt, /<figure[^>]*>\s*<figure/i);
  assert.match(directYt, /data-yt="DEkShMN4F-A" data-yt-start="42"/);
  assert.match(directYt, /<figcaption>Enigma – złamanie szyfru<\/figcaption>/);
});

test("P2 #41, #36, #38 & CWV/CSP: diacritic search, metadata.tags, smart title suffix, category badges, companion_links allowlist, font preloads & all-script CSP hashes", { timeout: 15000 }, async (t) => {
  const { base } = await startInProcessCms(t, [
    {
      external_id: "c1",
      source_key: "s:1",
      slug: "swiety-mikolaj-historia",
      title: "Święty Mikołaj z Miry i Stanisław Żółkiewski – długi tytuł przekraczający sześćdziesiąt pięć znaków bez ucinania",
      excerpt: "Historia biskupa z Miry i hetmana Żółkiewskiego.",
      content_html: "<p>Treść o Mikołaju i Żółkiewskim.</p>",
      status: "published",
      published_at: "2026-12-07T10:00:00Z",
      metadata: {
        tags: ["Święty Mikołaj", "Żółkiewski", "Historia Polski"],
        category: "Analiza współczesna",
        companion_links: [
          { label: "Zobacz na Atlasie 3D", url: "https://atlas.swiadek-dziejow.pl/?event=kluszyn", type: "atlas" },
          { label: "Rozdział w Historii Polski", url: "/historia-polski/hold-ruski/", type: "historia-polski" },
        ],
      },
    },
    {
      external_id: "c2",
      source_key: "s:2",
      slug: "klasyczny-artykul",
      title: "Klasyczny artykuł historyczny",
      excerpt: "Krótki opis.",
      content_html: "<p>Treść.</p>",
      status: "published",
      published_at: "2026-12-01T10:00:00Z",
      metadata: { topic: "Archeologia" },
    },
  ]);

  assert.equal(foldPolish("Mikołaj"), "mikolaj");
  assert.equal(foldPolish("ŻÓŁKIEWSKI"), "zolkiewski");

  // #41: diacritic-insensitive search (?q=Mikolaj, ?q=MIKOŁAJ, ?q=Zolkiewski) and tag (?tag=Zolkiewski)
  for (const qs of ["?q=Mikolaj", "?q=Miko%C5%82aj", "?q=MIKO%C5%81AJ", "?q=Zolkiewski", "?tag=Zolkiewski"]) {
    const html = await (await fetch(`${base}/artykuly-historyczne${qs}`)).text();
    assert.match(html, /Znaleziono wpisów: 1/, `Expected 1 result for ${qs}`);
    assert.match(html, /swiety-mikolaj-historia/);
  }

  // Index CWV/LCP + category badge + CSP verification for ALL inline scripts
  const idxResp = await fetch(`${base}/artykuly-historyczne`);
  const idxHtml = await idxResp.text();
  const idxCsp = idxResp.headers.get("content-security-policy") || "";
  assert.match(idxHtml, /<link rel="preload" href="\/assets\/fonts\/fraunces-normal-pl\.woff2" as="font" type="font\/woff2" crossorigin="anonymous">/);
  assert.match(idxHtml, /<link rel="preload" href="\/assets\/fonts\/inter-normal-pl\.woff2" as="font" type="font\/woff2" crossorigin="anonymous">/);
  assert.match(idxHtml, /<div class="featured-media">\s*<img src="[^"]+" alt="" width="1200" height="630" fetchpriority="high" decoding="async">/);
  assert.doesNotMatch(idxHtml, /<div class="featured-media">\s*<img[^>]*loading="lazy"/);
  assert.match(idxHtml, /<span class="card-category">Analiza współczesna<\/span>/);
  assert.match(idxHtml, /data-search="[^"]*mikolaj[^"]*zolkiewski/);

  // Every inline <script> block (HEAD_NAV_SCRIPT + PAGE_SCRIPT) must be covered by SHA-256 hash in CSP
  const inlineScripts = [...idxHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(inlineScripts.length >= 2, "Expected head js-nav script and PAGE_SCRIPT");
  const scriptSrc = idxCsp.split(";").find((d) => d.trim().startsWith("script-src "));
  assert.ok(!scriptSrc.includes("'unsafe-inline'"));
  for (const code of inlineScripts) {
    const digest = createHash("sha256").update(code).digest("base64");
    assert.ok(scriptSrc.includes(`'sha256-${digest}'`), `Missing CSP hash for inline script: ${code.slice(0, 40)}`);
  }

  // #36 & #38: natural long H1, smart title without bloated brand suffix, metadata.tags, category badge, companion_links, YT data-sd-goal
  const artHtml = await (await fetch(`${base}/artykuly-historyczne/swiety-mikolaj-historia`)).text();
  assert.match(
    artHtml,
    /<title>Święty Mikołaj z Miry i Stanisław Żółkiewski – długi tytuł przekraczający sześćdziesiąt pięć znaków bez ucinania<\/title>/,
  );
  assert.match(artHtml, /<p class="kicker article-category-badge">Analiza współczesna<\/p>/);
  assert.match(artHtml, /<ul class="tag-row"/);
  assert.match(artHtml, />Święty Mikołaj<\/a>/);
  assert.match(artHtml, />Żółkiewski<\/a>/);
  assert.match(artHtml, /class="related companion-box wrap"/);
  assert.match(artHtml, /Odkryj dalej w ekosystemie/);
  assert.match(artHtml, /href="https:\/\/atlas\.swiadek-dziejow\.pl\/\?event=kluszyn" target="_blank" rel="noopener noreferrer"/);
  assert.match(artHtml, /href="\/historia-polski\/hold-ruski\/"/);
  assert.match(artHtml, /data-sd-goal="outbound_youtube_click" data-sd-video="channel" data-sd-placement="article_head"/);
  assert.match(artHtml, /data-sd-goal="outbound_youtube_click" data-sd-video="channel" data-sd-placement="article_share"/);
  assert.match(artHtml, /href="\/o-projekcie#prywatnosc"/);

  // Default article without metadata.category retains default kicker & omits companion-box
  const defaultHtml = await (await fetch(`${base}/artykuly-historyczne/klasyczny-artykul`)).text();
  assert.match(defaultHtml, /<p class="kicker">Artykuł historyczny<\/p>/);
  assert.doesNotMatch(defaultHtml, /companion-box/);

  // companion_links allowlist must reject foreign domains (including partystage.pl under HOLD) and javascript:
  for (const badUrl of ["https://evil.example/phish", "https://partystage.pl/gra", "javascript:alert(1)", "//evil.example/x", "/../etc/passwd"]) {
    const badRes = await fetch(`${base}/api/mumro/articles`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
      body: JSON.stringify({
        site: { id: "s" },
        article: {
          id: `bad-comp-${badUrl.length}`,
          title: "Zły link towarzyszący",
          status: "publish",
          metadata: { companion_links: [{ label: "Link", url: badUrl, type: "gra" }] },
        },
      }),
    });
    assert.equal(badRes.status, 422, `Expected 422 for companion url ${badUrl}`);
  }
});

test("P1 hardening: 405 on non-GET public routes, 400 on malformed Host, production localhost CORS block & SIGTERM metrics flush", { timeout: 20000 }, async (t) => {
  const { base, port } = await startInProcessCms(t, [], { allowLocalhostCors: false });

  // 1) 405 Method Not Allowed on POST/DELETE to public routes; HEAD -> 200
  for (const route of ["/artykuly-historyczne", "/sitemap.xml", "/artykuly-historyczne/feed.json"]) {
    const postRes = await fetch(`${base}${route}`, { method: "POST" });
    assert.equal(postRes.status, 405, `Expected 405 for POST ${route}`);
    assert.equal(postRes.headers.get("allow"), "GET, HEAD");

    const headRes = await fetch(`${base}${route}`, { method: "HEAD" });
    assert.equal(headRes.status, 200, `Expected 200 for HEAD ${route}`);
    assert.equal(await headRes.text(), "");
  }

  // 2) 400 Bad Request on malformed Host header
  const badHostStatus = await new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path: "/artykuly-historyczne", method: "GET", headers: { Host: "bad host:invalid" } },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.on("error", reject);
    req.end();
  });
  assert.equal(badHostStatus, 400);

  // 3) Production CORS rejects http://localhost:* and http://127.0.0.1:*
  const localOriginRes = await fetch(`${base}/api/mumro/article-metrics`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "http://127.0.0.1:8080",
      "User-Agent": "Mozilla/5.0 Chrome/131.0",
    },
    body: JSON.stringify({ host: "swiadek-dziejow.pl", event_type: "pageview", path: "/" }),
  });
  assert.equal(localOriginRes.status, 403);

  // 4) Spawned server with long METRICS_FLUSH_MS flushes buffered metrics cleanly on SIGTERM with 0 leftover .lock/.tmp
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "sd-cms-sigterm-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dataDir, "articles.json"), "[]\n");

  const child = spawn(process.execPath, [SERVER_PATH], {
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: "0",
      ARTICLES_DATA_DIR: dataDir,
      MUMRO_CMS_SECRET: "test-only-secret",
      METRICS_FLUSH_MS: "60000",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const childBase = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("CMS startup timed out")), 7000);
    child.once("error", reject);
    child.stdout.on("data", (d) => {
      const m = String(d).match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
  });

  for (let i = 0; i < 5; i += 1) {
    const r = await fetch(`${childBase}/api/mumro/article-metrics`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 Chrome/131.0" },
      body: JSON.stringify({ host: "swiadek-dziejow.pl", event_type: "pageview", path: `/test-${i}` }),
    });
    assert.equal(r.status, 202);
  }

  // Send SIGTERM before 60s flush timer fires -> server must flush buffer and exit cleanly with code 0
  const exitPromise = once(child, "exit");
  child.kill("SIGTERM");
  const [exitCode] = await exitPromise;
  assert.equal(exitCode, 0, "Expected clean exit code 0 on SIGTERM");

  const persisted = JSON.parse(await fs.readFile(path.join(dataDir, "analytics-rollup.json"), "utf8"));
  assert.equal(persisted.hosts["swiadek-dziejow.pl"].pageviews, 5);

  const files = await fs.readdir(dataDir);
  assert.deepEqual(
    files.filter((f) => f.endsWith(".lock") || f.endsWith(".tmp")),
    [],
    "Zero .lock or .tmp files allowed after SIGTERM graceful shutdown",
  );
});

test("Stage 2A review fixes: #41 server-filtered search UX, YT index card fallback, dynamic og:image dimensions, embedYouTube edge cases, SSRF IPv6/benchmark, metrics retry & 301/404 headers", { timeout: 20000 }, async (t) => {
  // 1) Unit checks for tightened isPrivateOrLocalUrl (IPv4-compatible IPv6, IPv4-translated, fec0::/10, 198.18.0.0/15)
  for (const blockedUrl of [
    "https://[::127.0.0.1]/a.png",
    "https://[::7f00:1]/a.png",
    "https://[::10.0.0.1]/a.png",
    "https://[::ffff:0:127.0.0.1]/a.png",
    "https://[::ffff:0:7f00:1]/a.png",
    "https://[::ffff:0:10.0.0.1]/a.png",
    "https://[fec0::1]/a.png",
    "https://[feff::1]/a.png",
    "https://198.18.0.1/a.png",
    "https://198.19.255.254/a.png",
    "https://[::ffff:198.18.0.1]/a.png",
  ]) {
    assert.equal(isPrivateOrLocalUrl(blockedUrl), true, `Expected blocked private/local URL: ${blockedUrl}`);
  }
  for (const allowedUrl of [
    "https://198.20.0.1/a.png",
    "https://198.17.255.255/a.png",
    "https://[2606:4700:4700::1111]/a.png",
    "https://cdn.example.com/cover.webp",
    "/assets/articles/enigma-social.jpg",
  ]) {
    assert.equal(isPrivateOrLocalUrl(allowedUrl), false, `Expected allowed public URL: ${allowedUrl}`);
  }

  // 2) Unit checks for embedYouTube edge cases
  // 2a) <figure> with 2 YouTube iframes must not drop the second iframe (direct or div-wrapped)
  const twoIframes = embedYouTube(
    '<figure><iframe src="https://www.youtube.com/embed/Bd5HwWzBNY0" title="Część 1"></iframe><iframe src="https://www.youtube.com/embed/YEE7k9hQVOI" title="Część 2"></iframe></figure>',
  );
  assert.match(twoIframes, /data-yt="Bd5HwWzBNY0"/);
  assert.match(twoIframes, /data-yt="YEE7k9hQVOI"/);

  const wrappedAndBareIframes = embedYouTube(
    '<figure><div><iframe src="https://www.youtube.com/embed/Bd5HwWzBNY0"></iframe></div><iframe src="https://www.youtube.com/embed/7BHBd5FdgeM"></iframe></figure>',
  );
  assert.match(wrappedAndBareIframes, /data-yt="Bd5HwWzBNY0"/);
  assert.match(wrappedAndBareIframes, /data-yt="7BHBd5FdgeM"/);

  // 2b) Multi-sentence prose <p> ending in a YouTube link must NOT be hijacked into <figure><figcaption>
  const proseParagraphs = [
    '<p>W 1905 roku doszło do bitwy pod Cuszimą. Rosyjska flota straciła 21 okrętów. <a href="https://youtu.be/Bd5HwWzBNY0">Zobacz analizę</a>.</p>',
    '<p>Film o tej bitwie ukazał się niedawno. Zawiera archiwalne mapy i komentarze. <a href="https://youtu.be/Bd5HwWzBNY0">Obejrzyj na YouTube</a></p>',
    '<p>Bitwa pod Grunwaldem była przełomem w wojnie z zakonem. <a href="https://youtu.be/Bd5HwWzBNY0">Zobacz rekonstrukcję</a>.</p>',
  ];
  for (const prose of proseParagraphs) {
    const out = embedYouTube(prose);
    assert.equal(out, prose, `Prose paragraph must not be hijacked: ${prose}`);
  }

  // Dedicated single-sentence video CTA <p> still converts to .yt-embed
  const dedicatedCta = embedYouTube(
    '<p>Film dokumentalny o św. Mikołaju z Miry na kanale Świadek Dziejów. <a href="https://www.youtube.com/watch?v=Bd5HwWzBNY0">Obejrzyj na YouTube</a></p>',
  );
  assert.match(dedicatedCta, /<figure class="yt-embed">/);
  assert.match(dedicatedCta, /data-yt="Bd5HwWzBNY0"/);

  // 2c) Preserve safe clickable YouTube watch link inside <figcaption> for no-JS/RSS readers (#36)
  const figWithWatchLink = embedYouTube(
    '<figure><div><iframe src="https://www.youtube.com/embed/Bd5HwWzBNY0?start=95" title="Bitwa pod Cuszimą"></iframe></div><figcaption>Film dokumentalny — analiza źródeł. <a href="https://youtu.be/Bd5HwWzBNY0?t=95" onclick="alert(1)">Obejrzyj na YouTube</a></figcaption></figure>',
  );
  assert.doesNotMatch(figWithWatchLink, /<figure[^>]*>\s*<figure/i);
  assert.doesNotMatch(figWithWatchLink, /onclick=/i);
  assert.match(
    figWithWatchLink,
    /<figcaption>Film dokumentalny – analiza źródeł\. <a href="https:\/\/www\.youtube\.com\/watch\?v=Bd5HwWzBNY0&amp;t=95" target="_blank" rel="noopener noreferrer">Obejrzyj na YouTube<\/a><\/figcaption>/,
  );

  // Malicious link inside <figcaption> must NOT be preserved as <a>
  const figWithBadLink = embedYouTube(
    '<figure><iframe src="https://www.youtube.com/embed/Bd5HwWzBNY0"></iframe><figcaption>Opis filmu <a href="javascript:alert(1)">klik</a></figcaption></figure>',
  );
  assert.doesNotMatch(figWithBadLink, /<a\b/i);
  assert.match(figWithBadLink, /<figcaption>Opis filmu klik<\/figcaption>/);

  // 3) HTTP tests: YT index card fallback, dynamic og:image dimensions, #41 server-filtered search & 301/404 headers
  const { base } = await startInProcessCms(t, [
    {
      external_id: "yt-featured",
      source_key: "s:yt1",
      slug: "yt-featured-mikolaj",
      title: "Święty Mikołaj – odcinek YouTube",
      excerpt: "Artykuł z samym filmem YouTube jako kartą główną.",
      content_html: '<figure><iframe src="https://www.youtube.com/embed/Bd5HwWzBNY0"></iframe></figure>',
      status: "published",
      published_at: "2026-12-20T12:00:00Z",
      metadata: { tags: ["Historia Polski", "Mikołaj"] },
    },
    {
      external_id: "yt-grid",
      source_key: "s:yt2",
      slug: "yt-grid-piast",
      title: "Państwo Piastów – odcinek YouTube",
      excerpt: "Karta z samym wideo w siatce artykułów.",
      content_html: '<p><a href="https://youtu.be/YEE7k9hQVOI">Obejrzyj film</a></p>',
      status: "published",
      published_at: "2026-12-18T12:00:00Z",
      previous_slugs: ["stary-slug-piast"],
      metadata: { tags: ["Historia Polski", "Piastowie"] },
    },
    {
      external_id: "feat-dims",
      source_key: "s:feat1",
      slug: "featured-z-wymiarami",
      title: "Artykuł z wymiarami featured_image",
      excerpt: "Test wymiarów 1600x900.",
      featured_image: {
        url: "/assets/articles/enigma-social.jpg",
        alt: "Enigma",
        width: 1600,
        height: 900,
      },
      content_html: "<p>Treść z dedykowanym obrazkiem.</p>",
      status: "published",
      published_at: "2026-12-15T12:00:00Z",
    },
    {
      external_id: "feat-nodims",
      source_key: "s:feat2",
      slug: "featured-bez-wymiarow",
      title: "Artykuł bez wymiarów featured_image",
      featured_image: { url: "/assets/articles/enigma-social.jpg", alt: "Enigma" },
      content_html: "<p>Treść bez zadeklarowanych wymiarów.</p>",
      status: "published",
      published_at: "2026-12-14T12:00:00Z",
    },
    {
      external_id: "body-img-only",
      source_key: "s:body1",
      slug: "obraz-w-tresci",
      title: "Artykuł z obrazkiem w treści",
      content_html: '<p><img src="/assets/enigma.webp" alt="Enigma"></p>',
      status: "published",
      published_at: "2026-12-13T12:00:00Z",
    },
    {
      external_id: "default-card",
      source_key: "s:def1",
      slug: "domyslna-karta-og",
      title: "Artykuł bez grafiki i wideo",
      content_html: "<p>Czysty esej historyczny.</p>",
      status: "published",
      published_at: "2026-12-12T12:00:00Z",
    },
  ]);

  // 3a) Index covers: both featured and grid YouTube-only cards emit class="yt-thumb" + data-yt-fallback
  const idxHtml = await (await fetch(`${base}/artykuly-historyczne`)).text();
  assert.doesNotMatch(idxHtml, /data-server-filtered="1"/, "Unfiltered index must not emit data-server-filtered");
  assert.match(
    idxHtml,
    /<div class="featured-media">\s*<img src="https:\/\/i\.ytimg\.com\/vi\/Bd5HwWzBNY0\/maxresdefault\.jpg" class="yt-thumb" data-yt-fallback="https:\/\/i\.ytimg\.com\/vi\/Bd5HwWzBNY0\/hqdefault\.jpg" alt="" width="1200" height="630" fetchpriority="high" decoding="async">/,
  );
  assert.match(
    idxHtml,
    /<div class="card-media">\s*<img src="https:\/\/i\.ytimg\.com\/vi\/YEE7k9hQVOI\/maxresdefault\.jpg" class="yt-thumb" data-yt-fallback="https:\/\/i\.ytimg\.com\/vi\/YEE7k9hQVOI\/hqdefault\.jpg" alt="" width="1200" height="630" loading="lazy" decoding="async">/,
  );
  assert.match(
    idxHtml,
    /<div class="card-media">\s*<img src="\/assets\/articles\/enigma-social\.jpg" alt="" width="1200" height="630" loading="lazy" decoding="async">/,
  );

  // Tag-only index (?tag=...) does NOT emit data-server-filtered="1"
  const tagOnlyHtml = await (await fetch(`${base}/artykuly-historyczne?tag=Historia%20Polski`)).text();
  assert.doesNotMatch(tagOnlyHtml, /data-server-filtered="1"/);

  // Query-filtered index (?q=Mikolaj) emits data-server-filtered="1"
  const qFilteredHtml = await (await fetch(`${base}/artykuly-historyczne?q=Mikolaj`)).text();
  assert.match(qFilteredHtml, /<form class="articles-filter"[^>]*data-server-filtered="1"/);

  // Execute the actual PAGE_SCRIPT in vm.runInNewContext to verify #41 runtime behavior
  const pageScript = [...qFilteredHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
  function runPageScriptSearchScenario({ serverFiltered, initialValue, initialStatus, activeTag = "", cards = [] }) {
    const listeners = {};
    const searchForm = {
      getAttribute: (name) => (name === "data-server-filtered" && serverFiltered ? "1" : null),
    };
    const searchInput = {
      value: initialValue,
      closest: (sel) => (sel === ".articles-filter" ? searchForm : null),
      addEventListener: (ev, fn) => {
        listeners[ev] = fn;
      },
    };
    const statusEl = { textContent: initialStatus };
    const domItems = cards.map((card) => ({
      hidden: false,
      getAttribute: (name) => (name === "data-search" ? card.search : null),
    }));
    const sandbox = {
      window: { addEventListener: () => {} },
      document: {
        documentElement: { classList: { add: () => {} } },
        getElementById: (id) => {
          if (id === "articleSearch") return searchInput;
          if (id === "filterStatus") return statusEl;
          return null;
        },
        querySelector: (sel) => {
          if (sel === '.articles-filter input[name="tag"]' && activeTag) return { value: activeTag };
          return null;
        },
        querySelectorAll: (sel) => (sel === "[data-article-item]" ? domItems : []),
        addEventListener: () => {},
      },
    };
    vm.runInNewContext(pageScript, sandbox);
    return {
      triggerInput(nextValue) {
        searchInput.value = nextValue;
        if (listeners.input) listeners.input();
      },
      statusEl,
      domItems,
    };
  }

  // Server-filtered (?q=Mikolaj) -> typing "Piast" keeps card visible & prompts submit instead of "Pasujące artykuły: 0"
  const serverFilteredRun = runPageScriptSearchScenario({
    serverFiltered: true,
    initialValue: "Mikolaj",
    initialStatus: "Znaleziono wpisów: 1 · fraza: „Mikolaj”",
    cards: [{ search: "swiety mikolaj odcinek youtube" }],
  });
  serverFilteredRun.triggerInput("Piast");
  assert.equal(serverFilteredRun.domItems[0].hidden, false, "Server-filtered DOM subset must remain visible");
  assert.doesNotMatch(serverFilteredRun.statusEl.textContent, /Pasujące artykuły: 0/);
  assert.equal(
    serverFilteredRun.statusEl.textContent,
    "Naciśnij Enter lub kliknij Szukaj, aby przeszukać wszystkie artykuły",
  );
  // Restoring equivalent query (diacritic-folded) restores initial server status
  serverFilteredRun.triggerInput("Mikołaj");
  assert.equal(serverFilteredRun.statusEl.textContent, "Znaleziono wpisów: 1 · fraza: „Mikolaj”");

  // Server-filtered with 0 matching items still guides user to submit when editing query
  const serverFilteredEmptyRun = runPageScriptSearchScenario({
    serverFiltered: true,
    initialValue: "nieistnieje",
    initialStatus: "Znaleziono wpisów: 0 · fraza: „nieistnieje”",
    cards: [],
  });
  serverFilteredEmptyRun.triggerInput("Piast");
  assert.equal(
    serverFilteredEmptyRun.statusEl.textContent,
    "Naciśnij Enter lub kliknij Szukaj, aby przeszukać wszystkie artykuły",
  );

  // Server-filtered with both ?tag=... and ?q=... guides searching within active topic
  const serverFilteredTagRun = runPageScriptSearchScenario({
    serverFiltered: true,
    initialValue: "Mikolaj",
    initialStatus: "Znaleziono wpisów: 1 · temat: „Historia Polski” · fraza: „Mikolaj”",
    activeTag: "Historia Polski",
    cards: [{ search: "swiety mikolaj" }],
  });
  serverFilteredTagRun.triggerInput("Piast");
  assert.equal(serverFilteredTagRun.domItems[0].hidden, false);
  assert.equal(
    serverFilteredTagRun.statusEl.textContent,
    "Naciśnij Enter lub kliknij Szukaj, aby przeszukać artykuły w tym temacie",
  );

  // Unfiltered index (no ?q=) keeps instant client-side filtering across all DOM cards
  const clientFilteredRun = runPageScriptSearchScenario({
    serverFiltered: false,
    initialValue: "",
    initialStatus: "",
    cards: [{ search: "swiety mikolaj" }, { search: "panstwo piastow" }],
  });
  clientFilteredRun.triggerInput("Piast");
  assert.equal(clientFilteredRun.domItems[0].hidden, true);
  assert.equal(clientFilteredRun.domItems[1].hidden, false);
  assert.equal(clientFilteredRun.statusEl.textContent, "Pasujące artykuły: 1");

  // 3b) Dynamic og:image:width / og:image:height across all 5 cases
  const featDimsHtml = await (await fetch(`${base}/artykuly-historyczne/featured-z-wymiarami`)).text();
  assert.match(featDimsHtml, /<meta property="og:image:width" content="1600">/);
  assert.match(featDimsHtml, /<meta property="og:image:height" content="900">/);

  const ytOnlyHtml = await (await fetch(`${base}/artykuly-historyczne/yt-featured-mikolaj`)).text();
  assert.match(ytOnlyHtml, /<meta property="og:image:width" content="1280">/);
  assert.match(ytOnlyHtml, /<meta property="og:image:height" content="720">/);

  const defaultOgHtml = await (await fetch(`${base}/artykuly-historyczne/domyslna-karta-og`)).text();
  assert.match(defaultOgHtml, /<meta property="og:image:width" content="1200">/);
  assert.match(defaultOgHtml, /<meta property="og:image:height" content="630">/);

  for (const unknownDimSlug of ["featured-bez-wymiarow", "obraz-w-tresci"]) {
    const h = await (await fetch(`${base}/artykuly-historyczne/${unknownDimSlug}`)).text();
    assert.doesNotMatch(h, /property="og:image:width"/, `Expected omitted og:image:width on ${unknownDimSlug}`);
    assert.doesNotMatch(h, /property="og:image:height"/, `Expected omitted og:image:height on ${unknownDimSlug}`);
  }

  // 3c) 301 previous_slugs redirect includes security headers; 404 (HTML + malformed URI + JSON) includes noindex & no-store
  const prevSlugRedir = await fetch(`${base}/artykuly-historyczne/stary-slug-piast?utm_source=yt`, {
    redirect: "manual",
  });
  assert.equal(prevSlugRedir.status, 301);
  assert.equal(prevSlugRedir.headers.get("location"), "/artykuly-historyczne/yt-grid-piast?utm_source=yt");
  assert.equal(prevSlugRedir.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
  assert.equal(prevSlugRedir.headers.get("x-content-type-options"), "nosniff");
  assert.equal(prevSlugRedir.headers.get("x-frame-options"), "SAMEORIGIN");
  assert.ok(prevSlugRedir.headers.get("content-security-policy"));

  for (const notFoundPath of [
    "/artykuly-historyczne/nie-istnieje-404",
    "/artykuly-historyczne/%E0%A4%A",
    "/nieznana-trasa-json",
  ]) {
    const nf = await fetch(`${base}${notFoundPath}`);
    assert.equal(nf.status, 404, `Expected 404 for ${notFoundPath}`);
    assert.equal(nf.headers.get("x-robots-tag"), "noindex", `Missing X-Robots-Tag on ${notFoundPath}`);
    assert.equal(nf.headers.get("cache-control"), "no-store", `Missing Cache-Control: no-store on ${notFoundPath}`);
  }

  // 3d) HTTP 422 rejection of newly blocked SSRF ranges via POST /api/mumro/articles
  for (const [id, url] of [
    ["ssrf-v4compat", "https://[::127.0.0.1]/x.png"],
    ["ssrf-v4trans", "https://[::ffff:0:127.0.0.1]/x.png"],
    ["ssrf-sitelocal", "https://[fec0::1]/x.png"],
    ["ssrf-benchmark", "https://198.18.0.1/x.png"],
  ]) {
    const r = await fetch(`${base}/api/mumro/articles`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
      body: JSON.stringify({
        site: { id: "sec" },
        article: { id, title: `SSRF ${id}`, status: "publish", featured_image: { url, alt: "Bad" } },
      }),
    });
    assert.equal(r.status, 422, `Expected 422 for ${url}`);
  }

  // 4) Metrics flush retry after transient I/O error (without needing another request) + clean shutdown
  const retrySetup = await startInProcessCms(t, [], { metricsFlushMs: 40 });
  const rollupPath = path.join(retrySetup.dataDir, "analytics-rollup.json");
  // Simulate transient I/O failure (EISDIR when reading/writing rollup file)
  await fs.mkdir(rollupPath);

  for (let i = 0; i < 2; i += 1) {
    const r = await fetch(`${retrySetup.base}/api/mumro/article-metrics`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 Chrome/131.0" },
      body: JSON.stringify({ host: "swiadek-dziejow.pl", event_type: "pageview", path: `/retry-${i}` }),
    });
    assert.equal(r.status, 202);
  }

  // Wait for initial flush attempt to fail and re-queue batch
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(retrySetup.cms.getStats().pendingMetricsCount, 2, "Failed flush must re-queue batch");

  // Clear transient failure; retry timer must flush automatically with zero extra HTTP requests
  await fs.rm(rollupPath, { recursive: true, force: true });
  const deadline = Date.now() + 1500;
  let flushed = false;
  while (Date.now() < deadline) {
    if (retrySetup.cms.getStats().pendingMetricsCount === 0) {
      try {
        const persisted = JSON.parse(await fs.readFile(rollupPath, "utf8"));
        if (persisted?.hosts?.["swiadek-dziejow.pl"]?.pageviews === 2) {
          flushed = true;
          break;
        }
      } catch {
        // Retry still completing
      }
    }
    await new Promise((r) => setTimeout(r, 30));
  }
  assert.equal(flushed, true, "Metrics retry timer must persist re-queued events once I/O recovers");
});

test("Stage 2B GEO & SEO: /llms.txt, /llms-full.txt, htmlToMarkdown, dynamic sitemapIndexXml, unified @graph, key_facts, Zaktualizowano, semantic breadcrumbs, enriched RSS & AI bot filter", { timeout: 20000 }, async (t) => {
  // 1) Unit test htmlToMarkdown safety & fidelity
  const dirtyHtml = [
    '<nav><a href="/">Ukryte menu</a></nav>',
    '<script>alert("xss")</script>',
    "<style>.evil { display:none }</style>",
    "<h2>Przełom 1905</h2>",
    '<p>Wartość 2 &lt; 5 oraz 8 &gt; 3, a w tekście &lt;script&gt;alert(1)&lt;/script&gt; i <a href="/o-projekcie">link lokalny</a>.</p>',
    "<table><thead><tr><th>Rok</th><th>Zdarzenie</th></tr></thead><tbody><tr><td>966</td><td>Chrzest</td></tr></tbody></table>",
    '<figure><iframe src="https://www.youtube.com/embed/Bd5HwWzBNY0?start=45" title="Bitwa — mapa"></iframe><figcaption>Mapa bitwy — opis</figcaption></figure>',
    "<ul><li>Źródło pierwsze</li><li>Źródło drugie</li></ul>",
  ].join("\n");
  const md = htmlToMarkdown(dirtyHtml, { baseUrl: "https://swiadek-dziejow.pl" });
  assert.doesNotMatch(md, /<script/i, "htmlToMarkdown must never emit raw <script>");
  assert.doesNotMatch(md, /Ukryte menu/, "htmlToMarkdown must strip <nav>");
  assert.doesNotMatch(md, /\.evil/, "htmlToMarkdown must strip <style>");
  assert.match(md, /#### Przełom 1905/);
  assert.match(md, /2 < 5 oraz 8 > 3/);
  assert.match(md, /\[link lokalny\]\(https:\/\/swiadek-dziejow\.pl\/o-projekcie\)/);
  assert.match(md, /\| Rok \| Zdarzenie \|/);
  assert.match(md, /\| 966 \| Chrzest \|/);
  assert.match(md, /https:\/\/www\.youtube\.com\/watch\?v=Bd5HwWzBNY0&t=45/);
  assert.match(md, /- Źródło pierwsze/);

  // 2) Unit test extractArticleCitations (both metadata.sources and <h2>Źródła i bibliografia</h2>)
  const fromMeta = extractArticleCitations(
    { metadata: { sources: ["Archiwum Akt Nowych, sygn. 123", { title: "Muzeum Historii Polski", url: "https://muzhp.pl/" }] } },
    "<h2>Źródła i bibliografia</h2><ul><li>Ignorowane gdy metadata.sources podane</li></ul>",
  );
  assert.equal(fromMeta.length, 2);
  assert.match(fromMeta[0], /Archiwum Akt Nowych/);
  assert.match(fromMeta[1], /Muzeum Historii Polski – https:\/\/muzhp\.pl\//);

  const fromBody = extractArticleCitations(
    { metadata: {} },
    "<h2>Treść</h2><p>Tekst.</p><h2>Źródła i bibliografia</h2><ul><li>Józef Wiesław Dyskant, Cuszima 1905, MON</li><li>Dzieje.pl — kalendarium bitwy</li></ul>",
  );
  assert.deepEqual(fromBody, [
    "Józef Wiesław Dyskant, Cuszima 1905, MON",
    "Dzieje.pl – kalendarium bitwy",
  ]);

  // 3) Controlled-clock + custom temp htmlDir integration test
  const tempHtmlDir = await fs.mkdtemp(path.join(os.tmpdir(), "sd-html-sitemaps-"));
  t.after(() => fs.rm(tempHtmlDir, { recursive: true, force: true }));
  await fs.mkdir(path.join(tempHtmlDir, "historia-polski"), { recursive: true });
  await fs.mkdir(path.join(tempHtmlDir, "historia-technologii"), { recursive: true });
  await fs.writeFile(
    path.join(tempHtmlDir, "sitemap-pages.xml"),
    '<?xml version="1.0"?><urlset><url><loc>https://swiadek-dziejow.pl/</loc><lastmod>2026-12-23</lastmod></url><url><loc>https://swiadek-dziejow.pl/o-projekcie</loc><lastmod>2026-12-10</lastmod></url></urlset>',
  );
  // No <lastmod> tags -> must fall back to file mtime (YYYY-MM-DD)
  const hpSmPath = path.join(tempHtmlDir, "historia-polski", "sitemap-historia-polski.xml");
  await fs.writeFile(
    hpSmPath,
    '<?xml version="1.0"?><urlset><url><loc>https://swiadek-dziejow.pl/historia-polski/</loc></url></urlset>',
  );
  const fixedMtime = new Date("2026-12-19T08:00:00Z");
  await fs.utimes(hpSmPath, fixedMtime, fixedMtime);
  await fs.writeFile(
    path.join(tempHtmlDir, "historia-technologii", "sitemap.xml"),
    '<?xml version="1.0"?><urlset><url><loc>https://swiadek-dziejow.pl/historia-technologii</loc><lastmod>2026-12-20</lastmod></url></urlset>',
  );

  let mockNow = Date.parse("2026-12-23T10:00:00Z");
  const { base } = await startInProcessCms(
    t,
    [
      {
        external_id: "geo-pub",
        source_key: "geo:1",
        slug: "bitwa-pod-cuszima-geo",
        title: "Bitwa pod Cuszimą – analiza źródłowa",
        excerpt: "Kluczowe fakty i źródła z wojny rosyjsko-japońskiej.",
        featured_image: { url: "/assets/articles/enigma-social.jpg", alt: "Mapa bitwy", width: 1200, height: 630 },
        content_html: [
          "<h2>Przebieg operacji</h2>",
          "<p>II Eskadra Pacyfiku pokonała ponad 33 000 kilometrów przed starciem w Cieśninie Cuszimskiej.</p>",
          '<figure><iframe src="https://www.youtube.com/embed/Bd5HwWzBNY0" title="Cuszima — część 1"></iframe></figure>',
          '<figure><iframe src="https://www.youtube.com/embed/YEE7k9hQVOI" title="Kontekst geograficzny"></iframe></figure>',
          "<h2>Źródła i bibliografia</h2>",
          "<ul><li>Józef Wiesław Dyskant, Cuszima 1905, Wydawnictwo MON</li><li>Archiwum Marynarki Wojennej – raporty 1905</li></ul>",
        ].join("\n"),
        status: "published",
        published_at: "2026-12-10T10:00:00Z",
        updated_at: "2026-12-22T15:30:00Z",
        metadata: {
          tags: ["Bitwa pod Cuszimą", "Historia morska"],
          category: "Analiza współczesna",
          key_facts: [
            "Rejs II Eskadry Pacyfiku trwał 224 dni (33 000 km).",
            "Decydująca bitwa rozegrała się 27–28 maja 1905 roku.",
          ],
          faq: [
            { question: "Ile trwał rejs?", answer: "Dokładnie 224 dni od wyjścia z Lipawy." },
          ],
        },
      },
      {
        external_id: "geo-same-day",
        source_key: "geo:same",
        slug: "artykul-bez-aktualizacji",
        title: "Artykuł bez późniejszej aktualizacji",
        content_html: "<p>Krótki tekst historyczny.</p>",
        status: "published",
        published_at: "2026-12-20T10:00:00Z",
        updated_at: "2026-12-20T18:00:00Z",
      },
      {
        external_id: "geo-sched",
        source_key: "geo:sched",
        slug: "przyszly-artykul-geo",
        title: "Przyszły artykuł zaplanowany",
        excerpt: "Nie powinien wyciec przed datą publikacji.",
        content_html: "<p>Tajna treść przed premierą.</p>",
        status: "scheduled",
        scheduled_at: "2026-12-23T12:00:00Z",
        updated_at: "2026-12-23T09:00:00Z",
      },
      {
        external_id: "geo-draft",
        source_key: "geo:draft",
        slug: "ukryty-szkic-geo",
        title: "Ukryty szkic redakcyjny",
        content_html: "<p>Szkic roboczy.</p>",
        status: "draft",
        updated_at: "2026-12-23T09:30:00Z",
      },
    ],
    { nowFn: () => mockNow, htmlDir: tempHtmlDir },
  );

  // 3a) Dynamic /sitemap.xml derives static sub-sitemap <lastmod> from actual files (zero hardcoded 2026-12-01)
  const smResp1 = await fetch(`${base}/sitemap.xml`);
  assert.equal(smResp1.status, 200);
  const smXml1 = await smResp1.text();
  assert.match(smXml1, /<loc>https:\/\/swiadek-dziejow\.pl\/sitemap-pages\.xml<\/loc><lastmod>2026-12-23<\/lastmod>/);
  assert.match(
    smXml1,
    /<loc>https:\/\/swiadek-dziejow\.pl\/historia-polski\/sitemap-historia-polski\.xml<\/loc><lastmod>2026-12-19<\/lastmod>/,
  );
  assert.match(
    smXml1,
    /<loc>https:\/\/swiadek-dziejow\.pl\/historia-technologii\/sitemap\.xml<\/loc><lastmod>2026-12-20<\/lastmod>/,
  );
  assert.doesNotMatch(smXml1, /2026-12-01/);

  // Updating static sitemap file on disk immediately updates /sitemap.xml lastmod and ETag
  await fs.writeFile(
    path.join(tempHtmlDir, "sitemap-pages.xml"),
    '<?xml version="1.0"?><urlset><url><loc>https://swiadek-dziejow.pl/</loc><lastmod>2026-12-29</lastmod></url></urlset>',
  );
  const smResp2 = await fetch(`${base}/sitemap.xml`, {
    headers: { "If-None-Match": smResp1.headers.get("etag") },
  });
  assert.equal(smResp2.status, 200);
  assert.match(
    await smResp2.text(),
    /<loc>https:\/\/swiadek-dziejow\.pl\/sitemap-pages\.xml<\/loc><lastmod>2026-12-29<\/lastmod>/,
  );

  // 3b) /llms.txt and /llms-full.txt headers, content, draft/future exclusion, ETag 304, HEAD, 301 & scheduled clock
  const llmsResp = await fetch(`${base}/llms.txt`);
  assert.equal(llmsResp.status, 200);
  assert.equal(llmsResp.headers.get("content-type"), "text/markdown; charset=utf-8");
  assert.equal(llmsResp.headers.get("cache-control"), "public, max-age=600, stale-while-revalidate=3600");
  assert.equal(llmsResp.headers.get("x-robots-tag"), null, "/llms.txt must NOT set X-Robots-Tag: noindex");
  assert.equal(llmsResp.headers.get("x-content-type-options"), "nosniff");
  const llmsEtag = llmsResp.headers.get("etag");
  assert.ok(llmsEtag);
  const llmsBody = await llmsResp.text();
  assert.ok(llmsBody.startsWith("# Świadek Dziejów"), "/llms.txt must start with # Świadek Dziejów");
  assert.match(llmsBody, /https:\/\/swiadek-dziejow\.pl\/o-projekcie#zrodla/);
  assert.match(llmsBody, /Historia Polski \(22 rozdziały, V–X w\. – 1989\)/);
  assert.match(llmsBody, /Historia Technologii \(10 epok\)/);
  assert.match(llmsBody, /https:\/\/atlas\.swiadek-dziejow\.pl\//);
  assert.match(llmsBody, /https:\/\/swiadek-dziejow\.pl\/milionerzy-1923/);
  assert.match(llmsBody, /https:\/\/swiadek-dziejow\.pl\/wielki-trebusz/);
  assert.match(llmsBody, /https:\/\/swiadek-dziejow\.pl\/warsztat-historyczny/);
  assert.match(llmsBody, /https:\/\/www\.youtube\.com\/@swiadek_dziejow/);
  assert.match(llmsBody, /bitwa-pod-cuszima-geo\)\s+\[Analiza współczesna\]/);
  assert.doesNotMatch(llmsBody, /przyszly-artykul-geo/, "Future scheduled article must not appear in /llms.txt");
  assert.doesNotMatch(llmsBody, /ukryty-szkic-geo/, "Draft article must not appear in /llms.txt");
  assert.doesNotMatch(llmsBody, /<script/i);
  assert.doesNotMatch(llmsBody, /partystage\.(?:pl|fun)/i);

  // Conditional 304, HEAD, trailing-slash 301, and 405 on /llms.txt
  assert.equal((await fetch(`${base}/llms.txt`, { headers: { "If-None-Match": llmsEtag } })).status, 304);
  const llmsHead = await fetch(`${base}/llms.txt`, { method: "HEAD" });
  assert.equal(llmsHead.status, 200);
  assert.equal(await llmsHead.text(), "");
  assert.equal((await fetch(`${base}/llms.txt`, { method: "POST" })).status, 405);
  const llmsSlash = await fetch(`${base}/llms.txt/`, { redirect: "manual" });
  assert.equal(llmsSlash.status, 301);
  assert.equal(llmsSlash.headers.get("location"), "/llms.txt");

  const fullResp = await fetch(`${base}/llms-full.txt`);
  assert.equal(fullResp.status, 200);
  assert.equal(fullResp.headers.get("content-type"), "text/markdown; charset=utf-8");
  assert.equal(fullResp.headers.get("cache-control"), "public, max-age=1800, stale-while-revalidate=3600");
  assert.equal(fullResp.headers.get("x-robots-tag"), null);
  const fullEtag = fullResp.headers.get("etag");
  const fullBody = await fullResp.text();
  assert.ok(fullBody.startsWith("# Świadek Dziejów"));
  assert.match(fullBody, /### Bitwa pod Cuszimą – analiza źródłowa/);
  assert.match(fullBody, /#### Najważniejsze fakty/);
  assert.match(fullBody, /Rejs II Eskadry Pacyfiku trwał 224 dni/);
  assert.match(fullBody, /#### Najczęstsze pytania \(FAQ\)/);
  assert.match(fullBody, /Dokładnie 224 dni od wyjścia z Lipawy/);
  assert.match(fullBody, /https:\/\/www\.youtube\.com\/watch\?v=Bd5HwWzBNY0/);
  assert.doesNotMatch(fullBody, /przyszly-artykul-geo/);
  assert.doesNotMatch(fullBody, /ukryty-szkic-geo/);
  assert.doesNotMatch(fullBody, /<script/i);
  assert.doesNotMatch(fullBody, /partystage\.(?:pl|fun)/i);
  assert.equal((await fetch(`${base}/llms-full.txt`, { headers: { "If-None-Match": fullEtag } })).status, 304);

  // Advance clock past scheduled_at -> both /llms.txt and /llms-full.txt invalidate ETag & include scheduled article
  mockNow = Date.parse("2026-12-23T12:00:05Z");
  const llmsAfter = await fetch(`${base}/llms.txt`, { headers: { "If-None-Match": llmsEtag } });
  assert.equal(llmsAfter.status, 200);
  assert.notEqual(llmsAfter.headers.get("etag"), llmsEtag);
  const llmsAfterText = await llmsAfter.text();
  assert.match(llmsAfterText, /przyszly-artykul-geo/);
  assert.doesNotMatch(llmsAfterText, /ukryty-szkic-geo/);

  const fullAfter = await fetch(`${base}/llms-full.txt`, { headers: { "If-None-Match": fullEtag } });
  assert.equal(fullAfter.status, 200);
  assert.match(await fullAfter.text(), /Tajna treść przed premierą\./);

  // 3c) Article page GEO template, unified @graph, multi-video SeekToAction, key_facts, Zaktualizowano & semantic breadcrumbs
  const artHtml = await (await fetch(`${base}/artykuly-historyczne/bitwa-pod-cuszima-geo`)).text();
  assert.match(
    artHtml,
    /<nav class="breadcrumb breadcrumbs" aria-label="Ścieżka nawigacji">\s*<ol>\s*<li><a href="\/">Świadek Dziejów<\/a><\/li>\s*<li><a href="\/artykuly-historyczne">Artykuły historyczne<\/a><\/li>\s*<li><span aria-current="page">Bitwa pod Cuszimą – analiza źródłowa<\/span><\/li>\s*<\/ol>\s*<\/nav>/,
  );
  assert.match(artHtml, /<aside class="key-facts wrap" aria-label="Najważniejsze fakty">\s*<h2>W skrócie – najważniejsze fakty<\/h2>/);
  assert.match(artHtml, /Zaktualizowano: <time datetime="2026-12-22T15:30:00\.000Z">22 grudnia 2026<\/time>/);
  assert.match(artHtml, /<a href="\/o-projekcie#zrodla">Metodologia i źródła<\/a>/);
  assert.match(artHtml, /<meta property="article:section" content="Analiza współczesna">/);
  assert.match(artHtml, /<meta property="article:tag" content="Bitwa pod Cuszimą">/);
  assert.match(artHtml, /<meta property="article:tag" content="Historia morska">/);

  // Same-day updated article must NOT show Zaktualizowano
  const sameDayHtml = await (await fetch(`${base}/artykuly-historyczne/artykul-bez-aktualizacji`)).text();
  assert.doesNotMatch(sameDayHtml, /Zaktualizowano:/);

  // Unified @graph assertions
  const { scripts, nodes } = extractJsonLdNodes(artHtml);
  assert.equal(scripts.length, 1);
  const orgNode = nodes.find((n) => n["@type"] === "Organization");
  const artNode = nodes.find((n) => n["@type"] === "Article");
  const videoNodes = nodes.filter((n) => n["@type"] === "VideoObject");
  const faqNode = nodes.find((n) => n["@type"] === "FAQPage");
  assert.equal(orgNode["@id"], "https://swiadek-dziejow.pl/#organization");
  assert.equal(orgNode.publishingPrinciples, "https://swiadek-dziejow.pl/o-projekcie#zrodla");
  assert.ok(orgNode.knowsAbout.includes("Historia Polski"));
  assert.equal(artNode["@id"], "https://swiadek-dziejow.pl/artykuly-historyczne/bitwa-pod-cuszima-geo#article");
  assert.equal(artNode.articleSection, "Analiza współczesna");
  assert.equal(artNode.isAccessibleForFree, true);
  assert.equal(artNode.isPartOf["@id"], "https://swiadek-dziejow.pl/artykuly-historyczne#collection");
  assert.deepEqual(artNode.speakable.cssSelector, [".article-head h1", ".article-standfirst", ".key-facts"]);
  assert.equal(artNode.citation.length, 2);
  assert.equal(videoNodes.length, 2, "Expected 2 VideoObject nodes for 2 embedded YouTube videos");
  assert.deepEqual(artNode.video, [
    { "@id": "https://swiadek-dziejow.pl/artykuly-historyczne/bitwa-pod-cuszima-geo#video" },
    { "@id": "https://swiadek-dziejow.pl/artykuly-historyczne/bitwa-pod-cuszima-geo#video-2" },
  ]);
  assert.equal(videoNodes[0].potentialAction["@type"], "SeekToAction");
  assert.equal(videoNodes[1].potentialAction["@type"], "SeekToAction");
  assert.equal(faqNode, undefined, "FAQPage must stay omitted unless metadata.faq_schema === true");

  // Index collectionIndexJsonLd uses Organization + CollectionPage + BreadcrumbList in @graph
  const indexHtml = await (await fetch(`${base}/artykuly-historyczne`)).text();
  const { nodes: indexNodes } = extractJsonLdNodes(indexHtml);
  const indexOrgNode = indexNodes.find((n) => n["@type"] === "Organization");
  const collectionNode = indexNodes.find((n) => n["@type"] === "CollectionPage");
  assert.ok(indexOrgNode, "Index @graph must include Organization node referenced by CollectionPage.publisher");
  assert.equal(indexOrgNode["@id"], "https://swiadek-dziejow.pl/#organization");
  assert.equal(indexOrgNode.publishingPrinciples, "https://swiadek-dziejow.pl/o-projekcie#zrodla");
  assert.equal(collectionNode["@id"], "https://swiadek-dziejow.pl/artykuly-historyczne#collection");
  assert.equal(collectionNode.isPartOf["@id"], "https://swiadek-dziejow.pl/#website");
  assert.equal(collectionNode.publisher["@id"], "https://swiadek-dziejow.pl/#organization");
  assert.match(collectionNode.description, /Świadka Dziejów – eseje/);

  // 3d) Validation of metadata.key_facts, metadata.faq_schema & metadata.sources via POST /api/mumro/articles
  for (const [id, metadata] of [
    ["bad-kf-too-many", { key_facts: Array.from({ length: 9 }, (_, i) => `Fakt ${i}`) }],
    ["bad-kf-too-long", { key_facts: ["x".repeat(285)] }],
    ["bad-kf-empty", { key_facts: ["   "] }],
    ["bad-faq-schema", { faq_schema: "yes" }],
    ["bad-sources", { sources: [{ title: "Bad", url: "https://127.0.0.1/internal" }] }],
  ]) {
    const r = await fetch(`${base}/api/mumro/articles`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
      body: JSON.stringify({ site: { id: "geo" }, article: { id, title: "Test", status: "publish", metadata } }),
    });
    assert.equal(r.status, 422, `Expected 422 for ${id}`);
  }

  // 3e) Enriched RSS 2.0 (/artykuly-historyczne/feed.xml)
  const rssXml = await (await fetch(`${base}/artykuly-historyczne/feed.xml`)).text();
  assert.match(rssXml, /xmlns:atom="http:\/\/www\.w3\.org\/2005\/Atom"/);
  assert.match(rssXml, /xmlns:dc="http:\/\/purl\.org\/dc\/elements\/1\.1\/"/);
  assert.match(
    rssXml,
    /<atom:link href="https:\/\/swiadek-dziejow\.pl\/artykuly-historyczne\/feed\.xml" rel="self" type="application\/rss\+xml"\/>/,
  );
  assert.match(rssXml, /<lastBuildDate>[^<]+GMT<\/lastBuildDate>/);
  assert.match(rssXml, /<dc:creator>Grzegorz Stuczyński<\/dc:creator>/);
  assert.match(rssXml, /<category>Bitwa pod Cuszimą<\/category>/);
  assert.match(rssXml, /<category>Historia morska<\/category>/);
  assert.match(
    rssXml,
    /<enclosure url="https:\/\/swiadek-dziejow\.pl\/assets\/articles\/enigma-social\.jpg" length="0" type="image\/jpeg"\/>/,
  );

  // 3f) AI search bots ignored by /api/mumro/article-metrics
  for (const botUa of [
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0",
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0",
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; PerplexityBot/1.0",
    "Perplexity-User/1.0",
    "Claude-SearchBot/1.0",
    "Claude-User/1.0",
    "Google-Extended/1.0",
    "Applebot-Extended/0.3",
  ]) {
    const r = await fetch(`${base}/api/mumro/article-metrics`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": botUa },
      body: JSON.stringify({ host: "swiadek-dziejow.pl", event_type: "pageview", path: "/" }),
    });
    assert.equal(r.status, 202, `Expected 202 ignored for ${botUa}`);
    assert.deepEqual(await r.json(), { ok: true, ignored: "bot" }, `Expected bot ignore for ${botUa}`);
  }
  const rollupAfterBots = await (
    await fetch(`${base}/api/mumro/article-metrics`, {
      headers: { Authorization: "Bearer test-only-secret" },
    })
  ).json();
  assert.equal(rollupAfterBots.hosts["swiadek-dziejow.pl"].pageviews, 0, "AI bots must not inflate pageviews");
});

test("Stage 2B review fixes (#43/#44): htmlToMarkdown no double-processing, FAQ dedupe in /llms-full.txt, multi-heading/prose-link citations & normalizeMetadata sources SSRF guard", { timeout: 15000 }, async (t) => {
  // 1) htmlToMarkdown must NOT convert escaped &lt;a&gt; text into active Markdown links or strip <meta> inside <code>
  const escapedLinkMd = htmlToMarkdown(
    '<p>Przykład: &lt;a href="https://evil.example/phish"&gt;kliknij&lt;/a&gt;</p>',
  );
  assert.doesNotMatch(escapedLinkMd, /\[kliknij\]\(https:\/\/evil\.example\/phish\)/);
  assert.equal(escapedLinkMd, 'Przykład: <a href="https://evil.example/phish">kliknij</a>');

  const codeTagMd = htmlToMarkdown(
    '<p>Użyj <code>&lt;meta name="robots"&gt;</code> oraz <strong><code>&lt;link rel="canonical"&gt;</code></strong> w nagłówku.</p>',
  );
  assert.equal(
    codeTagMd,
    'Użyj `<meta name="robots">` oraz **`<link rel="canonical">`** w nagłówku.',
  );

  // Bare top-level HTML outside <p> still converts cleanly alongside stashed blocks
  const mixedMd = htmlToMarkdown('<p>Akapit 1</p><div><strong>Wstęp</strong> i <a href="/o-projekcie">opis</a></div>');
  assert.match(mixedMd, /Akapit 1/);
  assert.match(mixedMd, /\*\*Wstęp\*\* i \[opis\]\(https:\/\/swiadek-dziejow\.pl\/o-projekcie\)/);

  // 2) extractArticleCitations: earlier prose heading containing "źródłach" must NOT hide terminal "Źródła i bibliografia"
  const multiHeadingCitations = extractArticleCitations(
    { metadata: {} },
    [
      "<h2>Mieszko pojawia się w źródłach</h2>",
      "<p>Pierwszy historyczny władca Polan pojawia się u Widukinda.</p>",
      "<h2>Źródła i bibliografia</h2>",
      '<ul><li><a href="https://muzhp.pl/kalendarium/chrzest-mieszka-i">Muzeum Historii Polski, „Chrzest Mieszka I”</a></li><li>Polona, kronika Widukinda z Korbei</li></ul>',
    ].join("\n"),
  );
  assert.deepEqual(multiHeadingCitations, [
    "Muzeum Historii Polski, „Chrzest Mieszka I”",
    "Polona, kronika Widukinda z Korbei",
  ]);

  // Terminal dedicated bibliography with <p> prose links (no <li>) extracts external https:// citations & skips internal links
  const proseBibCitations = extractArticleCitations(
    { metadata: {} },
    [
      "<h2>Źródła i bibliografia</h2>",
      '<p>Opracowano na podstawie <a href="https://en.wikipedia.org/wiki/Marian_Rejewski">biografii Mariana Rejewskiego</a>, <a href="https://history.blog.gov.uk/enigma">archiwum rządowego UK</a> oraz <a href="https://swiadek-dziejow.pl/o-projekcie">strony projektu</a> i <a href="https://127.0.0.1/local">lokalnego linku</a>.</p>',
    ].join("\n"),
  );
  assert.deepEqual(proseBibCitations, [
    "biografii Mariana Rejewskiego – https://en.wikipedia.org/wiki/Marian_Rejewski",
    "archiwum rządowego UK – https://history.blog.gov.uk/enigma",
  ]);

  // 3) Live integration: FAQ dedupe in /llms-full.txt + normalizeMetadata SSRF guard on disk-loaded metadata.sources
  const { base } = await startInProcessCms(t, [
    {
      external_id: "faq-in-body",
      source_key: "rev:1",
      slug: "artykul-z-faq-w-tresci",
      title: "Artykuł z FAQ w treści",
      content_html: [
        "<h2>Wstęp</h2><p>Tekst historyczny.</p>",
        "<h2>Najczęściej zadawane pytania (FAQ)</h2>",
        "<p><strong>Pytanie pierwsze?</strong> Odpowiedź pierwsza z treści.</p>",
      ].join("\n"),
      status: "published",
      published_at: "2026-12-20T10:00:00Z",
      metadata: {
        faq: [{ question: "Pytanie pierwsze?", answer: "Odpowiedź pierwsza z metadanych." }],
        sources: [
          { title: "Wewnętrzny serwer", url: "https://127.0.0.1/secret" },
          { title: "Muzeum Historii Polski", url: "https://muzhp.pl/artykul" },
        ],
      },
    },
  ]);

  const fullMd = await (await fetch(`${base}/llms-full.txt`)).text();
  const faqHeadingMatches = fullMd.match(/^####\s+.*FAQ/gm) || [];
  assert.equal(faqHeadingMatches.length, 1, "Must not duplicate FAQ section when content_html already includes FAQ heading");
  assert.doesNotMatch(fullMd, /#### Najczęstsze pytania \(FAQ\)/);
  assert.doesNotMatch(fullMd, /Odpowiedź pierwsza z metadanych\./);
  assert.match(fullMd, /Odpowiedź pierwsza z treści\./);
  assert.doesNotMatch(fullMd, /127\.0\.0\.1/, "normalizeMetadata must strip private/local metadata.sources[].url");
  assert.match(fullMd, /\[Muzeum Historii Polski\]\(https:\/\/muzhp\.pl\/artykul\)/);

  const artHtml = await (await fetch(`${base}/artykuly-historyczne/artykul-z-faq-w-tresci`)).text();
  const artNode = extractJsonLdNodes(artHtml).nodes.find((n) => n["@type"] === "Article");
  assert.deepEqual(artNode.citation, [
    "Wewnętrzny serwer",
    "Muzeum Historii Polski – https://muzhp.pl/artykul",
  ]);
});
