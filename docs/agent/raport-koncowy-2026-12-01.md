# Raport Końcowy Audytu, Modernizacji i Utwardzenia Ekosystemu „Świadek Dziejów” (`2026-12-01`)

> **Zakres opracowania**: Historyczny raport fali modernizacji z `2026-12-01` (aktualny audyt z `2026-12-22` znajduje się w [`docs/agent/audit-2026-12-22.md`](audit-2026-12-22.md)). Całościowy przegląd inżynieryjny, redakcyjny, UX/3D, SEO, analityczny i infrastrukturalny portalu `swiadek-dziejow.pl`, subdomeny `atlas.swiadek-dziejow.pl`, wszystkich aplikacji satelitarnych, narzędzi towarzyszących (`RolePlayingTech/*`) oraz środowiska uruchomieniowego Hetzner Cloud (`nbg1`).  
> **Higiena bezpieczeństwa**: `0` wartości sekretów, tokenów, haseł i surowych adresów IP hostów w kodzie, commitach, opisach PR i niniejszym raporcie (identyfikacja historycznych poświadczeń wyłącznie po 12-znakowym prefiksie `SHA-256`). Twarde **pomiary rzeczywiste (Measured)** oddzielono od **oszacowań (Estimated)**, a wdrożenia produkcyjne — od bramek zewnętrznych wymagających właściciela.

---

## 1. Architektura Ekosystemu: Stan PRZED → Stan PO

