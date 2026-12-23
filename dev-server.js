/* ============================================================================
   Lokalny dev-server dla swiadek-dziejow.pl
   - serwuje statyczny katalog html/ (strona główna, historia-polski, assets)
   - proxuje /artykuly-historyczne*, /api/mumro*, /sitemap.xml, /llms.txt i /llms-full.txt do CMS-a (articles-cms)
   - uruchamia CMS jako proces potomny

   Uruchomienie:  node dev-server.js
   Następnie:     http://127.0.0.1:8080
   Bez zależności zewnętrznych (tylko moduły wbudowane Node.js).
   ========================================================================== */

import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = Number(process.env.DEV_PORT || 8080);
const HOST = process.env.DEV_HOST || "127.0.0.1";
const CMS_PORT = Number(process.env.CMS_PORT || 3004);
const CMS_HOST = "127.0.0.1";
const ROOT = path.join(__dirname, "html");

function loadStaticCsp() {
  try {
    const raw = fs.readFileSync(path.join(__dirname, "deploy", "nginx", "snippets", "swiadek-static-csp.conf"), "utf8");
    const match = raw.match(/add_header\s+Content-Security-Policy\s+"([^"]+)"/);
    return match ? match[1] : "";
  } catch {
    return "";
  }
}

const STATIC_CSP = loadStaticCsp();

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".xml": "application/xml; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

/* ---- spawn the articles CMS so a single command runs everything ---- */
function startCms() {
  const child = spawn(process.execPath, [path.join(__dirname, "articles-cms", "server.js")], {
    env: { ...process.env, PORT: String(CMS_PORT), HOST: CMS_HOST },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => process.stdout.write(`[cms] ${d}`));
  child.stderr.on("data", (d) => process.stderr.write(`[cms] ${d}`));
  child.on("exit", (code) => console.log(`[cms] exited with code ${code}`));
  const shutdown = () => {
    child.kill();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  return child;
}

/* ---- proxy article + api requests to the CMS ---- */
function proxyToCms(req, res) {
  const options = {
    host: CMS_HOST,
    port: CMS_PORT,
    method: req.method,
    path: req.url,
    headers: { ...req.headers, host: `${CMS_HOST}:${CMS_PORT}` },
  };
  const upstream = http.request(options, (cmsRes) => {
    res.writeHead(cmsRes.statusCode || 502, cmsRes.headers);
    cmsRes.pipe(res);
  });
  upstream.on("error", () => {
    res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("CMS niedostępny (articles-cms). Uruchom go lub poczekaj chwilę.");
  });
  req.pipe(upstream);
}

/* ---- safe static file resolution (no directory traversal) ---- */
function resolvePath(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split("?")[0].split("#")[0]);
  } catch (err) {
    if (err instanceof URIError) return { error: 400 };
    throw err;
  }
  if (decoded.includes("\0")) return { error: 400 };
  const clean = path.normalize(decoded).replace(/^(\.\.[/\\])+/, "");
  const target = path.resolve(ROOT, clean.replace(/^[/\\]+/, ""));
  if (target !== ROOT && !target.startsWith(ROOT + path.sep)) return { error: 403 };
  return { target };
}

