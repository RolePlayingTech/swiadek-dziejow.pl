#!/usr/bin/env node
// Automated verification of the Antigravity agent harness (.harness/spec.json),
// required documentation, deployment/backup scripts, Nginx config invariants,
// systemd isolation, analytics contract consistency, PartyStage HOLD guard,
// and secret-leak guards across git-tracked files.

import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const SECRET_PATTERNS = [
  { name: "Google Cloud / Gemini API key (AIza)", regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "Google Cloud / Vertex AI Express API key (AQ.)", regex: /\bAQ\.[0-9A-Za-z._-]{25,}\b/ },
  { name: "Google OAuth client secret (GOCSPX-)", regex: /\bGOCSPX-[0-9A-Za-z_-]{20,}\b/ },
  { name: "Facebook/Meta access token (EAA)", regex: /\bEAA[0-9A-Za-z]{25,}\b/ },
  { name: "Instagram access token (IGQV/IGAA)", regex: /\b(?:IGQV|IGAA)[0-9A-Za-z_-]{25,}\b/ },
  { name: "GitHub personal access token", regex: /\b(?:ghp_[A-Za-z0-9]{36}|gho_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{50,})\b/ },
  { name: "AWS access key ID", regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "OpenAI project API key (sk-proj-)", regex: /\bsk-proj-[A-Za-z0-9_-]{20,}\b/ },
  { name: "Anthropic API key (sk-ant-)", regex: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/ },
  { name: "Stripe live secret key (sk_live_)", regex: /\bsk_live_[0-9A-Za-z]{20,}\b/ },
  { name: "Slack token (xox[baprs]-)", regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/ },
  { name: "API secret key (sk_)", regex: /\bsk_[0-9a-fA-F]{32,}\b/ },
  { name: "Private key PEM block", regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: "Hardcoded MUMRO_CMS_SECRET value", regex: /MUMRO_CMS_SECRET\s*=\s*["']?(?!test-only-secret|<|\$\{)[A-Za-z0-9_-]{20,}/ },
];

const FORBIDDEN_ENV_FILE_RE = /(?:^|\/)\.env(?:\.(?!example$|sample$|template$).+)?$/i;

const FORBIDDEN_DOC_STRINGS = [
  { label: "non-existent /api/mumro/metrics/event endpoint", regex: /\/api\/mumro\/metrics\/event\b/ },
  { label: "non-existent mumro.pl/tracker/script.js URL", regex: /mumro\.pl\/tracker\/script\.js/ },
  { label: "non-existent swiadek-backups/ path", regex: /\/mnt\/HC_Volume_105684829\/swiadek-backups\b/ },
  { label: "non-existent scripts/healthcheck.sh path", regex: /\bscripts\/healthcheck\.sh\b/ },
  { label: "incorrect PBKDF2 250000 iteration count", regex: /-iter\s+250000\b/ },
];

const REQUIRED_LONG_RUNNING_SYSTEMD_DIRECTIVES = [
  "NoNewPrivileges=true",
  "ProtectSystem=strict",
  "ProtectHome=true",
  "PrivateTmp=true",
  "CapabilityBoundingSet=",
  "RestrictAddressFamilies=",
  "RestrictNamespaces=true",
  "SystemCallArchitectures=native",
  "ProtectClock=true",
  "UMask=0007",
];

async function assertExists(relPath) {
  const full = path.join(ROOT, relPath);
  await fs.access(full);
}

async function fileExists(relPath) {
  try {
    await fs.access(path.join(ROOT, relPath));
    return true;
  } catch {
    return false;
  }
}

// Strip Nginx comments (# ...) outside single/double quotes while preserving string lengths/line structure
function stripNginxComments(conf) {
  let out = "";
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < conf.length; i += 1) {
    const ch = conf[i];
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if ((inSingle || inDouble) && ch === "\\") {
      out += ch;
      escaped = true;
      continue;
    }
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      out += ch;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      out += ch;
      continue;
    }
    if (!inSingle && !inDouble && ch === "#") {
      while (i < conf.length && conf[i] !== "\n") {
        i += 1;
      }
      if (i < conf.length) out += "\n";
      continue;
    }
    out += ch;
  }
  return out;
}