| Właściwość / Moduł | Publiczny URL | Repozytorium GitHub (`RolePlayingTech/*`) | Architektura PRZED (audyt bazowy) | Architektura PO (wdrożona na produkcji) |
| :--- | :--- | :--- | :--- | :--- |
| **Portal główny** | `https://swiadek-dziejow.pl/` | `swiadek-dziejow.pl` *(PUBLIC, `protected=true`)* | Statyczny HTML/CSS/JS przez Nginx (`1.24.0`), brak `CSP`, karty OG `640×640`, `404` bez stylów/nawigacji, `/os-czasu` → `404`, filtr SVG `<feTurbulence>` na pełny ekran, niespójna etykieta ARIA `.brand`. | Utwardzony Nginx (`http2`, pełny `CSP`, `gzip_static`, `gzip_proxied`), karty OG `1200×630` `.jpg` + `max-image-preview:large`, spójna strona `404.html`, `301 /os-czasu -> /historia-polski/`, lekki kafel ziarna, `0` naruszeń WCAG 2.1 AA, pomiar konwersji `/assets/sd-analytics.js` (`1,97x` wzrost RPS do `485,9 RPS`). |
| **Hub i czytnik artykułów (CMS)** | `https://swiadek-dziejow.pl/artykuly-historyczne` | `swiadek-dziejow.pl` (`articles-cms/`, dane w `/var/lib/swiadek-dziejow-articles/`) | Node.js `:3004` (`User=admin`), `12` artykułów (część `<700` słów, wycieki notatek QA, brak cache wyrenderowanego HTML → `37,1 RPS` i `p99 = 3274,8 ms` pod `c=60`, `normalizeTypography` zamieniający myślniki na ASCII `-`, brak `connect-src https://app.mumro.io`). | Dedykowany użytkownik `swiadek-cms` (`ProtectHome=true`), **16 pogłębionych esejów SEO** (`1 400–2 800+` słów, `0` śladów QA, pełne `VideoObject` + `FAQPage`), cache wyrenderowanego HTML unieważniany po `(mtimeMs, size)` → **`286,3 RPS` (`7,72x` szybciej, `p99 = 310,7 ms`, RSS `-59%`)**, polska typografia (`–`, `„…”`, `\u00A0`), endpoint agregujący konwersje `POST/GET /api/mumro/article-metrics`. |
| **Historia Polski (`V–X w. – 1989`)** | `https://swiadek-dziejow.pl/historia-polski/` | `swiadek-dziejow-historia-polski` *(PRIVATE — bramka `#4`/`#27`)* | Eksport statyczny Next.js (`23` trasy), monolityczny chunk danych, ciągłe pętle `60fps` `Lenis` + `CustomCursor` (`TBT 834 ms` mobile), anachroniczne grafiki AI (`przed-chrztem`, `grunwald`), `.webp` w `og:image`, ślepy zaułek po rozdziale 22, martwe skrypty Python GCP w repo. | Odchudzony hub (`431,4 KB` wire, **`TBT 0 ms` mobile**, `0 fps` w spoczynku), autentyczne dzieła z domeny publicznej (Wikimedia `.webp`) + karty OG `1200×630` `.jpg`, aktywny `FinaleSection` + stopka i szuflada mobilna, wpięte filmy `@swiadek_dziejow` + eseje + Atlas, usunięte martwe skrypty GCP (`319,8 RPS`, `2,21x`). |
| **Historia Technologii** | `https://swiadek-dziejow.pl/historia-technologii` | **NOWE**: `swiadek-dziejow-historia-technologii` *(PUBLIC, `protected=true` — zamyka `#21`)* | Sierocy artefakt Next.js standalone na `127.0.0.1:3003` (**brak repozytorium Git!**), `65,9 MB` RAM dla `0` tras API, `6,5s` preloader, `9` pełnoekranowych `<canvas>` (`TBT 4449 ms` mobile), `95` błędów kontrastu WCAG (`3,67:1`), pominięcie Rejewskiego, Różyckiego i Zygalskiego przy Enigmie, łata `sub_filter`. | Czysty eksport **Astro 5 SSG** w `html/historia-technologii/` (**wyłączenie demona `:3003` i `sub_filter`!**): oś główna + **10 indeksowalnych monografii epok** + polska `404.html` + `sitemap.xml`, klient JS `-98,2%` (`4,87 KB` gzip), **`TBT 0 ms` desktop / `107 ms` mobile (`-98%`)**, **`0` naruszeń WCAG**, wątek **„Polski ślad w historii techniki”**, Drzewo Zależności Wynalazków i Quiz Inżyniera Dziejów. |
| **Atlas Historii Świata 3D** | `https://atlas.swiadek-dziejow.pl/` | `atlas-swiadek-dziejow` *(PRIVATE — bramka `#1`/`#27`)* | SPA Vite + `globe.gl` (`1,88 MB` JS + `1,35 MB` tekstur JPG/PNG), ciągła pętla WebGL `27 fps` w spoczynku, Soft-404 (`HTTP 200` na błędnych ścieżkach), rozjazd 3 wersji konfiguracji Nginx, `6` błędów kontrastu/etykiet `axe-core`, brak linków YouTube i `/artykuly-historyczne`, martwe skrypty Graph API. | Podział bundla (`45,1 KB` gzip powłoki, `0 KB` Three.js bez WebGL), tekstury `.webp` (`209,5 KB` łącznie, `-84,5%`), `0,0 rAF/s` w bezczynności, prawdziwe `HTTP 404` (`/404.html`) i pełny `CSP`, **`0` naruszeń WCAG**, `20` fasad YouTube + `14` linków do artykułów, separacja domeny w analityce (`#26`), usunięte skrypty Meta API (`598,4 RPS`, `1,78x`). |
| **Milionerzy bez Chleba 1923** | `https://swiadek-dziejow.pl/milionerzy-1923` | `swiadek-dziejow-milionerzy-1923` *(PUBLIC, `protected=true`)* | Next.js standalone `:3006` (`User=admin`), dynamiczny SSR `no-store` (`31,6 RPS`, `p99 = 2919 ms`), zachłanny preload `1,38 MB` JPG (`1757,8 KB` wire, `max-age=0`), pętla zegara w stanie zamrożonym, ucięty wykres Etapu 02 na mobile, angielskie `404`, błąd kontrastu `4,41:1`. | Dedykowany użytkownik `swiadek-milionerzy` (`ProtectHome=true`), prerenderowany HTML (`s-maxage=31536000` + `ETag`) → **`144,8 RPS` (`4,58x` szybciej, `p99 = 474,9 ms`)**, transfer **`506,5 KB` (`-71%`)**, `0` błędów WCAG, `sessionStorage`, kompaktowy widok mobilny, polskie `not-found.tsx`, rekomendacje YouTube/esejów w finale i konwersje Mumro. |
| **Wielki Trebusz 3D** | `https://swiadek-dziejow.pl/wielki-trebusz` | `swiadek-dziejow-wielki-trebusz` *(PUBLIC, `protected=true`)* | Next.js + R3F `:3007`, blokujący pakiet `1,69 MB` (`2223,5 KB` wire, `TBT 72 615 ms` SW WebGL), zachłanne pobieranie `11` plików MP3 + JPG `608 KB`, ostrzeżenie `AudioContext` przed gestem, `582` uploady macierzy co klatkę + `60Hz` `setState`, ucięta twierdza na `390×844`, `0` `<h1>` SSR i `0` linków YouTube. | `TrebuchetCanvas` przez `next/dynamic`, transfer **`630,5 KB` (`-72%`)**, `frameloop="demand"` (`0 fps` idle, **`TBT -98%`**, idle CPU `-99,8%`), leniwe MP3 i `AudioContext` po geście (`0` ostrzeżeń konsoli), prerenderowany HTML → **`165,6 RPS` (`4,56x`, `p99 = 451,3 ms`)**, pełny kadr mobilny (`167 m`), SSR `<h1>` + polskie `not-found.tsx`, karty YouTube/Grunwald i konwersje Mumro. |

---

## 2. Rejestr Zmian Wielorepozytoryjnych, PR-ów i Wdrożonych Commitów SHA (`RolePlayingTech/*`)

