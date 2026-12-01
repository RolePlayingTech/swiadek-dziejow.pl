# Handoff — raporty odbiorcze i szablon wykonania zadania

## Raport odbiorczy sesji wieloagentowej — 2026-12-01 (`EPIC #22`)

**Data / agent / issue:** `2026-12-01` · Rój agentów Antigravity (`@coordinator`, `@portal-auditor`, `@infra-auditor`, `@satellites-auditor`, `@portal-dev`, `@seo-articles`, `@historia-polski-dev`, `@atlas-dev`, `@games-dev`, `@tech-shell-worker`, `@qa-verifier`) · `EPIC RolePlayingTech/swiadek-dziejow.pl#22`

### 1. Produkcyjne repozytoria, PR-y i wdrożone commity `main` (Hetzner `159.69.210.236`)

| Moduł / Domena | Repozytorium GitHub (`RolePlayingTech/*`) | Scalony PR | Produkcyjny `main` SHA | Ścieżka / Serwis na serwerze |
| :--- | :--- | :---: | :--- | :--- |
| **Portal główny + Articles CMS + Nginx** (`https://swiadek-dziejow.pl/`) | `swiadek-dziejow.pl` *(Branch Protection ON)* | `PR #23` *(zastąpił Draft `PR #20`)* | `0be4391b9d3c8da0184fbcb06da4f2c41dbcc8bd` | `/var/www/swiadek-dziejow.pl` + `swiadek-dziejow-articles.service` (`127.0.0.1:3004`, dane: `/var/lib/swiadek-dziejow-articles/articles.json` — **12 artykułów**) |
| **Historia Polski** (`https://swiadek-dziejow.pl/historia-polski/`) | `swiadek-dziejow-historia-polski` | `PR #5` *(+ eksport w `swiadek-dziejow.pl#23`)* | `015dce9bef9512209156d1c5f205e4d5bf3dd7de` | `/var/www/swiadek-dziejow.pl/html/historia-polski/` (`22 MB` zamiast `151 MB`, 22 podstrony `/historia-polski/<slug>/` + `sitemap-historia-polski.xml`) |
| **Atlas Historii Świata** (`https://atlas.swiadek-dziejow.pl/`) | `atlas-swiadek-dziejow` | `PR #3` | `56969420d1b6e76f8f6aac4a992be0fbed25a6b1` | `/var/www/atlas.swiadek-dziejow.pl/html/` (`6.8 MB`, `dist/` @ `cebe9db`) |
| **Milionerzy bez Chleba 1923** (`https://swiadek-dziejow.pl/milionerzy-1923`) | `swiadek-dziejow-milionerzy-1923` *(Branch Protection ON)* | `PR #2` | `f7478ce506f0304ccf877ff4924d73ba24311137` | `/var/www/swiadek-milionerzy-1923` + `swiadek-milionerzy-1923.service` (`127.0.0.1:3006`) |
| **Wielki Trebusz 3D** (`https://swiadek-dziejow.pl/wielki-trebusz`) | `swiadek-dziejow-wielki-trebusz` *(Branch Protection ON)* | `PR #2` | `24d6e98baac60ca0c7895104657c6631cbd381be` | `/var/www/swiadek-wielki-trebusz` + `swiadek-wielki-trebusz.service` (`127.0.0.1:3007`) |
| **Historia Technologii** (`https://swiadek-dziejow.pl/historia-technologii`) | *(lokalny artefakt + powłoka w `swiadek-dziejow.pl`)* | `PR #23` | Powłoka @ `0be4391b9d3c` | `/var/www/historia-technologii` (`swiadek-historia-technologii.service` na `127.0.0.1:3003`) + `/var/www/historia-technologii-shell/` + Nginx `sub_filter` |

### 2. Zakres zrealizowanych kontraktów i mapowanie Issues

- **Opublikowane dwa nowe długie artykuły SEO z autorskimi mapami SVG, ilustracjami WebP, kartami OG `1200x630`, `VideoObject` (`Clip`) i `FAQPage`** oraz wzbogacono wszystkie 10 dotychczasowych artykułów o trwałe lokalne media i pełne metadane SEO:
  - `https://swiadek-dziejow.pl/artykuly-historyczne/ii-eskadra-pacyfiku-bitwa-pod-cuszima-1904-1905` (film `Bd5HwWzBNY0`)
  - `https://swiadek-dziejow.pl/artykuly-historyczne/5-najbardziej-pechowych-miejsc-na-swiecie` (film `YEE7k9hQVOI`)