// Extract top-level/nested Nginx `location` blocks while ignoring # comments,
// quoted strings, and regex quantifiers such as `{2,4}` or `{1,}` inside regex headers/directives.
export function extractLocationBlocks(conf) {
  const clean = stripNginxComments(conf);
  const blocks = [];
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let escaped = false;

  const matchRegexQuantifierAt = (str, idx) => str.slice(idx).match(/^\{\d+(?:,\d*)?\}/);

  while (i < clean.length) {
    const ch = clean[i];
    if (escaped) {
      escaped = false;
      i += 1;
      continue;
    }
    if ((inSingle || inDouble) && ch === "\\") {
      escaped = true;
      i += 1;
      continue;
    }
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      i += 1;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      i += 1;
      continue;
    }
    if (!inSingle && !inDouble) {
      const prev = i === 0 ? "\n" : clean[i - 1];
      if (
        /[\s;{}]/.test(prev) &&
        clean.slice(i, i + 8) === "location" &&
        /\s/.test(clean[i + 8] || "")
      ) {
        const locStart = i;
        let j = i + 8;
        let hSingle = false;
        let hDouble = false;
        let hEsc = false;
        let openBrace = -1;
        while (j < clean.length) {
          const c = clean[j];
          if (hEsc) {
            hEsc = false;
            j += 1;
            continue;
          }
          if ((hSingle || hDouble) && c === "\\") {
            hEsc = true;
            j += 1;
            continue;
          }
          if (!hDouble && c === "'") {
            hSingle = !hSingle;
            j += 1;
            continue;
          }
          if (!hSingle && c === '"') {
            hDouble = !hDouble;
            j += 1;
            continue;
          }
          if (!hSingle && !hDouble && c === "{") {
            const qm = matchRegexQuantifierAt(clean, j);
            if (qm) {
              j += qm[0].length;
              continue;
            }
            openBrace = j;
            break;
          }
          j += 1;
        }
        if (openBrace === -1) break;

        let depth = 1;
        let k = openBrace + 1;
        let bSingle = false;
        let bDouble = false;
        let bEsc = false;
        while (k < clean.length && depth > 0) {
          const c = clean[k];
          if (bEsc) {
            bEsc = false;
            k += 1;
            continue;
          }
          if ((bSingle || bDouble) && c === "\\") {
            bEsc = true;
            k += 1;
            continue;
          }
          if (!bDouble && c === "'") {
            bSingle = !bSingle;
            k += 1;
            continue;
          }
          if (!bSingle && c === '"') {
            bDouble = !bDouble;
            k += 1;
            continue;
          }
          if (!bSingle && !bDouble) {
            if (c === "{") {
              const qm = matchRegexQuantifierAt(clean, k);
              if (qm) {
                k += qm[0].length;
                continue;
              }
              depth += 1;
            } else if (c === "}") {
              depth -= 1;
              if (depth === 0) break;
            }
          }
          k += 1;
        }
        blocks.push({
          header: clean.slice(locStart, openBrace).trim(),
          body: clean.slice(openBrace + 1, k),
        });
        i = k + 1;
        continue;
      }
    }
    i += 1;
  }
  return blocks;
}

