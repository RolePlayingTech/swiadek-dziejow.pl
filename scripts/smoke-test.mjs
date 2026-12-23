#!/usr/bin/env node
// Post-deploy & CI HTTP smoke test for Świadek Dziejów.
// Exercises 200 OK routes, canonical 301 redirects, 404 + noindex, RSS/JSON/sitemap,
// security headers, CSP SHA-256 script hash, and optional satellite upstreams.

import { createHash } from "node:crypto";

function parseArgs(argv) {
  const opts = {
    baseUrl: (process.env.SMOKE_BASE_URL || "https://swiadek-dziejow.pl").replace(/\/+$/, ""),
    atlasUrl: (process.env.SMOKE_ATLAS_URL || "https://atlas.swiadek-dziejow.pl").replace(/\/+$/, ""),
    checkUpstreams: false,
    requireHsts: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--base-url" && argv[i + 1]) opts.baseUrl = argv[++i].replace(/\/+$/, "");
    else if (a === "--atlas-url" && argv[i + 1]) opts.atlasUrl = argv[++i].replace(/\/+$/, "");
    else if (a === "--check-upstreams") opts.checkUpstreams = true;
    else if (a === "--require-hsts") opts.requireHsts = true;
  }
  return opts;
}

const failures = [];
const results = [];

