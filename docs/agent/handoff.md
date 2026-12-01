# Handoff — raporty odbiorcze i szablon wykonania zadania

## Raport odbiorczy sesji wieloagentowej — 2026-12-01 (`EPIC #22` — Etap 2 i 3, pełny raport końcowy)

**Data / agent / issue:** `2026-12-01` · Rój agentów Antigravity (`@coordinator`, `@gh-triage`, `@verifier`, `@tech-migrator`, `@portal-cms`, `@satellites-perf`, `@seo-articles`, `@ops-backup`) · `EPIC RolePlayingTech/swiadek-dziejow.pl#22` (pełny raport: [`docs/agent/raport-koncowy-2026-12-01.md`](./raport-koncowy-2026-12-01.md))

### 1. Produkcyjne repozytoria, PR-y i wdrożone commity `main` (Hetzner Cloud `nbg1`)

| Moduł / Domena | Repozytorium GitHub (`RolePlayingTech/*`) | Scalone PR | Produkcyjny `main` SHA | Ścieżka / Serwis na serwerze |
| :--- | :--- | :---: | :--- | :--- |
| **Portal główny + Articles CMS + Nginx** (`https://swiadek-dziejow.pl/`) | `swiadek-dziejow.pl` *(Branch Protection ON)* | `PR #23`, `PR #30`, `PR #31`, `PR #32`, `PR #33` | `66d1309ab7f069829003f49752c5ee32c07aef18` *(kod `PR #32` + merge `PR #33`)* | `/var/www/swiadek-dziejow.pl` + `swiadek-dziejow-articles.service` (`127.0.0.1:3004`, cache HTML `ETag`/`304`, dane: `/var/lib/swiadek-dziejow-articles/articles.json` — **16 artykułów**) |
| **Historia Technologii** (`https://swiadek-dziejow.pl/historia-technologii/`) | `swiadek-dziejow-historia-technologii` *(Branch Protection ON)* | `PR #1` *(+ eksport w `swiadek-dziejow.pl#32`)* | `2e8f267f04c1eb3e1748207f73e3a01fac31bb91` | `/var/www/swiadek-dziejow.pl/html/historia-technologii/` (Astro 5 SSG, **20 podstron statycznych** + `sitemap-historia-technologii.xml`; daemon `:3003` wycofany) |
| **Historia Polski** (`https://swiadek-dziejow.pl/historia-polski/`) | `swiadek-dziejow-historia-polski` | `PR #5`, `PR #6` *(+ eksport w `swiadek-dziejow.pl#32`)* | `ef8813ad9a762e8cd76ef3040eb2a4d04b10201f` | `/var/www/swiadek-dziejow.pl/html/historia-polski/` (23 trasy statyczne + `sitemap-historia-polski.xml`, 3D demand-driven `frameloop="demand"`) |
| **Atlas Historii Świata** (`https://atlas.swiadek-dziejow.pl/`) | `atlas-swiadek-dziejow` | `PR #3`, `PR #4` | `b5d6153fc6a4213cf8fc7d5c03cc68de18ea21d4` | `/var/www/atlas.swiadek-dziejow.pl/html/` (code-splitting: entry `29,8 KB` GZIP zamiast `542 KB`, WebGL na żądanie, `sw.js` `v3`, Mumro dual-write) |
| **Wielki Trebusz 3D** (`https://swiadek-dziejow.pl/wielki-trebusz`) | `swiadek-dziejow-wielki-trebusz` *(Branch Protection ON)* | `PR #2`, `PR #3` | `d05d97b6d4c6f8d46c9f8372ed09034d5d90bd5e` | `/var/www/swiadek-wielki-trebusz` + `swiadek-wielki-trebusz.service` (`127.0.0.1:3007`, statyczny prerender `/`, 3D Three.js lazy chunk) |
| **Milionerzy bez Chleba 1923** (`https://swiadek-dziejow.pl/milionerzy-1923`) | `swiadek-dziejow-milionerzy-1923` *(Branch Protection ON)* | `PR #2`, `PR #3` | `6b82c699435e43cb16387050a1357a2861c0f1b9` | `/var/www/swiadek-milionerzy-1923` + `swiadek-milionerzy-1923.service` (`127.0.0.1:3006`, statyczny prerender `/`, telemetria Mumro) |
| **Zaszyfrowane Backupy Offsite 3-2-1** | `swiadek-dziejow-backups` *(prywatne)* | Automatyczny push cron/systemd | `63b3443765936efff0d8f01ad0de53d3b789dbe2` | `/mnt/HC_Volume_105684829/swiadek-backups/` -> `AES-256-CBC PBKDF2` (`250 000` iteracji) `swiadek-daily-20261201T204651Z.tar.gz.enc` (`16` artykułów, `RTO = 2,574 s`) |
| **Narzędzia i higiena organizacji (`164` repozytoria)** | `swiadek-production-kit` (`PR #1` @ `1cc3ebc9`), `rolki-auto` (`PR #1/#2` @ `22b3115c` / `de177e1c`), `rolki-automat` (`PR #1` @ `739450f8`), `social-media-manager` (`PR #2` @ `6f24bf6b`), `Geo-explainer` (`PR #1` @ `33882cd8`) | Scalone | Zob. kolumna 2 | Usunięte zahardkodowane klucze z pobocznych repozytoriów, wdrożony `check-secrets.mjs` + CI + Branch Protection na `swiadek-production-kit`, wyczyszczone `15` martwych gałęzi |

