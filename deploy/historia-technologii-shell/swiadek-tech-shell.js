/*!
 * Świadek Dziejów — Powłoka nawigacyjna i korekta merytoryczna dla „Historia Technologii”
 * Vanilla JS · Zero zależności · Bezpieczny wobec hydratacji React 19
 */
(function () {
  "use strict";

  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (window.__SWIADEK_TECH_SHELL_INIT__) return;
  window.__SWIADEK_TECH_SHELL_INIT__ = true;

  var EPOCHS = [
    { id: "stone", num: "01", title: "Kamień i Ogień", shortTitle: "Kamień i Ogień", range: "3 300 000 – 3000 p.n.e." },
    { id: "ancient", num: "02", title: "Starożytne Cywilizacje", shortTitle: "Starożytność", range: "3000 p.n.e. – 500 n.e." },
    { id: "medieval", num: "03", title: "Średniowiecze i Renesans", shortTitle: "Średniowiecze", range: "500 – 1700" },
    { id: "industrial", num: "04", title: "Rewolucja Przemysłowa", shortTitle: "Przemysł", range: "1700 – 1850" },
    { id: "electric", num: "05", title: "Era Elektryczności", shortTitle: "Elektryczność", range: "1850 – 1920" },
    { id: "atomic", num: "06", title: "Era Atomowa i Kosmiczna", shortTitle: "Atom i Kosmos", range: "1920 – 1970" },
    { id: "computer", num: "07", title: "Rewolucja Komputerowa", shortTitle: "Komputery", range: "1970 – 1995" },
    { id: "internet", num: "08", title: "Era Internetu", shortTitle: "Internet", range: "1995 – 2010" },
    { id: "mobile", num: "09", title: "Era Mobilna i Chmury", shortTitle: "Mobile i Chmura", range: "2010 – 2020" },
    { id: "ai", num: "10", title: "Era AI i Przyszłość", shortTitle: "Era AI", range: "2020 – 2026" }
  ];

  var ECOSYSTEM_LINKS = [
    { href: "/historia-polski/", label: "Historia Polski" },
    { href: "https://atlas.swiadek-dziejow.pl/", label: "Atlas Historyczny", shortLabel: "Atlas" },
    { href: "/milionerzy-1923", label: "Milionerzy 1923" },
    { href: "/wielki-trebusz", label: "Wielki Trebusz" },
    { href: "/warsztat-historyczny", label: "Warsztat Historyczny", shortLabel: "Warsztat" },
    { href: "/artykuly-historyczne", label: "Artykuły Historyczne", shortLabel: "Artykuły" },
    { href: "https://www.youtube.com/@swiadek_dziejow", label: "YouTube @swiadek_dziejow", shortLabel: "YouTube ↗", external: true, highlight: true }
  ];

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function createNoteElement(noteId, badgeText, bodyText, sourcesText, extraClass) {
    var aside = document.createElement("aside");
    aside.className = "sd-editorial-note" + (extraClass ? " " + extraClass : "");
    aside.setAttribute("data-sd-note", noteId);
    aside.setAttribute("aria-label", badgeText);

    var header = document.createElement("div");
    header.className = "sd-editorial-note__header";
    header.textContent = badgeText;

    var body = document.createElement("p");
    body.className = "sd-editorial-note__body";
    body.textContent = bodyText;

    aside.appendChild(header);
    aside.appendChild(body);

    if (sourcesText) {
      var sources = document.createElement("div");
      sources.className = "sd-editorial-note__sources";
      sources.textContent = sourcesText;
      aside.appendChild(sources);
    }

    return aside;
  }

  function findEventRow(epochEl, titleSubstring) {
    if (!epochEl) return null;
    var rows = epochEl.querySelectorAll(".event-row");
    for (var i = 0; i < rows.length; i++) {
      var titleEl = rows[i].querySelector(".event-title");
      if (titleEl && titleEl.textContent && titleEl.textContent.indexOf(titleSubstring) !== -1) {
        return rows[i];
      }
    }
    return null;
  }

  function applyHistoricalCorrections() {
    var didMutateHeight = false;

    // 1. Epoka 1 (Kamień i Ogień): Sztuka jaskiniowa (40 000 p.n.e. / Lascaux i Altamira) + Katastrofa Toba (70 000 p.n.e.)
    var stoneEpoch = document.getElementById("epoch-stone");
    if (stoneEpoch) {
      // 1a. Sztuka jaskiniowa — karta wydarzenia
      var caveRow = findEventRow(stoneEpoch, "Sztuka jaskiniowa");
      if (caveRow) {
        var caveDesc = caveRow.querySelector(".event-desc");
        var caveContent = caveRow.querySelector(".event-content");
        var expectedCaveDesc =
          "Najstarsze znane malowidła figuratywne i szablonowe sprzed ~45 000–40 000 p.n.e. pochodzą z wyspy Sulawesi (Leang Tedongnge) i jaskini El Castillo, a w Europie m.in. z Chauvet (~32 000 p.n.e.). Słynne polichromie z Lascaux datuje się na ~17 000–15 000 p.n.e. (kultura magdaleńska), a plafon z Altamiry na ~14 000 p.n.e.";
        if (caveDesc && caveDesc.textContent !== expectedCaveDesc) {
          caveDesc.textContent = expectedCaveDesc;
        }
        if (caveContent && !caveContent.querySelector('[data-sd-note="cave-art"]')) {
          caveContent.appendChild(
            createNoteElement(
              "cave-art",
              "Przypis redakcji Świadka Dziejów",
              "Łączenie daty ~40 000 p.n.e. bezpośrednio z Lascaux i Altamirą to częsty skrót popularnonaukowy: między najstarszą sztuką naskalną Sulawesi (~45 500 lat temu) oraz El Castillo (>40 800 lat temu) a magdaleńskimi malowidłami Lascaux (~17 000–15 000 p.n.e.) i Altamiry (~14 000 p.n.e.) upłynęło ponad dwadzieścia pięć tysiącleci rozwoju technik barwnikowych.",
              "Źródła: M. Aubert et al., Science Advances (2021); A. W. G. Pike et al., Science (2012); A. Quiles et al., PNAS (2016 — datowanie Chauvet)."
            )
          );
          didMutateHeight = true;
        }
      }

      // 1b. Sztuka jaskiniowa — korekta akapitu narracyjnego w treści epoki
      var stoneParagraphs = stoneEpoch.querySelectorAll(".epoch__col-text");
      for (var sp = 0; sp < stoneParagraphs.length; sp++) {
        var spText = stoneParagraphs[sp].textContent || "";
        if (spText.indexOf("malowidła jaskiniowe w Lascaux, Altamirze i Chauvet") !== -1) {
          stoneParagraphs[sp].textContent =
            "Między ~45 000 a 40 000 p.n.e. rozwinęła się wczesna sztuka naskalna (Sulawesi, El Castillo), kontynuowana w Europie w jaskini Chauvet (~32 000 p.n.e.), a u schyłku epoki lodowcowej w magdaleńskich polichromiach Lascaux (~17 000–15 000 p.n.e.) i Altamiry (~14 000 p.n.e.). Pojawiły się flety z kości ptaków, figurki z kości mamuta i naszyjniki z muszli — technologia służyła już także budowaniu kultury.";
        }
      }

      // 2. Katastrofa Toba (70 000 p.n.e.) — oznaczenie jako spornej hipotezy naukowej
      var tobaRow = findEventRow(stoneEpoch, "Katastrofa Toba");
      if (tobaRow) {
        var tobaDesc = tobaRow.querySelector(".event-desc");
        var tobaContent = tobaRow.querySelector(".event-content");
        var expectedTobaDesc =
          "Erupcja superwulkanu Toba (~74 000 lat temu / ok. 70 000 p.n.e.). Teza o spadku populacji ludzi do ~10 000 osobników stanowi sporną hipotezę naukową (hipoteza wąskiego gardła genetycznego), kwestionowaną przez współczesne badania archeologiczne wykazujące ciągłość osadniczą.";
        if (tobaDesc && tobaDesc.textContent !== expectedTobaDesc) {
          tobaDesc.textContent = expectedTobaDesc;
        }
        if (tobaContent && !tobaContent.querySelector('[data-sd-note="toba"]')) {
          tobaContent.appendChild(
            createNoteElement(
              "toba",
              "Przypis redakcji Świadka Dziejów · Sporna hipoteza naukowa",
              "Hipoteza wąskiego gardła genetycznego sformułowana przez S. H. Ambrose’a w 1998 r. (redukcja Homo sapiens do kilku–kilkunastu tysięcy osobników po zimie wulkanicznej Toba) jest dziś silnie kwestionowana. Zespoły kamienne sprzed i znad warstwy tufu Toba na stanowiskach w Indiach (Dhaba, Jwalapuram) oraz w Afryce Południowej (Pinnacle Point) dowodzą ciągłości osadniczej i adaptacji regionalnych populacji.",
              "Źródła: S. H. Ambrose, Journal of Human Evolution (1998); M. Petraglia et al., Science (2007); C. Clarkson et al., Nature Communications (2020)."
            )
          );
          didMutateHeight = true;
        }
      }
    }

    // 3a. Epoka 2 (Starożytne Cywilizacje): 48 p.n.e. — Spalenie Biblioteki Aleksandryjskiej
    var ancientEpoch = document.getElementById("epoch-ancient");
    if (ancientEpoch) {
      var alexRow = findEventRow(ancientEpoch, "Biblioteki Aleksandryjskiej");
      if (alexRow) {
        var alexDesc = alexRow.querySelector(".event-desc");
        var alexContent = alexRow.querySelector(".event-content");
        var expectedAlexDesc =
          "Wbrew popularnemu mitowi Biblioteka Aleksandryjska nie uległa jednorazowemu unicestwieniu w 48 r. p.n.e. Pożar wzniecony podczas wojny aleksandryjskiej Juliusza Cezara objął głównie składy portowe i część zwojów, natomiast upadek Muzeum i Biblioteki był procesem wielowiekowym trwającym aż po III–IV w. n.e.";
        if (alexDesc && alexDesc.textContent !== expectedAlexDesc) {
          alexDesc.textContent = expectedAlexDesc;
        }
        if (alexContent && !alexContent.querySelector('[data-sd-note="alexandria"]')) {
          alexContent.appendChild(
            createNoteElement(
              "alexandria",
              "Przypis redakcji Świadka Dziejów",
              "Przekazy Plutarcha, Seneki i Kasjusza Diona potwierdzają pożar magazynów portowych w 48 r. p.n.e., lecz aleksandryjskie Muzeum wraz z księgozbiorem działało nadal w okresie rzymskim (korzystał z niego m.in. Strabon). Rzeczywisty zanik zbiorów wynikał z ograniczenia mecenatu, zniszczeń dzielnicy Bruchejon w III w. n.e. (za Aureliana) oraz przemian ustrojowo-religijnych końca IV w. n.e.",
              "Źródła: R. S. Bagnall, Alexandria: Library of Dreams, Proc. Amer. Phil. Soc. 146/4 (2002); L. Canfora, Zaginiona biblioteka (1986)."
            )
          );
          didMutateHeight = true;
        }
      }
    }

    // 3b. Epoka 3 (Średniowiecze i Renesans): zniuansowanie podtytułu „Od ciemności ku oświeceniu” i stereotypu „wieków ciemnych”
    var medievalEpoch = document.getElementById("epoch-medieval");
    if (medievalEpoch) {
      var medSubtitle = medievalEpoch.querySelector(".epoch__subtitle");
      var expectedMedSubtitle = "Ciągłość innowacji — od młynów i uniwersytetów ku erze druku";
      if (medSubtitle && medSubtitle.textContent !== expectedMedSubtitle) {
        medSubtitle.textContent = expectedMedSubtitle;
      }

      var medParagraphs = medievalEpoch.querySelectorAll(".epoch__col-text");
      for (var mp = 0; mp < medParagraphs.length; mp++) {
        var mpText = medParagraphs[mp].textContent || "";
        if (mpText.indexOf("Monastyry stały się ośrodkami wiedzy") !== -1) {
          medParagraphs[mp].textContent =
            "Stereotyp „wieków ciemnych” nie wytrzymuje konfrontacji z historią techniki: średniowiecze przyniosło upowszechnienie młynów wodnych i wietrznych, zegar mechaniczny z wychwytem, okulary, uniwersytety oraz druk ruchomą czcionką. Klasztorne skryptoria, cechy rzemieślnicze i place budowy katedr tworzyły żywą sieć innowacji inżynieryjnych.";
        } else if (mpText.indexOf("gdy Europa ją zapomniała") !== -1) {
          medParagraphs[mp].textContent =
            "Kluczową rolę odegrał Złoty Wiek Islamu (VIII–XIV w.) — uczeni świata arabsko-muzułmańskiego zachowali, krytycznie rozwinęli i przekazali łacińskiej Europie (przez ośrodki tłumaczeniowe w Toledo i na Sycylii) dorobek grecki i indyjski: Al-Chwarizmi stworzył algebrę, Ibn al-Hajsam optykę eksperymentalną, a Dżabir ibn Hajjan warsztat chemiczny.";
        }
      }

      var medBody = medievalEpoch.querySelector(".epoch__body");
      var medLeadWrap = medBody ? medBody.firstElementChild : null;
      if (medBody && medLeadWrap && !medBody.querySelector('[data-sd-note="medieval-continuity"]')) {
        var medNote = createNoteElement(
          "medieval-continuity",
          "Przypis redakcji Świadka Dziejów · Przeciw mitowi „wieków ciemnych”",
          "Dawne ujęcie epoki jako drogi „od ciemności ku oświeceniu” wywodzi się z renesansowej i oświeceniowej polemiki, a nie z badań nad dziejami techniki. Średniowieczna Europa dokonała przełomu energetycznego i instytucjonalnego: upowszechniła młyny wodne i wietrzne, stworzyła zegar mechaniczny (~1280), okulary (~1286), uniwersytety oraz prasę drukarską Gutenberga (~1440).",
          "Źródła: J. Gimpel, Rewolucja przemysłowa w średniowieczu (1975); L. White Jr., Medieval Technology and Social Change (1962).",
          "sd-editorial-note--epoch"
        );
        medLeadWrap.insertAdjacentElement("afterend", medNote);
        didMutateHeight = true;
      }
    }

    // 4. Epoka 9 (Era Mobilna i Chmury): 2015 — Lądowanie rakiety Falcon 9 (LZ-1 na lądzie XII 2015 vs ASDS na oceanie IV 2016)
    var mobileEpoch = document.getElementById("epoch-mobile");
    if (mobileEpoch) {
      var falconRow = findEventRow(mobileEpoch, "Falcon 9");
      if (falconRow) {
        var falconYear = falconRow.querySelector(".event-year");
        var falconDesc = falconRow.querySelector(".event-desc");
        var falconContent = falconRow.querySelector(".event-content");
        if (falconYear && falconYear.textContent !== "2015 / 2016") {
          falconYear.textContent = "2015 / 2016";
        }
        var expectedFalconDesc =
          "21 grudnia 2015 r. (misja Orbcomm-2) pierwszy stopień orbitalnej rakiety Falcon 9 po raz pierwszy wylądował pionowo na lądzie (Landing Zone 1, Przylądek Canaveral). Pierwsze udane lądowanie na oceanicznej barce autonomicznej ASDS („Of Course I Still Love You”) nastąpiło 8 kwietnia 2016 r. w misji CRS-8.";
        if (falconDesc && falconDesc.textContent !== expectedFalconDesc) {
          falconDesc.textContent = expectedFalconDesc;
        }
        if (falconContent && !falconContent.querySelector('[data-sd-note="falcon9"]')) {
          falconContent.appendChild(
            createNoteElement(
              "falcon9",
              "Przypis redakcji Świadka Dziejów",
              "W popularnych zestawieniach często myli się dwa odrębne kamienie milowe SpaceX: historyczne pierwsze lądowanie rakiety orbitalnej z 21 grudnia 2015 r. odbyło się na lądowisku lądowym LZ-1 (Cape Canaveral), natomiast próby morskie w 2015 r. kończyły się niepowodzeniem — pierwsze udane posadzenie stopnia na autonomicznej barce oceanicznej ASDS osiągnięto 8 kwietnia 2016 r. podczas zaopatrzeniowej misji CRS-8.",
              "Źródła: SpaceX Orbcomm-OG2 Mission 2 Press Kit (21 XII 2015); NASA / SpaceX CRS-8 Mission Overview (8 IV 2016)."
            )
          );
          didMutateHeight = true;
        }
      }

      var mobParagraphs = mobileEpoch.querySelectorAll(".epoch__col-text");
      for (var mbp = 0; mbp < mobParagraphs.length; mbp++) {
        var mbpText = mobParagraphs[mbp].textContent || "";
        if (mbpText.indexOf("Falcon 9 i lądujące rakiety, 2015") !== -1) {
          mobParagraphs[mbp].textContent = mbpText.replace(
            "Falcon 9 i lądujące rakiety, 2015",
            "Falcon 9 — pionowe lądowanie na lądzie LZ-1 w XII 2015 r. oraz na barce oceanicznej ASDS w IV 2016 r."
          );
        }
      }
    }

    // Spolszczenie .hero-scroll-hint („scroll” -> „Przewiń ↓”)
    var scrollHint = document.querySelector(".hero-scroll-hint");
    if (scrollHint && scrollHint.getAttribute("data-sd-translated") !== "1") {
      scrollHint.textContent = "Przewiń ↓";
      scrollHint.setAttribute("data-sd-translated", "1");
    }

    // Dopisanie marki „| Świadek Dziejów” do document.title
    if (document.title && document.title.indexOf("Świadek Dziejów") === -1) {
      document.title = document.title + " | Świadek Dziejów";
    }

    return didMutateHeight;
  }

  function mountTopbar() {
    if (document.getElementById("sd-tech-shell-root")) return;

    var root = document.createElement("div");
    root.id = "sd-tech-shell-root";
    root.setAttribute("data-sd-shell", "1");

    var header = document.createElement("header");
    header.className = "sd-tech-topbar";
    header.setAttribute("role", "banner");
    header.setAttribute("aria-label", "Pasek ekosystemu Świadek Dziejów");

    var inner = document.createElement("div");
    inner.className = "sd-tech-topbar__inner";

    // 1. Link powrotny ← Świadek Dziejów
    var backLink = document.createElement("a");
    backLink.className = "sd-brand-back";
    backLink.href = "https://swiadek-dziejow.pl/";
    backLink.setAttribute("aria-label", "Powrót do strony głównej Świadek Dziejów");

    var arrowSpan = document.createElement("span");
    arrowSpan.className = "sd-brand-back__arrow";
    arrowSpan.setAttribute("aria-hidden", "true");
    arrowSpan.textContent = "←";

    var brandText = document.createElement("span");
    brandText.textContent = "Świadek Dziejów";

    backLink.appendChild(arrowSpan);
    backLink.appendChild(brandText);

    // 2. Nawigacja desktopowa ekosystemu
    var desktopNav = document.createElement("nav");
    desktopNav.className = "sd-nav-desktop";
    desktopNav.setAttribute("aria-label", "Ekosystem Świadek Dziejów");

    for (var i = 0; i < ECOSYSTEM_LINKS.length; i++) {
      var item = ECOSYSTEM_LINKS[i];
      var a = document.createElement("a");
      a.className = "sd-nav-desktop__link" + (item.highlight ? " sd-nav-desktop__link--yt" : "");
      a.href = item.href;
      a.textContent = item.shortLabel || item.label;
      if (item.external) {
        a.target = "_blank";
        a.rel = "noopener noreferrer";
      }
      desktopNav.appendChild(a);
    }

    // 3. Kontrolki mobilne (selektor 10 epok + przycisk menu)
    var mobileControls = document.createElement("div");
    mobileControls.className = "sd-mobile-controls";

    var epochTrigger = document.createElement("button");
    epochTrigger.type = "button";
    epochTrigger.className = "sd-epoch-trigger";
    epochTrigger.setAttribute("aria-expanded", "false");
    epochTrigger.setAttribute("aria-controls", "sd-epoch-panel");
    epochTrigger.setAttribute("aria-label", "Przełącz epokę (10 epok)");

    var epochTriggerText = document.createElement("span");
    epochTriggerText.className = "sd-epoch-trigger__text";
    epochTriggerText.textContent = "Epoki · 10";

    var epochCaret = document.createElement("span");
    epochCaret.className = "sd-epoch-trigger__caret";
    epochCaret.setAttribute("aria-hidden", "true");
    epochCaret.textContent = "▾";

    epochTrigger.appendChild(epochTriggerText);
    epochTrigger.appendChild(epochCaret);

    var menuToggle = document.createElement("button");
    menuToggle.type = "button";
    menuToggle.className = "sd-menu-toggle";
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggle.setAttribute("aria-controls", "sd-mobile-menu");
    menuToggle.setAttribute("aria-label", "Otwórz menu nawigacji Świadek Dziejów");
    menuToggle.textContent = "Menu ☰";

    mobileControls.appendChild(epochTrigger);
    mobileControls.appendChild(menuToggle);

    inner.appendChild(backLink);
    inner.appendChild(desktopNav);
    inner.appendChild(mobileControls);
    header.appendChild(inner);

    // 4. Panel rozwijany wyboru 10 epok (mobile)
    var epochPanel = document.createElement("div");
    epochPanel.id = "sd-epoch-panel";
    epochPanel.className = "sd-dropdown-panel";
    epochPanel.setAttribute("role", "region");
    epochPanel.setAttribute("aria-label", "Wybór epoki historycznej");
    epochPanel.setAttribute("data-lenis-prevent", "");
    epochPanel.hidden = true;

    var epochHeading = document.createElement("div");
    epochHeading.className = "sd-dropdown-panel__heading";
    epochHeading.textContent = "Skocz do epoki (01–10)";
    epochPanel.appendChild(epochHeading);

    var epochList = document.createElement("div");
    epochList.className = "sd-epoch-list";

    var epochButtons = [];

    function setPanelsState(openEpoch, openMenu) {
      epochPanel.hidden = !openEpoch;
      epochTrigger.setAttribute("aria-expanded", openEpoch ? "true" : "false");

      mobileMenu.hidden = !openMenu;
      menuToggle.setAttribute("aria-expanded", openMenu ? "true" : "false");
      menuToggle.textContent = openMenu ? "Zamknij ✕" : "Menu ☰";
      menuToggle.setAttribute(
        "aria-label",
        openMenu ? "Zamknij menu nawigacji Świadek Dziejów" : "Otwórz menu nawigacji Świadek Dziejów"
      );
    }

    function jumpToEpoch(index) {
      var ep = EPOCHS[index];
      if (!ep) return;
      setPanelsState(false, false);
      updateActiveEpochUI(index);

      var targetEl = document.querySelector('[data-epoch="' + ep.id + '"]');
      var sideNavItems = document.querySelectorAll(".side-nav__item");

      if (prefersReducedMotion()) {
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: "auto", block: "start" });
        }
        return;
      }

      if (sideNavItems && sideNavItems[index]) {
        sideNavItems[index].click();
      } else if (targetEl) {
        targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }

    for (var eIdx = 0; eIdx < EPOCHS.length; eIdx++) {
      (function (idx) {
        var ep = EPOCHS[idx];
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "sd-epoch-option";
        btn.setAttribute("data-epoch-target", ep.id);

        var numSpan = document.createElement("span");
        numSpan.className = "sd-epoch-option__num";
        numSpan.textContent = ep.num;

        var metaSpan = document.createElement("span");
        metaSpan.className = "sd-epoch-option__meta";

        var titleSpan = document.createElement("span");
        titleSpan.className = "sd-epoch-option__title";
        titleSpan.textContent = ep.title;

        var rangeSpan = document.createElement("span");
        rangeSpan.className = "sd-epoch-option__range";
        rangeSpan.textContent = ep.range;

        metaSpan.appendChild(titleSpan);
        metaSpan.appendChild(rangeSpan);
        btn.appendChild(numSpan);
        btn.appendChild(metaSpan);

        btn.addEventListener("click", function () {
          jumpToEpoch(idx);
        });

        epochButtons.push(btn);
        epochList.appendChild(btn);
      })(eIdx);
    }

    epochPanel.appendChild(epochList);

    // 5. Panel menu mobilnego ekosystemu
    var mobileMenu = document.createElement("nav");
    mobileMenu.id = "sd-mobile-menu";
    mobileMenu.className = "sd-dropdown-panel";
    mobileMenu.setAttribute("aria-label", "Menu mobilne ekosystemu Świadek Dziejów");
    mobileMenu.setAttribute("data-lenis-prevent", "");
    mobileMenu.hidden = true;

    var menuHeading = document.createElement("div");
    menuHeading.className = "sd-dropdown-panel__heading";
    menuHeading.textContent = "Ekosystem Świadek Dziejów";
    mobileMenu.appendChild(menuHeading);

    var menuList = document.createElement("ul");
    menuList.className = "sd-mobile-menu__list";

    var allMenuItems = [{ href: "https://swiadek-dziejow.pl/", label: "← Strona główna Świadek Dziejów" }].concat(
      ECOSYSTEM_LINKS
    );

    for (var mIdx = 0; mIdx < allMenuItems.length; mIdx++) {
      var mItem = allMenuItems[mIdx];
      var li = document.createElement("li");
      var mLink = document.createElement("a");
      mLink.className = "sd-mobile-menu__link" + (mItem.highlight ? " sd-mobile-menu__link--yt" : "");
      mLink.href = mItem.href;

      var mLabel = document.createElement("span");
      mLabel.textContent = mItem.label;

      var mArrow = document.createElement("span");
      mArrow.className = "sd-mobile-menu__arrow";
      mArrow.setAttribute("aria-hidden", "true");
      mArrow.textContent = mItem.external ? "↗" : "→";

      mLink.appendChild(mLabel);
      mLink.appendChild(mArrow);

      if (mItem.external) {
        mLink.target = "_blank";
        mLink.rel = "noopener noreferrer";
      }

      mLink.addEventListener("click", function () {
        setPanelsState(false, false);
      });

      li.appendChild(mLink);
      menuList.appendChild(li);
    }

    mobileMenu.appendChild(menuList);

    root.appendChild(header);
    root.appendChild(epochPanel);
    root.appendChild(mobileMenu);
    document.body.appendChild(root);

    // Obsługa interakcji i dostępności klawiaturowej (Escape / klik poza panelem / strzałki)
    epochTrigger.addEventListener("click", function () {
      var nextOpen = epochPanel.hidden;
      setPanelsState(nextOpen, false);
      if (nextOpen) {
        var activeBtn = epochPanel.querySelector(".sd-epoch-option.is-active") || epochButtons[0];
        if (activeBtn) activeBtn.focus();
      }
    });

    menuToggle.addEventListener("click", function () {
      var nextOpen = mobileMenu.hidden;
      setPanelsState(false, nextOpen);
      if (nextOpen) {
        var firstLink = mobileMenu.querySelector("a");
        if (firstLink) firstLink.focus();
      }
    });

    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") {
        if (!epochPanel.hidden) {
          ev.preventDefault();
          setPanelsState(false, false);
          epochTrigger.focus();
        } else if (!mobileMenu.hidden) {
          ev.preventDefault();
          setPanelsState(false, false);
          menuToggle.focus();
        }
      }
    });

    document.addEventListener("click", function (ev) {
      if (epochPanel.hidden && mobileMenu.hidden) return;
      if (!root.contains(ev.target)) {
        setPanelsState(false, false);
      }
    });

    var currentActiveIdx = -1;

    function updateActiveEpochUI(activeIdx) {
      currentActiveIdx = activeIdx;
      if (activeIdx >= 0 && activeIdx < EPOCHS.length) {
        var activeEp = EPOCHS[activeIdx];
        epochTriggerText.textContent = activeEp.num + " · " + activeEp.shortTitle;
      } else {
        epochTriggerText.textContent = "Epoki · 01–10";
      }

      for (var k = 0; k < epochButtons.length; k++) {
        var isCurr = k === activeIdx;
        epochButtons[k].classList.toggle("is-active", isCurr);
        if (isCurr) {
          epochButtons[k].setAttribute("aria-current", "true");
        } else {
          epochButtons[k].removeAttribute("aria-current");
        }
      }
    }

    function syncActiveEpochFromScroll() {
      var epochEls = document.querySelectorAll("[data-epoch]");
      var threshold = window.innerHeight * 0.55;
      var found = -1;
      for (var j = 0; j < epochEls.length; j++) {
        if (epochEls[j].getBoundingClientRect().top <= threshold) {
          found = j;
        }
      }
      if (found !== currentActiveIdx) {
        updateActiveEpochUI(found);
      }
    }

    var scrollTicking = false;
    window.addEventListener(
      "scroll",
      function () {
        if (scrollTicking) return;
        scrollTicking = true;
        window.requestAnimationFrame(function () {
          scrollTicking = false;
          syncActiveEpochFromScroll();
        });
      },
      { passive: true }
    );

    window.addEventListener(
      "resize",
      function () {
        if (window.innerWidth > 768 && !epochPanel.hidden) {
          setPanelsState(false, false);
        }
        if (window.innerWidth > 1180 && !mobileMenu.hidden) {
          setPanelsState(false, false);
        }
        syncActiveEpochFromScroll();
      },
      { passive: true }
    );

    syncActiveEpochFromScroll();
  }

  function startShellAfterHydration() {
    mountTopbar();
    var mutated = applyHistoricalCorrections();

    if (mutated) {
      window.requestAnimationFrame(function () {
        window.dispatchEvent(new Event("resize"));
      });
    }

    // Defensywny obserwator: utrzymuje korekty w razie ponownego renderu poddrzewa epoki przez Reacta
    var mainEl = document.querySelector("main");
    if (mainEl && typeof MutationObserver !== "undefined") {
      var scheduled = false;
      var observer = new MutationObserver(function () {
        if (scheduled) return;
        scheduled = true;
        window.requestAnimationFrame(function () {
          scheduled = false;
          applyHistoricalCorrections();
        });
      });
      observer.observe(mainEl, { childList: true, subtree: true });
    }
  }

  function waitForReactHydrationAndInit() {
    var startTs = Date.now();
    var MAX_WAIT_MS = 2500;

    function check() {
      var hasLenis = document.documentElement.classList.contains("lenis");
      var hasPendingBailout = !!document.querySelector('template[data-dgst="BAILOUT_TO_CLIENT_SIDE_RENDERING"]');
      var elapsed = Date.now() - startTs;

      if ((hasLenis && !hasPendingBailout) || elapsed >= MAX_WAIT_MS) {
        // Dwie klatki bufora po commitcie efektów Reacta gwarantują zero kolizji z hydrateRoot
        window.requestAnimationFrame(function () {
          window.requestAnimationFrame(startShellAfterHydration);
        });
        return;
      }
      window.requestAnimationFrame(check);
    }

    if (document.readyState === "complete") {
      window.requestAnimationFrame(check);
    } else {
      window.addEventListener(
        "load",
        function () {
          window.requestAnimationFrame(check);
        },
        { once: true }
      );
    }
  }

  waitForReactHydrationAndInit();
})();
