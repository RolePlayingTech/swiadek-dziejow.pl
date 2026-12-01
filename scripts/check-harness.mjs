#!/usr/bin/env node
// Automated verification of the Antigravity agent harness (.harness/spec.json),
// required documentation, deployment/backup scripts, Nginx config invariants,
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
  { name: "API secret key (sk_)", regex: /\bsk_[0-9a-fA-F]{32,}\b/ },
  { name: "Private key PEM block", regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: "Hardcoded MUMRO_CMS_SECRET value", regex: /MUMRO_CMS_SECRET\s*=\s*["']?(?!test-only-secret|<|\$\{)[A-Za-z0-9_-]{20,}/ },
];

const FORBIDDEN_ENV_FILE_RE = /(?:^|\/)\.env(?:\.(?!example$|sample$|template$).+)?$/i;

async function assertExists(relPath) {
  const full = path.join(ROOT, relPath);
  await fs.access(full);
}

function extractLocationBlocks(conf) {
  const blocks = [];
  const locRegex = /\blocation\s+[^{]+\{/g;
  let match;
  while ((match = locRegex.exec(conf)) !== null) {
    const startBrace = conf.indexOf("{", match.index);
    let depth = 0;
    let endIdx = startBrace;
    for (let i = startBrace; i < conf.length; i += 1) {
      if (conf[i] === "{") depth += 1;
      else if (conf[i] === "}") {
        depth -= 1;
        if (depth === 0) {
          endIdx = i;
          break;
        }
      }
    }
    blocks.push({
      header: conf.slice(match.index, startBrace).trim(),
      body: conf.slice(startBrace + 1, endIdx),
    });
  }
  return blocks;
}

async function main() {
  const specRaw = await fs.readFile(path.join(ROOT, ".harness", "spec.json"), "utf8");
  const spec = JSON.parse(specRaw);

  for (const docPath of spec.required_docs || []) {
    await assertExists(docPath);
  }
  for (const scriptPath of spec.required_scripts || []) {
    await assertExists(scriptPath);
  }
  for (const configPath of spec.required_configs || []) {
    await assertExists(configPath);
  }

  // Verify Nginx location blocks that set add_header (or include snippets with add_header)
  // also include swiadek-security-headers.conf, and that HTTP/2 is explicitly enabled.
  for (const nginxRel of ["deploy/nginx/swiadek-dziejow.pl.conf", "deploy/nginx/atlas.swiadek-dziejow.pl.conf"]) {
    const conf = await fs.readFile(path.join(ROOT, nginxRel), "utf8");
    if (!conf.includes("include /etc/nginx/snippets/swiadek-security-headers.conf;")) {
      throw new Error(`${nginxRel} does not include swiadek-security-headers.conf`);
    }
    if (!/\blisten\s+443\s+ssl\s+http2\s*;/.test(conf) && !/\bhttp2\s+on\s*;/.test(conf)) {
      throw new Error(`${nginxRel} does not explicitly enable HTTP/2 on port 443`);
    }
    const locationBlocks = extractLocationBlocks(conf);
    for (const { header, body } of locationBlocks) {
      const setsHeaders = /\badd_header\b/.test(body) || body.includes("swiadek-static-csp.conf");
      if (setsHeaders && !body.includes("swiadek-security-headers.conf")) {
        throw new Error(`${nginxRel} location "${header}" sets headers without including swiadek-security-headers.conf!`);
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

  // Scan tracked text files (excluding binary/minified _next bundles) for secret patterns
  const tracked = allTracked.filter(
    (f) =>
      !f.startsWith("html/historia-polski/_next/") &&
      !f.startsWith("html/_next/") &&
      !/\.(?:png|jpg|jpeg|webp|avif|gif|ico|woff2?|mp4|webm)$/i.test(f),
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
    `✔ Harness check passed (${(spec.required_docs || []).length} docs, ${(spec.required_scripts || []).length} scripts, ${tracked.length} files scanned for secrets).`,
  );
}

main().catch((err) => {
  console.error(`✖ Harness check failed: ${err.message}`);
  process.exit(1);
});