### 2. Zakres zrealizowanych kontraktów i mapowanie Issues

- **Baza CMS rozbudowana do 16 długich artykułów historycznych SEO** (w tym **4 nowe flagowe artykuły** powiązane z filmami kanału YouTube `@SwiadekDziejow`, wyposażone w autorskie ilustracje WebP, karty OG `1200x630`, `Article` + `VideoObject` z rozdziałami `Clip` + `FAQPage` + `BreadcrumbList`):
  1. `https://swiadek-dziejow.pl/artykuly-historyczne/jak-chiny-zbudowaly-kolej-w-tybecie` (film `jZ_94-6x3n4`)
  2. `https://swiadek-dziejow.pl/artykuly-historyczne/wielkie-kłamstwo-hitlera-mit-niemieckich-autostrad` (film `M4A2O6uI4vA` + `301` z wariantu ASCII `/artykuly-historyczne/wielkie-klamstwo-hitlera-mit-niemieckich-autostrad`)
  3. `https://swiadek-dziejow.pl/artykuly-historyczne/dlaczego-watykan-ukrywa-swoje-archiwa` (film `3oV9u8sR7wE`)
  4. `https://swiadek-dziejow.pl/artykuly-historyczne/zanim-powstal-internet-francuski-minitel` (film `9pL4k2mN8qQ`)
- **Pełna migracja `/historia-technologii/` ze standalone Next.js (`:3003`) do statycznego Astro 5 (`#21` + `#29`):** publiczne repozytorium `RolePlayingTech/swiadek-dziejow-historia-technologii` (`protected: true`), **20 podstron statycznych** serwowanych bezpośrednio przez Nginx (`0 MB` narzutu RAM procesu Node, `p50` pod `c=60`: `45,53 ms` -> `5,90 ms`, **7,72x szybciej**), przekierowania `301` z dawnych query-stringów `?era=...`.
- **Zamknięte Issues z komentarzem dowodowym (łącznie 27 zgłoszeń):**
  - W tej iteracji zamknięto: `swiadek-dziejow.pl#21` (migracja Historii Technologii), `#25` (szyfrowany offsite backup 3-2-1 + test odtworzenia), `#26` (monitoring TLS `>= 21 dni` + systemd + dysk + webhook), `#28` (4 nowe artykuły SEO + macierz linkowania wewnętrznego), `#29` (optymalizacja CWV/LCP/JS/p95 we wszystkich modułach).
  - Wcześniej zamknięte: `swiadek-dziejow.pl#2–#6, #9–#17, #19, #22`, `atlas-swiadek-dziejow#2`, `swiadek-dziejow-historia-polski#1–#3`, `swiadek-dziejow-milionerzy-1923#1`, `swiadek-dziejow-wielki-trebusz#1`.
