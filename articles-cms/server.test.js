import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { sanitizeHtml } from "./sanitize-html.js";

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
  assert.match(html, /<meta property="og:image:width" content="1200">/);
  assert.match(html, /<meta property="og:image:height" content="630">/);
  assert.match(html, /<p class="article-standfirst">Opis – kontekst<\/p>/);
  assert.match(html, /Fakt – interpretacja/);
  assert.match(html, /src="\/assets\/sd-analytics\.js\?v=20261201"/);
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

  const structured = [...html.matchAll(/<script type="application\/ld\+json">([^<]+)<\/script>/g)].map((entry) =>
    JSON.parse(entry[1]),
  );
  const types = structured.map((item) => item["@type"]);
  assert.deepEqual(types, ["Article", "BreadcrumbList", "VideoObject", "FAQPage"]);
  const [articleSchema, breadcrumbs, videoSchema, faqSchema] = structured;
  assert.equal(articleSchema.datePublished, "2026-01-01T12:00:00.000Z");
  assert.equal(articleSchema.author["@type"], "Person");
  assert.equal(articleSchema.author["@id"], "https://swiadek-dziejow.pl/o-projekcie#autor");
  assert.equal(breadcrumbs.itemListElement.at(-1).item, articleSchema.mainEntityOfPage["@id"]);
  assert.equal(videoSchema.embedUrl, "https://www.youtube-nocookie.com/embed/7BHBd5FdgeM");
  assert.equal(faqSchema.mainEntity[0].name, "Kiedy wydano dokument?");

  for (const [alias, canonical] of [
    ["/artykuly-historyczne/?utm_source=test", "/artykuly-historyczne?utm_source=test"],
    ["/artykuly-historyczne/existing/", "/artykuly-historyczne/existing"],
    ["/artykuly-historyczne/%65xisting", "/artykuly-historyczne/existing"],
  ]) {
    const redirect = await fetch(base + alias, { redirect: "manual" });
    assert.equal(redirect.status, 301);
    assert.equal(redirect.headers.get("location"), canonical);
  }

  // Index CollectionPage JSON-LD and tag/query filter
  const indexHtml = await (await fetch(`${base}/artykuly-historyczne`)).text();
  assert.match(indexHtml, /"@type":"CollectionPage"/);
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

  // Deep check on new SEO articles (VideoObject with Clip hasPart + thumbnailUrl array + FAQPage + og:image:alt)
  for (const [slug, ytId] of [
    ["ii-eskadra-pacyfiku-bitwa-pod-cuszima-1904-1905", "Bd5HwWzBNY0"],
    ["5-najbardziej-pechowych-miejsc-na-swiecie", "YEE7k9hQVOI"],
  ]) {
    const html = await (await fetch(`${base}/artykuly-historyczne/${slug}`)).text();
    assert.match(html, new RegExp(`data-yt="${ytId}"`));
    assert.match(html, /property="og:image:alt" content="[^"]{15,}"/);

    const schemas = [...html.matchAll(/<script type="application\/ld\+json">([^<]+)<\/script>/g)].map((m) =>
      JSON.parse(m[1]),
    );
    const videoSchema = schemas.find((s) => s["@type"] === "VideoObject");
    const faqSchema = schemas.find((s) => s["@type"] === "FAQPage");
    assert.ok(videoSchema, `Missing VideoObject on ${slug}`);
    assert.ok(faqSchema, `Missing FAQPage on ${slug}`);
    assert.ok(Array.isArray(videoSchema.thumbnailUrl) && videoSchema.thumbnailUrl.length >= 2);
    assert.ok(Array.isArray(videoSchema.hasPart) && videoSchema.hasPart.length >= 4, `Expected Clip chapters on ${slug}`);
    assert.equal(videoSchema.hasPart[0]["@type"], "Clip");
    assert.equal(typeof videoSchema.hasPart[0].startOffset, "number");
    assert.ok(faqSchema.mainEntity.length >= 5, `Expected >=5 FAQ entries on ${slug}`);
  }

  // Verify POST /api/mumro/articles accepts an enriched payload with metadata.video.hasPart + metadata.faq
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
        metadata: cuszima.metadata,
      },
    }),
  });
  assert.equal(apiRes.status, 200);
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
