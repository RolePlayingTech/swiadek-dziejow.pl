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
  { name: "Google OAuth refresh token (1//)", regex: /\b1\/\/[0-9A-Za-z_-]{40,}\b/ },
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

const FORBIDDEN_LEGACY_TRACKED_PATTERNS = [
  { label: "legacy tracked CMS database snapshot", regex: /^articles-cms\/data\/articles\.json$/ },
  { label: "retired historia-technologii-shell directory", regex: /^deploy\/historia-technologii-shell\// },
];

const REQUIRED_STATIC_CSP_DIRECTIVES = [
  "object-src 'none'",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self'",
];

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

export function extractIfBlocks(body) {
  const blocks = [];
  const matchRegexQuantifierAt = (str, idx) => str.slice(idx).match(/^\{\d+(?:,\d*)?\}/);
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let escaped = false;

  while (i < body.length) {
    const ch = body[i];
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
      const prev = i === 0 ? "\n" : body[i - 1];
      if (/[\s;{}]/.test(prev) && body.slice(i, i + 2) === "if" && /[\s(]/.test(body[i + 2] || "")) {
        let j = i + 2;
        while (j < body.length && /\s/.test(body[j])) j += 1;
        if (body[j] !== "(") {
          i += 2;
          continue;
        }
        let parenDepth = 0;
        let pSingle = false;
        let pDouble = false;
        let pEsc = false;
        while (j < body.length) {
          const c = body[j];
          if (pEsc) {
            pEsc = false;
            j += 1;
            continue;
          }
          if ((pSingle || pDouble) && c === "\\") {
            pEsc = true;
            j += 1;
            continue;
          }
          if (!pDouble && c === "'") pSingle = !pSingle;
          else if (!pSingle && c === '"') pDouble = !pDouble;
          else if (!pSingle && !pDouble) {
            if (c === "(") parenDepth += 1;
            else if (c === ")") {
              parenDepth -= 1;
              if (parenDepth === 0) {
                j += 1;
                break;
              }
            }
          }
          j += 1;
        }
        while (j < body.length && /\s/.test(body[j])) j += 1;
        if (body[j] !== "{") {
          i = j;
          continue;
        }
        const openBrace = j;
        let depth = 1;
        let k = openBrace + 1;
        let bSingle = false;
        let bDouble = false;
        let bEsc = false;
        while (k < body.length && depth > 0) {
          const c = body[k];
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
          if (!bDouble && c === "'") bSingle = !bSingle;
          else if (!bSingle && c === '"') bDouble = !bDouble;
          else if (!bSingle && !bDouble) {
            if (c === "{") {
              const qm = matchRegexQuantifierAt(body, k);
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
        blocks.push(body.slice(openBrace + 1, k));
        i = k + 1;
        continue;
      }
    }
    i += 1;
  }
  return blocks;
}

export function parseRobotsTxtGroups(robotsTxt) {
  const groups = [];
  let currentAgents = [];
  let currentRules = [];
  let seenRule = false;
  for (const rawLine of robotsTxt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) {
      if (currentAgents.length > 0) {
        groups.push({ agents: currentAgents, rules: currentRules });
        currentAgents = [];
        currentRules = [];
        seenRule = false;
      }
      continue;
    }
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();
    if (key === "user-agent") {
      if (seenRule && currentAgents.length > 0) {
        groups.push({ agents: currentAgents, rules: currentRules });
        currentAgents = [];
        currentRules = [];
        seenRule = false;
      }
      currentAgents.push(val);
    } else if (key === "allow" || key === "disallow") {
      seenRule = true;
      currentRules.push({ type: key, path: val });
    }
  }
  if (currentAgents.length > 0) {
    groups.push({ agents: currentAgents, rules: currentRules });
  }
  return groups;
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseHtmlTagAttrs(tagStr) {
  const attrs = Object.create(null);
  for (const m of tagStr.matchAll(/\b([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? "";
  }
  return attrs;
}

function findHtmlTags(html, tagName) {
  const re = new RegExp(`<${tagName}\\b[^>]*>`, "gi");
  return [...html.matchAll(re)].map((m) => parseHtmlTagAttrs(m[0]));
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

  const partyStageStatus = spec.partystage_integration?.status || "HOLD";
  const seoGeo = spec.seo_geo || null;
  const canonicalOrigin = (seoGeo?.canonical_origin || "https://swiadek-dziejow.pl").replace(/\/+$/, "");

  // 1. Nginx invariants (security headers, HTTP/2, proxy-hide-sec, API rate limiting, HTTP-only upstream hygiene, if-block headers)
  let mainNginxBlocks = [];
  let mainNginxClean = "";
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
    if (nginxRel === "deploy/nginx/swiadek-dziejow.pl.conf") {
      mainNginxBlocks = locationBlocks;
      mainNginxClean = cleanConf;
    }
    for (const { header, body } of locationBlocks) {
      const setsHeaders = /\badd_header\b/.test(body) || body.includes("swiadek-static-csp.conf");
      if (setsHeaders && !body.includes("swiadek-security-headers.conf")) {
        throw new Error(`${nginxRel} location "${header}" sets headers without including swiadek-security-headers.conf!`);
      }
      for (const ifBody of extractIfBlocks(body)) {
        if (/\badd_header\b/.test(ifBody) && !ifBody.includes("swiadek-security-headers.conf")) {
          throw new Error(
            `${nginxRel} location "${header}" uses add_header inside an if (...) block without including swiadek-security-headers.conf!`,
          );
        }
      }
      if (/\bproxy_pass\b/.test(body)) {
        if (!body.includes("swiadek-proxy-hide-sec.conf")) {
          throw new Error(`${nginxRel} location "${header}" uses proxy_pass without including swiadek-proxy-hide-sec.conf!`);
        }
        if (/proxy_pass\s+http:\/\/127\.0\.0\.1:(?:3004|3006|3007)\b/.test(body)) {
          if (!/\bproxy_http_version\s+1\.1\s*;/.test(body)) {
            throw new Error(`${nginxRel} location "${header}" proxies to Node upstream without proxy_http_version 1.1;`);
          }
          if (
            /\bproxy_set_header\s+Upgrade\b/i.test(body) ||
            /\bproxy_set_header\s+Connection\s+["']?upgrade["']?\s*;/i.test(body)
          ) {
            throw new Error(
              `${nginxRel} location "${header}" must not pass Upgrade/Connection 'upgrade' to HTTP-only Node upstream`,
            );
          }
        }
      }
      if (/\/api\//.test(header) && !/\blimit_req\b/.test(body)) {
        throw new Error(`${nginxRel} API location "${header}" is missing limit_req rate limiting!`);
      }
    }
  }

  // 1b. Static CSP snippet directives & HOLD guard
  if (await fileExists("deploy/nginx/snippets/swiadek-static-csp.conf")) {
    const cspConf = await fs.readFile(path.join(ROOT, "deploy/nginx/snippets/swiadek-static-csp.conf"), "utf8");
    for (const directive of REQUIRED_STATIC_CSP_DIRECTIVES) {
      if (!cspConf.includes(directive)) {
        throw new Error(`deploy/nginx/snippets/swiadek-static-csp.conf is missing required CSP directive: ${directive}`);
      }
    }
    if (partyStageStatus === "HOLD" && /\bpartystage\.(?:pl|fun)\b/i.test(cspConf)) {
      throw new Error(
        'PartyStage HOLD violation: "deploy/nginx/snippets/swiadek-static-csp.conf" references partystage.pl/.fun while status is HOLD',
      );
    }
  }

  // 1c. Nginx GEO/discovery routing, text/markdown gzip, and Nginx <-> dev-server.js <-> CMS parity
  if (seoGeo) {
    const gzipMatch = mainNginxClean.match(/\bgzip_types\b([^;]+);/);
    if (!gzipMatch || !/\btext\/markdown\b/.test(gzipMatch[1])) {
      throw new Error("deploy/nginx/swiadek-dziejow.pl.conf must include text/markdown in gzip_types");
    }

    for (const staticDiscoveryRoute of ["/robots.txt", "/sitemap-pages.xml"]) {
      const locRe = new RegExp(`^location\\s+=\\s+${escapeRegex(staticDiscoveryRoute)}$`);
      const block = mainNginxBlocks.find((b) => locRe.test(b.header));
      if (!block) {
        throw new Error(`deploy/nginx/swiadek-dziejow.pl.conf is missing dedicated "location = ${staticDiscoveryRoute}" block`);
      }
      if (!block.body.includes("swiadek-security-headers.conf")) {
        throw new Error(`deploy/nginx/swiadek-dziejow.pl.conf location = ${staticDiscoveryRoute} must include swiadek-security-headers.conf`);
      }
      if (!/\bCache-Control\b/i.test(block.body)) {
        throw new Error(`deploy/nginx/swiadek-dziejow.pl.conf location = ${staticDiscoveryRoute} must set explicit Cache-Control`);
      }
    }

    const discoveryRoutes = seoGeo.required_cms_discovery_routes || [];
    const devSrc = (await fileExists("dev-server.js"))
      ? await fs.readFile(path.join(ROOT, "dev-server.js"), "utf8")
      : "";
    const cmsSrcForParity = (await fileExists("articles-cms/server.js"))
      ? await fs.readFile(path.join(ROOT, "articles-cms/server.js"), "utf8")
      : "";

    for (const route of discoveryRoutes) {
      const locRe = new RegExp(`^location\\s+=\\s+${escapeRegex(route)}$`);
      const block = mainNginxBlocks.find((b) => locRe.test(b.header));
      if (!block || !/proxy_pass\s+http:\/\/127\.0\.0\.1:3004\b/.test(block.body)) {
        throw new Error(
          `deploy/nginx/swiadek-dziejow.pl.conf must proxy "location = ${route}" to http://127.0.0.1:3004`,
        );
      }
      if (!block.body.includes("swiadek-security-headers.conf")) {
        throw new Error(`deploy/nginx/swiadek-dziejow.pl.conf location = ${route} must include swiadek-security-headers.conf`);
      }
      const routeLiteralRe = new RegExp(`["']${escapeRegex(route)}["']`);
      if (!devSrc || !devSrc.includes("proxyToCms") || !routeLiteralRe.test(devSrc)) {
        throw new Error(`dev-server.js must proxy CMS discovery route "${route}" via proxyToCms (Nginx parity)`);
      }
      const cmsHandlerRe = new RegExp(`(?:===|case|[\\[(,\\s])["']${escapeRegex(route)}["']`);
      if (!cmsSrcForParity || !cmsHandlerRe.test(cmsSrcForParity)) {
        throw new Error(`articles-cms/server.js must handle CMS discovery route "${route}" (Nginx parity)`);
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
    for (const { label, regex } of FORBIDDEN_LEGACY_TRACKED_PATTERNS) {
      if (regex.test(rel)) {
        throw new Error(`Forbidden legacy file tracked in Git (${label}): ${rel}`);
      }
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

  // 6. PartyStage HOLD guard: forbid promotional links in live portal HTML/JS/CMS/fixtures/GEO while HOLD is active
  if (partyStageStatus === "HOLD") {
    const portalSurfaceFiles = allTracked.filter(
      (f) =>
        /^html\/[^/]+\.html$/.test(f) ||
        /^html\/assets\/[^/]+\.js$/.test(f) ||
        /^html\/llms[^/]*\.txt$/.test(f) ||
        /^html\/historia-polski\/.*\.html$/.test(f) ||
        /^html\/historia-technologii\/.*\.html$/.test(f) ||
        f === "articles-cms/server.js" ||
        f === "articles-cms/llms-catalog.js" ||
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

  // 7. Analytics goal taxonomy parity, goal budget & GPC privacy guard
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
    const goalBudget = spec.analytics?.mumro_goal_budget;
    if (typeof goalBudget === "number" && serverGoals.size > goalBudget) {
      throw new Error(
        `Analytics goal count (${serverGoals.size}) exceeds spec.analytics.mumro_goal_budget (${goalBudget})`,
      );
    }
    if (!/\bglobalPrivacyControl\b/.test(clientSrc)) {
      throw new Error("html/assets/sd-analytics.js must honor navigator.globalPrivacyControl");
    }
    if (/new\s+URLSearchParams\(\s*location\.href\s*\)/.test(clientSrc)) {
      throw new Error("html/assets/sd-analytics.js must not pass raw location.href directly to URLSearchParams");
    }
  }

  // 7b. Asset ?v= parity for sd-analytics.js and local /assets/... file existence across html/*.html and articles-cms/server.js
  const assetScanFiles = allTracked.filter((f) => /^html\/[^/]+\.html$/.test(f) || f === "articles-cms/server.js");
  const sdAnalyticsVersions = new Map();
  for (const rel of assetScanFiles) {
    const content = await fs.readFile(path.join(ROOT, rel), "utf8");
    for (const m of content.matchAll(
      /["'`](?:https:\/\/swiadek-dziejow\.pl)?(\/assets\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]{2,6})(?:\?[^"'`\s<>)]*)?["'`]/g,
    )) {
      const assetPath = m[1];
      const diskRel = `html${assetPath}`;
      if (!(await fileExists(diskRel))) {
        throw new Error(`Broken local asset reference "${assetPath}" in ${rel} (missing ${diskRel})`);
      }
    }
    for (const m of content.matchAll(/\/assets\/sd-analytics\.js(?:\?v=([A-Za-z0-9._-]+))?/g)) {
      const ver = m[1] || "";
      if (!ver) {
        throw new Error(`${rel} references /assets/sd-analytics.js without a ?v= cache-busting token`);
      }
      if (!sdAnalyticsVersions.has(ver)) sdAnalyticsVersions.set(ver, []);
      sdAnalyticsVersions.get(ver).push(rel);
    }
  }
  if (sdAnalyticsVersions.size > 1) {
    const summary = [...sdAnalyticsVersions.entries()]
      .map(([v, files]) => `${v} (${[...new Set(files)].join(", ")})`)
      .join(" vs ");
    throw new Error(`sd-analytics.js ?v= version mismatch across portal/CMS: ${summary}`);
  }

  // 7c. Seed fixture JSON validation (no expiring X-Amz-* URLs, no oversized inline base64 data:image/ payloads)
  if (await fileExists("articles-cms/fixtures/articles.seed.json")) {
    const seedRaw = await fs.readFile(path.join(ROOT, "articles-cms/fixtures/articles.seed.json"), "utf8");
    let seedParsed;
    try {
      seedParsed = JSON.parse(seedRaw);
    } catch (err) {
      throw new Error(`Invalid JSON in articles-cms/fixtures/articles.seed.json: ${err.message}`);
    }
    if (!Array.isArray(seedParsed) || seedParsed.length === 0) {
      throw new Error("articles-cms/fixtures/articles.seed.json must be a non-empty JSON array");
    }
    if (/X-Amz-/i.test(seedRaw)) {
      throw new Error("articles-cms/fixtures/articles.seed.json must not contain expiring X-Amz-* presigned URLs");
    }
    if (/data:image\/[^"'\s]{200,}/i.test(seedRaw)) {
      throw new Error("articles-cms/fixtures/articles.seed.json must not contain oversized inline base64 data:image/ payloads");
    }
  }

  // 7d. SEO & GEO static validation (robots.txt, static HTML JSON-LD & meta, sitemap-pages.xml)
  if (seoGeo) {
    const robotsRel = "html/robots.txt";
    const robotsTxt = await fs.readFile(path.join(ROOT, robotsRel), "utf8");
    if (!robotsTxt.includes(`Sitemap: ${canonicalOrigin}/sitemap.xml`)) {
      throw new Error(`${robotsRel} must declare "Sitemap: ${canonicalOrigin}/sitemap.xml"`);
    }
    const robotsNoComments = robotsTxt.replace(/#.*$/gm, "");
    if (/^\s*Disallow:\s*\/(?:_next|_astro)(?:\/|\s|$)/im.test(robotsNoComments)) {
      throw new Error(`${robotsRel} must not disallow static bundle assets (/_next/ or /_astro/)`);
    }
    const robotGroups = parseRobotsTxtGroups(robotsTxt);
    const allRobotRules = robotGroups.flatMap((g) => g.rules);
    if (!allRobotRules.some((r) => r.type === "disallow" && r.path === "/api/")) {
      throw new Error(`${robotsRel} must declare "Disallow: /api/"`);
    }
    for (const crawler of seoGeo.required_ai_crawlers || []) {
      const matchingGroups = robotGroups.filter((g) =>
        g.agents.some((a) => a.toLowerCase() === crawler.toLowerCase()),
      );
      if (matchingGroups.length === 0) {
        throw new Error(`${robotsRel} is missing explicit User-agent block for AI crawler: ${crawler}`);
      }
      for (const g of matchingGroups) {
        if (g.rules.some((r) => r.type === "disallow" && r.path === "/")) {
          throw new Error(`${robotsRel} must not disallow root "/" for AI crawler: ${crawler}`);
        }
      }
    }

    for (const pageRel of seoGeo.required_static_pages || []) {
      const pageHtml = await fs.readFile(path.join(ROOT, pageRel), "utf8");
      const jsonLdMatches = [...pageHtml.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
      if (jsonLdMatches.length === 0) {
        throw new Error(`${pageRel} must include at least one <script type="application/ld+json"> block`);
      }
      const allJsonLdNodes = [];
      for (const jm of jsonLdMatches) {
        let parsed;
        try {
          parsed = JSON.parse(jm[1]);
        } catch (err) {
          throw new Error(`${pageRel} contains invalid JSON-LD: ${err.message}`);
        }
        collectJsonLdNodes(parsed, allJsonLdNodes);
      }

      if (pageRel === "html/index.html") {
        const orgNode = allJsonLdNodes.find((n) => n["@id"] === `${canonicalOrigin}/#organization`);
        if (!orgNode) {
          throw new Error(`${pageRel} JSON-LD must include @id "${canonicalOrigin}/#organization"`);
        }
        if (typeof orgNode.publishingPrinciples !== "string" || !orgNode.publishingPrinciples.trim()) {
          throw new Error(`${pageRel} #organization JSON-LD must include publishingPrinciples`);
        }
      }

      const links = findHtmlTags(pageHtml, "link");
      const metas = findHtmlTags(pageHtml, "meta");

      const hasCanonical = links.some(
        (l) =>
          (l.rel || "").toLowerCase().split(/\s+/).includes("canonical") &&
          (l.href || "").startsWith(`${canonicalOrigin}/`),
      );
      if (!hasCanonical) {
        throw new Error(`${pageRel} must declare canonical link under ${canonicalOrigin}/`);
      }

      const hasMaxImagePreview = metas.some(
        (m) => (m.name || "").toLowerCase() === "robots" && /\bmax-image-preview:large\b/i.test(m.content || ""),
      );
      if (!hasMaxImagePreview) {
        throw new Error(`${pageRel} robots meta tag must include max-image-preview:large`);
      }

      const descMeta = metas.find((m) => (m.name || "").toLowerCase() === "description");
      const descText = (descMeta?.content || "").trim();
      if (!descText || descText.length > 165) {
        throw new Error(`${pageRel} meta description must be non-empty and <= 165 chars (got ${descText.length})`);
      }

      if (!pageHtml.includes("/o-projekcie#prywatnosc")) {
        throw new Error(`${pageRel} must include /o-projekcie#prywatnosc privacy link`);
      }

      const hasLlmsLink = links.some(
        (l) =>
          (l.rel || "").toLowerCase().split(/\s+/).includes("alternate") &&
          (l.type || "").toLowerCase() === "text/markdown" &&
          l.href === `${canonicalOrigin}/llms.txt`,
      );
      if (!hasLlmsLink) {
        throw new Error(
          `${pageRel} must include <link rel="alternate" type="text/markdown" href="${canonicalOrigin}/llms.txt">`,
        );
      }

      const hasRssLink = links.some(
        (l) =>
          (l.rel || "").toLowerCase().split(/\s+/).includes("alternate") &&
          (l.type || "").toLowerCase() === "application/rss+xml" &&
          Boolean((l.href || "").trim()),
      );
      if (!hasRssLink) {
        throw new Error(`${pageRel} must include <link rel="alternate" type="application/rss+xml" ...>`);
      }

      if (pageRel === "html/index.html" || pageRel === "html/o-projekcie.html") {
        const hasTwitterAlt = metas.some(
          (m) => (m.name || "").toLowerCase() === "twitter:image:alt" && (m.content || "").trim().length > 0,
        );
        if (!hasTwitterAlt) {
          throw new Error(`${pageRel} must declare non-empty <meta name="twitter:image:alt">`);
        }
      }
    }

    const sitemapPagesRel = "html/sitemap-pages.xml";
    const sitemapPagesXml = await fs.readFile(path.join(ROOT, sitemapPagesRel), "utf8");
    const locs = [...sitemapPagesXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
    if (locs.length === 0) {
      throw new Error(`${sitemapPagesRel} must contain at least one <loc> entry`);
    }
    for (const loc of locs) {
      if (!loc.startsWith(`${canonicalOrigin}/`)) {
        throw new Error(`${sitemapPagesRel} <loc> must start with ${canonicalOrigin}/: ${loc}`);
      }
      if (/\.html(?:$|[?#])/i.test(loc) || /(?:^|\/)404(?:$|[./?#])/i.test(loc.slice(canonicalOrigin.length))) {
        throw new Error(`${sitemapPagesRel} must not contain .html alias or 404 URL: ${loc}`);
      }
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
