import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parseGoalSetFromAnalyticsJs, parseGoalSetFromServer } from "./check-harness.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const HARDENED_TEST_UNIT = `[Unit]
Description=Sandbox CMS Service

[Service]
Type=simple
User=swiadek-cms
Group=swiadek-cms
UMask=0007
NoNewPrivileges=true
CapabilityBoundingSet=
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
RestrictNamespaces=true
SystemCallArchitectures=native
ProtectClock=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ExecStart=/usr/bin/true
`;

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
    for (const sub of ["sites", "snippets", "nginx-backups", "systemd", "sbin", "logs"]) {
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
      version: "1.2.0",
      project: "swiadek-dziejow",
      partystage_integration: { status: "HOLD" },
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
    await fs.writeFile(path.join(authorDir, "deploy/systemd/swiadek-dziejow-articles.service"), HARDENED_TEST_UNIT);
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

  test("deploy.sh automatically rolls back code, manifest, and Nginx on smoke-test failure without touching live articles.json", async () => {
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

  test("deploy.sh + rollback.sh preserve systemd drop-in directories (swiadek-*.service.d/) during auto-rollback", async () => {
    const sb = await createSandbox();
    try {
      // Pre-create a systemd drop-in directory that previously broke `rm -f swiadek-*` under `set -e`
      const dropInDir = path.join(sb.sysRoot, "systemd", "swiadek-dziejow-articles.service.d");
      const dropInFile = path.join(dropInDir, "override.conf");
      await fs.mkdir(dropInDir, { recursive: true });
      await fs.writeFile(dropInFile, "[Service]\nMemoryMax=384M\n");

      assert.equal(runDeploy(sb.prodDir, sb.baseEnv, ["--with-system"]).status, 0);
      const stableSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: sb.prodDir, encoding: "utf8" }).trim();

      await fs.writeFile(path.join(sb.authorDir, "html/index.html"), "<!doctype html><html><body>dropin-fail</body></html>\n");
      execFileSync("git", ["add", "html/index.html"], { cwd: sb.authorDir });
      execFileSync("git", ["commit", "-m", "Release that fails smoke with drop-in present"], { cwd: sb.authorDir });
      execFileSync("git", ["push", "origin", "main"], { cwd: sb.authorDir, stdio: "ignore" });

      const res = runDeploy(sb.prodDir, { ...sb.baseEnv, MOCK_SMOKE_FAIL: "1" }, ["--with-system"]);
      assert.notEqual(res.status, 0, "Expected deploy to fail on smoke failure");
      assert.match(res.stderr, /Automatic rollback to .* succeeded/, `Rollback failed with drop-in present: ${res.stderr}`);

      const afterSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: sb.prodDir, encoding: "utf8" }).trim();
      assert.equal(afterSha, stableSha);
      const dropInAfter = await fs.readFile(dropInFile, "utf8");
      assert.equal(dropInAfter, "[Service]\nMemoryMax=384M\n", "Systemd drop-in override.conf must survive rollback intact");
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

  test("backup-articles.mjs --verify and --restore require valid .sha256 sidecar and lock target cleanly", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "swiadek-backup-cli-"));
    try {
      const src = path.join(tmp, "articles.json");
      const backupDir = path.join(tmp, "backups");
      const restoreTarget = path.join(tmp, "restored", "articles.json");
      await fs.writeFile(src, JSON.stringify([{ id: "a1", slug: "test-slug", title: "Test" }], null, 2));

      const backupRes = spawnSync(
        process.execPath,
        [path.join(REPO_ROOT, "scripts/backup-articles.mjs"), "--source", src, "--backup-dir", backupDir],
        { encoding: "utf8" },
      );
      assert.equal(backupRes.status, 0, backupRes.stderr);
      const created = JSON.parse(backupRes.stdout);

      // Tamper / remove .sha256 sidecar -> --verify AND --restore must fail!
      const sidecar = `${created.backupPath}.sha256`;
      const savedSidecar = await fs.readFile(sidecar, "utf8");
      await fs.unlink(sidecar);

      const verifyMissing = spawnSync(
        process.execPath,
        [path.join(REPO_ROOT, "scripts/backup-articles.mjs"), "--verify", created.backupPath],
        { encoding: "utf8" },
      );
      assert.notEqual(verifyMissing.status, 0, "--verify must fail when .sha256 sidecar is missing");
      assert.match(verifyMissing.stderr, /Missing required SHA-256/);

      const restoreMissing = spawnSync(
        process.execPath,
        [path.join(REPO_ROOT, "scripts/backup-articles.mjs"), "--restore", created.backupPath, "--target", restoreTarget],
        { encoding: "utf8" },
      );
      assert.notEqual(restoreMissing.status, 0, "--restore must fail when .sha256 sidecar is missing");

      // Bad checksum -> --restore must fail!
      await fs.writeFile(sidecar, `${"0".repeat(64)}  ${path.basename(created.backupPath)}\n`);
      const restoreMismatch = spawnSync(
        process.execPath,
        [path.join(REPO_ROOT, "scripts/backup-articles.mjs"), "--restore", created.backupPath, "--target", restoreTarget],
        { encoding: "utf8" },
      );
      assert.notEqual(restoreMismatch.status, 0, "--restore must fail on SHA-256 mismatch");
      assert.match(restoreMismatch.stderr, /SHA-256 mismatch/);

      // Restore valid sidecar -> --verify and --restore succeed and leave no stale .lock
      await fs.writeFile(sidecar, savedSidecar);
      const restoreOk = spawnSync(
        process.execPath,
        [path.join(REPO_ROOT, "scripts/backup-articles.mjs"), "--restore", created.backupPath, "--target", restoreTarget],
        { encoding: "utf8" },
      );
      assert.equal(restoreOk.status, 0, restoreOk.stderr);
      const parsedRestore = JSON.parse(restoreOk.stdout);
      assert.equal(parsedRestore.checksumVerified, true);
      await assert.rejects(() => fs.access(`${restoreTarget}.lock`), { code: "ENOENT" });
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  test("check-harness.mjs enforces Nginx proxy-hide/limit_req, regex quantifiers, Group!=admin, and PartyStage HOLD guard", async () => {
    const sb = await createSandbox();
    try {
      // 1) Nginx regex quantifier `{2,4}` and `#` comments must parse cleanly while enforcing proxy-hide-sec & limit_req
      const okWithQuantifier = `server {
    listen 443 ssl http2;
    include /etc/nginx/snippets/swiadek-security-headers.conf;
    # location = /commented-out { add_header X-Fake 1; }
    location ~ ^/api/v[0-9]{1,2}/test$ {
        limit_req zone=test burst=5;
        proxy_pass http://127.0.0.1:3004;
        include /etc/nginx/snippets/swiadek-proxy-hide-sec.conf;
    }
}\n`;
      await fs.writeFile(path.join(sb.authorDir, "deploy/nginx/swiadek-dziejow.pl.conf"), okWithQuantifier);
      const passQuant = spawnSync(process.execPath, [path.join(sb.authorDir, "scripts/check-harness.mjs")], {
        cwd: sb.authorDir,
        encoding: "utf8",
      });
      assert.equal(passQuant.status, 0, `Expected pass on valid quantifier/comment nginx: ${passQuant.stderr}`);

      // 2) Regex quantifier `{1,2}` INSIDE location body must not truncate body before add_header check
      const failBodyQuantifier = `server {
    listen 443 ssl http2;
    include /etc/nginx/snippets/swiadek-security-headers.conf;
    location /test {
        if ($uri ~ ^/v[0-9]{1,2}/foo) { return 403; }
        add_header X-Test 1 always;
    }
}\n`;
      await fs.writeFile(path.join(sb.authorDir, "deploy/nginx/swiadek-dziejow.pl.conf"), failBodyQuantifier);
      const resBodyQuant = spawnSync(process.execPath, [path.join(sb.authorDir, "scripts/check-harness.mjs")], {
        cwd: sb.authorDir,
        encoding: "utf8",
      });
      assert.notEqual(resBodyQuant.status, 0, "Expected add_header after {1,2} regex quantifier in body to be detected");
      assert.match(resBodyQuant.stderr, /without including swiadek-security-headers\.conf/);

      // 3) Missing limit_req on /api/ location -> FAIL
      await fs.writeFile(
        path.join(sb.authorDir, "deploy/nginx/swiadek-dziejow.pl.conf"),
        okWithQuantifier.replace("limit_req zone=test burst=5;", ""),
      );
      const failLimitReq = spawnSync(process.execPath, [path.join(sb.authorDir, "scripts/check-harness.mjs")], {
        cwd: sb.authorDir,
        encoding: "utf8",
      });
      assert.notEqual(failLimitReq.status, 0);
      assert.match(failLimitReq.stderr, /missing limit_req/);

      // Restore valid vhost
      await fs.writeFile(path.join(sb.authorDir, "deploy/nginx/swiadek-dziejow.pl.conf"), okWithQuantifier);

      // 3) Forbidden Group=admin in systemd unit -> FAIL
      await fs.writeFile(
        path.join(sb.authorDir, "deploy/systemd/swiadek-dziejow-articles.service"),
        HARDENED_TEST_UNIT.replace("Group=swiadek-cms", "Group=admin"),
      );
      const failGroupAdmin = spawnSync(process.execPath, [path.join(sb.authorDir, "scripts/check-harness.mjs")], {
        cwd: sb.authorDir,
        encoding: "utf8",
      });
      assert.notEqual(failGroupAdmin.status, 0);
      assert.match(failGroupAdmin.stderr, /Group=admin/);

      // Restore valid unit
      await fs.writeFile(path.join(sb.authorDir, "deploy/systemd/swiadek-dziejow-articles.service"), HARDENED_TEST_UNIT);

      // 4) PartyStage HOLD violation in html/index.html -> FAIL
      await fs.writeFile(
        path.join(sb.authorDir, "html/index.html"),
        '<!doctype html><html><body><a href="https://partystage.pl/">Play</a></body></html>\n',
      );
      const failHold = spawnSync(process.execPath, [path.join(sb.authorDir, "scripts/check-harness.mjs")], {
        cwd: sb.authorDir,
        encoding: "utf8",
      });
      assert.notEqual(failHold.status, 0);
      assert.match(failHold.stderr, /PartyStage HOLD violation/);
    } finally {
      await sb.cleanup();
    }
  });

  test("check-harness.mjs parses multiline Prettier trailing-comma GOALS and enforces expanded HOLD & 404 guards", async () => {
    // Direct unit assertions on parser helpers with Prettier multiline trailing commas
    const multilineSplitJs = `(() => {
  const GOALS = new Set(
    "video_embed_play_intent,outbound_youtube_click,eco_cross_nav".split(
      ",",
    ),
  );
})();\n`;
    const multilineArrayJs = `const GOALS = new Set(
  [
    "video_embed_play_intent",
    "outbound_youtube_click",
    "eco_cross_nav",
  ],
);\n`;
    const multilineServerJs = `const ALLOWED_ANALYTICS_GOALS = new Set(
  [
    "video_embed_play_intent",
    "outbound_youtube_click",
    "eco_cross_nav",
  ],
);\n`;
    assert.deepEqual(
      parseGoalSetFromAnalyticsJs(multilineSplitJs),
      new Set(["video_embed_play_intent", "outbound_youtube_click", "eco_cross_nav"]),
    );
    assert.deepEqual(
      parseGoalSetFromAnalyticsJs(multilineArrayJs),
      new Set(["video_embed_play_intent", "outbound_youtube_click", "eco_cross_nav"]),
    );
    assert.deepEqual(
      parseGoalSetFromServer(multilineServerJs),
      new Set(["video_embed_play_intent", "outbound_youtube_click", "eco_cross_nav"]),
    );

    const sb = await createSandbox();
    try {
      await fs.mkdir(path.join(sb.authorDir, "html/assets"), { recursive: true });
      await fs.mkdir(path.join(sb.authorDir, "html/historia-polski"), { recursive: true });
      await fs.mkdir(path.join(sb.authorDir, "html/historia-technologii"), { recursive: true });

      await fs.writeFile(path.join(sb.authorDir, "articles-cms/server.js"), multilineServerJs);
      await fs.writeFile(path.join(sb.authorDir, "html/assets/sd-analytics.js"), multilineSplitJs);
      await fs.writeFile(
        path.join(sb.authorDir, "html/historia-polski/index.html"),
        "<!doctype html><html><body>ok</body></html>\n",
      );
      await fs.writeFile(
        path.join(sb.authorDir, "html/historia-technologii/index.html"),
        "<!doctype html><html><body>ok</body></html>\n",
      );
      await fs.writeFile(
        path.join(sb.authorDir, "html/historia-polski/404.html"),
        '<!doctype html><html><head><meta name="robots" content="noindex, follow" /></head><body>404</body></html>\n',
      );
      execFileSync("git", ["add", "-A"], { cwd: sb.authorDir });

      const runCheck = () =>
        spawnSync(process.execPath, [path.join(sb.authorDir, "scripts/check-harness.mjs")], {
          cwd: sb.authorDir,
          encoding: "utf8",
        });

      // Baseline with Prettier multiline trailing-comma GOALS + clean 404 must PASS
      const passBaseline = runCheck();
      assert.equal(passBaseline.status, 0, `Expected pass on multiline GOALS + clean 404: ${passBaseline.stderr}`);

      // Goal mismatch between server.js and multiline sd-analytics.js must FAIL
      await fs.writeFile(
        path.join(sb.authorDir, "html/assets/sd-analytics.js"),
        multilineSplitJs.replace(",eco_cross_nav", ""),
      );
      const failMismatch = runCheck();
      assert.notEqual(failMismatch.status, 0);
      assert.match(failMismatch.stderr, /Analytics goal mismatch/);
      await fs.writeFile(path.join(sb.authorDir, "html/assets/sd-analytics.js"), multilineSplitJs);

      // 404 guard on html/historia-polski/404.html: missing noindex -> FAIL
      await fs.writeFile(
        path.join(sb.authorDir, "html/historia-polski/404.html"),
        "<!doctype html><html><head><title>404</title></head><body>404</body></html>\n",
      );
      const failNoindex = runCheck();
      assert.notEqual(failNoindex.status, 0);
      assert.match(failNoindex.stderr, /must declare <meta name="robots" content="noindex/);

      // 404 guard on html/historia-polski/404.html: rel="canonical" -> FAIL
      await fs.writeFile(
        path.join(sb.authorDir, "html/historia-polski/404.html"),
        '<!doctype html><html><head><meta name="robots" content="noindex"><link rel="canonical" href="https://swiadek-dziejow.pl/historia-polski/404.html"></head><body>404</body></html>\n',
      );
      const failCanonical = runCheck();
      assert.notEqual(failCanonical.status, 0);
      assert.match(failCanonical.stderr, /must not contain rel="canonical"/);

      // 404 guard on html/historia-polski/404.html: analytics script -> FAIL
      await fs.writeFile(
        path.join(sb.authorDir, "html/historia-polski/404.html"),
        '<!doctype html><html><head><meta name="robots" content="noindex"><script src="/assets/sd-analytics.js"></script></head><body>404</body></html>\n',
      );
      const fail404Analytics = runCheck();
      assert.notEqual(fail404Analytics.status, 0);
      assert.match(fail404Analytics.stderr, /must not contain analytics scripts/);

      // Restore valid 404
      await fs.writeFile(
        path.join(sb.authorDir, "html/historia-polski/404.html"),
        '<!doctype html><html><head><meta name="robots" content="noindex, follow" /></head><body>404</body></html>\n',
      );

      // Expanded PartyStage HOLD guard across CMS, fixtures, historia-polski, historia-technologii
      const holdTargets = [
        {
          rel: "articles-cms/server.js",
          bad: `${multilineServerJs}// promo: https://partystage.pl/\n`,
          good: multilineServerJs,
        },
        {
          rel: "articles-cms/fixtures/articles.seed.json",
          bad: JSON.stringify([{ id: "1", slug: "seed", title: "See partystage.fun", status: "published" }]),
          good: JSON.stringify([{ id: "1", slug: "seed", title: "Seed", status: "published" }]),
        },
        {
          rel: "html/historia-polski/index.html",
          bad: '<!doctype html><html><body><a href="https://partystage.pl">x</a></body></html>\n',
          good: "<!doctype html><html><body>ok</body></html>\n",
        },
        {
          rel: "html/historia-technologii/index.html",
          bad: '<!doctype html><html><body><a href="https://partystage.fun">x</a></body></html>\n',
          good: "<!doctype html><html><body>ok</body></html>\n",
        },
      ];
      for (const target of holdTargets) {
        await fs.writeFile(path.join(sb.authorDir, target.rel), target.bad);
        const failTarget = runCheck();
        assert.notEqual(failTarget.status, 0, `Expected HOLD failure for ${target.rel}`);
        assert.match(
          failTarget.stderr,
          new RegExp(`PartyStage HOLD violation: "${target.rel.replaceAll(".", "\\.")}"`),
        );
        await fs.writeFile(path.join(sb.authorDir, target.rel), target.good);
      }
    } finally {
      await sb.cleanup();
    }
  });

  test("deploy.sh and rollback.sh fall back to run_priv -u <cms-user> when shell lacks direct CMS access", async () => {
    const sb = await createSandbox();
    const currentUser = os.userInfo().username;
    try {
      const mockSudo = path.join(sb.base, "bin", "mock-sudo.sh");
      await fs.writeFile(
        mockSudo,
        `#!/usr/bin/env bash
set -euo pipefail
echo "sudo $*" >> "${sb.logFile}"
if [[ "\${1:-}" == "-u" ]]; then
  shift 2
fi
chmod 0700 "${sb.cmsDir}" 2>/dev/null || true
set +e
"$@"
rc=$?
set -e
chmod 0000 "${sb.cmsDir}" 2>/dev/null || true
exit "$rc"
`,
        { mode: 0o755 },
      );

      const prevSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: sb.prodDir, encoding: "utf8" }).trim();
      await fs.writeFile(path.join(sb.authorDir, "html/index.html"), "<!doctype html><html><body>v-cms-priv</body></html>\n");
      execFileSync("git", ["add", "html/index.html"], { cwd: sb.authorDir });
      execFileSync("git", ["commit", "-m", "Release for CMS priv fallback test"], { cwd: sb.authorDir });
      execFileSync("git", ["push", "origin", "main"], { cwd: sb.authorDir, stdio: "ignore" });

      // Simulate post-`usermod -aG swiadek-cms` same-session state where current shell cannot traverse cmsDir
      await fs.chmod(sb.cmsDir, 0o000);

      const privEnv = {
        ...sb.baseEnv,
        DEPLOY_SUDO_CMD: mockSudo,
        DEPLOY_CMS_USER: currentUser,
      };
      const deployRes = runDeploy(sb.prodDir, privEnv, []);
      assert.equal(deployRes.status, 0, `Expected deploy to succeed via sudo -u fallback, stderr: ${deployRes.stderr}`);

      const logAfterDeploy = await fs.readFile(sb.logFile, "utf8");
      assert.match(logAfterDeploy, new RegExp(`sudo -u ${currentUser} test -f .*articles\\.json`));
      assert.match(logAfterDeploy, new RegExp(`sudo -u ${currentUser} .*backup-articles\\.mjs --source .* --backup-dir`));

      // Find the created backup file and mutate live articles.json, then test rollback.sh --restore-articles under 0000 cmsDir
      await fs.chmod(sb.cmsDir, 0o700);
      const backups = (await fs.readdir(sb.cmsBackupDir)).filter((f) => f.endsWith(".json"));
      assert.ok(backups.length >= 1, "Expected backup file created via sudo -u fallback");
      const backupFile = path.join(sb.cmsBackupDir, backups[0]);
      await fs.writeFile(
        sb.liveArticlesPath,
        JSON.stringify([{ id: "mutated", slug: "mutated", title: "Mutated", status: "published" }], null, 2),
      );
      await fs.chmod(sb.cmsDir, 0o000);

      const rbRes = spawnSync(
        "bash",
        [path.join(sb.prodDir, "scripts/rollback.sh"), prevSha, "--restore-articles", backupFile, "--skip-smoke"],
        { cwd: sb.prodDir, env: privEnv, encoding: "utf8" },
      );
      assert.equal(rbRes.status, 0, `Expected rollback --restore-articles to succeed via sudo -u, stderr: ${rbRes.stderr}`);

      const logAfterRollback = await fs.readFile(sb.logFile, "utf8");
      assert.match(logAfterRollback, new RegExp(`sudo -u ${currentUser} .*backup-articles\\.mjs --restore .* --target`));

      await fs.chmod(sb.cmsDir, 0o700);
      const restored = JSON.parse(await fs.readFile(sb.liveArticlesPath, "utf8"));
      assert.equal(restored.length, 2);
      assert.equal(restored[0].slug, "bitwa-pod-cuszima");
    } finally {
      await fs.chmod(sb.cmsDir, 0o700).catch(() => {});
      await sb.cleanup();
    }
  });

  test("swiadek-backup.sh redact_secrets strips https user:pass credentials and GitHub tokens", async () => {
    const backupScript = await fs.readFile(path.join(REPO_ROOT, "scripts/ops/swiadek-backup.sh"), "utf8");
    const fnMatch = backupScript.match(/redact_secrets\(\)\s*\{[\s\S]*?\n\}/);
    assert.ok(fnMatch, "Expected redact_secrets() helper in scripts/ops/swiadek-backup.sh");

    const fakeGhp = "ghp_" + "A".repeat(36);
    const fakePat = "github_pat_" + "B".repeat(52);
    const sample = [
      "fatal: Authentication failed for 'https://backupbot:s3cr3tPass!@github.com/RolePlayingTech/swiadek-dziejow-backups.git/'",
      `remote: token ${fakeGhp} and ${fakePat}`,
      "hint: ok URL https://github.com/RolePlayingTech/swiadek-dziejow.pl.git email ops@example.com",
    ].join(" ");

    const res = spawnSync("bash", ["-c", `${fnMatch[0]}\nprintf '%s' "$1" | redact_secrets`, "_", sample], {
      encoding: "utf8",
    });
    assert.equal(res.status, 0, res.stderr);
    assert.ok(!res.stdout.includes("s3cr3tPass"), "Password must be redacted");
    assert.ok(!res.stdout.includes("backupbot:"), "Username:password prefix must be redacted");
    assert.ok(!res.stdout.includes(fakeGhp), "ghp_ token must be redacted");
    assert.ok(!res.stdout.includes(fakePat), "github_pat_ token must be redacted");
    assert.match(res.stdout, /https:\/\/\[REDACTED\]@github\.com\/RolePlayingTech\/swiadek-dziejow-backups\.git\//);
    assert.ok(
      res.stdout.includes("https://github.com/RolePlayingTech/swiadek-dziejow.pl.git email ops@example.com"),
      "Normal URLs and later emails must remain uncorrupted",
    );
  });
}