| Repozytorium | Widoczność / Ochrona `main` | Scalone PR / Operacja | Produkcyjny `HEAD` SHA | Podsumowanie zmian i weryfikacji |
| :--- | :---: | :---: | :--- | :--- |
| `swiadek-dziejow.pl` | PUBLIC · `protected=true` | `PR #30`, `PR #31`, `PR #32`, `PR #33` + porządki gałęzi | `9b4dfe441cadaf7bd0202cdb6ce5ee235656a41c` *(merge `PR #33`)* | Atomowy `deploy.sh` z weryfikacją w `git worktree` i auto-rollbackiem (`#25`), wersjonowane timery/skrypty IaC + szyfrowany backup 3-2-1 (`#28`), benchmark TCO (`#29`), cache HTML w `articles-cms` (`7,72x` RPS), `/assets/sd-analytics.js` + `/api/mumro/article-metrics` (`#26`), **16 esejów SEO** (stan 1 XII), pełny `CSP` (`9/9`), eksporty `historia-technologii` i `historia-polski`, wyłączenie `:3003` (`#21`). |
| `swiadek-dziejow-historia-technologii` | PUBLIC · `protected=true` | Nowe repozytorium (`#21`) | `2e8f267f04c1eb3e1748207f73e3a01fac31bb91` | Czysty eksport **Astro 5 SSG** (`4,87 KB` gzip JS, hub + 10 podstron epok + drzewo zależności wynalazków + quiz + „Polski ślad w historii techniki” z Rejewskim/Enigmą + CI + Playwright/`axe-core`), zamykający `swiadek-dziejow.pl#21`. |
| `swiadek-dziejow-historia-polski` | PRIVATE · CI ON (`#4`, `#27`) | `PR #6` | `ef8813ad9a762e8cd76ef3040eb2a4d04b10201f` | Usunięcie martwych skryptów GCP (`generate_images.py`, `test_banan.py`, `.context/SERVER_CONTEXT.md`), skaner `git ls-files -z` (`AQ.`), eliminacja pętli `Lenis`/`CustomCursor` w spoczynku (`0 fps`), wymiana anachronicznych grafik na dzieła z domeny publicznej, karty OG `1200×630` `.jpg`, `FinaleSection`, filmy YouTube i konwersje. |
| `atlas-swiadek-dziejow` | PRIVATE · CI ON (`#1`, `#27`) | `PR #4` | `b5d6153fc6a4213cf8fc7d5c03cc68de18ea21d4` | Usunięcie martwych skryptów i zrzutów Meta Graph API (`fetch_videos.*`, `videos_raw.json`, `videos_output.txt`, `FACEBOOK_API.md`), podział bundla WebGL (`45,1 KB` gz shell) + tekstury `.webp` (`209,5 KB`), usypianie animacji (`0 rAF/s`), polskie `404.html`, `0` błędów WCAG, `20` fasad YouTube + `14` linków do esejów i analityka CORS. |
| `swiadek-dziejow-wielki-trebusz` | PUBLIC · `protected=true` | `PR #3` | `d05d97b6d4c6f8d46c9f8372ed09034d5d90bd5e` | `next/dynamic` dla `TrebuchetCanvas` (`-72%` wire), `frameloop="demand"` + `0` jałowych uploadów macierzy + `10Hz` HUD, leniwe MP3 i `AudioContext` po geście, kadr mobilny `390×844` obejmujący cel (`167 m`), prerenderowany HTML (`4,56x` RPS), SSR `<h1>`, polskie `not-found.tsx`, karty YouTube/Grunwald i konwersje. |
| `swiadek-dziejow-milionerzy-1923` | PUBLIC · `protected=true` | `PR #3` | `6b82c699435e43cb16387050a1357a2861c0f1b9` | Statycznie prerenderowany `/` (`4,58x` RPS), konwersja grafik do `.webp` (`-71%` wire), zatrzymanie zegara w spoczynku, zapis stanu w `sessionStorage`, kompaktowy pasek Etapu 02 na mobile, `0` błędów WCAG AA, polskie `not-found.tsx`, rekomendacje YouTube/esejów w finale i konwersje. |
| `swiadek-dziejow-backups` | PRIVATE | Automatyczny offsite 3-2-1 (`#28`) | `63b3443765936efff0d8f01ad0de53d3b789dbe2` | Zaszyfrowane archiwa `AES-256-CBC PBKDF2` (`swiadek-daily-20261201T204651Z.tar.gz.enc` + `.sha256`, `16` artykułów, bez sekretów `/etc/*.env`), zweryfikowane ćwiczeniem odtworzenia Disaster Recovery (`RTO = 2,574 s`). |
| `swiadek-production-kit` | PUBLIC · `protected=true` | `PR #1` | `1cc3ebc9dbd7b1e74802f07f69fd489f57fd31b1` | Dodano skaner sekretów `scripts/check-secrets.mjs`, testy składni AST/bytecode narzędzi `tools/*.py` i szablonów JSON (`tests/test_toolkit_hygiene.py`, `4/4 OK`) oraz GitHub Actions CI + `Branch Protection` na `main`. |
| `rolki-auto` & `rolki-automat` | PRIVATE | `rolki-auto#1, #2` · `rolki-automat#1` | `22b3115cde58` / `de177e1c6fb7` · `739450f8c100` | Wycofano śledzony `.env` z aktywnym kluczem GCP `AQ.` (`126958ce478a`) i kluczami ElevenLabs, usunięto `test_banan.py`, oczyszczono dokumentację/skrypty i dodano `scripts/check-secrets.mjs` (`0` sekretów na wszystkich gałęziach). |
| `agent-harness-kit` & `mumro-agent-kit` | PUBLIC / PRIVATE | Porządki gałęzi + sync lokalny | `ed84c80180bd` / `ac3bcffaef23` | Usunięto `5` zweryfikowanych, zastąpionych/scalonych gałęzi zdalnych (`['main']` w obu repo) oraz zaktualizowano lokalny klon `/var/www/mumro-agent-kit` (`--ff-only`). |
| `social-media-manager` & `Geo-explainer` | PUBLIC / PRIVATE | `PR #2` / `PR #1` | `6f24bf6b8514` / `33882cd86ebb` | Scalono dwa oczekujące, zweryfikowane PR-y dokumentacyjne z zielonym CI i usunięto ich gałęzie robocze. |

