import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices, chromium } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEV_PORT = Number(process.env.E2E_DEV_PORT || 18080);
const CMS_PORT = Number(process.env.E2E_CMS_PORT || 13004);
const BASE_URL = process.env.E2E_BASE_URL || `http://127.0.0.1:${DEV_PORT}`;

// Prepare an isolated temporary CMS data directory seeded from fixtures/articles.seed.json
// so E2E tests never touch any production or working-tree articles.json.
const E2E_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "sd-e2e-cms-"));
const seedSrc = path.join(__dirname, "articles-cms", "fixtures", "articles.seed.json");
if (fs.existsSync(seedSrc)) {
  fs.copyFileSync(seedSrc, path.join(E2E_DATA_DIR, "articles.json"));
}

function resolveChromiumExecutablePath() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  if (process.env.CI) {
    return undefined;
  }
  try {
    const defaultExe = chromium.executablePath();
    if (defaultExe && fs.existsSync(defaultExe)) return undefined;
  } catch {
    // Fall through to local ms-playwright cache discovery.
  }
  const cacheDir = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(), ".cache", "ms-playwright");
  if (!fs.existsSync(cacheDir)) return undefined;
  try {
    const candidates = fs
      .readdirSync(cacheDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^chromium_headless_shell-\d+$/.test(entry.name))
      .map((entry) => ({
        rev: Number(entry.name.split("-").pop()),
        dir: path.join(cacheDir, entry.name),
      }))
      .sort((a, b) => b.rev - a.rev);
    for (const candidate of candidates) {
      for (const rel of [
        path.join("chrome-headless-shell-linux64", "chrome-headless-shell"),
        path.join("chrome-linux", "headless_shell"),
      ]) {
        const full = path.join(candidate.dir, rel);
        if (fs.existsSync(full)) return full;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

const executablePath = resolveChromiumExecutablePath();

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30_000,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL: BASE_URL,
    locale: "pl-PL",
    trace: "off",
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [
    {
      name: "desktop-chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: "mobile-chromium",
      use: {
        ...devices["iPhone 14"],
        defaultBrowserType: "chromium",
        viewport: { width: 390, height: 844 },
      },
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: "node dev-server.js",
        url: BASE_URL,
        reuseExistingServer: false,
        timeout: 15_000,
        env: {
          ...process.env,
          DEV_HOST: "127.0.0.1",
          DEV_PORT: String(DEV_PORT),
          CMS_PORT: String(CMS_PORT),
          ARTICLES_DATA_DIR: E2E_DATA_DIR,
          MUMRO_CMS_SECRET: "test-only-secret",
        },
      },
});