async function serveStatic(req, res) {
  const resolved = resolvePath(req.url || "/");
  if (resolved.error === 400) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }).end("Bad Request");
    return;
  }
  if (resolved.error || !resolved.target) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" }).end("Forbidden");
    return;
  }
  let target = resolved.target;

  const reqUrl = req.url || "/";
  const qIdx = reqUrl.indexOf("?");
  const reqPathname = qIdx === -1 ? reqUrl : reqUrl.slice(0, qIdx);
  const reqSearch = qIdx === -1 ? "" : reqUrl.slice(qIdx);

  // Mirror Nginx canonical static routing for /historia-technologii (no trailing slash) and /historia-polski/404.
  if (reqPathname === "/historia-technologii") {
    target = path.join(ROOT, "historia-technologii", "index.html");
  } else if (/^\/historia-polski\/404(?:\/index\.html|\.html|\/)?$/.test(reqPathname)) {
    target = "";
  } else if (/^\/historia-technologii\/404(?:\.html|\/)?$/.test(reqPathname)) {
    target = "";
  } else if (reqPathname.startsWith("/historia-technologii/")) {
    const slugTrailMatch = reqPathname.match(/^\/historia-technologii\/([a-z0-9-]+)(?:\.html|\/|\/index\.html)$/);
    if (slugTrailMatch) {
      const candidateHtml = path.join(ROOT, "historia-technologii", `${slugTrailMatch[1]}.html`);
      if (fs.existsSync(candidateHtml)) {
        res.writeHead(301, { Location: `/historia-technologii/${slugTrailMatch[1]}${reqSearch}` }).end();
        return;
      }
    }
    const cleanMatch = reqPathname.match(/^\/historia-technologii\/([a-z0-9-]+)$/);
    if (cleanMatch) {
      const candidateHtml = path.join(ROOT, "historia-technologii", `${cleanMatch[1]}.html`);
      if (fs.existsSync(candidateHtml)) {
        target = candidateHtml;
      }
    }
  }

  let stat = null;
  if (target) {
    try {
      stat = await fsp.stat(target);
    } catch {
      /* fall through to .html / 404 below */
    }
  }

  if (stat && stat.isDirectory()) {
    if (!reqPathname.endsWith("/")) {
      res.writeHead(301, { Location: `${reqPathname}/${reqSearch}` }).end();
      return;
    }
    target = path.join(target, "index.html");
    try {
      stat = await fsp.stat(target);
    } catch {
      stat = null;
    }
  }

  // Try appending .html for extensionless routes.
  if (!stat && target && !path.extname(target)) {
    try {
      const asHtml = `${target}.html`;
      stat = await fsp.stat(asHtml);
      if (stat.isFile()) target = asHtml;
    } catch {
      stat = null;
    }
  }

  if (!stat || !stat.isFile()) {
    const techNotFound = path.join(ROOT, "historia-technologii", "404.html");
    const notFound =
      reqPathname.startsWith("/historia-technologii/") && fs.existsSync(techNotFound)
        ? techNotFound
        : path.join(ROOT, "404.html");
    const errorHeaders = {
      "Content-Type": MIME[".html"],
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "SAMEORIGIN",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
      "X-Robots-Tag": "noindex",
      "Cache-Control": "no-store",
      ...(STATIC_CSP ? { "Content-Security-Policy": STATIC_CSP } : {}),
    };
    if (fs.existsSync(notFound)) {
      res.writeHead(404, errorHeaders);
      fs.createReadStream(notFound).pipe(res);
    } else {
      res.writeHead(404, { ...errorHeaders, "Content-Type": "text/plain; charset=utf-8" }).end("404 Not Found");
    }
    return;
  }

  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    ...(ext === ".html" && STATIC_CSP ? { "Content-Security-Policy": STATIC_CSP } : {}),
  });
  fs.createReadStream(target).pipe(res);
}

const CANONICAL_REDIRECTS = new Map([
  ["/index.html", "/"],
  ["/historia-polski", "/historia-polski/"],
  ["/historia-polski/index.html", "/historia-polski/"],
  ["/historia-technologii/", "/historia-technologii"],
  ["/historia-technologii/index.html", "/historia-technologii"],
  ["/os-czasu", "/historia-polski/"],
  ["/os-czasu/", "/historia-polski/"],
  ["/o-projekcie.html", "/o-projekcie"],
  ["/o-projekcie/", "/o-projekcie"],
  ["/warsztat-historyczny.html", "/warsztat-historyczny"],
  ["/warsztat-historyczny/", "/warsztat-historyczny"],
]);

const server = http.createServer((req, res) => {
  const url = req.url || "/";
  const qIndex = url.indexOf("?");
  const pathname = qIndex === -1 ? url : url.slice(0, qIndex);
  const search = qIndex === -1 ? "" : url.slice(qIndex);

  if (CANONICAL_REDIRECTS.has(pathname)) {
    res.writeHead(301, { Location: CANONICAL_REDIRECTS.get(pathname) + search }).end();
    return;
  }

  if (
    pathname === "/sitemap.xml" ||
    pathname === "/llms.txt" ||
    pathname === "/llms-full.txt" ||
    pathname === "/artykuly-historyczne" ||
    pathname.startsWith("/artykuly-historyczne/") ||
    pathname.startsWith("/api/mumro")
  ) {
    proxyToCms(req, res);
    return;
  }
  serveStatic(req, res).catch(() => {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" }).end("Internal error");
  });
});

startCms();
server.listen(PORT, HOST, () => {
  console.log("");
  console.log("  Świadek Dziejów - dev-server");
  console.log(`  Strona:    http://${HOST}:${PORT}`);
  console.log(`  Artykuły:  http://${HOST}:${PORT}/artykuly-historyczne  (proxy -> CMS:${CMS_PORT})`);
  console.log("  Zatrzymaj: Ctrl+C");
  console.log("");
});
