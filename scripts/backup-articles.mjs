#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const opts = {
    source: process.env.ARTICLES_DATA_FILE ||
      path.join(process.env.ARTICLES_DATA_DIR || "/var/lib/swiadek-dziejow-articles", "articles.json"),
    backupDir: process.env.ARTICLES_BACKUP_DIR || "/var/lib/swiadek-dziejow-articles/backups",
    keep: 14,
    migrateTo: "",
    restoreFrom: "",
    target: "",
    verifyOnly: "",
    force: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--source" && argv[i + 1]) opts.source = path.resolve(argv[++i]);
    else if (arg === "--backup-dir" && argv[i + 1]) opts.backupDir = path.resolve(argv[++i]);
    else if (arg === "--keep" && argv[i + 1]) opts.keep = Math.max(1, Number.parseInt(argv[++i], 10) || 14);
    else if (arg === "--migrate-to" && argv[i + 1]) opts.migrateTo = path.resolve(argv[++i]);
    else if (arg === "--restore" && argv[i + 1]) opts.restoreFrom = path.resolve(argv[++i]);
    else if (arg === "--target" && argv[i + 1]) opts.target = path.resolve(argv[++i]);
    else if (arg === "--verify" && argv[i + 1]) opts.verifyOnly = path.resolve(argv[++i]);
    else if (arg === "--force") opts.force = true;
  }
  return opts;
}

function sha256Hex(content) {
  return crypto.createHash("sha256").update(content).digest("hex");
}

