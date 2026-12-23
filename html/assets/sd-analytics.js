(() => {
  if (
    typeof window === "undefined" ||
    (window.SwiadekAnalytics && !window.SwiadekAnalytics.nodeType && typeof window.SwiadekAnalytics.trackGoal === "function")
  ) {
    return;
  }

  const DEF = "wa_DRu7oiXMoXiW117JsnANN4fb",
    ATLAS = "atlas.swiadek-dziejow.pl",
    MAIN = "swiadek-dziejow.pl",
    GIF = "https://app.mumro.io/api/website-analytics/collect.gif",
    GOALS = new Set(
      "video_embed_play_intent,outbound_youtube_click,outbound_source_click,social_outbound_click,eco_cross_nav,article_read_complete,workshop_engage,hp_timeline_engage,hp_journey_complete,tech_epoch_milestone,atlas_explore_engage,milionerzy_start,milionerzy_complete,trebusz_first_shot,trebusz_complete,game_share_card".split(
        ",",
      ),
    ),
    UTM_MAP = [
      ["utm_source", "us", 120],
      ["utm_medium", "um", 120],
      ["utm_campaign", "uc", 160],
      ["utm_content", "uco", 160],
      ["utm_term", "ut", 160],
    ],
    SOCIAL_DOMAINS = [
      ["instagram.com", "instagram"],
      ["facebook.com", "facebook"],
      ["twitter.com", "twitter"],
      ["x.com", "x"],
      ["linkedin.com", "linkedin"],
    ],
    PL_MAP = {
      ą: "a", ć: "c", ę: "e", ł: "l", ń: "n", ó: "o", ś: "s", ź: "z", ż: "z",
      Ą: "A", Ć: "C", Ę: "E", Ł: "L", Ń: "N", Ó: "O", Ś: "S", Ź: "Z", Ż: "Z",
    },
    BOT_RE =
      /bot|crawler|spider|slurp|headlesschrome|lighthouse|gtmetrix|pagespeed|facebookexternalhit|meta-externalagent|gptbot|claudebot|ahrefsbot|semrushbot/i,
    strOpt = (v) => (typeof v === "string" ? v : ""),
    numOpt = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0),
    sGet = (s, k) => {
      try {
        return s && s.getItem(k);
      } catch {
        return null;
      }
    },
    sSet = (s, k, v) => {
      try {
        s && s.setItem(k, v);
      } catch {}
    },
    foldPl = (v) =>
      String(v || "")
        .replace(/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/g, (c) => PL_MAP[c] || c)
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, ""),
    tok = (v, n = 120) =>
      foldPl(v)
        .trim()
        .replace(/\s+/g, "_")
        .replace(/[^A-Za-z0-9_.:/-]+/g, "")
        .replace(/^[_.:/-]+|[_.:/-]+$/g, "")
        .slice(0, n),
    cleanPath = (p) => {
      let raw = String(p || "/");
      try {
        raw = decodeURIComponent(raw);
      } catch {}
      raw = foldPl(raw)
        .replace(/\s+/g, "-")
        .replace(/[^A-Za-z0-9_./-]+/g, "")
        .replace(/\.{2,}/g, ".")
        .replace(/\/{2,}/g, "/")
        .replace(/^\/+/, "");
      return ("/" + raw).slice(0, 240);
    },
    uid = () =>
      crypto && crypto.randomUUID
        ? crypto.randomUUID()
        : Date.now().toString(36) + "." + Math.random().toString(36).slice(2),
    host = () =>
      (strOpt(window.__SWIADEK_ANALYTICS_HOST__) || location.hostname).toLowerCase() === ATLAS ? ATLAS : MAIN,
    ytId = (h) =>
      (String(h || "").match(
        /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i,
      ) || [])[1] || "",
    ytKind = (h) =>
      ytId(h) || (/\/shorts/i.test(h) ? "shorts" : /\/videos/i.test(h) ? "videos" : /youtube\.com/i.test(h) ? "channel" : ""),
    isPrivacyOptOut = () =>
      navigator.doNotTrack === "1" ||
      window.doNotTrack === "1" ||
      navigator.msDoNotTrack === "1" ||
      navigator.globalPrivacyControl === true ||
      window.globalPrivacyControl === true,
    skip = () => {
      if (isPrivacyOptOut()) return true;
      if (window.__SWIADEK_E2E_ANALYTICS_TEST__ === true) return false;
      return !!navigator.webdriver || BOT_RE.test(navigator.userAgent || "");
    },
    hasMumroTag = () => !!document.querySelector('script[src*="website-analytics/script.js"]'),
    matchSocialHost = (hostname) => {
      const h = String(hostname || "").toLowerCase();
      for (const [domain, label] of SOCIAL_DOMAINS) {
        if (h === domain || h.endsWith("." + domain)) return label;
      }
      return "";
    },
    safeUrl = (rawHref) => {
      try {
        const parsed = new URL(rawHref || location.href, location.origin);
        const clean = new URLSearchParams();
        for (const [param, , lim] of UTM_MAP) {
          const val = tok(parsed.searchParams.get(param), lim);
          if (val) clean.set(param, val);
        }
        const qs = clean.toString();
        return (parsed.origin + parsed.pathname + (qs ? "?" + qs : "")).slice(0, 2000);
      } catch {
        return (location.origin + (location.pathname || "/")).slice(0, 2000);
      }
    },
    safeReferrer = () => {
      if (!document.referrer) return "";
      try {
        const ref = new URL(document.referrer);
        if (ref.protocol !== "https:" && ref.protocol !== "http:") return "";
        return ref.origin.slice(0, 200);
      } catch {
        return "";
      }
    },
    resolveMetricsUrl = () => {
      const custom = strOpt(window.__SWIADEK_METRICS_URL__).trim();
      if (
        custom &&
        ((custom.startsWith("/") && !custom.startsWith("//")) ||
          custom.startsWith("https://" + MAIN + "/") ||
          /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//.test(custom))
      ) {
        return custom;
      }
      return (location.hostname === ATLAS ? "https://" + MAIN : "") + "/api/mumro/article-metrics";
    };

  const prop = (h) => {
    const winId = strOpt(window.__MUMRO_TRACKING_ID__);
    if (winId) return tok(winId, 64);
    const d = document.documentElement.getAttribute("data-mumro-id");
    if (d) return tok(d, 64);
    const sc = document.querySelector('script[src*="website-analytics/script.js"]');
    const m = sc && (sc.getAttribute("src") || "").match(/[?&]p=([^&#]+)/);
    return m ? tok(decodeURIComponent(m[1]), 64) : h === ATLAS ? "" : DEF;
  };

  const sanitizeStoredUtms = (raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const clean = {};
    for (const [f, t, lim] of UTM_MAP) {
      const rawShort = Object.prototype.hasOwnProperty.call(raw, t) ? raw[t] : "";
      const rawLong = Object.prototype.hasOwnProperty.call(raw, f) ? raw[f] : "";
      const candidate = typeof rawShort === "string" && rawShort.trim() ? rawShort : rawLong;
      if (typeof candidate !== "string") continue;
      const v = tok(candidate, lim);
      if (v && v.toLowerCase() !== "direct") clean[t] = v;
    }
    return clean;
  };

  const readStoredUtms = (key) => {
    if (!key) return null;
    try {
      return sanitizeStoredUtms(JSON.parse(sGet(sessionStorage, key) || "null"));
    } catch {
      return null;
    }
  };

  const utms = (h) => {
    const k = "mumro_wa_utm_" + h;
    try {
      const sp = new URLSearchParams(location.search);
      const incoming = {};
      let hasIncoming = false;
      for (const [f, t, lim] of UTM_MAP) {
        const v = tok(sp.get(f), lim);
        if (v && v.toLowerCase() !== "direct") {
          incoming[t] = v;
          hasIncoming = true;
        }
      }
      // Reset previous campaign fields cleanly whenever a new UTM campaign lands.
      if (hasIncoming) {
        sSet(sessionStorage, k, JSON.stringify(incoming));
        return incoming;
      }
    } catch {}
    const stored = readStoredUtms(k);
    if (stored) return stored;
    const legacyKey = prop(h) ? "mumro_wa_utm_" + prop(h) : "";
    const legacy = readStoredUtms(legacyKey);
    if (legacy) return legacy;
    return {};
  };

  const send = (et, goal, o = {}) => {
    if (skip()) return;
    const h = host(),
      p = prop(h),
      u = utms(h),
      path = cleanPath(o.path || location.pathname || "/"),
      sm = path.match(/^\/artykuly-historyczne\/([a-z0-9-]+)\/?$/i),
      slug = tok(o.slug || (sm && sm[1] !== "feed" && sm[1] !== "sitemap" ? sm[1] : ""), 220)
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, ""),
      vidId = tok(o.videoId, 32),
      loc = tok(o.placement, 80),
      ctxRaw = o.context || o.ut || o.term || "";

    if (p && !(h === ATLAS && p === DEF) && !o.skipMumro) {
      const vk = "mumro_wa_vid_" + p,
        sk = "mumro_wa_sid_" + p;
      let vid = sGet(localStorage, vk),
        sid = sGet(sessionStorage, sk);
      if (!vid) sSet(localStorage, vk, (vid = uid()));
      if (!sid) sSet(sessionStorage, sk, (sid = uid()));
      const qp = new URLSearchParams({
        p,
        u: safeUrl(o.url),
        r: safeReferrer(),
        t: String(o.title || document.title).slice(0, 200),
        vid,
        sid,
        lang: String(navigator.language || "").slice(0, 32),
      });
      try {
        qp.set("tz", Intl.DateTimeFormat().resolvedOptions().timeZone || "");
      } catch {}
      if (window.screen) {
        qp.set("sw", String(screen.width || ""));
        qp.set("sh", String(screen.height || ""));
      }
      if (et === "conversion" && goal) {
        qp.set("et", "conversion");
        qp.set("goal", goal);
      }
      for (const k of ["us", "um", "uc", "uco"]) if (u[k]) qp.set(k, u[k]);
      const ctx = tok(ctxRaw || (vidId ? "vid:" + vidId + "_" : "") + (loc ? "loc:" + loc : ""), 160) || u.ut;
      if (ctx) qp.set("ut", ctx);
      qp.set("_", String(Date.now()));
      const url = GIF + "?" + qp;
      if (o.keepalive && window.fetch) {
        fetch(url, { mode: "no-cors", keepalive: true, credentials: "omit" }).catch(() => {
          new Image().src = url;
        });
      } else {
        new Image().src = url;
      }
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
      fetch(resolveMetricsUrl(), {
        method: "POST",
        mode: "cors",
        credentials: "omit",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(b),
      }).catch(() => {});
    }
  };

  const fired = new Set();
  try {
    const saved = JSON.parse(sGet(sessionStorage, "sd_wa_fired") || "[]");
    if (Array.isArray(saved)) saved.forEach((x) => typeof x === "string" && fired.add(x));
  } catch {}
  const markFired = (key) => {
    fired.add(key);
    sSet(sessionStorage, "sd_wa_fired", JSON.stringify([...fired].slice(-120)));
  };

  const trackGoal = (goal, o = {}) => {
    if (skip()) return;
    const g = tok(goal, 120);
    if (!GOALS.has(g)) return;
    const dk = o.dedupeKey ? tok(o.dedupeKey, 160) : o.once ? g : "";
    if (dk) {
      if (fired.has(dk)) return;
      markFired(dk);
    }
    const vidId = tok(o.videoId, 32),
      loc = tok(o.placement, 80),
      ctxTok = tok(o.context || o.ut || o.term, 80),
      mumroSessionKey = "m:" + g + ":" + vidId + ":" + loc + ":" + ctxTok;
    let skipMumro = !!o.skipMumro;
    if (!dk) {
      if (fired.has(mumroSessionKey)) {
        skipMumro = true;
      } else {
        markFired(mumroSessionKey);
      }
    }
    send("conversion", g, {
      ...o,
      skipMumro,
      title: ("[" + g + "] " + (vidId ? "yt:" + vidId + " | " : "") + document.title).slice(0, 200),
      keepalive: !!o.keepalive,
    });
  };

  let lastPv = location.pathname + location.search;
  const trackPageview = (p, title, o = {}) => {
    const k = p || location.pathname + location.search;
    if (!p && k === lastPv) return;
    lastPv = k;
    send("pageview", "", {
      path: p || location.pathname,
      title,
      skipMumro: o.skipMumro !== undefined ? !!o.skipMumro : hasMumroTag(),
    });
  };

  document.addEventListener(
    "click",
    (ev) => {
      const t = ev.target && ev.target.closest ? ev.target : null;
      if (!t) return;
      const ex = t.closest("[data-sd-goal]");
      if (ex) {
        const g = ex.getAttribute("data-sd-goal"),
          v = ex.getAttribute("data-sd-video") || ytKind(ex.getAttribute("href")),
          l = ex.getAttribute("data-sd-placement") || "cta";
        return trackGoal(g, {
          videoId: v,
          placement: l,
          dedupeKey: ex.hasAttribute("data-sd-once") ? g + ":" + v + ":" + l : "",
          keepalive: ex.tagName === "A",
        });
      }
      const fc = t.closest(".yt-frame,.youtube-facade-btn,#load-fb-video-btn");
      if (fc) {
        const id = fc.getAttribute("data-yt") || fc.getAttribute("data-video-id") || "embed";
        return trackGoal("video_embed_play_intent", {
          videoId: /^[A-Za-z0-9_-]{11}$/.test(id) ? id : "",
          placement: "embed_facade",
          dedupeKey: "embed:" + id + ":" + location.pathname,
        });
      }
      if (t.closest("#printWorkshop")) return trackGoal("workshop_engage", { placement: "print", once: true });
      const a = t.closest("a[href]");
      if (!a) return;
      const hr = (a.getAttribute("href") || "").trim();
      if (!hr || hr.startsWith("#") || /^(?:mailto|tel|javascript):/i.test(hr)) return;
      const sec =
        a.getAttribute("data-sd-placement") ||
        String((a.closest("[id]") || {}).id || (a.closest("header,footer,article,nav,section") || {}).tagName || "page").toLowerCase();
      const yk = ytId(hr) || (/youtube\.com\/@swiadek_dziejow/i.test(hr) ? ytKind(hr) : "");
      if (yk) return trackGoal("outbound_youtube_click", { videoId: yk, placement: sec, keepalive: true });

      let parsed;
      try {
        parsed = new URL(hr, location.origin);
      } catch {
        return;
      }
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return;
      const targetHost = parsed.hostname.toLowerCase();

      const social = matchSocialHost(targetHost);
      if (social) {
        return trackGoal("social_outbound_click", { placement: social, dedupeKey: "soc:" + social, keepalive: true });
      }

      const isEcoHost = targetHost === ATLAS || targetHost === MAIN || parsed.origin === location.origin;
      if (isEcoHost) {
        const ecoMatch = parsed.pathname.match(
          /^\/(?:(historia-polski|historia-technologii|milionerzy-1923|wielki-trebusz|artykuly-historyczne|warsztat-historyczny|o-projekcie)(?:\/|$)|$)/i,
        );
        if (targetHost === ATLAS || ecoMatch) {
          const dst = targetHost === ATLAS ? "atlas" : (ecoMatch[1] || "home").toLowerCase();
          const src = host() === ATLAS ? "atlas" : (location.pathname.split("/")[1] || "home").toLowerCase();
          if (dst && dst !== src) {
            trackGoal("eco_cross_nav", { placement: src + "_to_" + dst, keepalive: true });
          }
          return;
        }
      }

      if (targetHost !== MAIN && targetHost !== ATLAS && parsed.origin !== location.origin && a.closest(".article,main.document")) {
        trackGoal("outbound_source_click", {
          placement: targetHost.replace(/^www\./, ""),
          dedupeKey: "src:" + parsed.origin + parsed.pathname.slice(0, 100),
          keepalive: true,
        });
      }
    },
    true,
  );

  document.addEventListener(
    "toggle",
    () => {
      if (location.pathname.includes("warsztat-historyczny") && document.querySelectorAll(".workshop-step details[open]").length >= 2) {
        trackGoal("workshop_engage", { placement: "steps", once: true });
      }
    },
    true,
  );

  const initRead = () => {
    const el = document.querySelector(".article-body,.chapter-article-page");
    if (!el) return;
    const hp = el.classList.contains("chapter-article-page"),
      min = numOpt(window.__SWIADEK_READ_DWELL_MS__) || (hp ? 30000 : 45000),
      goal = hp ? "hp_journey_complete" : "article_read_complete",
      step = Math.min(2500, Math.max(80, Math.floor(min / 3)));
    let ms = 0,
      deep = 0,
      done = 0;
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
    const iv = setInterval(() => {
      if (document.visibilityState !== "hidden") {
        ms += step;
        chkScroll();
        if (done) clearInterval(iv);
      }
    }, step);
    window.addEventListener("scroll", chkScroll, { passive: true });
    chkScroll();
  };

  utms(host());
  send("pageview", "", { skipMumro: hasMumroTag() });
  const op = history.pushState;
  if (op) {
    history.pushState = function () {
      const r = op.apply(this, arguments);
      setTimeout(() => trackPageview(), 60);
      return r;
    };
  }
  window.addEventListener("popstate", () => setTimeout(() => trackPageview(), 60));
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initRead, { once: true });
  else initRead();

  window.sdTrack = trackGoal;
  window.SwiadekAnalytics = { trackGoal, trackPageview, track: trackGoal };
})();