- **Zamknięte Issues z komentarzem dowodowym (łącznie 21 + `EPIC #22`):**
  - `RolePlayingTech/swiadek-dziejow.pl`: `#2, #3, #4, #5, #6, #9, #10, #11, #12, #13, #14, #15, #16, #17, #19` (oraz zastąpiony Draft `PR #20`).
  - Repozytoria satelitarne: `atlas-swiadek-dziejow#2`, `swiadek-dziejow-historia-polski#1, #2, #3`, `swiadek-dziejow-milionerzy-1923#1`, `swiadek-dziejow-wielki-trebusz#1`.
- **Issues celowo pozostawione jako `OPEN` pod zewnętrzne akcje właściciela (5 zgłoszeń):**
  - `swiadek-dziejow.pl#1` — dodanie rekordu DNS TXT i zgłoszenie `sitemap.xml` obu domen w Google Search Console.
  - `swiadek-dziejow.pl#18` — raport weryfikacji read-only analityki Mumro (`200 OK`, bez mutacji po stronie OVH zgodnie z wytyczną właściciela w `#22`).
  - `swiadek-dziejow.pl#21` — wypchnięcie lokalnego repozytorium źródłowego `C:\repos\swiadek-dziejow\technologia` na GitHub (`RolePlayingTech/swiadek-dziejow-historia-technologii`).
  - `atlas-swiadek-dziejow#1` — rotacja historycznego tokena Facebooka w panelu Meta for Developers (z kodu i serwera usunięty/zabezpieczony `0600`).
  - `swiadek-dziejow-historia-polski#4` — rotacja historycznego klucza API w Google Cloud Console (z kodu usunięty, dodany skaner `check-secrets.mjs`).

### 3. Przeprowadzone testy (rzeczywiste uruchomienia vs `SKIPPED`)

- **`PASS` — Portal główny i Articles CMS (`swiadek-dziejow.pl`):**
  - `npm test` (`node scripts/check-harness.mjs` na 209 plikach + `node --test articles-cms/server.test.js` — `6/6` zestawów: kontrakt HTTP/SEO/CSP SHA-256, allowlist HTML tokenizer + XSS metadanych, stress test współbieżności `65` równoległych `POST` + `20` równoległych aktualizacji tego samego ID, zamrożone permalinki + `301 previous_slugs` + walidacja `422`, lokalne media i CLI `backup-articles.mjs`, pełna walidacja 12 artykułów z `VideoObject`/`Clip`/`FAQPage`): **`PASS`** (lokalnie + GitHub Actions CI).
  - `npm run test:e2e` (`playwright test` — `10/10` testów desktop `1440x900` + mobile `390x844`/`320px` + `javaScriptEnabled: false` + audyt `axe-core` WCAG 2.1 A/AA + `CLS < 0.005` na `/warsztat-historyczny`): **`PASS`** (lokalnie + GitHub Actions CI).
  - `npm audit`: **`PASS` (`0 vulnerabilities`)**.
- **`PASS` — Aplikacje satelitarne (lokalnie + GitHub Actions CI):**
  - `swiadek-dziejow-milionerzy-1923`: `npm run lint`, `npm run typecheck`, `npm test` (`11/11`: fail-closed `503`, podpis `HMAC-SHA256` OG, limit strumienia `413`), `npm run build`, `npm audit` (`0`): **`PASS`**.
  - `swiadek-dziejow-wielki-trebusz`: `npm run lint`, `npm run typecheck`, `npm test` (`11/11`: fail-closed `503` + deterministyczna fizyka RK4), `npm run build`, `npm audit` (`0`): **`PASS`**.
  - `swiadek-dziejow-historia-polski`: `node scripts/check-secrets.mjs`, `node scripts/validate-media.mjs` (`122` pliki `.webp`), `npm run build` (`23` trasy statyczne), Playwright E2E (JS ON + No-JS na wszystkich `22/22` rozdziałach), `npm audit` (`0`): **`PASS`**.
  - `atlas-swiadek-dziejow`: `node scripts/check-secrets.mjs`, `node scripts/validate-events.mjs` (`167` wydarzeń, `24` obrazy `.webp`), Playwright E2E (`5/5`), `npm audit` (`0`): **`PASS`**.
  - Powłoka `Historia Technologii`: `node verify-playwright.mjs` (`1440x900` + `390x844` + `prefers-reduced-motion`): **`PASS`**.