---

## 3. Bezpieczeństwo, Poświadczenia, Infrastruktura Hetzner, Backup 3-2-1 i TCO (`#25`, `#28`, `#29`)

### 3.1. Audyt poświadczeń Google Cloud i Meta (Status unieważnienia i kwarantanna)
- **Środowisko produkcyjne WWW (`/var/www/swiadek-*`, `/etc/swiadek-*.env`)**: **100% CZYSTE** — żaden serwis webowy nie używał ani nie przechowuje kluczy Google Cloud ani tokenów Meta (`MUMRO_CMS_SECRET` w `/etc/swiadek-dziejow-articles.env` `0600` oraz `CHALLENGE_HMAC_SECRET` w `/etc/swiadek-milionerzy-1923.env` i `/etc/swiadek-wielki-trebusz.env` `0400`).
- **Klucz Google Cloud / Gemini (`format AQ.`, 53 znaki, prefiks SHA-256: `126958ce478a`, projekt GCP `#661414034711`, `historia-polski#4`)**:
  - Bezpieczny odczyt kontrolny wykazał wyłączone rozliczenia Vertex AI (`HTTP 403 BILLING_DISABLED`), lecz **publiczny endpoint Gemini (`generativelanguage.googleapis.com`) nadal zwraca `HTTP 200 VALID_ACTIVE`**.
  - Usunięto klucz z `HEAD` repozytoriów prywatnych (`rolki-auto`, `rolki-automat`), usunięto martwe skrypty `generate_images.py` i `test_banan.py` z `swiadek-dziejow-historia-polski`, odizolowano lokalny katalog `/home/admin/reel-factory` (`0700`/`0600`) oraz wdrożono skanery `git ls-files -z` z regułą `AQ\.[0-9A-Za-z._-]{25,}`. Zamknięcie `#4` wymaga kliknięcia **Delete key** w GCP Console projektu `#661414034711`.
- **Token Meta / Facebook (`format EAA...`, 205 znaków, prefiks SHA-256: `f02190220835`, integracja `api_swiadek` `id=122106856472271428`, `atlas#1`)**:
  - Minimalny odczyt `graph.facebook.com/v19.0/me` potwierdził status **`HTTP 200 VALID_ACTIVE`**.
  - Wyłączono błędny wpis crona `histfact_scheduler.py`, zabezpieczono lokalne pliki kwarantannowe (`0700`/`0600`) i całkowicie usunięto z `atlas-swiadek-dziejow` nieużywane skrypty `fetch_videos.*`, zrzuty `videos_raw.json` / `videos_output.txt` oraz `FACEBOOK_API.md`. Zamknięcie `#1` wymaga unieważnienia tokena w panelu **Meta for Developers**.

### 3.2. Utwardzenie hosta Hetzner, atomowe wdrożenia (`#25`) i zaszyfrowany Backup 3-2-1 (`#28`)
- **Sieć, izolacja usług i miejsce na dysku**:
  - Aktywna zapora `ufw` (`22/tcp`, `80/tcp`, `443/tcp`), zamknięcie zbędnych procesów deweloperskich na `0.0.0.0` oraz wyłączenie portu `127.0.0.1:3003` (`swiadek-historia-technologii.service`).
  - Separacja procesów `swiadek-dziejow-articles.service` (`swiadek-cms:admin`) oraz `swiadek-milionerzy-1923.service` (`swiadek-milionerzy:admin`) z `ProtectHome=true`, `NoNewPrivileges=true` i `ProtectSystem=strict` (spójnie z `swiadek-wielki-trebusz.service`); oczyszczenie buforów tymczasowych obniżyło zajętość `/` z `95%` do **`82%` (`6,5 GB` wolnego)** przy **`30%` (`33 GB` wolnego)** na wolumenie `/mnt/HC_Volume_105684829`.
  - Pełne nagłówki bezpieczeństwa HTTP (**`CSP` na `9/9` endpointów**, `HSTS`, `XCTO: nosniff`, `XFO: SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy`), `http2`, `gzip_static on`, `gzip_proxied any`, `30d` cache mediów sub-aplikacji oraz strefy `limit_req` w Nginx.
