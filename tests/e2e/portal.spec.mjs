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

    if (isMobile) {
      const toggle = page.locator(".nav-toggle");
      await expect(toggle).toBeVisible();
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

    // Live instant client-side search filter
    const searchInput = page.locator("#articleSearch");
    await expect(searchInput).toBeVisible();
    await searchInput.fill("Enigmy");
    await expect(page.locator("#filterStatus")).toContainText("Pasujące artykuły: 1");

    // Server-side tag filter
    await page.goto("/artykuly-historyczne?tag=Archeologia");
    await expect(page.locator("#filterStatus")).toContainText("Znaleziono wpisów:");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, follow");

    if (isMobile) {
      await page.goto("/artykuly-historyczne");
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

    // Verify VideoObject + Article + BreadcrumbList JSON-LD
    const schemaTypes = await page.evaluate(() =>
      Array.from(document.querySelectorAll('script[type="application/ld+json"]')).map((el) => JSON.parse(el.textContent)["@type"]),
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

    const notFound = await request.get("/nie-ma-takiej-strony-404");
    expect(notFound.status()).toBe(404);
    expect(await notFound.text()).toContain("noindex");
  });

  test("WCAG 2.1 A/AA automated audit via axe-core across representative routes", async ({ browser }) => {
    const ctx = await browser.newContext({ bypassCSP: true, viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await blockExternalAnalyticsInE2E(page);

    for (const route of [
      "/",
      "/o-projekcie",
      "/warsztat-historyczny",
      "/artykuly-historyczne",
      "/artykuly-historyczne/pol-pot-i-kambodza",
      "/artykuly-historyczne/ii-eskadra-pacyfiku-bitwa-pod-cuszima-1904-1905",
      "/artykuly-historyczne/5-najbardziej-pechowych-miejsc-na-swiecie",
    ]) {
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
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] },
        });
        return res.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
      });
      expect(violations, `WCAG violations on ${route}`).toEqual([]);
    }

    await ctx.close();
  });
});