export function parseGoalSetFromServer(serverSrc) {
  const m = serverSrc.match(/const\s+ALLOWED_ANALYTICS_GOALS\s*=\s*new\s+Set\(\s*\[([\s\S]*?)\]\s*,?\s*\)/);
  if (!m) return null;
  const goals = [...m[1].matchAll(/["']([a-z0-9_]+)["']/g)].map((x) => x[1]);
  return new Set(goals);
}

export function parseGoalSetFromAnalyticsJs(jsSrc) {
  const splitMatch = jsSrc.match(
    /GOALS\s*=\s*new\s+Set\(\s*["']([^"']+)["']\s*\.split\(\s*["'],["']\s*,?\s*\)\s*,?\s*\)/,
  );
  if (splitMatch) {
    return new Set(splitMatch[1].split(",").map((s) => s.trim()).filter(Boolean));
  }
  const arrMatch = jsSrc.match(/GOALS\s*=\s*new\s+Set\(\s*\[([\s\S]*?)\]\s*,?\s*\)/);
  if (arrMatch) {
    return new Set([...arrMatch[1].matchAll(/["']([a-z0-9_]+)["']/g)].map((x) => x[1]));
  }
  return null;
}

async function main() {
  const specRaw = await fs.readFile(path.join(ROOT, ".harness", "spec.json"), "utf8");
  const spec = JSON.parse(specRaw);

  for (const docPath of spec.required_docs || []) {
    await assertExists(docPath);
    if (docPath.endsWith(".json")) {
      JSON.parse(await fs.readFile(path.join(ROOT, docPath), "utf8"));
    }
  }
  for (const scriptPath of spec.required_scripts || []) {
    await assertExists(scriptPath);
  }
  for (const configPath of spec.required_configs || []) {
    await assertExists(configPath);
  }

  // 1. Nginx invariants (security headers, HTTP/2, proxy-hide-sec, API rate limiting)
  for (const nginxRel of ["deploy/nginx/swiadek-dziejow.pl.conf", "deploy/nginx/atlas.swiadek-dziejow.pl.conf"]) {
    const conf = await fs.readFile(path.join(ROOT, nginxRel), "utf8");
    const cleanConf = stripNginxComments(conf);
    if (!cleanConf.includes("include /etc/nginx/snippets/swiadek-security-headers.conf;")) {
      throw new Error(`${nginxRel} does not include swiadek-security-headers.conf`);
    }
    if (!/\blisten\s+443\s+ssl\s+http2\s*;/.test(cleanConf) && !/\bhttp2\s+on\s*;/.test(cleanConf)) {
      throw new Error(`${nginxRel} does not explicitly enable HTTP/2 on port 443`);
    }
    const locationBlocks = extractLocationBlocks(conf);
    for (const { header, body } of locationBlocks) {
      const setsHeaders = /\badd_header\b/.test(body) || body.includes("swiadek-static-csp.conf");
      if (setsHeaders && !body.includes("swiadek-security-headers.conf")) {
        throw new Error(`${nginxRel} location "${header}" sets headers without including swiadek-security-headers.conf!`);
      }
      if (/\bproxy_pass\b/.test(body) && !body.includes("swiadek-proxy-hide-sec.conf")) {
        throw new Error(`${nginxRel} location "${header}" uses proxy_pass without including swiadek-proxy-hide-sec.conf!`);
      }
      if (/\/api\//.test(header) && !/\blimit_req\b/.test(body)) {
        throw new Error(`${nginxRel} API location "${header}" is missing limit_req rate limiting!`);
      }
    }
  }

  const allTracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
    .split("\0")
    .filter(Boolean);

  for (const rel of allTracked) {
    if (FORBIDDEN_ENV_FILE_RE.test(rel)) {
      throw new Error(`Tracked environment file is forbidden in Git: ${rel}`);
    }
  }

  // 2. Bash syntax check (`bash -n`) on all tracked scripts/**/*.sh
  const shellScripts = allTracked.filter((f) => /^scripts\/.*\.sh$/.test(f));
  for (const shRel of shellScripts) {
    try {
      execFileSync("bash", ["-n", path.join(ROOT, shRel)], { stdio: "pipe" });
    } catch (err) {
      throw new Error(`Bash syntax error in ${shRel}: ${err.stderr?.toString() || err.message}`);
    }
  }

  // 3. Systemd service isolation & hardening checks (forbid Group=admin; require hardening on Type=simple)
  const systemdServices = allTracked.filter((f) => /^deploy\/systemd\/swiadek-.*\.service$/.test(f));
  for (const unitRel of systemdServices) {
    const unitContent = await fs.readFile(path.join(ROOT, unitRel), "utf8");
    if (/^\s*Group\s*=\s*admin\s*$/m.test(unitContent)) {
      throw new Error(`${unitRel} uses forbidden shared Group=admin (must use dedicated service group)`);
    }
    if (/^\s*Type\s*=\s*simple\s*$/m.test(unitContent)) {
      for (const directive of REQUIRED_LONG_RUNNING_SYSTEMD_DIRECTIVES) {
        if (!unitContent.includes(directive)) {
          throw new Error(`${unitRel} (Type=simple) is missing required hardening directive: ${directive}`);
        }
      }
    }
  }

  // 4. Stale / phantom reference check in active docs/agent/*.md and AGENTS.md
  const activeDocs = allTracked.filter((f) => f === "AGENTS.md" || /^docs\/agent\/.*\.md$/.test(f));
  for (const docRel of activeDocs) {
    const docContent = await fs.readFile(path.join(ROOT, docRel), "utf8");
    for (const { label, regex } of FORBIDDEN_DOC_STRINGS) {
      if (regex.test(docContent)) {
        throw new Error(`Stale documentation reference (${label}) detected in ${docRel}`);
      }
    }
  }

  // 5. Zero analytics tags, mandatory noindex, and zero canonical links on 404 pages
  for (const errPage of ["html/404.html", "html/historia-polski/404.html", "html/historia-technologii/404.html"]) {
    if (await fileExists(errPage)) {
      const html404 = await fs.readFile(path.join(ROOT, errPage), "utf8");
      if (/website-analytics\/script\.js|sd-analytics\.js|wa_DRu7oiXMoXiW117JsnANN4fb/.test(html404)) {
        throw new Error(`404 error page ${errPage} must not contain analytics scripts or tracking IDs`);
      }
      const hasNoindex =
        /<meta\b[^>]*\bname\s*=\s*["']robots["'][^>]*\bcontent\s*=\s*["'][^"']*\bnoindex\b/i.test(html404) ||
        /<meta\b[^>]*\bcontent\s*=\s*["'][^"']*\bnoindex\b[^"']*["'][^>]*\bname\s*=\s*["']robots["']/i.test(html404);
      if (!hasNoindex) {
        throw new Error(`404 error page ${errPage} must declare <meta name="robots" content="noindex...">`);
      }
      if (/<link\b[^>]*\brel\s*=\s*["'][^"']*\bcanonical\b[^"']*["']/i.test(html404)) {
        throw new Error(`404 error page ${errPage} must not contain rel="canonical"`);
      }
    }
  }

  // 6. PartyStage HOLD guard: forbid promotional links in live portal HTML/JS/CMS/fixtures while HOLD is active
  const partyStageStatus = spec.partystage_integration?.status || "HOLD";
  if (partyStageStatus === "HOLD") {
    const portalSurfaceFiles = allTracked.filter(
      (f) =>
        /^html\/[^/]+\.html$/.test(f) ||
        /^html\/assets\/[^/]+\.js$/.test(f) ||
        /^html\/historia-polski\/.*\.html$/.test(f) ||
        /^html\/historia-technologii\/.*\.html$/.test(f) ||
        f === "articles-cms/server.js" ||
        /^articles-cms\/fixtures\/[^/]+\.json$/.test(f),
    );
    for (const rel of portalSurfaceFiles) {
      const content = await fs.readFile(path.join(ROOT, rel), "utf8");
      if (/\bpartystage\.(?:pl|fun)\b/i.test(content)) {
        throw new Error(
          `PartyStage HOLD violation: "${rel}" references partystage.pl/.fun while .harness/spec.json partystage_integration.status is HOLD`,
        );
      }
    }
  }

  // 7. Analytics goal taxonomy parity between articles-cms/server.js and html/assets/sd-analytics.js
  if ((await fileExists("articles-cms/server.js")) && (await fileExists("html/assets/sd-analytics.js"))) {
    const serverSrc = await fs.readFile(path.join(ROOT, "articles-cms/server.js"), "utf8");
    const clientSrc = await fs.readFile(path.join(ROOT, "html/assets/sd-analytics.js"), "utf8");
    const serverGoals = parseGoalSetFromServer(serverSrc);
    const clientGoals = parseGoalSetFromAnalyticsJs(clientSrc);
    if (!serverGoals || serverGoals.size === 0 || !clientGoals || clientGoals.size === 0) {
      throw new Error("Failed to parse analytics goal sets from articles-cms/server.js or html/assets/sd-analytics.js");
    }
    const onlyServer = [...serverGoals].filter((g) => !clientGoals.has(g));
    const onlyClient = [...clientGoals].filter((g) => !serverGoals.has(g));
    if (onlyServer.length > 0 || onlyClient.length > 0) {
      throw new Error(
        `Analytics goal mismatch between server.js and sd-analytics.js (only server: [${onlyServer.join(", ")}], only client: [${onlyClient.join(", ")}])`,
      );
    }
  }

  // 8. Scan ALL tracked text files (including html/historia-polski/_next/, excluding only binaries) for secrets
  const tracked = allTracked.filter(
    (f) => !/\.(?:png|jpg|jpeg|webp|avif|gif|ico|woff2?|mp4|webm|ttf|eot|otf|pdf|gz|zip)$/i.test(f),
  );

  for (const rel of tracked) {
    const content = await fs.readFile(path.join(ROOT, rel), "utf8").catch(() => "");
    for (const { name, regex } of SECRET_PATTERNS) {
      if (regex.test(content)) {
        throw new Error(`Secret pattern "${name}" detected in tracked file: ${rel}`);
      }
    }
  }

  console.log(
    `✔ Harness check passed (${(spec.required_docs || []).length} docs, ${(spec.required_scripts || []).length} scripts, ${shellScripts.length} bash scripts, ${systemdServices.length} systemd services, ${tracked.length} files scanned for secrets).`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`✖ Harness check failed: ${err.message}`);
    process.exit(1);
  });
}