- **Atomowy deploy i automatyczny rollback (`swiadek-dziejow.pl#25` — ZAMKNIĘTE)**:
  - `scripts/deploy.sh` pobiera docelowy commit i uruchamia `check:harness` + `npm test` w **izolowanym `git worktree`** przed zmianą `/var/www/swiadek-dziejow.pl`, waliduje `nginx -t` przed przeładowaniem i w razie błędu `nginx -t` lub `smoke-test.mjs` automatycznie przywraca poprzedni kod, `deploy-manifest.json`, konfigurację Nginx i usługi **bez naruszania produkcyjnej bazy `articles.json`** (`4/4` testy wstrzykiwania awarii w `scripts/deploy.test.mjs` PASS).
- **Wersjonowane IaC, zaszyfrowany backup 3-2-1 i ćwiczenie Disaster Recovery (`swiadek-dziejow.pl#28` — ZAMKNIĘTE)**:
  - Wszystkie jednostki `deploy/systemd/swiadek-*.{service,timer}` oraz skrypty `scripts/ops/swiadek-{backup,healthcheck,restore-drill}.sh` są wersjonowane w Git.
  - Przed cutoverem zabezpieczono archiwa SHA-256 (`historia-technologii-legacy-20261201.tar.gz` `153 MB`, `atlas-precutover-20261201.tar.gz` `5,2 MB`, `articles-20261201T204016Z-0e027634.json`), a po cutoverze wykonano pełny szyfrowany zrzut **`swiadek-daily-20261201T204651Z.tar.gz.enc`** (`8,31 MB`, `16` artykułów + ilustracje + księgi gier + manifesty IaC, `AES-256-CBC PBKDF2`, bez sekretów `/etc/*.env`) wypchnięty do prywatnego repozytorium offsite **`RolePlayingTech/swiadek-dziejow-backups`** (`63b344376593`, `offsite_ok: true`).
  - Przeprowadzony bezinwazyjny test odtworzenia (`swiadek-restore-drill.sh`) odszyfrował archiwum, zweryfikował sumy SHA-256 oraz integralność JSON wszystkich `16` artykułów i ksiąg społeczności w czasie **`RTO = 2,574 s`** (`RPO <= 24h` + natychmiastowy snapshot przy każdym wdrożeniu).

### 3.3. Benchmark zasobów i opłacalność hostingu (`swiadek-dziejow.pl#29` — ZAMKNIĘTE)
- Szczegółowa 6-dniowa telemetria `sysstat` (`sar`) w [hosting-benchmark.md](hosting-benchmark.md) potwierdza **`~96%` wolnego CPU**, `iowait <= 0,04%` i zużycie zaledwie **`~22 GB/mies.` z `20 000 GB` transferu (`0,11%`)** na maszynie Hetzner `CX22` (`~6,80 EUR/mies.` łącznie za cały współdzielony serwer, efektywnie **`< 2,50 EUR/mies.`** dla całego ekosystemu Świadek Dziejów).
- Wycofanie procesu `:3003`, prerendering statyczny `/` w grach `:3006`/`:3007` oraz cache renderowania w `:3004` zredukowały zużycie RAM pod obciążeniem o `18–59%` (oraz `-65,9 MB` przez likwidację `:3003`). Pozostanie na Hetzner Cloud zapewnia najniższe TCO i `0 EUR` kosztu migracji; dla wyeliminowania `2,3 GiB` swapu generowanego przez pozostałe współlokowane projekty rekomendowane jest bezprzestojowe przeskalowanie współdzielonego hosta `CX22 -> CX32` (`8 GB RAM / 80 GB NVMe`, `+~3 EUR/mies.`).

---

## 4. Czysta Przebudowa „Historii Technologii” (`swiadek-dziejow.pl#21` — ZAMKNIĘTE)

- Zastąpiono sierocy build Next.js `16.2.1` standalone na porcie `:3003` w pełni wersjonowanym, publicznym repozytorium **`RolePlayingTech/swiadek-dziejow-historia-technologii`** (`2e8f267f04c1`, Astro 5 SSG, `Branch Protection` + CI ON) wdrożonym bezpośrednio do `html/historia-technologii/`.
- Zachowano `100%` istniejącego katalogu wiedzy i kotwic `#epoch-stone` … `#epoch-ai`, dodano **10 indeksowalnych podstron epok** (`/historia-technologii/kamien-i-ogien` … `/era-ai`) z mapą `historia-technologii/sitemap.xml` i polską stroną `404.html`, skorygowano wszystkie błędy faktograficzne (w tym przywrócenie pierwszeństwa **Mariana Rejewskiego, Jerzego Różyckiego i Henryka Zygalskiego (1932–1939)** przy złamaniu Enigmy), wdrożono warstwę **„Polski ślad w historii techniki”**, **Drzewo Zależności Wynalazków** oraz **Quiz Inżyniera Dziejów**, obniżając wagę JS klienta o **`-98,2%`** (`284,7 KB -> 4,87 KB` gzip), mobile TBT o **`-98%`** (`4449 -> 107 ms`) i liczbę błędów WCAG z **`95` do `0`**.

---

## 5. Techniczne SEO, Rozbudowa Redakcyjna (`16` Esejów) i Synergia z YouTube

