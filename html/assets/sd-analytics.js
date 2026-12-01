(() => {
  if (typeof window === "undefined" || window.SwiadekAnalytics) return;
  const DEF = "wa_DRu7oiXMoXiW117JsnANN4fb",
    ATLAS = "atlas.swiadek-dziejow.pl",
    MAIN = "swiadek-dziejow.pl",
    GIF = "https://app.mumro.io/api/website-analytics/collect.gif",
    GOALS = new Set("video_embed_play_intent,outbound_youtube_click,outbound_source_click,social_outbound_click,eco_cross_nav,article_read_complete,workshop_engage,hp_timeline_engage,hp_journey_complete,tech_epoch_milestone,atlas_explore_engage,milionerzy_start,milionerzy_complete,trebusz_first_shot,trebusz_complete,game_share_card".split(",")),
    sGet = (s, k) => { try { return s && s.getItem(k); } catch { return null; } },
    sSet = (s, k, v) => { try { s && s.setItem(k, v); } catch {} },
    tok = (v, n = 120) => String(v || "").trim().replace(/\s+/g, "_").replace(/[^A-Za-z0-9_.:/-]+/g, "").replace(/^[_.:/-]+|[_.:/-]+$/g, "").slice(0, n),
    uid = () => (crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + "." + Math.random().toString(36).slice(2)),
    host = () => String(window.__SWIADEK_ANALYTICS_HOST__ || location.hostname).toLowerCase() === ATLAS ? ATLAS : MAIN,
    ytId = (h) => ((String(h || "").match(/(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i)) || [])[1] || "",
    ytKind = (h) => ytId(h) || (/\/shorts/i.test(h) ? "shorts" : /\/videos/i.test(h) ? "videos" : /youtube\.com/i.test(h) ? "channel" : ""),
    skip = () => window.__SWIADEK_E2E_ANALYTICS_TEST__ === true ? false : (navigator.doNotTrack === "1" || window.globalPrivacyControl === true || !!navigator.webdriver || /bot|crawler|spider|slurp|lighthouse|facebookexternalhit|meta-externalagent|gptbot|claudebot|ahrefsbot|semrushbot/i.test(navigator.userAgent || ""));

  const prop = (h) => {
    if (window.__MUMRO_TRACKING_ID__) return tok(window.__MUMRO_TRACKING_ID__, 64);
    const d = document.documentElement.getAttribute("data-mumro-id");
    if (d) return tok(d, 64);
    const sc = document.querySelector('script[src*="website-analytics/script.js"]');
    const m = sc && (sc.getAttribute("src") || "").match(/[?&]p=([^&#]+)/);
    return m ? tok(decodeURIComponent(m[1]), 64) : (h === ATLAS ? "" : DEF);
  };

  const utms = (h) => {
    const k = "mumro_wa_utm_" + h;
    let cur = {};
    try { cur = JSON.parse(sGet(sessionStorage, k) || "{}") || {}; } catch {}
    try {
      const sp = new URLSearchParams(location.search),
        map = [["utm_source", "us", 120], ["utm_medium", "um", 120], ["utm_campaign", "uc", 160], ["utm_content", "uco", 160], ["utm_term", "ut", 160]];
      let ch = 0;
      for (const [f, t, lim] of map) {
        const v = tok(sp.get(f), lim);
        if (v && v.toLowerCase() !== "direct") { cur[t] = v; ch = 1; }
      }
      if (ch) sSet(sessionStorage, k, JSON.stringify(cur));
    } catch {}
    return cur;
  };

  const send = (et, goal, o = {}) => {
    if (skip()) return;
    const h = host(), p = prop(h), u = utms(h),
      path = "/" + tok(o.path || location.pathname || "/", 240).replace(/^\/+/, ""),
      sm = path.match(/^\/artykuly-historyczne\/([a-z0-9-]+)\/?$/i),
      slug = tok(o.slug || (sm && sm[1] !== "feed" && sm[1] !== "sitemap" ? sm[1] : ""), 220).toLowerCase().replace(/[^a-z0-9-]+/g, ""),
      vidId = tok(o.videoId, 32), loc = tok(o.placement, 80);

    if (p && !(h === ATLAS && p === DEF) && !o.skipMumro) {
      const vk = "mumro_wa_vid_" + p, sk = "mumro_wa_sid_" + p;
      let vid = sGet(localStorage, vk), sid = sGet(sessionStorage, sk);
      if (!vid) sSet(localStorage, vk, vid = uid());
      if (!sid) sSet(sessionStorage, sk, sid = uid());
      const qp = new URLSearchParams({ p, u: String(location.href).slice(0, 2000), r: String(document.referrer).slice(0, 2000), t: String(o.title || document.title).slice(0, 200), vid, sid, lang: String(navigator.language || "").slice(0, 32) });
      try { qp.set("tz", Intl.DateTimeFormat().resolvedOptions().timeZone || ""); } catch {}
      if (window.screen) { qp.set("sw", String(screen.width || "")); qp.set("sh", String(screen.height || "")); }
      if (et === "conversion" && goal) { qp.set("et", "conversion"); qp.set("goal", goal); }
      for (const k of ["us", "um", "uc", "uco"]) if (u[k]) qp.set(k, u[k]);
      const ctx = tok(o.context || ((vidId ? "vid:" + vidId + "_" : "") + (loc ? "loc:" + loc : "")), 160) || u.ut;
      if (ctx) qp.set("ut", ctx);
      qp.set("_", String(Date.now()));
      const url = GIF + "?" + qp;
      if (o.keepalive && window.fetch) fetch(url, { mode: "no-cors", keepalive: true, credentials: "omit" }).catch(() => { new Image().src = url; });
      else new Image().src = url;
    }

    if (window.fetch) {
      const b = { host: h, event_type: et, path };
      if (et === "conversion" && goal) b.goal = goal;
      if (slug) b.slug = slug;
      if (vidId) b.video_id = vidId;
      if (loc) b.placement = loc;
      if (u.us) b.utm_source = u.us;
      if (u.um) b.utm_medium = u.um;
      if (u.uc) b.utm_campaign = u.uc;
      const mu = window.__SWIADEK_METRICS_URL__ || ((location.hostname === ATLAS ? "https://" + MAIN : "") + "/api/mumro/article-metrics");
      fetch(mu, { method: "POST", mode: "cors", credentials: "omit", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).catch(() => {});
    }
  };

  const fired = new Set();
  try { JSON.parse(sGet(sessionStorage, "sd_wa_fired") || "[]").forEach((x) => fired.add(x)); } catch {}

  const trackGoal = (goal, o = {}) => {
    const g = tok(goal, 120);
    if (!GOALS.has(g)) return;
    const dk = o.dedupeKey || (o.once ? g : "");
    if (dk) {
      if (fired.has(dk)) return;
      fired.add(dk);
      sSet(sessionStorage, "sd_wa_fired", JSON.stringify([...fired].slice(-80)));
    }
    send("conversion", g, { ...o, title: ("[" + g + "] " + (o.videoId ? "yt:" + o.videoId + " | " : "") + document.title).slice(0, 200), keepalive: !!o.keepalive });
  };

  let lastPv = location.pathname + location.search;
  const trackPageview = (p, title) => {
    const k = p || (location.pathname + location.search);
    if (!p && k === lastPv) return;
    lastPv = k;
    send("pageview", "", { path: p || location.pathname, title });
  };

  document.addEventListener("click", (ev) => {
    const t = ev.target && ev.target.closest ? ev.target : null;
    if (!t) return;
    const ex = t.closest("[data-sd-goal]");
    if (ex) {
      const g = ex.getAttribute("data-sd-goal"), v = ex.getAttribute("data-sd-video") || ytKind(ex.getAttribute("href")), l = ex.getAttribute("data-sd-placement") || "cta";
      return trackGoal(g, { videoId: v, placement: l, dedupeKey: ex.hasAttribute("data-sd-once") ? g + ":" + v + ":" + l : "", keepalive: ex.tagName === "A" });
    }
    const fc = t.closest(".yt-frame,.youtube-facade-btn,#load-fb-video-btn");
    if (fc) {
      const id = fc.getAttribute("data-yt") || fc.getAttribute("data-video-id") || "embed";
      return trackGoal("video_embed_play_intent", { videoId: /^[A-Za-z0-9_-]{11}$/.test(id) ? id : "", placement: "embed_facade", dedupeKey: "embed:" + id + ":" + location.pathname });
    }
    if (t.closest("#printWorkshop")) return trackGoal("workshop_engage", { placement: "print", once: true });
    const a = t.closest("a[href]");
    if (!a) return;
    const hr = a.getAttribute("href") || "", sec = String((a.closest("[id]") || {}).id || (a.closest("header,footer,article,nav,section") || {}).tagName || "page").toLowerCase();
    const yk = ytId(hr) || (/youtube\.com\/@swiadek_dziejow/i.test(hr) ? ytKind(hr) : "");
    if (yk) return trackGoal("outbound_youtube_click", { videoId: yk, placement: sec, keepalive: true });
    const sm = hr.match(/(instagram|facebook|twitter|x|linkedin)\.com/i);
    if (sm) return trackGoal("social_outbound_click", { placement: sm[1].toLowerCase(), dedupeKey: "soc:" + sm[1].toLowerCase(), keepalive: true });
    if (/atlas\.swiadek-dziejow\.pl|^\/(historia-polski|historia-technologii|milionerzy-1923|wielki-trebusz|artykuly-historyczne|warsztat-historyczny)/i.test(hr)) {
      const dst = hr.includes("atlas.") ? "atlas" : hr.split("/")[1], src = host() === ATLAS ? "atlas" : (location.pathname.split("/")[1] || "home");
      if (dst && dst !== src) trackGoal("eco_cross_nav", { placement: src + "_to_" + dst, keepalive: hr.startsWith("http") });
      return;
    }
    if (/^https?:\/\//i.test(hr) && !hr.includes(MAIN) && a.closest(".article,main.document")) {
      try { trackGoal("outbound_source_click", { placement: new URL(hr).hostname.replace(/^www\./, ""), dedupeKey: "src:" + hr.slice(0, 120), keepalive: true }); } catch {}
    }
  }, true);

  document.addEventListener("toggle", () => {
    if (location.pathname.includes("warsztat-historyczny") && document.querySelectorAll(".workshop-step details[open]").length >= 2) trackGoal("workshop_engage", { placement: "steps", once: true });
  }, true);

  const initRead = () => {
    const el = document.querySelector(".article-body,.chapter-article-page");
    if (!el) return;
    const hp = el.classList.contains("chapter-article-page"), min = Number(window.__SWIADEK_READ_DWELL_MS__ || (hp ? 30000 : 45000)),
      goal = hp ? "hp_journey_complete" : "article_read_complete", step = Math.min(2500, Math.max(80, Math.floor(min / 3)));
    let ms = 0, deep = 0, done = 0;
    const chkScroll = () => {
      if (!deep) {
        const r = el.getBoundingClientRect();
        if ((window.innerHeight - r.top) / Math.max(r.height, 1) >= 0.8) deep = 1;
      }
      if (!done && deep && ms >= min) {
        done = 1;
        const sl = location.pathname.replace(/^\/+|\/+$/g, "").split("/").pop() || "index";
        trackGoal(goal, { slug: hp ? "" : sl, placement: sl, dedupeKey: goal + ":" + sl });
      }
    };
    const iv = setInterval(() => { if (document.visibilityState !== "hidden") { ms += step; chkScroll(); if (done) clearInterval(iv); } }, step);
    window.addEventListener("scroll", chkScroll, { passive: true });
    chkScroll();
  };

  utms(host());
  send("pageview", "", { skipMumro: !!document.querySelector('script[src*="website-analytics/script.js"]') });
  const op = history.pushState;
  if (op) history.pushState = function () { const r = op.apply(this, arguments); setTimeout(() => trackPageview(), 60); return r; };
  window.addEventListener("popstate", () => setTimeout(() => trackPageview(), 60));
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initRead, { once: true });
  else initRead();

  window.sdTrack = trackGoal;
  window.SwiadekAnalytics = { trackGoal, trackPageview, track: trackGoal };
})();
