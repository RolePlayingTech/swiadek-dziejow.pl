/* ============================================================================
   Świadek Dziejów - strona główna (logika, vanilla JS)
   ========================================================================== */
(function () {
  "use strict";

  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function ready(fn) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", fn, { once: true });
    } else {
      fn();
    }
  }

  /* ---- scroll progress bar ---- */
  function initProgress() {
    var bar = document.querySelector(".scroll-progress span");
    if (!bar) return;
    var tick = function () {
      var doc = document.documentElement;
      var max = doc.scrollHeight - doc.clientHeight;
      var pct = max > 0 ? (doc.scrollTop / max) * 100 : 0;
      bar.style.width = pct + "%";
    };
    window.addEventListener("scroll", tick, { passive: true });
    window.addEventListener("resize", tick, { passive: true });
    tick();
  }

  /* ---- header scrolled state ---- */
  function initHeader() {
    var header = document.getElementById("siteHeader");
    if (!header) return;
    var tick = function () {
      header.classList.toggle("is-scrolled", window.scrollY > 30);
    };
    window.addEventListener("scroll", tick, { passive: true });
    tick();
  }

  /* ---- mobile nav ---- */
  function initNav() {
    var toggle = document.querySelector(".nav-toggle");
    var links = document.getElementById("navLinks");
    if (!toggle || !links) return;
    function closeMenu(restoreFocus) {
      links.classList.remove("open");
      toggle.setAttribute("aria-expanded", "false");
      toggle.setAttribute("aria-label", "Otwórz menu");
      if (restoreFocus) toggle.focus();
    }
    toggle.addEventListener("click", function () {
      var open = links.classList.toggle("open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      toggle.setAttribute("aria-label", open ? "Zamknij menu" : "Otwórz menu");
    });
    links.addEventListener("click", function (event) {
      if (event.target.closest("a")) closeMenu(false);
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && links.classList.contains("open")) closeMenu(true);
    });
    document.addEventListener("click", function (event) {
      if (!event.target.closest(".site-header")) closeMenu(false);
    });
  }

  /* ---- reveal on scroll ---- */
  function initReveal() {
    var items = Array.prototype.slice.call(document.querySelectorAll(".reveal"));
    if (!items.length) return;
    if (reduceMotion || !("IntersectionObserver" in window)) {
      items.forEach(function (el) { el.classList.add("in"); });
      return;
    }
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add("in");
          observer.unobserve(entry.target);
        }
      });
    }, { rootMargin: "0px 0px -10% 0px", threshold: 0.12 });
    items.forEach(function (el) {
      el.classList.add("will-reveal");
      observer.observe(el);
    });
  }

  /* ---- marquee ---- */
  function initMarquee() {
    var track = document.getElementById("marquee");
    if (!track) return;
    var events = [
      "Ślady kontrolowanego ognia · ok. 1 mln–400 tys. p.n.e.",
      "Wynalezienie koła · ok. 3500 p.n.e.",
      "Wynalezienie pisma · ok. 3400 p.n.e.",
      "Upadek cesarstwa zachodniorzymskiego · 476",
      "Chrzest Polski · 966",
      "Bitwa pod Grunwaldem · 1410",
      "Druk Gutenberga · ok. 1450",
      "Wyprawa Kolumba (kontakty transatlantyckie) · 1492",
      "Odsiecz wiedeńska · 1683",
      "Maszyna parowa Watta · 1769",
      "Rewolucja francuska · 1789",
      "Konstytucja 3 maja · 1791",
      "Lądowanie na Księżycu · 1969",
      "Narodziny „Solidarności” · 1980",
      "Protokół TCP/IP (Internet) · 1983",
      "Upadek muru berlińskiego · 1989"
    ];
    var html = events.map(function (text) {
      return '<span class="marquee-item">' + text + "</span>";
    }).join("");
    // Duplicate for a seamless -50% loop.
    track.innerHTML = html + html;
  }

  /* ---- editorial quote word reveal ---- */
  function initEditorial() {
    var quote = document.getElementById("editorialQuote");
    if (!quote) return;
    var text = quote.textContent.trim();
    quote.textContent = "";
    text.split(/\s+/).forEach(function (word, i) {
      var span = document.createElement("span");
      span.className = "word";
      span.textContent = (i ? " " : "") + word;
      quote.appendChild(span);
    });
    if (reduceMotion || !("IntersectionObserver" in window)) { quote.classList.add("lit"); return; }
    var spans = quote.querySelectorAll(".word");
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        spans.forEach(function (span, i) {
          setTimeout(function () { span.style.opacity = "1"; }, i * 45);
        });
      });
    }, { threshold: 0.3 });
    observer.observe(quote);
  }

  /* ---- articles feed ---- */
  function formatDate(value) {
    if (!value) return "Nowy wpis";
    var date = new Date(value);
    if (isNaN(date.getTime())) return "Nowy wpis";
    return new Intl.DateTimeFormat("pl-PL", { year: "numeric", month: "long", day: "numeric" }).format(date);
  }
  function renderArticles(items) {
    var grid = document.getElementById("articlesGrid");
    if (!grid) return;
    grid.textContent = "";
    items.slice(0, 3).forEach(function (item) {
      var card = document.createElement("a");
      card.className = "article-card";
      // Build a relative URL from the slug so links work on any host
      // (local dev, staging, production) instead of the absolute URL from the feed.
      card.href = item.slug
        ? "/artykuly-historyczne/" + encodeURIComponent(item.slug)
        : item.url || "/artykuly-historyczne";

      var date = document.createElement("div");
      date.className = "a-date";
      date.textContent = formatDate(item.published_at);

      var title = document.createElement("h3");
      title.textContent = item.title || "Artykuł historyczny";

      var excerpt = document.createElement("p");
      excerpt.textContent = item.excerpt || "Przeczytaj najnowszy tekst Świadka Dziejów.";

      var go = document.createElement("span");
      go.className = "a-go";
      go.setAttribute("aria-hidden", "true");
      go.textContent = "→";

      card.append(date, title, excerpt, go);
      grid.appendChild(card);
    });
  }
  function initArticles() {
    var grid = document.getElementById("articlesGrid");
    if (!grid || !("IntersectionObserver" in window)) return;
    var observer = new IntersectionObserver(function (entries) {
      if (!entries.some(function (entry) { return entry.isIntersecting; })) return;
      observer.disconnect();
      fetch("/artykuly-historyczne/feed.json", { headers: { Accept: "application/json" } })
        .then(function (response) {
          if (!response.ok) throw new Error("Article feed unavailable");
          return response.json();
        })
        .then(function (data) {
          if (Array.isArray(data.items) && data.items.length) renderArticles(data.items);
        })
        .catch(function () {
          // Keep the server-rendered selection if the feed is unavailable.
        });
    }, { rootMargin: "600px 0px" });
    observer.observe(grid);
  }

  function initYear() {
    var el = document.getElementById("year");
    if (el) el.textContent = String(new Date().getFullYear());
  }

  ready(function () {
    document.documentElement.classList.add("js");
    initProgress();
    initHeader();
    initNav();
    initMarquee();
    initEditorial();
    initReveal();
    initArticles();
    initYear();
  });
})();