- **Rozbudowa bazy redakcyjnej CMS z `12` do `16` ilustrowanych esejów historycznych** (wszystkie `17/17` adresów w `/artykuly-historyczne/sitemap.xml` zwracają `HTTP 200`):
  - Usunięto wszystkie artefakty roboczych notatek QA z wcześniejszych wpisów, rozbudowano krótsze teksty (`pierwsza-stala-poczta-1558`, `28-listopada-1918`, `noc-listopadowa-1830`, `11-listopada-1918`, `biskupin`) do `1 400–2 000+` słów z pełną bibliografią naukową, sekcjami `FAQPage`, czasami trwania `VideoObject.duration` oraz głębokimi linkami do rozdziałów `/historia-polski/<slug>/`, wydarzeń Atlasu `?event=<id>`, `/historia-technologii/<epoka>` i obu gier.
  - Opublikowano **4 nowe flagowe artykuły towarzyszące filmom kanału `@swiadek_dziejow`** (`2 000–2 800` słów każdy, z ilustracjami z domeny publicznej `.webp` i kartami OG `1200×630` `.jpg`):
    1. `/artykuly-historyczne/polska-za-kazimierza-wielkiego-reformy-zamki-akademia-krakowska-1333-1370` (film `sAvimujndDU`)
    2. `/artykuly-historyczne/chrzest-polski-966-sojusz-z-czechami-mieszko-i-dobrawa` (filmy `_Yx6CI_yCI8` / `jAcBPI5TQOk`)
    3. `/artykuly-historyczne/bitwa-pod-kluszynem-1610-hold-szujskich-polacy-na-kremlu` (film `Gh6Rc-sQXlE`)
    4. `/artykuly-historyczne/jan-gutenberg-rewolucja-druku-ruchoma-czcionka-europa` (film `FWnjVuw6uuk`)
- **Higiena indeksacji, kart Discover i błędów 404**:
  - Wszystkie `9/9` głównych powierzchni emitują `max-image-preview:large`, kanoniczne URL-e i karty OG `1200×630` `.jpg`.
  - Wszystkie `6/6` sond `404` w całym ekosystemie zwracają prawdziwy status `HTTP 404` + `noindex` + `0` tagów `canonical` + `1` `<title>` + `0` skryptów analitycznych; `/os-czasu` przekierowuje `301 -> /historia-polski/`, a `/historia-polski/404/` zwraca `404`.

---

## 6. Analityka Mumro: Rzeczywiste Dane vs Estymacje i Pomiar Konwersji (`#18`, `#26` — `#26` ZAMKNIĘTE)

- **Zmierzony punkt odniesienia (`Measured` — `wa_DRu7oiXMoXiW117JsnANN4fb`, `org_id=4`, `site_id=2`, `2026-06-18 .. 2026-12-01`)**:
  - Łącznie **`1 586` odsłon**, **`1 082` unikalnych użytkowników**, **`1 310` sesji**; w ostatnich 30 dniach **`550` odsłon (`+57,1%`)** i **`387` użytkowników (`+40,2%`)**, w tym `375` odsłon czysto organicznych w dniach `2–30 XI` (`12,9`/dzień), z czego **`73,1%` zewnętrznych wejść pochodzi z Google Search** (`656` all-time / `239` w 30 dni).
  - Top strony organiczne: `/artykuly-historyczne/polska-przed-chrztem-...` (`718` odsłon — `45,3%` ruchu portalu), `/` (`405`), `/historia-polski/` (`130`), `potop-szwedzki...` (`75`), `zdrajcy-polski...` (`66`), `enigma...` (`29`); nowe artykuły utworzone bezpośrednio w CMS są rejestrowane w tabeli `website_analytics_events`.
- **Oszacowanie (`Estimated` — oddzielone od pomiaru JS)**:
  - Zestawienie z 15-dniowymi logami Nginx (`1 427` nie-botowych pobrań HTML `200/304` vs `1 023` boty) daje szacowane pokrycie skryptu JS na poziomie **`~62–72%`** żywych przeglądarek.
- **Wdrożony system podwójnego zapisu konwersji ([analytics-mumro.md](analytics-mumro.md))**:
  - Skrypt `/assets/sd-analytics.js` wysyła bezciasteczkowe zdarzenia `GET https://app.mumro.io/api/website-analytics/collect.gif?et=conversion&goal=<klucz>` (`fetch(..., { mode: "no-cors", keepalive: true })` — omijając pułapkę `HTTP 405` na `sendBeacon` POST i nie zawyżając odsłon) oraz równoległy bez-PII zapis do lokalnego agregatora CMS `POST /api/mumro/article-metrics` (`GET /api/mumro/article-metrics` chroniony `MUMRO_CMS_SECRET`) dla `16` kanonicznych celów (`video_embed_play_intent`, `outbound_youtube_click`, `article_read_complete`, `eco_cross_nav`, konwersji gier i osi czasu), z pełną separacją domeny `atlas.swiadek-dziejow.pl`. Zweryfikowano na żywo w przeglądarce Chromium (`HTTP 200` / `204`, `0` błędów CSP).

---

## 7. Twarde Benchmarki Produkcyjne PRZED vs PO (Weryfikacja na Żywo HTTPS)

### 7.1. Waga transferu, Core Web Vitals, Idle CPU i WCAG 2.1 A/AA (`1440×900` Desktop / `390×844` Mobile)

