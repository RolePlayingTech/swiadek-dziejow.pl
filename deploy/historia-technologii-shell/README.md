# Powłoka statyczna `Historia Technologii` — Świadek Dziejów

Bezkonfliktowa powłoka nawigacyjno-merytoryczna oraz pakiet metadanych SEO/OpenGraph/JSON-LD dla skompilowanej aplikacji Next.js 16.2.1 standalone (`/var/www/historia-technologii` na `127.0.0.1:3003`), wstrzykiwana po stronie serwera brzegowego Nginx za pomocą `ngx_http_sub_module` (`sub_filter`) **bez modyfikowania jakichkolwiek plików wewnątrz `/var/www/historia-technologii/.next/`**.

---

## 1. Wyniki inspekcji skompilowanej aplikacji (`read-only`)

- **Chunki aplikacji (`/var/www/historia-technologii/.next/static/chunks/`):**
  - `0p7ezuvlf20uq.css` — arkusz główny (`:root`, `.hero-wrap`, `.hero-scroll-hint`, `.side-nav`, `.side-nav__item`, `.epoch`, `.epoch__intro`, `.epoch__subtitle`, `.epoch__body`, `.epoch__lead`, `.epoch__col-text`, `.event-row`, `.event-year`, `.event-title`, `.event-desc`, `.invention-card`, `.h-timeline`). Na `@media (max-width: 768px)` natywny `.side-nav` ma `display: none`.
  - `0wlghmj773~u3.js` — główny moduł strony: dane 10 epok (`stone`, `ancient`, `medieval`, `industrial`, `electric`, `atomic`, `computer`, `internet`, `mobile`, `ai`), Lenis `1.0.42` (`SmoothScroll`, wspierający atrybut `data-lenis-prevent`), GSAP `3.14.2` (`ScrollTrigger`).
  - `0h6igz5rvat_b.js` — ekran startowy odliczający lata (`z-index: 100000`, czas trwania ~5,9 s).
  - `0~j5a0.-8bf~9.js` — niestandardowy kursor desktopowy (`.custom-cursor-dot` `z-index: 99999`, `.custom-cursor-ring` `z-index: 99998`).
- **Grafiki epok (`/var/www/historia-technologii/public/images/epochs/*.png`):**
  - 10 plików (`ai.png`, `ancient.png`, `atomic.png`, `computer.png`, `electric.png`, `industrial.png`, `internet.png`, `medieval.png`, `mobile.png`, `stone.png`), każdy w rzeczywistości zakodowany jako `JPEG 640×640` (42–93 KB). Dla kart społecznościowych OpenGraph/Twitter przygotowano dedykowaną grafikę `og-historia-technologii.jpg` w natywnym formacie `1200×630` (~58 KB).

---

## 2. Zawartość katalogu

| Plik | Przeznaczenie |
|---|---|
| `swiadek-tech-shell.css` | Style paska `<header class="sd-tech-topbar">`, mobilnego selektora 10 epok, menu ekosystemu, przypisów redakcyjnych (`#0a0908` / `#d4a054` / `#f3ede2`), powiększonego `.side-nav__item` (`min-height: 32px`) oraz `prefers-reduced-motion: reduce`. |
| `swiadek-tech-shell.js` | Defensywny skrypt vanilla JS (zero zależności), uruchamiający modyfikacje DOM dopiero po zakończeniu hydratacji React 19 (`html.lenis` + brak `<template data-dgst="BAILOUT_TO_CLIENT_SIDE_RENDERING">`). |
| `og-historia-technologii.jpg` | Karta podglądu społecznościowego OpenGraph / Twitter (`1200×630`, JPEG). |
| `head-snippet.html` | Czysty fragment HTML wstrzykiwany przed `</head>` (canonical, OpenGraph, Twitter Cards, JSON-LD `WebApplication` + `LearningResource`, analityka Mumro, link CSS i `defer` JS; zero pojedynczych cudzysłowów `'`). |
| `nginx-historia-technologii.conf` | Gotowy, zweryfikowany przez `nginx -t` fragment konfiguracji dla `/etc/nginx/sites-available/swiadek-dziejow.pl`. |
| `test-proxy.mjs` | Lokalny serwer testowy Node.js (`127.0.0.1:14303`), odwzorowujący działanie Nginx (`location /historia-technologii/shell/` + `sub_filter` przed `</head>` na odpowiedziach z `:3003`). |
| `verify-playwright.mjs` | Kompletny zestaw testów E2E Playwright dla `1440×900` (desktop) oraz `390×844` (mobile). |

---

## 3. Instrukcja wdrożenia produkcyjnego

1. **Skopiuj zasoby statyczne powłoki do katalogu docelowego czytelnego dla Nginx (`www-data`):**
   ```bash
   sudo install -d -m 0755 /var/www/historia-technologii-shell
   sudo install -m 0644 \
     /tmp/swarm-workspaces/historia-technologii-shell/swiadek-tech-shell.css \
     /tmp/swarm-workspaces/historia-technologii-shell/swiadek-tech-shell.js \
     /tmp/swarm-workspaces/historia-technologii-shell/og-historia-technologii.jpg \
     /var/www/historia-technologii-shell/
   ```

2. **Utwórz kopię zapasową pliku vhosta Nginx przed edycją:**
   ```bash
   sudo cp -a /etc/nginx/sites-available/swiadek-dziejow.pl \
     /etc/nginx/sites-available/swiadek-dziejow.pl.bak.$(date -u +%Y%m%dT%H%M%SZ)
   ```

3. **Zaktualizuj bloki `/historia-technologii` w `/etc/nginx/sites-available/swiadek-dziejow.pl`:**
   Zastąp dotychczasowe bloki `location /historia-technologii/` oraz `location = /historia-technologii` (linie 58–85) zawartością pliku `nginx-historia-technologii.conf` (lub dołącz plik dyrektywą `include`).

4. **Przetestuj składnię i przeładuj Nginx bez przerywania połączeń:**
   ```bash
   sudo nginx -t && sudo systemctl reload nginx
   ```

5. **Szybka weryfikacja po wdrożeniu (`curl`):**
   ```bash
   curl -sI https://swiadek-dziejow.pl/historia-technologii/shell/swiadek-tech-shell.css
   curl -sI https://swiadek-dziejow.pl/historia-technologii/shell/swiadek-tech-shell.js
   curl -s https://swiadek-dziejow.pl/historia-technologii | grep -E "swiadek-tech-shell|application/ld\+json|og:title"
   ```

---

## 4. Procedura natychmiastowego Rollbacku

W razie konieczności wycofania zmian (czas operacji < 5 sekund, aplikacja na `:3003` pozostaje nienaruszona):

```bash
# Przywrócenie poprzedniej konfiguracji vhosta Nginx
sudo cp -a /etc/nginx/sites-available/swiadek-dziejow.pl.bak.<TIMESTAMP> \
  /etc/nginx/sites-available/swiadek-dziejow.pl

# Walidacja i bezprzerwowe przeładowanie Nginx
sudo nginx -t && sudo systemctl reload nginx
```

---

## 5. Lokalna weryfikacja przedwdrożeniowa (`test-proxy.mjs` + `verify-playwright.mjs`)

```bash
node /tmp/swarm-workspaces/historia-technologii-shell/verify-playwright.mjs
```
Skrypt `verify-playwright.mjs` może uruchomić `test-proxy.mjs` automatycznie (lub połączyć się z działającym na `127.0.0.1:14303`), wykonać pełen zestaw asercji na `1440×900` i `390×844`, a następnie czysto zamknąć proces proxy w bloku `finally`.