- **`PASS` — Niezależne Live Production QA na `https://swiadek-dziejow.pl` i `https://atlas.swiadek-dziejow.pl` (`@qa-verifier`):**
  - `node /var/www/swiadek-dziejow.pl/scripts/smoke-test.mjs --base-url https://swiadek-dziejow.pl --check-upstreams --require-hsts`: **`PASS` (`20/20` kontroli)**.
  - Matryca HTTP/CSP/HSTS/Sitemaps: potwierdzony `deploy-manifest.json` (`0be4391b9d3c8da0184fbcb06da4f2c41dbcc8bd`), komplet nagłówków bezpieczeństwa (`Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Server: nginx` bez wersji) we wszystkich blokach `location`, `HTTP 401` dla nieautoryzowanego `POST /api/mumro/articles`, `HTTP 200` + dynamiczny hash CSP `sha256-...` + JSON-LD na wszystkich **12/12** artykułach w `/artykuly-historyczne/sitemap.xml`, `HTTP 200` na **34/34** powiązanych zasobach `/assets/...`, `HTTP 200` na **23/23** trasach w `/historia-polski/sitemap-historia-polski.xml` (`X-Robots-Tag: noindex` na `.txt` RSC), oraz na Atlasie GZIP bundla JS (`541 965 B`), `/robots.txt` (`text/plain`), `/sitemap.xml` (`application/xml`), `/sw.js` (`no-store`, `v2`) i `404` dla brakujących obrazów.
  - Live Playwright E2E: **11/11** tras desktop `1440x900` oraz **8/8** tras mobile `390x844` + No-JS `/historia-polski/potop/` -> wszędzie `overflow=0px`, `httpErr=0`, `pageErr=0`, `cspViol=0`, brak `chatbot/widget.js`.
  - Live Analityka Mumro w przeglądarce Chromium: na wszystkich **10/10** trasach i aplikacjach domeny `swiadek-dziejow.pl` skrypt `script.js?p=wa_DRu7oiXMoXiW117JsnANN4fb` oraz piksel `collect.gif` zwracają `HTTP 200` przy `0` naruszeń CSP.
- **`SKIPPED` (wymaga zewnętrznego dostępu właściciela poza serwerem Hetzner):**
  - Weryfikacja domeny DNS TXT i ręczne przesłanie map witryn w panelu Google Search Console (`swiadek-dziejow.pl#1`): **`SKIPPED`**.
  - Unieważnienie i wygenerowanie nowych kluczy w konsolach zewnętrznych dostawców Meta for Developers (`atlas#1`) oraz Google Cloud Console (`historia-polski#4`): **`SKIPPED`**.

### 4. Kopie zapasowe, monitoring i procedura rollbacku

- **Kopie zapasowe i monitoring produkcyjny:**
  - Pełny snapshot przedwdrożeniowy oraz cykliczne archiwa dzienne (`swiadek-backup.timer` -> `swiadek-daily-20261201T151652Z.tar.gz`) zapisywane są na dedykowanym wolumenie 50 GB w `/mnt/HC_Volume_105684829/swiadek-backups/` (uprawnienia `0700`/`0600`).
  - Dodatkowe migawki JSON bazy CMS ze skrótem SHA-256 tworzone są przez `scripts/backup-articles.mjs` w `/var/backups/swiadek-dziejow/articles/`.
  - Automatyczny monitoring wszystkich 7 endpointów HTTPS działa co 5 minut przez `swiadek-healthcheck.timer` (`/var/log/swiadek-healthcheck.log`).
- **Procedura natychmiastowego rollbacku:**
  - Cofnięcie kodu portalu i konfiguracji systemowej: `./scripts/rollback.sh <TARGET_SHA>` w `/var/www/swiadek-dziejow.pl`.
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