async function check(name, fn) {
  try {
    await fn();
    results.push({ name, status: "PASS" });
  } catch (err) {
    failures.push({ name, error: err.message });
    results.push({ name, status: "FAIL", error: err.message });
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function collectJsonLdNodes(parsed, out = []) {
  if (!parsed || typeof parsed !== "object") return out;
  if (Array.isArray(parsed)) {
    for (const item of parsed) collectJsonLdNodes(item, out);
    return out;
  }
  out.push(parsed);
  if (Array.isArray(parsed["@graph"])) {
    collectJsonLdNodes(parsed["@graph"], out);
  }
  return out;
}

function extractArticleCardHrefs(html) {
  return [...html.matchAll(/<a\b[^>]*\bhref="(\/artykuly-historyczne\/[^"?#]+)"[^>]*\bdata-article-item\b/g)]
    .map((m) => m[1])
    .sort();
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const base = opts.baseUrl;

  for (const route of [
    "/",
    "/o-projekcie",
    "/warsztat-historyczny",
    "/historia-polski/",
    "/historia-technologii",
    "/historia-technologii/era-atomowa-i-kosmiczna",
    "/artykuly-historyczne",
  ]) {
    await check(`GET ${route} -> 200 + canonical + CSP & security headers`, async () => {
      const resp = await fetch(`${base}${route}`, { redirect: "manual" });
      assert(resp.status === 200, `Expected 200, got ${resp.status}`);
      const html = await resp.text();
      assert(html.includes('rel="canonical"'), `Missing canonical link on ${route}`);
      assert(resp.headers.get("x-content-type-options") === "nosniff", `Missing X-Content-Type-Options: nosniff on ${route}`);
      assert(Boolean(resp.headers.get("content-security-policy")), `Missing Content-Security-Policy on ${route}`);
      if (opts.requireHsts) {
        assert(Boolean(resp.headers.get("strict-transport-security")), `Missing HSTS on ${route}`);
      }
      if (route === "/") {
        assert(html.includes("/historia-technologii"), "Homepage missing /historia-technologii link");
        assert(html.includes("/milionerzy-1923"), "Homepage missing /milionerzy-1923 link");
        assert(html.includes("/wielki-trebusz"), "Homepage missing /wielki-trebusz link");
      }
    });
  }

  for (const [alias, expectedSuffix] of [
    ["/index.html", "/"],
    ["/o-projekcie.html", "/o-projekcie"],
    ["/o-projekcie/", "/o-projekcie"],
    ["/warsztat-historyczny.html", "/warsztat-historyczny"],
    ["/warsztat-historyczny/", "/warsztat-historyczny"],
    ["/historia-polski", "/historia-polski/"],
    ["/artykuly-historyczne/?utm_source=smoke", "/artykuly-historyczne?utm_source=smoke"],
  ]) {
    await check(`301 redirect ${alias} -> ${expectedSuffix}`, async () => {
      const resp = await fetch(`${base}${alias}`, { redirect: "manual" });
      assert(resp.status === 301, `Expected 301, got ${resp.status}`);
      const loc = resp.headers.get("location") || "";
      assert(
        loc === expectedSuffix || loc === `https://swiadek-dziejow.pl${expectedSuffix}`,
        `Unexpected Location header: ${loc}`,
      );
    });
  }

  for (const missing of [
    "/nie-istnieje-smoke-404",
    "/artykuly-historyczne/nie-istnieje-smoke-404",
    "/historia-polski/404",
    "/historia-technologii/nieistnieje-404",
  ]) {
    await check(`404 + noindex on ${missing}`, async () => {
      const resp = await fetch(`${base}${missing}`, { redirect: "manual" });
      assert(resp.status === 404, `Expected 404, got ${resp.status}`);
      const html = await resp.text();
      assert(html.includes("noindex"), `Missing noindex on ${missing}`);
      assert(!html.includes('rel="canonical"'), `404 page ${missing} must not include canonical`);
      if (missing === "/artykuly-historyczne/nie-istnieje-smoke-404") {
        const robotsHdr = (resp.headers.get("x-robots-tag") || "").toLowerCase();
        const ccHdr = (resp.headers.get("cache-control") || "").toLowerCase();
        assert(robotsHdr.includes("noindex"), `Missing X-Robots-Tag: noindex on ${missing} (got "${robotsHdr}")`);
        assert(ccHdr.includes("no-store"), `Missing Cache-Control: no-store on ${missing} (got "${ccHdr}")`);
      }
    });
  }

  const metricsAuthLabel = opts.requireHsts ? "401" : "401/503";
  await check(`Metrics API auth (${metricsAuthLabel}) & foreign Origin CORS block (403)`, async () => {
    const unauth = await fetch(`${base}/api/mumro/article-metrics`, { redirect: "manual" });
    if (opts.requireHsts) {
      assert(
        unauth.status === 401,
        `Expected 401 on unauthenticated GET /api/mumro/article-metrics, got ${unauth.status}`,
      );
    } else {
      assert(
        unauth.status === 401 || unauth.status === 503,
        `Expected 401 or 503 on unauthenticated GET /api/mumro/article-metrics, got ${unauth.status}`,
      );
    }

    const badOrigin = await fetch(`${base}/api/mumro/article-metrics`, {
      method: "POST",
      headers: {
        Origin: "https://evil.example",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ host: "swiadek-dziejow.pl", event_type: "pageview", path: "/" }),
      redirect: "manual",
    });
    assert(badOrigin.status === 403, `Expected 403 on foreign Origin POST /api/mumro/article-metrics, got ${badOrigin.status}`);
  });

  let firstSlug = null;
  await check("CMS feed.json, feed.xml, sitemap.xml & robots.txt", async () => {
    const feedResp = await fetch(`${base}/artykuly-historyczne/feed.json`, { redirect: "manual" });
    assert(feedResp.status === 200, `feed.json returned ${feedResp.status}`);
    const feed = await feedResp.json();
    assert(Array.isArray(feed.items), "feed.json items is not an array");
    if (feed.items.length > 0) firstSlug = feed.items[0].slug;

    const rssResp = await fetch(`${base}/artykuly-historyczne/feed.xml`, { redirect: "manual" });
    assert(rssResp.status === 200, `feed.xml returned ${rssResp.status}`);
    const rss = await rssResp.text();
    assert(rss.includes("<rss"), "Invalid RSS XML");
    assert(rss.includes("xmlns:atom"), "RSS feed.xml missing xmlns:atom");
    assert(rss.includes("<atom:link") && rss.includes('rel="self"'), 'RSS feed.xml missing <atom:link rel="self">');
    assert(rss.includes("<lastBuildDate>"), "RSS feed.xml missing <lastBuildDate>");

    const smIndexResp = await fetch(`${base}/sitemap.xml`, { redirect: "manual" });
    assert(smIndexResp.status === 200, `Expected 200 on /sitemap.xml, got ${smIndexResp.status}`);
    const smIndex = await smIndexResp.text();
    assert(
      smIndex.includes("<sitemapindex") &&
        smIndex.includes("sitemap-pages.xml") &&
        smIndex.includes("/historia-polski/sitemap-historia-polski.xml") &&
        smIndex.includes("/historia-technologii/sitemap.xml") &&
        smIndex.includes("/artykuly-historyczne/sitemap.xml"),
      "Invalid root sitemap.xml",
    );

    const smHpResp = await fetch(`${base}/historia-polski/sitemap-historia-polski.xml`, { redirect: "manual" });
    assert(smHpResp.status === 200, `Expected 200 on /historia-polski/sitemap-historia-polski.xml, got ${smHpResp.status}`);
    const smHp = await smHpResp.text();
    assert(smHp.includes("<urlset") && smHp.includes("/historia-polski/potop/"), "Invalid sitemap-historia-polski.xml");

    const smArticlesResp = await fetch(`${base}/artykuly-historyczne/sitemap.xml`, { redirect: "manual" });
    assert(smArticlesResp.status === 200, `Expected 200 on /artykuly-historyczne/sitemap.xml, got ${smArticlesResp.status}`);
    const smArticles = await smArticlesResp.text();
    assert(smArticles.includes("<urlset"), "Invalid articles sitemap.xml");

    const rootArticlesLastmod =
      smIndex.match(
        /<sitemap>[\s\S]*?<loc>[^<]*\/artykuly-historyczne\/sitemap\.xml<\/loc>[\s\S]*?<lastmod>([^<]+)<\/lastmod>[\s\S]*?<\/sitemap>/i,
      )?.[1]?.trim() || "";
    const articleLastmods = [...smArticles.matchAll(/<lastmod>([^<]+)<\/lastmod>/gi)]
      .map((m) => m[1].trim())
      .filter(Boolean)
      .sort();
    const latestArticlesLastmod = articleLastmods.at(-1) || "";
    if (latestArticlesLastmod) {
      assert(
        rootArticlesLastmod === latestArticlesLastmod ||
          rootArticlesLastmod.slice(0, 10) === latestArticlesLastmod.slice(0, 10),
        `Root /sitemap.xml articles <lastmod> (${rootArticlesLastmod}) does not match latest /artykuly-historyczne/sitemap.xml date (${latestArticlesLastmod})`,
      );
    }

    const robotsResp = await fetch(`${base}/robots.txt`, { redirect: "manual" });
    assert(robotsResp.status === 200, `Expected 200 on /robots.txt, got ${robotsResp.status}`);
    const robots = await robotsResp.text();
    assert(robots.includes("Sitemap: https://swiadek-dziejow.pl/sitemap.xml"), "Invalid robots.txt (missing Sitemap)");
    for (const bot of ["OAI-SearchBot", "PerplexityBot", "ClaudeBot"]) {
      assert(robots.includes(bot), `robots.txt missing AI crawler directive for ${bot}`);
    }
  });

  for (const llmsRoute of ["/llms.txt", "/llms-full.txt"]) {
    await check(`GEO ${llmsRoute} -> 200 + text/markdown + canonical content`, async () => {
      const resp = await fetch(`${base}${llmsRoute}`, { redirect: "manual" });
      assert(resp.status === 200, `Expected 200 on ${llmsRoute}, got ${resp.status}`);
      const ct = (resp.headers.get("content-type") || "").toLowerCase();
      assert(ct.startsWith("text/markdown"), `Expected Content-Type text/markdown on ${llmsRoute}, got "${ct}"`);
      assert(
        resp.headers.get("x-content-type-options") === "nosniff",
        `Missing X-Content-Type-Options: nosniff on ${llmsRoute}`,
      );
      const robotsHdr = resp.headers.get("x-robots-tag") || "";
      assert(!/\bnoindex\b/i.test(robotsHdr), `${llmsRoute} must not send X-Robots-Tag: noindex`);
      const text = await resp.text();
      assert(text.trimStart().startsWith("# Świadek Dziejów"), `${llmsRoute} must start with "# Świadek Dziejów"`);
      assert(!/<script\b/i.test(text), `${llmsRoute} must not contain raw <script> tags`);
      for (const expectedFragment of [
        "https://swiadek-dziejow.pl",
        "/historia-polski/",
        "/historia-technologii",
        "atlas.swiadek-dziejow.pl",
        "/artykuly-historyczne",
      ]) {
        assert(text.includes(expectedFragment), `${llmsRoute} missing core reference: ${expectedFragment}`);
      }
      if (firstSlug) {
        assert(text.includes(firstSlug), `${llmsRoute} missing live article slug: ${firstSlug}`);
      }
    });
  }

  await check("Article search Polish diacritic folding parity (#41: Mikolaj === Mikołaj)", async () => {
    const [asciiResp, diacriticResp] = await Promise.all([
      fetch(`${base}/artykuly-historyczne?q=Mikolaj`, { redirect: "manual" }),
      fetch(`${base}/artykuly-historyczne?q=${encodeURIComponent("Mikołaj")}`, { redirect: "manual" }),
    ]);
    assert(asciiResp.status === 200, `Expected 200 on ?q=Mikolaj, got ${asciiResp.status}`);
    assert(diacriticResp.status === 200, `Expected 200 on ?q=Mikołaj, got ${diacriticResp.status}`);
    const asciiSlugs = extractArticleCardHrefs(await asciiResp.text());
    const diacriticSlugs = extractArticleCardHrefs(await diacriticResp.text());
    assert(
      JSON.stringify(asciiSlugs) === JSON.stringify(diacriticSlugs),
      `?q=Mikolaj (${asciiSlugs.length}) differs from ?q=Mikołaj (${diacriticSlugs.length})`,
    );

    const [piastAsciiResp, piastDiacriticResp] = await Promise.all([
      fetch(`${base}/artykuly-historyczne?q=Piastow`, { redirect: "manual" }),
      fetch(`${base}/artykuly-historyczne?q=${encodeURIComponent("Piastów")}`, { redirect: "manual" }),
    ]);
    assert(piastAsciiResp.status === 200 && piastDiacriticResp.status === 200, "Piastow/Piastów search did not return 200");
    const piastAsciiSlugs = extractArticleCardHrefs(await piastAsciiResp.text());
    const piastDiacriticSlugs = extractArticleCardHrefs(await piastDiacriticResp.text());
    assert(piastAsciiSlugs.length > 0, "Expected at least one result for ?q=Piastow");
    assert(
      JSON.stringify(piastAsciiSlugs) === JSON.stringify(piastDiacriticSlugs),
      `?q=Piastow (${piastAsciiSlugs.length}) differs from ?q=Piastów (${piastDiacriticSlugs.length})`,
    );
  });

  await check("Static Historia Technologii /historia-technologii/sitemap.xml -> 200 + <urlset>", async () => {
    const resp = await fetch(`${base}/historia-technologii/sitemap.xml`, { redirect: "manual" });
    assert(resp.status === 200, `Expected 200 on /historia-technologii/sitemap.xml, got ${resp.status}`);
    const xml = await resp.text();
    assert(
      xml.includes("<urlset") && xml.includes("/historia-technologii/era-atomowa-i-kosmiczna"),
      "Invalid /historia-technologii/sitemap.xml (missing <urlset or expected epoch URL)",
    );
  });

  if (firstSlug) {
    await check(`Public article /artykuly-historyczne/${firstSlug} + CSP hash + unified @graph JSON-LD`, async () => {
      const resp = await fetch(`${base}/artykuly-historyczne/${encodeURIComponent(firstSlug)}`);
      assert(resp.status === 200, `Article returned ${resp.status}`);
      const html = await resp.text();
      const csp = resp.headers.get("content-security-policy") || "";
      const inlineScript = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)?.[1] || "";
      const hash = createHash("sha256").update(inlineScript).digest("base64");
      assert(csp.includes(`'sha256-${hash}'`), "CSP script-src does not match inline PAGE_SCRIPT SHA-256 hash");

      const jsonLdMatches = [...html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
      assert(jsonLdMatches.length === 1, `Expected unified single JSON-LD @graph script on article, found ${jsonLdMatches.length}`);
      const parsed = JSON.parse(jsonLdMatches[0][1]);
      assert(Array.isArray(parsed["@graph"]), "Article JSON-LD must use unified @graph array");
      const nodes = collectJsonLdNodes(parsed);
      const hasType = (node, t) => node && (node["@type"] === t || (Array.isArray(node["@type"]) && node["@type"].includes(t)));
      const articleNode = nodes.find((n) => hasType(n, "Article"));
      const breadcrumbNode = nodes.find((n) => hasType(n, "BreadcrumbList"));
      const orgNode = nodes.find((n) => hasType(n, "Organization"));
      assert(articleNode, "Missing Article node in @graph JSON-LD");
      assert(
        typeof articleNode.wordCount === "number" && articleNode.wordCount > 0,
        `Article JSON-LD missing positive wordCount (got ${articleNode.wordCount})`,
      );
      assert(
        typeof articleNode.articleSection === "string" && articleNode.articleSection.trim().length > 0,
        "Article JSON-LD missing articleSection",
      );
      assert(articleNode.isAccessibleForFree === true, "Article JSON-LD missing isAccessibleForFree: true");
      assert(breadcrumbNode, "Missing BreadcrumbList node in @graph JSON-LD");
      assert(
        orgNode && typeof orgNode.publishingPrinciples === "string" && orgNode.publishingPrinciples.trim().length > 0,
        "Organization JSON-LD missing publishingPrinciples",
      );
    });
  }

  if (opts.checkUpstreams) {
    for (const sat of ["/milionerzy-1923", "/wielki-trebusz"]) {
      await check(`Upstream satellite ${sat} -> 200`, async () => {
        const resp = await fetch(`${base}${sat}`, { redirect: "manual" });
        assert(resp.status === 200, `Expected 200 on ${sat}, got ${resp.status}`);
      });
    }
    await check(`Atlas ${opts.atlasUrl}/ -> 200`, async () => {
      const resp = await fetch(`${opts.atlasUrl}/`);
      assert(resp.status === 200, `Expected 200 on Atlas, got ${resp.status}`);
    });
  }

  for (const r of results) {
    console.log(`${r.status === "PASS" ? "✔" : "✖"} ${r.name}${r.error ? ` — ${r.error}` : ""}`);
  }

  if (failures.length > 0) {
    console.error(`\nSmoke test FAILED (${failures.length} of ${results.length} checks failed).`);
    process.exit(1);
  }
  console.log(`\nSmoke test PASSED (${results.length}/${results.length} checks).`);
}

main().catch((err) => {
  console.error(`Smoke test crashed: ${err.message}`);
  process.exit(1);
});
