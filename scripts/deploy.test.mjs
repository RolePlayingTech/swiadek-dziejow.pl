import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

if (process.env.SWIADEK_IN_DEPLOY_PREFLIGHT === "1") {
  test("skip nested deploy self-test inside staging preflight", { skip: true }, () => {});
} else {
  async function createSandbox() {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), "swiadek-deploy-test-"));
    const originDir = path.join(base, "origin.git");
    const prodDir = path.join(base, "prod");
    const authorDir = path.join(base, "author");
    const cmsDir = path.join(base, "cms-data");
    const cmsBackupDir = path.join(cmsDir, "backups");
    const sysRoot = path.join(base, "sys");
    const binDir = path.join(base, "bin");

    await fs.mkdir(cmsBackupDir, { recursive: true });
    for (const sub of ["sites", "snippets", "nginx-backups", "systemd", "sbin", "shell", "logs"]) {
      await fs.mkdir(path.join(sysRoot, sub), { recursive: true });
    }
    await fs.mkdir(binDir, { recursive: true });

    // Create mock systemctl, nginx, and smoke-runner scripts
    const logFile = path.join(sysRoot, "logs", "actions.log");
    const mockSystemctl = path.join(binDir, "mock-systemctl.sh");
    await fs.writeFile(
      mockSystemctl,
      `#!/usr/bin/env bash\necho "systemctl $*" >> "${logFile}"\nexit 0\n`,
      { mode: 0o755 },
    );

    const mockNginx = path.join(binDir, "mock-nginx.sh");
    await fs.writeFile(
      mockNginx,
      `#!/usr/bin/env bash
echo "nginx $*" >> "${logFile}"
if grep -rq "INVALID_NGINX_DIRECTIVE" "${path.join(sysRoot, "sites")}" 2>/dev/null; then
  echo "nginx: [emerg] unknown directive INVALID_NGINX_DIRECTIVE" >&2
  exit 1
fi
exit 0
`,
      { mode: 0o755 },
    );

    const mockSmoke = path.join(binDir, "mock-smoke.sh");
    await fs.writeFile(
      mockSmoke,
      `#!/usr/bin/env bash
echo "smoke $*" >> "${logFile}"
if [[ "\${MOCK_SMOKE_FAIL:-0}" == "1" ]]; then
  echo "Simulated smoke failure" >&2
  exit 1
fi
exit 0
`,
      { mode: 0o755 },
    );

    // Initialize bare origin repository with minimal valid harness repo
    execFileSync("git", ["init", "--bare", "--initial-branch=main", originDir], { stdio: "ignore" });
    execFileSync("git", ["clone", originDir, authorDir], { stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@swiadek-dziejow.pl"], { cwd: authorDir });
    execFileSync("git", ["config", "user.name", "Deploy Test"], { cwd: authorDir });

    // Seed minimal repo files required by deploy.sh + check-harness.mjs
    for (const d of [
      ".harness",
      "docs/agent",
      "scripts/ops",
      "deploy/nginx/snippets",
      "deploy/systemd",
      "articles-cms/fixtures",
      "html",
    ]) {
      await fs.mkdir(path.join(authorDir, d), { recursive: true });
    }

    // Copy real scripts under test from our working repo
    for (const rel of [
      "scripts/deploy.sh",
      "scripts/rollback.sh",
      "scripts/check-harness.mjs",
      "scripts/backup-articles.mjs",
      "scripts/smoke-test.mjs",
    ]) {
      const content = await fs.readFile(path.join(REPO_ROOT, rel));
      const dst = path.join(authorDir, rel);
      await fs.writeFile(dst, content, { mode: rel.endsWith(".sh") ? 0o755 : 0o644 });
    }

    await fs.writeFile(
      path.join(authorDir, "package.json"),
      JSON.stringify(
        {
          name: "sandbox-site",
          private: true,
          type: "module",
          scripts: {
            test: 'node scripts/check-harness.mjs && node -e "if(process.env.FORCE_UNIT_FAIL)process.exit(1)"',
          },
        },
        null,
        2,
      ),
    );

    const spec = {
      version: "1.0.0",
      project: "swiadek-dziejow",
      required_docs: ["AGENTS.md"],
      required_scripts: [
        "scripts/backup-articles.mjs",
        "scripts/check-harness.mjs",
        "scripts/deploy.sh",
        "scripts/rollback.sh",
        "scripts/smoke-test.mjs",
      ],
      required_configs: [
        "deploy/nginx/swiadek-dziejow.pl.conf",
        "deploy/nginx/atlas.swiadek-dziejow.pl.conf",
        "deploy/nginx/snippets/swiadek-security-headers.conf",
        "deploy/nginx/snippets/swiadek-proxy-hide-sec.conf",
        "deploy/systemd/swiadek-dziejow-articles.service",
        "articles-cms/fixtures/articles.seed.json",
      ],
    };
    await fs.writeFile(path.join(authorDir, ".harness/spec.json"), JSON.stringify(spec, null, 2));
    await fs.writeFile(path.join(authorDir, "AGENTS.md"), "# Test Agents\n");
    await fs.writeFile(path.join(authorDir, "html/index.html"), "<!doctype html><html><body>v1</body></html>\n");
    await fs.writeFile(
      path.join(authorDir, "deploy/nginx/snippets/swiadek-security-headers.conf"),
      'add_header X-Content-Type-Options "nosniff" always;\n',
    );
    await fs.writeFile(
      path.join(authorDir, "deploy/nginx/snippets/swiadek-proxy-hide-sec.conf"),
      "proxy_hide_header X-Powered-By;\n",
    );
    const validVhost = `server {\n    listen 443 ssl http2;\n    include /etc/nginx/snippets/swiadek-security-headers.conf;\n    location / { try_files $uri =404; }\n}\n`;
    await fs.writeFile(path.join(authorDir, "deploy/nginx/swiadek-dziejow.pl.conf"), validVhost);
    await fs.writeFile(path.join(authorDir, "deploy/nginx/atlas.swiadek-dziejow.pl.conf"), validVhost);
    await fs.writeFile(
      path.join(authorDir, "deploy/systemd/swiadek-dziejow-articles.service"),
      "[Service]\nExecStart=/usr/bin/true\n",
    );
    await fs.writeFile(
      path.join(authorDir, "articles-cms/fixtures/articles.seed.json"),
      JSON.stringify([{ id: "1", slug: "seed", title: "Seed", status: "published" }], null, 2),
    );

    execFileSync("git", ["add", "-A"], { cwd: authorDir });
    execFileSync("git", ["commit", "-m", "Initial baseline v1"], { cwd: authorDir });
    execFileSync("git", ["push", "origin", "main"], { cwd: authorDir, stdio: "ignore" });

    execFileSync("git", ["clone", originDir, prodDir], { stdio: "ignore" });

    // Seed live production CMS data outside Git (with an extra live article not in Git)
    const liveArticlesPath = path.join(cmsDir, "articles.json");
    const initialLiveArticles = [
      { id: "live-1", slug: "bitwa-pod-cuszima", title: "Bitwa pod Cuszimą", status: "published" },
      { id: "live-2", slug: "pechowe-miejsca", title: "5 pechowych miejsc", status: "published" },
    ];
    await fs.writeFile(liveArticlesPath, JSON.stringify(initialLiveArticles, null, 2));

    // Seed baseline Nginx config in sysRoot
    await fs.writeFile(path.join(sysRoot, "sites", "swiadek-dziejow.pl"), validVhost);
    await fs.writeFile(path.join(sysRoot, "sites", "atlas.swiadek-dziejow.pl"), validVhost);

    const baseEnv = {
      ...process.env,
      ARTICLES_DATA_DIR: cmsDir,
      ARTICLES_BACKUP_DIR: cmsBackupDir,
      SMOKE_BASE_URL: "http://127.0.0.1:18080",
      DEPLOY_SUDO_CMD: "",
      DEPLOY_SKIP_USERADD: "1",
      DEPLOY_SYSTEMCTL_CMD: mockSystemctl,
      DEPLOY_NGINX_CMD: mockNginx,
      DEPLOY_SMOKE_CMD: mockSmoke,
      DEPLOY_NGINX_SITES_DIR: path.join(sysRoot, "sites"),
      DEPLOY_NGINX_SNIPPETS_DIR: path.join(sysRoot, "snippets"),
      DEPLOY_NGINX_BACKUP_DIR: path.join(sysRoot, "nginx-backups"),
      DEPLOY_SYSTEMD_DIR: path.join(sysRoot, "systemd"),
      DEPLOY_SBIN_DIR: path.join(sysRoot, "sbin"),
      DEPLOY_TECH_SHELL_DIR: path.join(sysRoot, "shell"),
    };

    return {
      base,
      originDir,
      prodDir,
      authorDir,
      cmsDir,
      cmsBackupDir,
      liveArticlesPath,
      sysRoot,
      logFile,
      baseEnv,
      cleanup: () => fs.rm(base, { recursive: true, force: true }),
    };
  }

  function runDeploy(prodDir, env, args = []) {
    return spawnSync("bash", [path.join(prodDir, "scripts/deploy.sh"), ...args], {
      cwd: prodDir,
      env,
      encoding: "utf8",
    });
  }

  test("deploy.sh atomically deploys valid commit, updates manifest & Nginx, and preserves live articles", async () => {
    const sb = await createSandbox();
    try {
      const prevSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: sb.prodDir, encoding: "utf8" }).trim();

      await fs.writeFile(path.join(sb.authorDir, "html/index.html"), "<!doctype html><html><body>v2</body></html>\n");
      execFileSync("git", ["add", "html/index.html"], { cwd: sb.authorDir });
      execFileSync("git", ["commit", "-m", "Release v2"], { cwd: sb.authorDir });
      execFileSync("git", ["push", "origin", "main"], { cwd: sb.authorDir, stdio: "ignore" });
      const targetSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: sb.authorDir, encoding: "utf8" }).trim();

      const res = runDeploy(sb.prodDir, { ...sb.baseEnv, DEPLOY_RESTART_SATELLITES: "1" }, ["--with-system"]);
      assert.equal(res.status, 0, `Expected exit 0, stderr: ${res.stderr}`);

      const deployedSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: sb.prodDir, encoding: "utf8" }).trim();
      assert.equal(deployedSha, targetSha);

      const manifest = JSON.parse(await fs.readFile(path.join(sb.prodDir, "html/deploy-manifest.json"), "utf8"));
      assert.equal(manifest.git_sha, targetSha);
      assert.equal(manifest.previous_sha, prevSha);

      const liveArticles = JSON.parse(await fs.readFile(sb.liveArticlesPath, "utf8"));
      assert.equal(liveArticles.length, 2);
      assert.equal(liveArticles[0].slug, "bitwa-pod-cuszima");

      const backups = (await fs.readdir(sb.cmsBackupDir)).filter((f) => f.endsWith(".json"));
      assert.ok(backups.length >= 1, "Expected verified pre-deploy CMS backup");

      // Verify bidirectional group-write permissions (2770 dirs, 0660 files) and satellite restarts
      const cmsDirMode = (await fs.stat(sb.cmsDir)).mode & 0o7777;
      const backupDirMode = (await fs.stat(sb.cmsBackupDir)).mode & 0o7777;
      const articlesMode = (await fs.stat(sb.liveArticlesPath)).mode & 0o777;
      assert.equal(cmsDirMode, 0o2770, `Expected 0o2770 on CMS dir, got ${cmsDirMode.toString(8)}`);
      assert.equal(backupDirMode, 0o2770, `Expected 0o2770 on backup dir, got ${backupDirMode.toString(8)}`);
      assert.equal(articlesMode, 0o660, `Expected 0o660 on articles.json, got ${articlesMode.toString(8)}`);

      const actionsLog = await fs.readFile(sb.logFile, "utf8");
      assert.match(actionsLog, /systemctl restart swiadek-milionerzy-1923\.service/);
    } finally {
      await sb.cleanup();
    }
  });

  test("deploy.sh rejects failing target SHA in isolated staging worktree BEFORE mutating checkout", async () => {
    const sb = await createSandbox();
    try {
      const prevSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: sb.prodDir, encoding: "utf8" }).trim();

      // Construct synthetic leaked token pattern inside a non-ASCII Polish filename (tests git ls-files -z)
      const syntheticLeak = "AQ." + "Z".repeat(36);
      await fs.writeFile(path.join(sb.authorDir, "notatka-żółć.md"), `# Bad commit\nLEAK=${syntheticLeak}\n`);
      execFileSync("git", ["add", "notatka-żółć.md"], { cwd: sb.authorDir });
      execFileSync("git", ["commit", "-m", "Accidental credential commit"], { cwd: sb.authorDir });
      execFileSync("git", ["push", "origin", "main"], { cwd: sb.authorDir, stdio: "ignore" });

      const res = runDeploy(sb.prodDir, sb.baseEnv, ["--with-system"]);
      assert.notEqual(res.status, 0, "Expected deploy to reject commit with leaked credential");
      assert.match(res.stderr + res.stdout, /Secret pattern/);

      // Prod checkout, manifest, and services must be 0% touched
      const currentSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: sb.prodDir, encoding: "utf8" }).trim();
      assert.equal(currentSha, prevSha, "Prod HEAD must remain at previous SHA");
      const actions = await fs.readFile(sb.logFile, "utf8").catch(() => "");
      assert.equal(actions, "", "Zero systemctl/nginx/smoke commands should run when staging preflight fails");
    } finally {
      await sb.cleanup();
    }
  });

  test("deploy.sh automatically rolls back code, manifest, and Nginx on smoke-test or nginx -t failure without touching live articles.json", async () => {
    const sb = await createSandbox();
    try {
      // First perform a clean initial deploy so html/deploy-manifest.json exists
      assert.equal(runDeploy(sb.prodDir, sb.baseEnv, ["--with-system"]).status, 0);
      const stableSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: sb.prodDir, encoding: "utf8" }).trim();

      // Simulate a new article published directly into live CMS data right before bad deploy
      const updatedArticles = [
        { id: "live-1", slug: "bitwa-pod-cuszima", title: "Bitwa pod Cuszimą", status: "published" },
        { id: "live-2", slug: "pechowe-miejsca", title: "5 pechowych miejsc", status: "published" },
        { id: "live-3", slug: "kazimierz-wielki", title: "Polska za Kazimierza Wielkiego", status: "published" },
      ];
      await fs.writeFile(sb.liveArticlesPath, JSON.stringify(updatedArticles, null, 2));

      // Push a commit with updated HTML and updated Nginx comment
      await fs.writeFile(
        path.join(sb.authorDir, "html/index.html"),
        "<!doctype html><html><body>broken-runtime-v3</body></html>\n",
      );
      await fs.writeFile(
        path.join(sb.authorDir, "deploy/nginx/swiadek-dziejow.pl.conf"),
        `# v3-broken-release\nserver {\n    listen 443 ssl http2;\n    include /etc/nginx/snippets/swiadek-security-headers.conf;\n    location / { try_files $uri =404; }\n}\n`,
      );
      execFileSync("git", ["add", "-A"], { cwd: sb.authorDir });
      execFileSync("git", ["commit", "-m", "Release v3 that fails smoke test"], { cwd: sb.authorDir });
      execFileSync("git", ["push", "origin", "main"], { cwd: sb.authorDir, stdio: "ignore" });

      // Run deploy with MOCK_SMOKE_FAIL=1 -> must fail AND auto-rollback!
      const res = runDeploy(sb.prodDir, { ...sb.baseEnv, MOCK_SMOKE_FAIL: "1" }, ["--with-system"]);
      assert.notEqual(res.status, 0, "Expected deploy to exit non-zero when smoke test fails");
      assert.match(res.stderr, /Automatic rollback to .* succeeded/);

      // Verify repository HEAD, HTML, deploy-manifest.json, and Nginx vhost all reverted to stableSha!
      const afterSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: sb.prodDir, encoding: "utf8" }).trim();
      assert.equal(afterSha, stableSha, "HEAD must be rolled back to stableSha");
      const htmlAfter = await fs.readFile(path.join(sb.prodDir, "html/index.html"), "utf8");
      assert.ok(!htmlAfter.includes("broken-runtime-v3"), "HTML must revert to stable version");
      const manifestAfter = JSON.parse(await fs.readFile(path.join(sb.prodDir, "html/deploy-manifest.json"), "utf8"));
      assert.equal(manifestAfter.git_sha, stableSha, "deploy-manifest.json must reflect stableSha");

      const nginxAfter = await fs.readFile(path.join(sb.sysRoot, "sites", "swiadek-dziejow.pl"), "utf8");
      assert.ok(!nginxAfter.includes("v3-broken-release"), "Nginx config must revert to backed-up stable config");

      // CRITICAL: Live CMS articles (all 3, including newly added live-3) must remain 100% intact!
      const articlesAfter = JSON.parse(await fs.readFile(sb.liveArticlesPath, "utf8"));
      assert.equal(articlesAfter.length, 3);
      assert.equal(articlesAfter[2].slug, "kazimierz-wielki");
    } finally {
      await sb.cleanup();
    }
  });

  test("deploy.sh automatically rolls back system & repo when nginx -t validation fails", async () => {
    const sb = await createSandbox();
    try {
      assert.equal(runDeploy(sb.prodDir, sb.baseEnv, ["--with-system"]).status, 0);
      const stableSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: sb.prodDir, encoding: "utf8" }).trim();

      await fs.writeFile(
        path.join(sb.authorDir, "deploy/nginx/swiadek-dziejow.pl.conf"),
        `server {\n    listen 443 ssl http2;\n    INVALID_NGINX_DIRECTIVE on;\n    include /etc/nginx/snippets/swiadek-security-headers.conf;\n    location / { try_files $uri =404; }\n}\n`,
      );
      execFileSync("git", ["add", "-A"], { cwd: sb.authorDir });
      execFileSync("git", ["commit", "-m", "Broken nginx directive"], { cwd: sb.authorDir });
      execFileSync("git", ["push", "origin", "main"], { cwd: sb.authorDir, stdio: "ignore" });

      const res = runDeploy(sb.prodDir, sb.baseEnv, ["--with-system"]);
      assert.notEqual(res.status, 0, "Expected deploy to fail when nginx -t fails");
      assert.match(res.stderr, /nginx -t validation failed/);
      assert.match(res.stderr, /Automatic rollback to .* succeeded/);

      const afterSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: sb.prodDir, encoding: "utf8" }).trim();
      assert.equal(afterSha, stableSha);
      const installedNginx = await fs.readFile(path.join(sb.sysRoot, "sites", "swiadek-dziejow.pl"), "utf8");
      assert.ok(!installedNginx.includes("INVALID_NGINX_DIRECTIVE"), "Broken Nginx config must be rolled back");
    } finally {
      await sb.cleanup();
    }
  });
}