async function acquireFileLock(lockPath, timeoutMs = 10000) {
  await fs.mkdir(path.dirname(lockPath), { recursive: true, mode: 0o2770 });
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      const handle = await fs.open(lockPath, "wx", 0o660);
      await handle.writeFile(`${process.pid}:${Date.now()}\n`, "utf8");
      await handle.close();
      return async () => {
        await fs.unlink(lockPath).catch(() => {});
      };
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      try {
        const stat = await fs.stat(lockPath);
        if (Date.now() - stat.mtimeMs > 30000) {
          await fs.unlink(lockPath).catch(() => {});
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for lock file ${lockPath}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
}

async function verifyChecksumFile(filePath, actualSha256) {
  const sumFile = `${filePath}.sha256`;
  let rawSum;
  try {
    rawSum = await fs.readFile(sumFile, "utf8");
  } catch (err) {
    if (err?.code === "ENOENT") {
      throw new Error(`Missing required SHA-256 checksum file: ${sumFile}`);
    }
    throw err;
  }
  const expected = rawSum.trim().split(/\s+/)[0] || "";
  if (!/^[a-f0-9]{64}$/i.test(expected)) {
    throw new Error(`Malformed SHA-256 checksum in ${sumFile}`);
  }
  if (expected.toLowerCase() !== actualSha256.toLowerCase()) {
    throw new Error(`SHA-256 mismatch for ${filePath}: expected ${expected}, got ${actualSha256}`);
  }
  return true;
}

async function atomicWrite(targetPath, content, mode = 0o660) {
  await fs.mkdir(path.dirname(targetPath), { recursive: true, mode: 0o2770 });
  const tmp = `${targetPath}.${process.pid}.${Date.now()}.${crypto.randomUUID()}.tmp`;
  let handle = null;
  try {
    handle = await fs.open(tmp, "wx", mode);
    await handle.writeFile(content);
    await handle.sync();
    await handle.close();
    handle = null;
    await fs.rename(tmp, targetPath);
  } catch (err) {
    if (handle) await handle.close().catch(() => {});
    await fs.unlink(tmp).catch(() => {});
    throw err;
  }
}

async function readAndValidateArticles(filePath) {
  const raw = await fs.readFile(filePath, "utf8");
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error(`Invalid articles JSON in ${filePath}: root must be an array.`);
  }
  for (const item of parsed) {
    if (!item || typeof item !== "object" || !item.slug || !item.title) {
      throw new Error(`Invalid article entry in ${filePath}: missing slug or title.`);
    }
  }
  return { raw, parsed, sha256: sha256Hex(raw) };
}

async function pruneOldBackups(backupDir, keep) {
  const entries = await fs.readdir(backupDir).catch(() => []);
  const jsonBackups = entries
    .filter((name) => /^articles-\d{8}T\d{6}Z-[a-f0-9]{8}\.json$/.test(name))
    .sort()
    .reverse();

  for (const stale of jsonBackups.slice(keep)) {
    await fs.unlink(path.join(backupDir, stale)).catch(() => {});
    await fs.unlink(path.join(backupDir, `${stale}.sha256`)).catch(() => {});
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.verifyOnly) {
    const info = await readAndValidateArticles(opts.verifyOnly);
    const checksumVerified = await verifyChecksumFile(opts.verifyOnly, info.sha256);
    console.log(JSON.stringify({ ok: true, file: opts.verifyOnly, records: info.parsed.length, sha256: info.sha256, checksumVerified }));
    return;
  }

  if (opts.restoreFrom) {
    const target = opts.target || opts.source;
    const backup = await readAndValidateArticles(opts.restoreFrom);
    await verifyChecksumFile(opts.restoreFrom, backup.sha256);
    const release = await acquireFileLock(`${target}.lock`);
    try {
      await atomicWrite(target, backup.raw, 0o660);
      const restored = await readAndValidateArticles(target);
      if (restored.sha256 !== backup.sha256) {
        throw new Error("Post-restore SHA-256 verification failed.");
      }
      console.log(
        JSON.stringify({
          ok: true,
          action: "restore",
          target,
          records: restored.parsed.length,
          sha256: restored.sha256,
          checksumVerified: true,
        }),
      );
    } finally {
      await release();
    }
    return;
  }

  // Fallback to legacy repo file if primary source doesn't exist yet
  let sourcePath = opts.source;
  try {
    await fs.access(sourcePath);
  } catch {
    const legacy = path.join(REPO_ROOT, "articles-cms", "data", "articles.json");
    await fs.access(legacy);
    sourcePath = legacy;
  }

  const source = await readAndValidateArticles(sourcePath);
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const backupName = `articles-${stamp}-${source.sha256.slice(0, 8)}.json`;
  const backupPath = path.join(opts.backupDir, backupName);

  await atomicWrite(backupPath, source.raw, 0o660);
  await atomicWrite(`${backupPath}.sha256`, `${source.sha256}  ${backupName}\n`, 0o660);
  await pruneOldBackups(opts.backupDir, opts.keep);

  if (opts.migrateTo) {
    const release = await acquireFileLock(`${opts.migrateTo}.lock`);
    try {
      let existingTarget = null;
      try {
        existingTarget = await readAndValidateArticles(opts.migrateTo);
      } catch (err) {
        if (err?.code !== "ENOENT") throw err;
      }

      if (existingTarget && !opts.force && existingTarget.parsed.length > source.parsed.length) {
        throw new Error(
          `Refusing to overwrite ${opts.migrateTo} (${existingTarget.parsed.length} records) with smaller source ${sourcePath} (${source.parsed.length} records). Pass --force to override.`,
        );
      }

      await fs.mkdir(path.dirname(opts.migrateTo), { recursive: true, mode: 0o2770 });
      await atomicWrite(opts.migrateTo, source.raw, 0o660);
      const verified = await readAndValidateArticles(opts.migrateTo);
      if (verified.sha256 !== source.sha256) {
        throw new Error("Migration SHA-256 verification failed.");
      }
      console.log(
        JSON.stringify({
          ok: true,
          action: "backup_and_migrate",
          source: sourcePath,
          backupPath,
          migratedTo: opts.migrateTo,
          records: verified.parsed.length,
          sha256: verified.sha256,
        }),
      );
    } finally {
      await release();
    }
    return;
  }

  console.log(
    JSON.stringify({
      ok: true,
      action: "backup",
      source: sourcePath,
      backupPath,
      records: source.parsed.length,
      sha256: source.sha256,
    }),
  );
}

main().catch((err) => {
  console.error(`[backup-articles] ERROR: ${err.message}`);
  process.exit(1);
});
