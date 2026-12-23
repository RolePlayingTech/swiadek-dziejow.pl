import fs from "node:fs";
import { createRequire } from "node:module";
import { test, expect } from "@playwright/test";

const require = createRequire(import.meta.url);
const AXE_SOURCE = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

async function blockExternalAnalyticsInE2E(page) {
  await page.route("https://app.mumro.io/**", (route) => route.fulfill({ status: 204, body: "" }));
  await page.route("https://i.ytimg.com/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="100%" height="100%" fill="#14100a"/></svg>',
    }),
  );
}

test.describe("Portal E2E, navigation, search, sticky TOC & redirects", () => {
  test("homepage, unified ecosystem navigation, no console errors, no horizontal overflow", async ({ page, isMobile }) => {
    await blockExternalAnalyticsInE2E(page);
    const consoleErrors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => consoleErrors.push(String(err)));

    const resp = await page.goto("/");
    expect(resp?.status()).toBe(200);
    await expect(page.locator("h1")).toContainText("Świadek Dziejów");

    // Verify all ecosystem links exist in navigation & footer
    for (const href of [
      "/artykuly-historyczne",
      "/historia-polski/",
      "https://atlas.swiadek-dziejow.pl",
      "/historia-technologii",
      "/milionerzy-1923",
      "/wielki-trebusz",
      "/warsztat-historyczny",
      "/o-projekcie",
    ]) {
      await expect(page.locator(`header a[href="${href}"]`).first()).toBeAttached();
      await expect(page.locator(`footer a[href="${href}"]`).first()).toBeAttached();
    }

    // Verify no foreign chatbot widget script is present
    await expect(page.locator('script[src*="chatbot/widget.js"]')).toHaveCount(0);

    // Verify unified 01..07 kickers, interactive experience thumbnails, and pre-rendered article dates
    await expect(page.locator(".eyebrow .num")).toHaveCount(7);
    await expect(page.locator(".experience-card")).toHaveCount(2);
    await expect(page.locator("#articlesGrid .article-card .a-date")).toHaveCount(3);

    if (isMobile) {
      const toggle = page.locator(".nav-toggle");
      await expect(toggle).toBeVisible();
      const box = await toggle.boundingBox();
      expect(Math.round(box?.width || 0)).toBeGreaterThanOrEqual(44);
      expect(Math.round(box?.height || 0)).toBeGreaterThanOrEqual(44);
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await page.keyboard.press("Escape");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
    }

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
    expect(consoleErrors).toEqual([]);
  });

  test("articles index search, tag filtering, mobile header stability & 320px narrow check", async ({ page, isMobile }) => {
    await blockExternalAnalyticsInE2E(page);
    const resp = await page.goto("/artykuly-historyczne");
    expect(resp?.status()).toBe(200);
    await expect(page.locator("h1")).toHaveText("Artykuły historyczne");

    // Live instant client-side search filter + 16:9 cover thumbnails (compatible with lazy or eager LCP cover)
    const featuredImg = page.locator(".featured-media img");
    await expect(featuredImg).toHaveAttribute("src", /.+/);
    await expect(featuredImg).toHaveAttribute("width", /^\d+$/);
    await expect(featuredImg).toHaveAttribute("height", /^\d+$/);
    expect(await page.locator(".card-media img").count()).toBeGreaterThanOrEqual(1);
    const searchInput = page.locator("#articleSearch");
    await expect(searchInput).toBeVisible();
    await expect(searchInput).toHaveAttribute("placeholder", "Szukaj epoki lub tematu…");
    await searchInput.fill("Enigmy");
    await expect(page.locator("#filterStatus")).toContainText("Pasujące artykuły: 1");

    // Server-side tag filter
    await page.goto("/artykuly-historyczne?tag=Archeologia");
    await expect(page.locator("#filterStatus")).toContainText("Znaleziono wpisów:");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, follow");

    if (isMobile) {
      await page.goto("/artykuly-historyczne");
      const tagHeight = await page.evaluate(() => Math.round(document.querySelector(".filter-tags .tag").getBoundingClientRect().height));
      expect(tagHeight).toBeGreaterThanOrEqual(44);
      const headerHeight = await page.evaluate(() => Math.round(document.querySelector(".site-header-inner").getBoundingClientRect().height));
      expect(headerHeight).toBeLessThanOrEqual(72);

      // Also verify ultra-narrow 320px viewport has zero horizontal overflow and clean single-row header
      await page.setViewportSize({ width: 320, height: 640 });
      const metrics320 = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        headerHeight: Math.round(document.querySelector(".site-header-inner").getBoundingClientRect().height),
      }));
      expect(metrics320.overflow).toBe(false);
      expect(metrics320.headerHeight).toBeLessThanOrEqual(72);
    }
  });

  test("article detail: sticky TOC on desktop, durable local illustrations, YouTube facade & JSON-LD", async ({ page, isMobile }) => {
    await blockExternalAnalyticsInE2E(page);
    const consoleWarningsOrErrors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error" || msg.type() === "warning") {
        consoleWarningsOrErrors.push(msg.text());
      }
    });

    await page.goto("/artykuly-historyczne/zdrajcy-polski-targowica-kiejdany-radziejowski-ujscie-komunisci");
    await expect(page.locator("h1")).toContainText("Zdrajcy Polski");

    // Verify durable local image loads with naturalWidth > 0
    const imgInfo = await page.evaluate(async () => {
      const img = document.querySelector(".content figure img");
      img.loading = "eager";
      if (!img.complete) {
        await new Promise((resolve) => {
          img.addEventListener("load", resolve, { once: true });
          img.addEventListener("error", resolve, { once: true });
        });
      }
      return { src: img.getAttribute("src"), naturalWidth: img.naturalWidth, alt: img.getAttribute("alt") };
    });
    expect(imgInfo.src).toBe("/assets/articles/zdrajcy-polski-rejtan.webp");
    expect(imgInfo.naturalWidth).toBeGreaterThan(500);
    expect(imgInfo.alt.length).toBeGreaterThan(20);

    // Verify sticky TOC stays pinned in viewport when scrolling deep into the article on desktop
    if (!isMobile) {
      await page.evaluate(() => window.scrollTo({ top: 1800, behavior: "instant" }));
      await page.waitForTimeout(100);
      const tocTop = await page.evaluate(() => Math.round(document.querySelector(".toc").getBoundingClientRect().top));
      expect(tocTop).toBeGreaterThanOrEqual(80);
      expect(tocTop).toBeLessThanOrEqual(110);
    }

    // Verify VideoObject + Article + BreadcrumbList JSON-LD (supports both standalone scripts and consolidated @graph)
    const schemaTypes = await page.evaluate(() =>
      Array.from(document.querySelectorAll('script[type="application/ld+json"]')).flatMap((el) => {
        const parsed = JSON.parse(el.textContent);
        if (Array.isArray(parsed["@graph"])) {
          return parsed["@graph"].map((node) => node["@type"]).filter(Boolean);
        }
        return parsed["@type"] ? [parsed["@type"]] : [];
      }),
    );
    expect(schemaTypes).toEqual(expect.arrayContaining(["Article", "BreadcrumbList", "VideoObject"]));

    // Zero console warnings (no web-share iframe warning!)
    expect(consoleWarningsOrErrors).toEqual([]);
  });

  test("workshop zero CLS (< 0.005), 301 canonical redirects, 404 noindex & no-JS accessibility", async ({ browser, request }) => {
    // 1) Check CLS on /warsztat-historyczny
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await blockExternalAnalyticsInE2E(page);
    await page.addInitScript(() => {
      window.__cls = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) window.__cls += entry.value;
        }
      }).observe({ type: "layout-shift", buffered: true });
    });
    await page.goto("/warsztat-historyczny", { waitUntil: "networkidle" });
    await expect(page.locator("#printWorkshop")).toBeVisible();
    const cls = await page.evaluate(() => window.__cls);
    expect(cls).toBeLessThan(0.005);
    await ctx.close();

    // 2) Check no-JS rendering
    const noJsCtx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
    const noJsPage = await noJsCtx.newPage();
    await noJsPage.goto("/");
    await expect(noJsPage.locator("h1")).toContainText("Świadek Dziejów");
    await expect(noJsPage.locator("#articlesGrid .article-card")).toHaveCount(3);
    await noJsPage.goto("/warsztat-historyczny");
    await expect(noJsPage.locator("#printWorkshop")).toBeHidden();
    await noJsPage.goto("/historia-polski/potop/");
    await expect(noJsPage.locator("h1").first()).toContainText("Potop");
    await noJsCtx.close();

    // 2b) Check interactive /historia-polski/ and /historia-polski/potop/ with JS enabled
    const hpCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const hpPage = await hpCtx.newPage();
    await blockExternalAnalyticsInE2E(hpPage);
    const hpErrors = [];
    hpPage.on("console", (msg) => {
      if (msg.type() === "error") hpErrors.push(msg.text());
    });
    hpPage.on("pageerror", (err) => hpErrors.push(String(err)));
    expect((await hpPage.goto("/historia-polski/"))?.status()).toBe(200);
    await expect(hpPage.locator("h1").first()).toContainText(/Historia Polski/i);
    expect((await hpPage.goto("/historia-polski/potop/"))?.status()).toBe(200);
    await expect(hpPage.locator("h1").first()).toContainText("Potop");
    expect(hpErrors).toEqual([]);
    await hpCtx.close();

    // 3) Check 301 & 404 HTTP contracts
    const redir = await request.get("/o-projekcie.html", { maxRedirects: 0 });
    expect(redir.status()).toBe(301);
    expect(redir.headers()["location"]).toBe("/o-projekcie");

    const hpChapterRedir = await request.get("/historia-polski/potop", { maxRedirects: 0 });
    expect(hpChapterRedir.status()).toBe(301);
    expect(hpChapterRedir.headers()["location"]).toBe("/historia-polski/potop/");

    const hpSitemap = await request.get("/historia-polski/sitemap-historia-polski.xml");
    expect(hpSitemap.status()).toBe(200);
    expect(await hpSitemap.text()).toContain("https://swiadek-dziejow.pl/historia-polski/potop/");

    // Static Historia Technologii HTTP contracts
    const techHub = await request.get("/historia-technologii", { maxRedirects: 0 });
    expect(techHub.status()).toBe(200);
    const techRedir = await request.get("/historia-technologii/", { maxRedirects: 0 });
    expect(techRedir.status()).toBe(301);
    expect(techRedir.headers()["location"]).toBe("/historia-technologii");
    const techEpoch = await request.get("/historia-technologii/era-atomowa-i-kosmiczna", { maxRedirects: 0 });
    expect(techEpoch.status()).toBe(200);
    const techSitemap = await request.get("/historia-technologii/sitemap.xml");
    expect(techSitemap.status()).toBe(200);
    expect(await techSitemap.text()).toContain("https://swiadek-dziejow.pl/historia-technologii/era-atomowa-i-kosmiczna");
    const tech404 = await request.get("/historia-technologii/nieistnieje-404", { maxRedirects: 0 });
    expect(tech404.status()).toBe(404);
    const tech404Html = await tech404.text();
    expect(tech404Html).toContain("noindex");
    expect(tech404Html).not.toContain('rel="canonical"');

    const notFound = await request.get("/nie-ma-takiej-strony-404");
    expect(notFound.status()).toBe(404);
    expect(await notFound.text()).toContain("noindex");
  });

  async function runAxeAudit(browser, isMobile, routes) {
    const ctx = await browser.newContext({
      bypassCSP: true,
      viewport: isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      isMobile,
      hasTouch: isMobile,
    });
    const page = await ctx.newPage();
    await blockExternalAnalyticsInE2E(page);

    for (const route of routes) {
      await page.goto(route, { waitUntil: "networkidle" });
      await page.evaluate(() => {
        document.querySelectorAll(".reveal").forEach((el) => el.classList.add("in"));
        document.querySelectorAll(".word").forEach((el) => {
          el.style.opacity = "1";
        });
      });
      await page.addScriptTag({ content: AXE_SOURCE });
      const violations = await page.evaluate(async () => {
        const res = await window.axe.run(document, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
        });
        return res.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
      });
      expect(violations, `WCAG violations on ${route} (${isMobile ? "mobile" : "desktop"})`).toEqual([]);
    }

    await ctx.close();
  }

  test("WCAG 2.1 A/AA automated audit via axe-core: portal & articles CMS (desktop & mobile)", async ({ browser, isMobile }) => {
    test.setTimeout(60_000);
    await runAxeAudit(browser, isMobile, [
      "/",
      "/o-projekcie",
      "/warsztat-historyczny",
      "/nie-ma-takiej-strony-404",
      "/artykuly-historyczne",
      "/artykuly-historyczne/nie-istnieje-404",
      "/artykuly-historyczne/pol-pot-i-kambodza",
      "/artykuly-historyczne/ii-eskadra-pacyfiku-bitwa-pod-cuszima-1904-1905",
      "/artykuly-historyczne/5-najbardziej-pechowych-miejsc-na-swiecie",
    ]);
  });

  test("WCAG 2.1 A/AA automated audit via axe-core: static sub-apps (desktop & mobile)", async ({ browser, isMobile }) => {
    test.setTimeout(60_000);
    await runAxeAudit(browser, isMobile, [
      "/historia-polski/",
      "/historia-technologii",
      "/historia-technologii/era-atomowa-i-kosmiczna",
      "/historia-technologii/nieistnieje-404",
    ]);
  });

  test("Mumro conversion beacons, first-party rollup, session UTMs, Atlas host isolation & 404 zero-analytics", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();

    const mumroGifUrls = [];
    const rollupPayloads = [];

    await page.route("https://app.mumro.io/api/website-analytics/script.js*", (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "/* stubbed external mumro tag */" }),
    );
    await page.route("https://app.mumro.io/api/website-analytics/collect.gif*", (route) => {
      mumroGifUrls.push(new URL(route.request().url()));
      return route.fulfill({ status: 204, body: "" });
    });
    await page.route("https://i.ytimg.com/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="100%" height="100%" fill="#14100a"/></svg>',
      }),
    );
    await page.route("https://www.youtube-nocookie.com/embed/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>YT Embed</title>" }),
    );
    await page.route("**/api/mumro/article-metrics", async (route) => {
      if (route.request().method() === "POST") {
        rollupPayloads.push(route.request().postDataJSON());
      }
      await route.continue();
    });

    await page.addInitScript(() => {
      window.__SWIADEK_E2E_ANALYTICS_TEST__ = true;
      window.__SWIADEK_READ_DWELL_MS__ = 180;
    });

    // 1) Cuszima article with YouTube campaign UTMs: initial rollup pageview, facade play & 80% read completion
    await page.goto(
      "/artykuly-historyczne/ii-eskadra-pacyfiku-bitwa-pod-cuszima-1904-1905?utm_source=youtube&utm_medium=video_desc&utm_campaign=Bd5HwWzBNY0",
    );
    await expect
      .poll(() =>
        rollupPayloads.some(
          (p) =>
            p.event_type === "pageview" &&
            p.slug === "ii-eskadra-pacyfiku-bitwa-pod-cuszima-1904-1905" &&
            p.utm_source === "youtube" &&
            p.utm_campaign === "Bd5HwWzBNY0",
        ),
      )
      .toBe(true);
    // No duplicate initial Mumro pageview when script.js tag is present
    expect(mumroGifUrls.filter((u) => !u.searchParams.get("et"))).toHaveLength(0);

    // Click embedded YouTube facade -> video_embed_play_intent
    await page.locator('.yt-frame[data-yt="Bd5HwWzBNY0"]').click();
    await expect
      .poll(() =>
        mumroGifUrls.some(
          (u) =>
            u.searchParams.get("p") === "wa_DRu7oiXMoXiW117JsnANN4fb" &&
            u.searchParams.get("et") === "conversion" &&
            u.searchParams.get("goal") === "video_embed_play_intent" &&
            u.searchParams.get("us") === "youtube" &&
            u.searchParams.get("uc") === "Bd5HwWzBNY0" &&
            (u.searchParams.get("ut") || "").includes("vid:Bd5HwWzBNY0"),
        ),
      )
      .toBe(true);

    // Scroll deep into article -> article_read_complete
    await page.evaluate(() => {
      const bodyEl = document.querySelector(".article-body");
      window.scrollTo({ top: bodyEl.offsetTop + bodyEl.offsetHeight, behavior: "instant" });
      window.dispatchEvent(new Event("scroll"));
    });
    await expect
      .poll(() =>
        mumroGifUrls.some(
          (u) =>
            u.searchParams.get("et") === "conversion" &&
            u.searchParams.get("goal") === "article_read_complete" &&
            (u.searchParams.get("ut") || "").includes("ii-eskadra-pacyfiku-bitwa-pod-cuszima-1904-1905"),
        ),
      )
      .toBe(true);

    // 2) Navigate in same session (without UTM params) to Pechowe miejsca -> UTMs persist across session!
    await page.goto("/artykuly-historyczne/5-najbardziej-pechowych-miejsc-na-swiecie");
    await page.locator('.yt-frame[data-yt="YEE7k9hQVOI"]').click();
    await expect
      .poll(() =>
        mumroGifUrls.some(
          (u) =>
            u.searchParams.get("goal") === "video_embed_play_intent" &&
            u.searchParams.get("us") === "youtube" &&
            (u.searchParams.get("ut") || "").includes("vid:YEE7k9hQVOI"),
        ),
      )
      .toBe(true);

    // 3) Outbound YouTube click on homepage + zero leaked secrets in HTML
    await page.goto("/");
    const homeHtml = await page.content();
    expect(homeHtml).not.toMatch(/MUMRO_CMS_SECRET|AIza[0-9A-Za-z_-]{30,}|EAAC[0-9A-Za-z]{30,}/);
    await page.evaluate(() => {
      const card = document.querySelector('a[data-sd-video="YEE7k9hQVOI"]');
      card.addEventListener("click", (e) => e.preventDefault(), { once: true });
      card.click();
    });
    await expect
      .poll(() =>
        rollupPayloads.some(
          (p) => p.goal === "outbound_youtube_click" && p.video_id === "YEE7k9hQVOI" && p.placement === "home_films",
        ),
      )
      .toBe(true);

    // 4) 404 pages load zero analytics scripts and send zero beacons
    const countBefore404 = mumroGifUrls.length + rollupPayloads.length;
    await page.goto("/nie-ma-takiej-strony-404");
    await expect(page.locator('script[src*="website-analytics"], script[src*="sd-analytics"]')).toHaveCount(0);
    await page.goto("/artykuly-historyczne/nie-istnieje-404");
    await expect(page.locator('script[src*="website-analytics"], script[src*="sd-analytics"]')).toHaveCount(0);
    expect(mumroGifUrls.length + rollupPayloads.length).toBe(countBefore404);

    await ctx.close();

    // 5) Atlas host isolation: never spoofs swiadek-dziejow.pl into wa_DRu7oiXMoXiW117JsnANN4fb
    const atlasCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const atlasPage = await atlasCtx.newPage();
    const atlasGifUrls = [];
    const atlasRollups = [];
    await atlasPage.route("https://app.mumro.io/api/website-analytics/script.js*", (route) =>
      route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
    );
    await atlasPage.route("https://app.mumro.io/api/website-analytics/collect.gif*", (route) => {
      atlasGifUrls.push(route.request().url());
      return route.fulfill({ status: 204, body: "" });
    });
    await atlasPage.route("**/api/mumro/article-metrics", async (route) => {
      if (route.request().method() === "POST") atlasRollups.push(route.request().postDataJSON());
      await route.continue();
    });
    await atlasPage.addInitScript(() => {
      window.__SWIADEK_E2E_ANALYTICS_TEST__ = true;
      window.__SWIADEK_ANALYTICS_HOST__ = "atlas.swiadek-dziejow.pl";
    });
    await atlasPage.goto("/o-projekcie");
    await atlasPage.evaluate(() => window.sdTrack("atlas_explore_engage", { placement: "globe_pin" }));
    await expect
      .poll(() =>
        atlasRollups.some((p) => p.host === "atlas.swiadek-dziejow.pl" && p.goal === "atlas_explore_engage"),
      )
      .toBe(true);
    expect(atlasGifUrls).toEqual([]);
    await atlasCtx.close();
  });

  test("mobile table horizontal scroll without clipping (390px & 320px) and mobile touch targets >= 44px", async ({ page, isMobile }) => {
    test.skip(!isMobile, "Mobile-specific layout & touch-target regression suite");
    await blockExternalAnalyticsInE2E(page);

    // 1) Article with table + TOC must never clip content or table off-screen at 390px or 320px
    for (const vp of [
      { width: 390, height: 844 },
      { width: 320, height: 640 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto("/artykuly-historyczne/pierwsza-stala-poczta-w-polsce-krakow-wieden-wenecja-1558-1562");
      const tableCheck = await page.evaluate(() => {
        const content = document.querySelector(".content");
        const table = document.querySelector(".content table");
        const cRect = content.getBoundingClientRect();
        const tRect = table.getBoundingClientRect();
        const st = getComputedStyle(table);
        return {
          docOverflow: document.documentElement.scrollWidth > window.innerWidth,
          contentRight: Math.round(cRect.right),
          tableRight: Math.round(tRect.right),
          innerW: window.innerWidth,
          tableScrollW: table.scrollWidth,
          tableClientW: table.clientWidth,
          display: st.display,
          overflowX: st.overflowX,
        };
      });
      expect(tableCheck.docOverflow).toBe(false);
      expect(tableCheck.contentRight).toBeLessThanOrEqual(tableCheck.innerW);
      expect(tableCheck.tableRight).toBeLessThanOrEqual(tableCheck.innerW);
      expect(tableCheck.display).toBe("block");
      expect(tableCheck.overflowX).toBe("auto");
      expect(tableCheck.tableScrollW).toBeGreaterThan(tableCheck.tableClientW);
    }

    // 2) Touch targets >= 44px on 390x844 across static pages and CMS
    await page.setViewportSize({ width: 390, height: 844 });
    const assertMinHeight = async (selector, minH = 44, minW = 44) => {
      const boxes = await page.locator(selector).evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return { text: (el.textContent || "").trim().slice(0, 30), w: Math.round(r.width), h: Math.round(r.height) };
        }),
      );
      expect(boxes.length, `No elements matched ${selector}`).toBeGreaterThan(0);
      for (const b of boxes) {
        expect(b.h, `${selector} ("${b.text}") height ${b.h} < ${minH}`).toBeGreaterThanOrEqual(minH);
        expect(b.w, `${selector} ("${b.text}") width ${b.w} < ${minW}`).toBeGreaterThanOrEqual(minW);
      }
    };

    await page.goto("/");
    await assertMinHeight(".brand");
    await assertMinHeight(".hero-author");
    await assertMinHeight(".articles-all");
    await assertMinHeight(".films-actions .text-link");
    await assertMinHeight(".path-links a");
    await assertMinHeight(".footer-col a");

    await page.goto("/o-projekcie");
    await assertMinHeight(".document-nav a");
    await assertMinHeight(".author-profiles a");
    await assertMinHeight(".footer-col a");

    await page.goto("/warsztat-historyczny");
    await assertMinHeight(".workshop-step summary");

    await page.goto("/artykuly-historyczne");
    await assertMinHeight(".brand");
    await page.locator(".nav-toggle").click();
    await assertMinHeight("#siteLinks a");
    await page.keyboard.press("Escape");
    await assertMinHeight(".footer-col a");

    await page.goto("/artykuly-historyczne/pierwsza-stala-poczta-w-polsce-krakow-wieden-wenecja-1558-1562");
    await assertMinHeight(".breadcrumbs a, .breadcrumb a");
    await assertMinHeight(".share-link");
    await assertMinHeight(".footer-col a");
  });

  test("analytics privacy (#40): GPC/DNT opt-out, PII query & referrer stripping, DOM clobbering, UTM reset & dedup (#37)", async ({ browser }) => {
    // 1) GPC (navigator.globalPrivacyControl === true) must silence all analytics even when E2E flag is set
    const gpcCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const gpcPage = await gpcCtx.newPage();
    let gpcRequests = 0;
    await gpcPage.route("https://app.mumro.io/api/website-analytics/script.js*", (r) =>
      r.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
    );
    await gpcPage.route("https://app.mumro.io/api/website-analytics/collect.gif*", (r) => {
      gpcRequests += 1;
      return r.fulfill({ status: 204, body: "" });
    });
    await gpcPage.route("**/api/mumro/article-metrics", (r) => {
      gpcRequests += 1;
      return r.fulfill({ status: 202, contentType: "application/json", body: '{"ok":true}' });
    });
    await gpcPage.addInitScript(() => {
      window.__SWIADEK_E2E_ANALYTICS_TEST__ = true;
      Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    });
    await gpcPage.goto("/");
    await gpcPage.evaluate(() => {
      window.sdTrack?.("outbound_youtube_click", { videoId: "Bd5HwWzBNY0", placement: "gpc_test" });
    });
    await gpcPage.waitForTimeout(250);
    expect(gpcRequests).toBe(0);
    await gpcCtx.close();

    // 2) PII stripping (#40), UTM campaign reset & 5x CTA deduplication (#37), dropbox.com non-social, data-sd-placement & DOM clobbering
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const mumroGifs = [];
    const rollups = [];

    await page.route("https://app.mumro.io/api/website-analytics/script.js*", (r) =>
      r.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
    );
    await page.route("https://app.mumro.io/api/website-analytics/collect.gif*", (r) => {
      mumroGifs.push(new URL(r.request().url()));
      return r.fulfill({ status: 204, body: "" });
    });
    await page.route("https://i.ytimg.com/**", (r) =>
      r.fulfill({
        status: 200,
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"></svg>',
      }),
    );
    await page.route("**/api/mumro/article-metrics", async (r) => {
      if (r.request().method() === "POST") rollups.push(r.request().postDataJSON());
      await r.continue();
    });
    await page.addInitScript(() => {
      window.__SWIADEK_E2E_ANALYTICS_TEST__ = true;
      Object.defineProperty(document, "referrer", {
        value: "https://external.example/private/path?secret=topsecret&email=user@example.com",
        configurable: true,
      });
    });

    // Landing with campaign #1 + fake PII query params & hash
    await page.goto(
      "/artykuly-historyczne/pol-pot-i-kambodza?utm_source=youtube&utm_medium=video_desc&utm_campaign=OLD_CAMP&email=jan@example.com&token=secret123#private",
    );
    // Click YouTube link with data-sd-placement="article_head" (without data-sd-goal)
    await page.evaluate(() => {
      const ytHead = document.querySelector('a[data-sd-placement="article_head"]');
      ytHead.addEventListener("click", (e) => e.preventDefault(), { once: true });
      ytHead.click();
    });
    await expect.poll(() => mumroGifs.length).toBeGreaterThanOrEqual(1);

    const firstGif = mumroGifs[0];
    const sentU = firstGif.searchParams.get("u") || "";
    const sentR = firstGif.searchParams.get("r") || "";
    expect(sentU).toContain("utm_source=youtube");
    expect(sentU).toContain("utm_campaign=OLD_CAMP");
    expect(sentU).not.toContain("email");
    expect(sentU).not.toContain("jan@example.com");
    expect(sentU).not.toContain("token");
    expect(sentU).not.toContain("secret123");
    expect(sentU).not.toContain("#private");
    expect(sentR).toBe("https://external.example");
    expect(sentR).not.toContain("topsecret");
    await expect
      .poll(() => rollups.some((p) => p.goal === "outbound_youtube_click" && p.placement === "article_head"))
      .toBe(true);

    // New incomplete campaign (?utm_source=newsletter) must RESET stale utm_medium/utm_campaign (#37)
    await page.goto("/?utm_source=newsletter");
    // Click same CTA 5 times: 1 unique Mumro conversion + 5 raw rollup events (#37)
    const gifCountBefore = mumroGifs.length;
    const rollupCountBefore = rollups.filter((p) => p.goal === "outbound_youtube_click" && p.video_id === "YEE7k9hQVOI").length;
    await page.evaluate(() => {
      // 1) Inject DOM clobbering anchor to verify sd-analytics ignores Element overrides (#13)
      const clobber = document.createElement("a");
      clobber.id = "__SWIADEK_METRICS_URL__";
      clobber.href = "https://evil.example/steal";
      document.body.appendChild(clobber);

      const card = document.querySelector('a[data-sd-video="YEE7k9hQVOI"]');
      card.addEventListener("click", (e) => e.preventDefault());
      card.click(); // exercised under DOM clobbering Element

      // 2) Also verify protocol-relative URL override ("//evil.example/...") is rejected
      window.__SWIADEK_METRICS_URL__ = "//evil.example/steal";
      for (let i = 0; i < 4; i += 1) card.click();
    });

    await expect
      .poll(() => rollups.filter((p) => p.goal === "outbound_youtube_click" && p.video_id === "YEE7k9hQVOI").length - rollupCountBefore)
      .toBe(5);
    await expect
      .poll(() => mumroGifs.slice(gifCountBefore).filter((u) => u.searchParams.get("goal") === "outbound_youtube_click").length)
      .toBe(1);
    const newCtaGifs = mumroGifs.slice(gifCountBefore).filter((u) => u.searchParams.get("goal") === "outbound_youtube_click");
    expect(newCtaGifs).toHaveLength(1);
    expect(newCtaGifs[0].searchParams.get("us")).toBe("newsletter");
    expect(newCtaGifs[0].searchParams.get("um")).toBeNull();
    expect(newCtaGifs[0].searchParams.get("uc")).toBeNull();

    // Verify *x.com domain (dropbox.com) is classified as outbound_source_click, NOT social_outbound_click
    await page.goto("/o-projekcie");
    await page.evaluate(() => {
      const link = document.createElement("a");
      link.href = "https://www.dropbox.com/s/test-source";
      link.textContent = "Źródło testowe";
      document.querySelector("main.document").appendChild(link);
      link.addEventListener("click", (e) => e.preventDefault(), { once: true });
      link.click();
    });
    await expect
      .poll(() => rollups.some((p) => p.goal === "outbound_source_click" && p.placement === "dropbox.com"))
      .toBe(true);
    expect(rollups.some((p) => p.goal === "social_outbound_click" && p.placement === "x")).toBe(false);

    // Verify dirty legacy & stored sessionStorage UTM values are re-sanitized through tok() and accepted with 202 (never 422)
    const metricsStatuses = [];
    page.on("response", (resp) => {
      if (resp.url().includes("/api/mumro/article-metrics") && resp.request().method() === "POST") {
        metricsStatuses.push({ status: resp.status(), body: resp.request().postDataJSON() });
      }
    });

    await page.evaluate(() => {
      sessionStorage.removeItem("mumro_wa_utm_swiadek-dziejow.pl");
      sessionStorage.setItem(
        "mumro_wa_utm_wa_DRu7oiXMoXiW117JsnANN4fb",
        JSON.stringify({ us: "żółć email@evil.com!", um: "video desc #1", uc: "kampania ąćęłńóśźż?bad=1" }),
      );
    });
    await page.goto("/warsztat-historyczny");
    await expect
      .poll(() =>
        metricsStatuses.some(
          (r) =>
            r.status === 202 &&
            r.body.path === "/warsztat-historyczny" &&
            r.body.utm_source === "zolc_emailevil.com" &&
            r.body.utm_medium === "video_desc_1" &&
            r.body.utm_campaign === "kampania_acelnoszzbad1",
        ),
      )
      .toBe(true);

    await page.evaluate(() => {
      sessionStorage.setItem(
        "mumro_wa_utm_swiadek-dziejow.pl",
        JSON.stringify({ us: "  @dirty source! ", um: 12345, uc: "direct" }),
      );
    });
    await page.goto("/o-projekcie");
    await expect
      .poll(() =>
        metricsStatuses.some(
          (r) =>
            r.status === 202 &&
            r.body.path === "/o-projekcie" &&
            r.body.utm_source === "dirty_source" &&
            r.body.utm_medium === undefined &&
            r.body.utm_campaign === undefined,
        ),
      )
      .toBe(true);
    expect(metricsStatuses.every((r) => r.status === 202)).toBe(true);

    await ctx.close();
  });

  test("SEO, CWV preloads, #39 chronology/labels, #38 curation (HOLD PartyStage), footer privacy & dev-server CSP/400", async ({ page, request }) => {
    await blockExternalAnalyticsInE2E(page);

    // 1) dev-server CSP & malformed URI 400
    const homeResp = await request.get("/");
    expect(homeResp.status()).toBe(200);
    expect(homeResp.headers()["content-security-policy"]).toContain("default-src 'self'");
    const badUri = await request.get("/%E0%A4%A");
    expect(badUri.status()).toBe(400);
    const hp404 = await request.get("/historia-polski/404", { maxRedirects: 0 });
    expect(hp404.status()).toBe(404);

    // 2) Homepage SEO, JSON-LD SearchAction & VideoObject ISO-8601, font preloads, #39 & #38
    await page.goto("/");
    const homeAudit = await page.evaluate(() => {
      const desc = document.querySelector('meta[name="description"]')?.getAttribute("content") || "";
      const fontPreloads = document.querySelectorAll('link[rel="preload"][as="font"]').length;
      const ld = JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent);
      const graph = ld["@graph"] || [];
      const website = graph.find((n) => n["@type"] === "WebSite");
      const videos = graph.filter((n) => n["@type"] === "VideoObject");
      const marqueeText = document.getElementById("marquee")?.textContent || "";
      const htmlLower = document.documentElement.outerHTML.toLowerCase();
      return {
        descLen: desc.length,
        fontPreloads,
        hasSearchAction: website?.potentialAction?.["@type"] === "SearchAction",
        videoDates: videos.map((v) => v.uploadDate),
        marqueeText,
        hasPolskaRange: document.getElementById("polska")?.textContent?.includes("V–X w. – 1989") || false,
        curationCards: document.querySelectorAll("#zacznij-tutaj .curation-card").length,
        pathCards: document.querySelectorAll("#zacznij-tutaj .path-card").length,
        hasPartyStageMention: htmlLower.includes("partystage"),
        hasPrivacyFooterLink: !!document.querySelector('footer a[href="/o-projekcie#prywatnosc"]'),
      };
    });

    expect(homeAudit.descLen).toBeLessThanOrEqual(160);
    expect(homeAudit.fontPreloads).toBeGreaterThanOrEqual(2);
    expect(homeAudit.hasSearchAction).toBe(true);
    expect(homeAudit.videoDates.length).toBeGreaterThanOrEqual(3);
    for (const d of homeAudit.videoDates) {
      expect(d).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/);
    }
    expect(homeAudit.marqueeText).toContain("Ślady kontrolowanego ognia");
    expect(homeAudit.marqueeText).toContain("Wyprawa Kolumba");
    expect(homeAudit.marqueeText).not.toContain("1 500 000 p.n.e.");
    expect(homeAudit.marqueeText).not.toContain("Odkrycie Ameryki");
    expect(homeAudit.hasPolskaRange).toBe(true);
    expect(homeAudit.curationCards).toBe(4);
    expect(homeAudit.pathCards).toBe(3);
    expect(homeAudit.hasPartyStageMention).toBe(false);
    expect(homeAudit.hasPrivacyFooterLink).toBe(true);

    // 3) Privacy link & font preloads across static pages
    for (const route of ["/o-projekcie", "/warsztat-historyczny", "/nie-ma-takiej-strony-404"]) {
      await page.goto(route);
      await expect(page.locator('footer a[href="/o-projekcie#prywatnosc"]')).toBeAttached();
      expect(await page.locator('link[rel="preload"][as="font"]').count()).toBeGreaterThanOrEqual(2);
    }
    await page.goto("/o-projekcie");
    const aboutDesc = (await page.locator('meta[name="description"]').getAttribute("content")) || "";
    expect(aboutDesc.length).toBeLessThanOrEqual(160);
  });

  test("GEO & SEO: AI-ready robots.txt, static discovery links/JSON-LD @graph, dynamic /sitemap.xml & #41 server-filtered search", async ({ page, request }) => {
    await blockExternalAnalyticsInE2E(page);

    // 1) AI-ready robots.txt
    const robotsResp = await request.get("/robots.txt");
    expect(robotsResp.status()).toBe(200);
    const robotsTxt = await robotsResp.text();
    expect(robotsTxt).toContain("Sitemap: https://swiadek-dziejow.pl/sitemap.xml");
    expect(robotsTxt).toContain("Disallow: /api/");
    expect(robotsTxt).toContain("Disallow: /deploy-manifest.json");
    expect(robotsTxt).toContain("https://swiadek-dziejow.pl/llms.txt");
    expect(robotsTxt).toContain("https://swiadek-dziejow.pl/llms-full.txt");
    for (const bot of [
      "OAI-SearchBot",
      "ChatGPT-User",
      "GPTBot",
      "PerplexityBot",
      "Perplexity-User",
      "Claude-SearchBot",
      "Claude-User",
      "ClaudeBot",
      "Google-Extended",
      "Applebot-Extended",
      "Googlebot",
      "Bingbot",
    ]) {
      expect(robotsTxt, `Missing ${bot} in robots.txt`).toContain(`User-agent: ${bot}`);
    }
    expect(robotsTxt).not.toMatch(/Disallow:\s*\/_(?:next|astro)/i);

    // 2) Dynamic /sitemap.xml proxied to CMS by dev-server.js
    const smResp = await request.get("/sitemap.xml");
    expect(smResp.status()).toBe(200);
    const smXml = await smResp.text();
    expect(smXml).toContain("<sitemapindex");
    expect(smXml).toContain("/sitemap-pages.xml");
    expect(smXml).toContain("/artykuly-historyczne/sitemap.xml");

    // 3) Static HTML discovery links (llms.txt + RSS), twitter:image:alt, and unified JSON-LD @id cross-links
    for (const route of ["/", "/o-projekcie", "/warsztat-historyczny"]) {
      await page.goto(route);
      const geoMeta = await page.evaluate(() => {
        const llmsLink = document.querySelector('link[rel="alternate"][type="text/markdown"]')?.getAttribute("href") || "";
        const rssLink = document.querySelector('link[rel="alternate"][type="application/rss+xml"]')?.getAttribute("href") || "";
        const twAlt = document.querySelector('meta[name="twitter:image:alt"]')?.getAttribute("content") || "";
        const graphs = Array.from(document.querySelectorAll('script[type="application/ld+json"]')).flatMap((el) => {
          const parsed = JSON.parse(el.textContent);
          return Array.isArray(parsed["@graph"]) ? parsed["@graph"] : [parsed];
        });
        return { llmsLink, rssLink, twAlt, graphs };
      });
      expect(geoMeta.llmsLink, `Missing llms.txt alternate link on ${route}`).toBe("https://swiadek-dziejow.pl/llms.txt");
      expect(geoMeta.rssLink, `Missing RSS alternate link on ${route}`).toBe("/artykuly-historyczne/feed.xml");
      expect(geoMeta.twAlt.length, `Missing twitter:image:alt on ${route}`).toBeGreaterThan(10);

      const org = geoMeta.graphs.find((n) => n["@type"] === "Organization");
      expect(org?.["@id"]).toBe("https://swiadek-dziejow.pl/#organization");
      expect(org?.publishingPrinciples).toBe("https://swiadek-dziejow.pl/o-projekcie#zrodla");
      expect(org?.logo?.width).toBe(1200);
      expect(org?.logo?.height).toBe(630);
      expect(Array.isArray(org?.knowsAbout) && org.knowsAbout.length >= 4).toBe(true);

      if (route === "/") {
        const webPage = geoMeta.graphs.find((n) => n["@type"] === "WebPage");
        expect(webPage?.speakable?.["@type"]).toBe("SpeakableSpecification");
        const videos = geoMeta.graphs.filter((n) => n["@type"] === "VideoObject");
        expect(videos.length).toBeGreaterThanOrEqual(3);
        for (const v of videos) {
          expect(v.publisher?.["@id"]).toBe("https://swiadek-dziejow.pl/#organization");
          expect(v.mainEntityOfPage?.["@id"]).toBe("https://swiadek-dziejow.pl/#webpage");
        }
      } else if (route === "/o-projekcie") {
        const about = geoMeta.graphs.find((n) => n["@type"] === "AboutPage");
        expect(about?.isPartOf?.["@id"]).toBe("https://swiadek-dziejow.pl/#website");
      } else if (route === "/warsztat-historyczny") {
        const lr = geoMeta.graphs.find((n) => n["@type"] === "LearningResource");
        expect(lr?.publisher?.["@id"]).toBe("https://swiadek-dziejow.pl/#organization");
      }
    }

    // 4) #41 server-filtered search: editing #articleSearch must NOT hide server-filtered cards to 0; submitting searches full catalog
    await page.goto("/artykuly-historyczne?q=Kambodza");
    await expect(page.locator(".articles-filter")).toHaveAttribute("data-server-filtered", "1");
    await expect(page.locator("[data-article-item]")).toHaveCount(1);
    await page.locator("#articleSearch").fill("Piast");
    await expect(page.locator("[data-article-item]:visible")).toHaveCount(1);
    await expect(page.locator("#filterStatus")).toContainText("Szukaj");
    await expect(page.locator("#filterStatus")).not.toContainText("Pasujące artykuły: 0");
    await Promise.all([page.waitForURL(/\/artykuly-historyczne\?q=Piast/), page.locator(".filter-submit").click()]);
    await expect(page.locator("#filterStatus")).toContainText("Znaleziono wpisów: 1");
    await expect(page.locator("[data-article-item]").first()).toContainText("Piastów");

    // Also test zero-hit server-filtered query (?q=Mikolaj on seeded dataset) -> type "Piast" -> submit gets results
    await page.goto("/artykuly-historyczne?q=Mikolaj");
    await expect(page.locator(".articles-filter")).toHaveAttribute("data-server-filtered", "1");
    await page.locator("#articleSearch").fill("Piast");
    await expect(page.locator("#filterStatus")).toContainText("Szukaj");
    await Promise.all([page.waitForURL(/\/artykuly-historyczne\?q=Piast/), page.locator(".filter-submit").click()]);
    await expect(page.locator("#filterStatus")).toContainText("Znaleziono wpisów: 1");
    await expect(page.locator("[data-article-item]").first()).toContainText("Piastów");
  });

  test("GEO discovery: dynamic /llms.txt & /llms-full.txt Markdown endpoints", async ({ request }) => {
    for (const endpoint of ["/llms.txt", "/llms-full.txt"]) {
      const resp = await request.get(endpoint);
      expect(resp.status(), `${endpoint} must return 200`).toBe(200);
      expect(resp.headers()["content-type"] || "").toMatch(/^text\/markdown\b/i);
      expect(resp.headers()["x-robots-tag"] || "").not.toMatch(/noindex/i);
      const body = await resp.text();
      expect(body.startsWith("# Świadek Dziejów")).toBe(true);
      expect(body).toContain("https://swiadek-dziejow.pl/o-projekcie#zrodla");
      expect(body).toContain("https://swiadek-dziejow.pl/artykuly-historyczne/pol-pot-i-kambodza");
      expect(body).not.toMatch(/<script\b/i);
      expect(body.toLowerCase()).not.toContain("partystage");
    }
  });
});