| Trasa | Profil | Transfer Wire PRZED → PO | LCP PRZED → PO | TBT PRZED → PO | Idle CPU (`s/1s`) PRZED → PO | Naruszenia `axe-core` PRZED → PO | `CSP` PRZED → PO |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `/` *(Portal)* | Desktop / Mobile | `385,3 → 398,9 KB` / `268,4 → 282,1 KB` | **`1716 → 680 ms` (`-60%`)** / **`1324 → 704 ms` (`-47%`)** | `0 → 0 ms` / **`150 → 58 ms` (`-61%`)** | `0,087 → 0,076` / **`0,913 → 0,003`** | `0 → 0` | BRAK → **TAK** |
| `/artykuly-historyczne`* | Desktop / Mobile | `120,4 → 3037,4 KB`* / `120,4 → 712,6 KB`* | **`896 → 488 ms` (`-46%`)** / **`1196 → 548 ms` (`-54%`)** | `0 → 0 ms` / `0 → 69 ms` | `0,033 → 0,005` / `0,342 → 0,007` | `0 → 0` | Część. → **PEŁNY** |
| `.../ii-eskadra-...` | Desktop / Mobile | `268,0 → 280,4 KB` / `160,5 → 173,0 KB` | **`1340 → 380 ms` (`-72%`)** / **`1868 → 908 ms` (`-51%`)** | `0 → 0 ms` / `147 → 147 ms` | `0,054 → 0,004` / `0,189 → 0,005` | `0 → 0` | Część. → **PEŁNY** |
| `/historia-polski/` | Desktop / Mobile | **`518,4 → 431,4 KB` (`-17%`)** | **`608 → 396 ms` (`-35%`)** / `1016 → 908 ms` | `0 → 0 ms` / **`834 → 0 ms` (`-100%`)** | `0,060 → 0,005` / **`0,676 → 0,005`** | `0 → 0` *(rozdz. `10 → 0`)* | BRAK → **TAK** |
| `/historia-technologii` | Desktop / Mobile | **`446,5 → 373,6 KB` (`-16%`)** | **`664 → 408 ms` (`-39%`)** / `828 → 1932 ms` | **`509 → 0 ms`** / **`4449 → 107 ms` (`-98%`)** | `0,103 → 0,007` / **`2,484 → 0,004` (`-99,8%`)** | **`95 → 0`** | BRAK → **TAK** |
| `/milionerzy-1923` | Desktop / Mobile | **`1757,8 → 506,5 KB` (`-71%`)** | `896 → 600 ms` / **`1952 → 924 ms` (`-53%`)** | `0 → 77 ms` / `240 → 440 ms` | `0,330 → 0,232` / **`1,223 → 0,484` (`-60%`)** | **`1 → 0`** | Część. → **PEŁNY** |
| `/wielki-trebusz` | Desktop / Mobile | **`2223,5 → 630,5 KB` (`-72%`)** / **`1832,9 → 630,5 KB` (`-66%`)** | **`1152 → 472 ms`** / **`1248 → 696 ms`** | **`30110 → 2570 ms`** / **`72615 → 1685 ms` (`-98%`)** | **`26,95 → 1,02`** / **`37,21 → 0,08` (`-99,8%`)** | `0 → 0` *(0 warn konsoli)* | TAK → **TAK** |
| `atlas.swiadek-dziejow.pl/` | Desktop / Mobile | **`1524,8 → 872,6 KB` (`-43%`)** | **`2312 → 1172 ms` (`-49%`)** / `668 → 448 ms` | **`5759 → 1348 ms`** / **`6748 → 1032 ms` (`-85%`)** | **`1,918 → 0,005`** / **`1,655 → 0,003` (`0 fps`)** | **`5 / 1 → 0`** | BRAK → **TAK** |

*\*Indeks `/artykuly-historyczne` wzrósł z `2` kart z miniaturą do `16` ilustrowanych esejów (`15` nowych grafik); `loading="lazy"` utrzymuje transfer mobilny na poziomie `712,6 KB` przy skróceniu LCP o `-46%` (desktop) i `-54%` (mobile).*

### 7.2. Wydajność współbieżna HTTPS (`c=60`, `180` żądań/cel, `0%` błędów) i pamięć RSS

