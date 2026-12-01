import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("public copy, imports and the article script use consistent punctuation and CSP", { timeout: 15000 }, async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "sd-cms-test-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dataDir, "articles.json"), JSON.stringify([{
    external_id: "existing", source_key: "test:existing", slug: "existing",
    title: "Historia \u2014 pamięć", excerpt: "Opis &mdash; kontekst",
    content_html: "<h2>Rozdział</h2><p>Fakt &#8212; interpretacja</p><p><a href='https://www.youtube.com/watch?v=7BHBd5FdgeM'>Film</a></p>",
    status: "published", published_at: "2026-01-01T12:00:00Z", metadata: {},
  }]));
  const child = spawn(process.execPath, [fileURLToPath(new URL("./server.js", import.meta.url))], {
    env: { ...process.env, HOST: "127.0.0.1", PORT: "0", ARTICLES_DATA_DIR: dataDir, MUMRO_CMS_SECRET: "test-only-secret" },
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
    const timer = setTimeout(() => reject(new Error("CMS startup timed out")), 5000);
    child.once("error", reject);
    child.once("exit", () => { clearTimeout(timer); reject(new Error("CMS exited before startup")); });
    child.stdout.on("data", (data) => {
      const match = String(data).match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) { clearTimeout(timer); resolve(match[0]); }
    });
  });
  const response = await fetch(`${base}/artykuly-historyczne/existing`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Historia - pamięć/);
  assert.match(html, /Fakt - interpretacja/);
  assert.doesNotMatch(html, /\u2014|&mdash;|&#8212;/);
  assert.match(html, /data-yt="7BHBd5FdgeM"/);
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
  const hash = createHash("sha256").update(script).digest("base64");
  const scriptPolicy = response.headers.get("content-security-policy").split(";").find((part) => part.trim().startsWith("script-src "));
  assert.ok(scriptPolicy.includes(`'sha256-${hash}'`));
  assert.ok(!scriptPolicy.includes("'unsafe-inline'"));

  const structured = [...html.matchAll(/<script type="application\/ld\+json">([^<]+)<\/script>/g)]
    .map((entry) => JSON.parse(entry[1]));
  const [article, breadcrumbs] = structured;
  assert.equal(article["@type"], "Article");
  assert.equal(article.datePublished, "2026-01-01T12:00:00.000Z");
  assert.equal(breadcrumbs["@type"], "BreadcrumbList");
  assert.equal(breadcrumbs.itemListElement.at(-1).item, article.mainEntityOfPage["@id"]);
  assert.match(html, /<time datetime="2026-01-01T12:00:00.000Z">/);

  for (const [alias, canonical] of [
    ["/artykuly-historyczne/?utm_source=test", "/artykuly-historyczne?utm_source=test"],
    ["/artykuly-historyczne/existing/", "/artykuly-historyczne/existing"],
    ["/artykuly-historyczne/%65xisting", "/artykuly-historyczne/existing"],
  ]) {
    const redirect = await fetch(base + alias, { redirect: "manual" });
    assert.equal(redirect.status, 301);
    assert.equal(redirect.headers.get("location"), canonical);
  }

  const sitemap = await (await fetch(`${base}/artykuly-historyczne/sitemap.xml`)).text();
  assert.match(sitemap, /<loc>[^<]+\/artykuly-historyczne<\/loc>\s*<\/url>/);
  assert.match(sitemap, /<lastmod>2026-01-01T12:00:00.000Z<\/lastmod>/);

  const feed = await (await fetch(`${base}/artykuly-historyczne/feed.json`)).json();
  assert.equal(feed.items[0].title, "Historia - pamięć");
  assert.equal(feed.items[0].excerpt, "Opis - kontekst");
  const xml = await (await fetch(`${base}/artykuly-historyczne/feed.xml`)).text();
  assert.match(xml, /Historia - pamięć/);

  const result = await fetch(`${base}/api/mumro/articles`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
    body: JSON.stringify({
      site: { id: "test" },
      article: { id: "new", title: "Nowy \u2014 tekst", slug: "nowy-tekst", status: "draft", excerpt: "Opis &#x2014; dalej", content_html: "<p>Treść &mdash; ciąg dalszy</p>" },
    }),
  });
  assert.equal(result.status, 200);
  const saved = JSON.parse(await fs.readFile(path.join(dataDir, "articles.json"), "utf8"));
  const imported = saved.find((article) => article.slug === "nowy-tekst");
  assert.equal(imported.title, "Nowy - tekst");
  assert.equal(imported.excerpt, "Opis - dalej");
  assert.equal(imported.content_html, "<p>Treść - ciąg dalszy</p>");
  assert.equal(imported.status, "draft");
  const draft = await fetch(`${base}/artykuly-historyczne/nowy-tekst/`, { redirect: "manual" });
  assert.equal(draft.status, 404);
  const errorPage = await draft.text();
  assert.match(errorPage, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(errorPage, /rel="canonical"/);
  assert.doesNotMatch(await (await fetch(`${base}/artykuly-historyczne/sitemap.xml`)).text(), /nowy-tekst/);
});