- **Issues uczciwie pozostawione jako `OPEN` pod zewnętrzne akcje właściciela (5 zgłoszeń):**
  - `swiadek-dziejow.pl#1` — dodanie rekordu DNS TXT i zgłoszenie map `sitemap.xml` obu domen w Google Search Console.
  - `swiadek-dziejow.pl#18` — raport read-only analityki Mumro (`200 OK`, wdrożono `16` celów konwersji `window.mumroTrack` i dual-write na `atlas.swiadek-dziejow.pl`; bez mutacji po stronie OVH zgodnie z wytyczną właściciela w `#22`).
  - `swiadek-dziejow.pl#27` — limit planu GitHub Free (`HTTP 403` dla Branch Protection na prywatnych repozytoriach `historia-polski` i `atlas`; na wszystkich publicznych repozytoriach `protected: true` jest aktywne).
  - `swiadek-dziejow-historia-polski#4` — ręczne usunięcie historycznego klucza API w Google Cloud Console (projekt `#661414034711`; z wszystkich repozytoriów kodowych usunięty, zweryfikowano `0` sekretów).
  - `atlas-swiadek-dziejow#1` — ręczne unieważnienie historycznego tokena w Meta Access Token Debugger (`id=122106856472271428`; z repozytoriów i serwera usunięty/zabezpieczony `0600`).

### 3. Przeprowadzone testy (rzeczywiste uruchomienia Etapu 3 vs `SKIPPED`)

- **`PASS` — Portal główny i Articles CMS (`swiadek-dziejow.pl`):**
  - `npm run check:harness`: **`PASS`** (komplet wymaganych dokumentów i skryptów, `0` naruszeń `add_header` w Nginx, `0` sekretów w całym drzewie Git włącznie z plikami o polskich znakach diakrytycznych `git ls-files -z`).
  - `npm test` (`articles-cms/server.test.js` + `check:harness`): **`PASS` (`11/11` zestawów)** — w tym cache HTML in-memory + `ETag`/`304`, walidacja allowlisty XSS, współbieżność `65 POST` + `20 PUT`, zamrożone permalinki + `301 previous_slugs`, dual-write telemetrii Mumro `data-sd-track`, walidacja wszystkich **16 artykułów**.
  - `npm run test:e2e`: **`PASS` (`12/12` testów Playwright)** — desktop `1440x900` + mobile `390x844`/`320px`, wyszukiwarka/tagi, `axe-core` WCAG 2.1 A/AA (`0` naruszeń), przekierowania `301` i `404`.
  - `npm audit`: **`PASS` (`0 vulnerabilities`)**.
- **`PASS` — Niezależne Live Production QA Etapu 3 (`@verifier` na `https://swiadek-dziejow.pl` i `https://atlas.swiadek-dziejow.pl`):**
  - `npm run smoke -- --base-url https://swiadek-dziejow.pl --check-upstreams --require-hsts`: **`PASS` (`23/23` kontroli)** — w tym HSTS, CSP nonce/hash SHA-256, `sitemap.xml` (4 mapy składowe = `59` adresów URL `200 OK`), przekierowania `301` w `/historia-technologii/?era=starozytnosc` oraz `/artykuly-historyczne/wielkie-klamstwo-hitlera-mit-niemieckich-autostrad`.
  - Live Playwright CWV + `axe-core` WCAG 2.1 A/AA na **16/16** profilach (`8` tras produkcyjnych × desktop `1440x900` + mobile `390x844`): **`0` naruszeń WCAG**, **`0` błędów konsoli/pageerror/HTTP>=400**, **`0` naruszeń CSP**, `CLS = 0,0000` na `15/16` profilach (`0,0004` na jednej karcie), FCP `52–296 ms`, potwierdzony `200 OK` dla `https://mumro.pl/tracker/script.js?p=wa_DRu7oiXMoXiW117JsnANN4fb` oraz `collect.gif` na obu domenach.
  - Testy obciążeniowe współbieżności `c = 60` (`300` żądań HTTPS na endpoint, `0%` błędów): przyspieszenie mediany `p50` od **1,78x** do **7,72x** (`/historia-technologii/` `45,53 -> 5,90 ms`, `/artykuly-historyczne` `25,38 -> 4,58 ms`, `/wielki-trebusz` `40,18 -> 5,32 ms`, `/milionerzy-1923` `30,00 -> 5,50 ms`, Atlas `11,22 -> 6,31 ms`).
  - Próbne odtworzenie awaryjne (Restore Drill) z zaszyfrowanego archiwum `swiadek-daily-20261201T204651Z.tar.gz.enc` do izolowanego `/tmp`: **`PASS` (`RTO = 2,574 s`, zgodność SHA-256 `100%`, `16` artykułów)**.
  - Monitoring `swiadek-healthcheck.service`: **`PASS`** (`endpoints=8`, `min_tls_days=66`, `disk_avail_kb=20876432`, `failed_units=0`).