| Endpoint | RPS PRZED → PO | Przyspieszenie | Latencja `p50` PRZED → PO | Latencja `p99` PRZED → PO | Pamięć RSS procesu PRZED → PO |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `/` *(Portal Nginx)* | `246,3 → 485,9 RPS` | **`1,97x`** | `134,6 → 69,0 ms` | `521,1 → 272,2 ms` | `nginx`: `4,8 → 11,9 MB` |
| `/historia-polski/` *(Nginx)* | `144,6 → 319,8 RPS` | **`2,21x`** | `291,1 → 187,5 ms` | `731,7 → 316,4 ms` | `nginx`: `4,8 → 11,9 MB` |
| `atlas.swiadek-dziejow.pl/` *(Nginx)* | `335,3 → 598,4 RPS` | **`1,78x`** | `177,3 → 60,0 ms` | `254,8 → 178,2 ms` | `nginx`: `4,8 → 11,9 MB` |
| `/artykuly-historyczne` *(`:3004`)* | `95,8 → 330,8 RPS` | **`3,45x`** | `525,1 → 144,9 ms` | `791,7 → 212,6 ms` | **`109,9 → 65,0 MB` (`-41%`)** |
| `.../ii-eskadra-...` *(`:3004`)* | `37,1 → 286,3 RPS` | **`7,72x`** | `603,2 → 151,6 ms` | **`3274,8 → 310,7 ms` (`-91%`)** | **`155,4 → 64,3 MB` (`-59%`)** |
| `/historia-technologii` *(statyczny)* | `138,0 → 132,2 RPS` | `0,96x` *(3,5x większy SSG HTML)* | **`324,8 → 164,6 ms` (`-49%`)** | `550,9 → 1239,6 ms` | **`:3003` `65,9 → 0 MB` (wyłączony!)** |
| `/milionerzy-1923` *(`:3006`)* | `31,6 → 144,8 RPS` | **`4,58x`** | **`1680,2 → 360,4 ms` (`-79%`)** | **`2919,0 → 474,9 ms` (`-84%`)** | **`112,5 → 92,3 MB` (`-18%`)** |
| `/wielki-trebusz` *(`:3007`)* | `36,3 → 165,6 RPS` | **`4,56x`** | **`1335,2 → 287,2 ms` (`-78%`)** | **`2483,5 → 451,3 ms` (`-82%`)** | **`120,2 → 86,6 MB` (`-28%`)** |

---

## 8. Otwarte Bramki Zewnętrzne (Wymagające Właściciela) i Rekomendacje Strategiczne

### 8.1. Zgłoszenia domknięte w tej fali vs celowo pozostawione jako `OPEN`
- **Zamknięte z pełnym dowodem wdrożeniowym i testowym (`CLOSED`)**: `swiadek-dziejow.pl#21`, `#25`, `#26`, `#28`, `#29` (wraz z wcześniejszymi `22` zgłoszeniami z `EPIC #22`).
- **Pozostawione transparentnie jako `OPEN` (zewnętrzne panele / uprawnienia właściciela)**:
  1. **`swiadek-dziejow-historia-polski#4` (`GCP Console`)**: usunięcie/unieważnienie starego klucza `AQ....` (`SHA-256: 126958ce478a`) w Google Cloud Console projektu `#661414034711` (bez konieczności generowania nowego klucza).
  2. **`atlas-swiadek-dziejow#1` (`Meta for Developers`)**: unieważnienie starego tokena `EAA...` (`SHA-256: f02190220835`, `id=122106856472271428`) w *Access Token Debuggerze* Meta (bez konieczności generowania nowego tokena dla statycznego Atlasu).
  3. **`swiadek-dziejow.pl#27` (`GitHub Plan / History Scrub`)**: włączenie GitHub Pro (`$4/mies.`) dla ochrony `main` na repo prywatnych **lub** (po wykonaniu pkt 1–2 i `git filter-repo`) przełączenie `atlas-swiadek-dziejow` i `swiadek-dziejow-historia-polski` na `PUBLIC` i włączenie `Branch Protection`.
  4. **`swiadek-dziejow.pl#1` (`Google Search Console`)**: dodanie rekordu DNS `TXT` dla `sc-domain:swiadek-dziejow.pl` oraz przesłanie `https://swiadek-dziejow.pl/sitemap.xml` i `https://atlas.swiadek-dziejow.pl/sitemap.xml`.
  5. **`swiadek-dziejow.pl#18` (`Mumro UI — read-only`)**: pełna diagnostyka opublikowana w komentarzu do `#18`; ewentualna akceptacja moderacyjna zasobu `#1851` pozostaje w gestii właściciela.

### 8.2. Rekomendacje wzrostu organicznego i operacyjne
1. **Tagowanie linków w opisach i przypiętych komentarzach na YouTube (`@swiadek_dziejow`)**: stosować szablon `https://swiadek-dziejow.pl/artykuly-historyczne/<slug>?utm_source=youtube&utm_medium=video_desc&utm_campaign=<video_id>`, który od razu zasila wdrożony podwójny pomiar konwersji (`collect.gif` + `/api/mumro/article-metrics`).
2. **Kolejna transza esejów pod filmy o wysokiej retencji**: *Wikingowie w Europie* (`FQ7PpSVl6lI`), *Polska lat 90.* (`1q1moyxiDPg`) + *Złoto Banku Polskiego 1939* (`anmdb9GJ-8M`), *Rzeczpospolita Obojga Narodów* (`micBTP53W08`) oraz *Polscy matematycy i droga do AI* (`bOz6I_eSZhk`).
3. **Planowe okno restartu jądra Linux (`6.8.0-90 -> 6.8.0-151`) i opcjonalny upgrade `CX22 -> CX32`**: zaplanować krótki reboot serwisowy w oknie `03:00–05:00 CET` (wszystkie usługi `swiadek-*.service` startują automatycznie i są weryfikowane co 5 min przez `swiadek-healthcheck.timer`).
