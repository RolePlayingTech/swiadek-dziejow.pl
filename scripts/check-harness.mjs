#!/usr/bin/env node
// Automated verification of the Antigravity agent harness (.harness/spec.json),
// required documentation, deployment/backup scripts, Nginx config invariants,
// and secret-leak guards.

import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const SECRET_PATTERNS = [
  { name: "Facebook/Meta access token", regex: /\bEAAC[A-Za-z0-9]{30,}\b/ },
  { name: "GitHub personal access token", regex: /\b(?:ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{50,})\b/ },
  { name: "AWS access key ID", regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "Private key PEM block", regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: "Hardcoded MUMRO_CMS_SECRET value", regex: /MUMRO_CMS_SECRET\s*=\s*["']?(?!test-only-secret|<|\$\{)[A-Za-z0-9_-]{20,}/ },
];

async function assertExists(relPath) {
  const full = path.join(ROOT, relPath);
  await fs.access(full);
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

  // Verify Nginx location blocks that set add_header also include the security headers snippet
  for (const nginxRel of ["deploy/nginx/swiadek-dziejow.pl.conf", "deploy/nginx/atlas.swiadek-dziejow.pl.conf"]) {
    const conf = await fs.readFile(path.join(ROOT, nginxRel), "utf8");
    if (!conf.includes("include /etc/nginx/snippets/swiadek-security-headers.conf;")) {
      throw new Error(`${nginxRel} does not include swiadek-security-headers.conf`);
    }
    const locationBlocks = [...conf.matchAll(/location\s+[^{]+\{([\s\S]*?)\}/g)];
    for (const [, body] of locationBlocks) {
      if (/\badd_header\b/.test(body) && !body.includes("swiadek-security-headers.conf")) {
        throw new Error(`${nginxRel} has a location block with add_header missing swiadek-security-headers.conf include!`);
      }
    }
  }

  // Scan tracked text files (excluding binary/minified _next bundles) for secret patterns
  const tracked = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
    .filter((f) => !f.startsWith("html/historia-polski/_next/") && !f.startsWith("html/_next/") && !/\.(?:png|jpg|jpeg|webp|ico|woff2?)$/i.test(f));

  for (const rel of tracked) {
    const content = await fs.readFile(path.join(ROOT, rel), "utf8").catch(() => "");
    for (const { name, regex } of SECRET_PATTERNS) {
      if (regex.test(content)) {
        throw new Error(`Secret pattern "${name}" detected in tracked file: ${rel}`);
      }
    }
  }

  console.log(`✔ Harness check passed (${(spec.required_docs || []).length} docs, ${(spec.required_scripts || []).length} scripts, ${tracked.length} files scanned for secrets).`);
}

main().catch((err) => {
  console.error(`✖ Harness check failed: ${err.message}`);
  process.exit(1);
});