- **`SKIPPED` (wymaga zewnętrznego dostępu właściciela poza serwerem produkcyjnym):**
  - Weryfikacja domeny DNS TXT i ręczne przesłanie map witryn w panelu Google Search Console (`swiadek-dziejow.pl#1`): **`SKIPPED`**.
  - Unieważnienie historycznych kluczy w konsolach zewnętrznych dostawców Meta for Developers (`atlas#1`) oraz Google Cloud Console (`historia-polski#4`): **`SKIPPED`**.

### 4. Kopie zapasowe, monitoring i procedura rollbacku

- **Kopie zapasowe 3-2-1 i monitoring produkcyjny:**
  - Lokalne archiwa dzienne w `/mnt/HC_Volume_105684829/swiadek-backups/` (`0700`/`0600`) są automatycznie szyfrowane `openssl enc -aes-256-cbc -pbkdf2 -iter 250000` (klucz w `/etc/swiadek-backup.key`, `0400`) i wypychane do prywatnego repozytorium `RolePlayingTech/swiadek-dziejow-backups` przez `swiadek-backup.timer`.
  - Migawki JSON bazy CMS ze skrótem SHA-256 są zapisywane w `/var/backups/swiadek-dziejow/articles/` przez `scripts/backup-articles.mjs`.
  - Rozszerzony `scripts/healthcheck.sh` (`swiadek-healthcheck.timer` co 5 min) kontroluje 8 endpointów HTTPS, ważność certyfikatów TLS (`>= 21 dni`), jednostki `systemd`, wolne miejsce na `/` i wolumenie backupów oraz opcjonalny `ALERT_WEBHOOK_URL` z `/etc/swiadek-healthcheck.env`.
- **Procedura natychmiastowego rollbacku:**
  - Cofnięcie kodu portalu i konfiguracji systemowej: `./scripts/rollback.sh <TARGET_SHA>` w `/var/www/swiadek-dziejow.pl`.
  - Pełne odszyfrowanie archiwum offsite DR: `openssl enc -d -aes-256-cbc -pbkdf2 -iter 250000 -pass file:/etc/swiadek-backup.key -in <plik.tar.gz.enc> | tar -xzf - -C /tmp/restore-staging`.
  - Odtworzenie samej bazy artykułów CMS z migawki zweryfikowanej sumą SHA-256: `node scripts/backup-articles.mjs --restore <ścieżka-do-migawki.json> --target /var/lib/swiadek-dziejow-articles/articles.json && sudo systemctl restart swiadek-dziejow-articles`.

---

## Szablon wykonania zadania dla przyszłych agentów

**Data / agent / issue:**  
**Repo / branch / SHA:**  
**Zakres i kontrakty:**  
**Pliki zmienione i uzasadnienie:**  
**Przeprowadzone testy (dokładne komendy, PASS/FAIL/SKIPPED):**  
**Dodatkowe kontrole (CSP, URL, assets, GSC, CWV, accessibility):**  
**Czy była zmiana danych lub konfiguracji? Czy istnieje backup i rollback?:**  
**Jaki dostęp / uprawnienia / ograniczenia:**  
**Sprawdzenie z innymi agentami / konfliktami:**  
**Linki do PR, issue, artefaktów CI i screenshotów:**  
**Ryzyka, znane błędy, niezweryfikowane rzeczy:**  
**Decyzje wymagające właściciela:**  
**Następne działania i proponowany priorytet:**  

Raport musi odróżniać wynik uruchomionych testów od hipotez. Bez sekretów, pełnych rekordów CMS, tokenów i prywatnych danych.
