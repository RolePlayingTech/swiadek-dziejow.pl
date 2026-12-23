# Handoff — raporty odbiorcze i szablon wykonania zadania

## Raport odbiorczy Etapu 2A (scalone do `main`) i Etapu 2B (SEO/GEO + Harness v1.3.0) — 2026-12-23

**Data / agent / zakres:** `2026-12-23` · Rój agentów Antigravity · `RolePlayingTech/swiadek-dziejow.pl` (bazowy `main` po Etapie 2A: `77fc16c7f6c6dd1a2da019ddaf2b1d77ed1e2c5d`; prace Etapu 2B realizowane równolegle w gałęziach `feat/geo-cms-part`, `feat/geo-frontend-part`, `feat/geo-harness-part` przed finalnym scaleniem i produkcyjnym wdrożeniem `./scripts/deploy.sh --with-system`).

### 1. Stan Etapu 2A (scalone do `origin/main` i zsynchronizowane lokalnie)
1. **PR #49 (`fix/analytics-privacy-mobile-seo`)** — scalony jako `14c0ef38320d72f1d8ab704a036005afb0bdd107` (CI `2/2 PASS`): prywatność GPC/DNT, sanitizacja zapisanych UTM w `sd-analytics.js`, korekty mobilne i `axe-core`, przywrócony test `/historia-technologii/sitemap.xml` i obsługa trybu dev/prod w `smoke-test.mjs`.
2. **PR #47 (`fix/cms-security-cache-mumro`)** — scalony jako `fe5067ec4a86fa67fe8698a69cb043e81f3df4c6` (CI `2/2 PASS`): ochrona Prototype Pollution, zaostrzony filtr SSRF (IPv4/IPv6), dynamiczny `/sitemap.xml`, kontrola `scheduled_at` cache + ETag/304, wyszukiwanie z polskimi znakami i poprawka UX `#41`, fallback miniatur YouTube, nagłówki `301`/`404` oraz synchronizacja `?v=20261222`.
3. **PR #48 (`fix/harness-ops-docs-partystage-rfc`)** — scalony jako `77fc16c7f6c6dd1a2da019ddaf2b1d77ed1e2c5d` (CI `4/4 PASS` z bramką `Harness, Security & CMS Stress Tests` dla macierzy Node 20/22): izolacja grup systemd, utwardzenie DR/rollback/backup z redakcją URL-i z poświadczeniami, obsługa przejścia `usermod -aG swiadek-cms` w tej samej sesji (`deploy.sh`/`rollback.sh`), wieloliniowy parser `GOALS`, rozszerzone strażniki `HOLD` i `404`, pełna korekta dokumentacji i RFC PartyStage `HOLD`.
4. **Higiena serwera przed wdrożeniem (wykonana `2026-12-23`)**: zajętość `/` obniżona z `87%` do `82%` (`+2.1 GB` wolnego), usunięta martwa jednostka `failed` `/etc/systemd/system/swiadek-historia-technologii.service`, `systemctl --failed` = `0`, `/usr/local/sbin/swiadek-healthcheck.sh` = `HEALTHY` (exit `0`).

### 2. Zakres prac Etapu 2B (SEO/GEO + Nginx + Harness `v1.3.0`) — stan przed scaleniem i wdrożeniem produkcyjnym
- **Nginx (`deploy/nginx/swiadek-dziejow.pl.conf`)**: dodano `text/markdown` do `gzip_types`, proxy `location = /llms.txt` i `location = /llms-full.txt` -> `http://127.0.0.1:3004` (z `swiadek-security-headers.conf`, `swiadek-proxy-hide-sec.conf`, `proxy_http_version 1.1`, `Connection ""`) oraz jawne bloki `location = /robots.txt` i `location = /sitemap-pages.xml` z `Cache-Control: public, max-age=3600` i nagłówkami bezpieczeństwa.
- **Harness `v1.3.0` (`.harness/spec.json`, `scripts/check-harness.mjs`, `scripts/deploy.test.mjs`)**:
  - Kontrakty `analytics` (`mumro_goal_budget: 20`, `reserved_goals: ["outbound_partystage_click"]`) i `seo_geo` (`canonical_origin`, `required_ai_crawlers`, `required_cms_discovery_routes`, `required_static_pages`), wymagane `dev-server.js`, `tests/e2e/portal.spec.mjs`, `html/robots.txt`, `html/sitemap-pages.xml`.
  - Kontrola spójności `?v=` dla `/assets/sd-analytics.js` i istnienia wszystkich lokalnych zasobów `/assets/...`, parytet tras CMS Nginx ↔ `dev-server.js` ↔ `articles-cms/server.js`, kontrola `add_header` w blokach `if (...)`, `proxy_http_version 1.1` / zakaz `Upgrade` na upstreamach HTTP-only, dyrektywy `swiadek-static-csp.conf`, walidacja `html/robots.txt`, JSON-LD (`@id/#organization` + `publishingPrinciples`), metadanych SEO/GEO statycznych stron, `html/sitemap-pages.xml`, zakaz przywracania legacy plików (`articles-cms/data/articles.json`, `deploy/historia-technologii-shell/**`), wykrywanie refresh tokenów Google OAuth (`1//...`), walidacja `articles.seed.json` oraz rozszerzony strażnik `HOLD` (w tym `articles-cms/llms-catalog.js`).
- **Smoke-test (`scripts/smoke-test.mjs`)**: weryfikacja `GET /llms.txt` i `GET /llms-full.txt` (`200`, `text/markdown`, brak `noindex`, `# Świadek Dziejów`, brak `<script>`), `GET /robots.txt` (boty AI + `Sitemap`), dynamicznego `<lastmod>` w `/sitemap.xml`, wzbogaconego RSS 2.0 (`xmlns:atom`, `atom:link rel="self"`, `lastBuildDate`), ujednoliconego `@graph` JSON-LD artykułu, nagłówków `404` CMS (`X-Robots-Tag: noindex`, `Cache-Control: no-store`) oraz parytetu wyszukiwania z polskimi znakami (`#41`).
- **Wdrożenie produkcyjne i smoke-test na żywo**: **OCZEKUJE** na scalenie wszystkich 3 gałęzi Etapu 2B (`feat/geo-cms-part`, `feat/geo-frontend-part`, `feat/geo-harness-part`), pomyślne CI oraz atomowe wykonanie `./scripts/deploy.sh --dry-run` -> `./scripts/deploy.sh --with-system` (produkcja nadal pracuje na sprzed-wdrożeniowym `9b4dfe4` do czasu wykonania wdrożenia).

---

## Raport odbiorczy fali audytu i utwardzenia ekosystemu — 2026-12-22 (`fix/harness-ops-docs-partystage-rfc`)

**Data / agent / zakres:** `2026-12-22` · Rój agentów Antigravity (Faza 1 niezależnego audytu + Faza 2 wdrożeń w izolowanych gałęziach PR) · `RolePlayingTech/swiadek-dziejow.pl` (szczegółowy raport audytu: [`docs/agent/audit-2026-12-22.md`](./audit-2026-12-22.md); RFC integracji gry: [`docs/agent/rfc-partystage-integration.md`](./rfc-partystage-integration.md))

> **Korekta integralności poprzedniego handoffu (2026-12-01):** audyt z `2026-12-22` wykrył w starszej wersji tego pliku poważne błędy operacyjne (błędna liczba iteracji PBKDF2 `250k` zamiast faktycznych **`210 000`**, nieistniejące ścieżki katalogów backupu, nieistniejąca domena trackera, 4 fikcyjne tytuły artykułów oraz nieistniejący skrypt healthcheck). Poniżej znajdują się wyłącznie zweryfikowane na kodzie i hoście fakty oraz rzeczywiste ścieżki operacyjne.

### 1. Zweryfikowana mapa produkcyjna ekosystemu (stan na `2026-12-22`, przed wdrożeniem PR-ów Fazy 2)

| Moduł / Domena | Repozytorium GitHub (`RolePlayingTech/*`) | Ochrona `main` | Produkcyjny `main` SHA | Ścieżka / Serwis na serwerze Hetzner (`nbg1`) |
| :--- | :--- | :---: | :--- | :--- |
| **Portal główny + Articles CMS + Nginx** (`https://swiadek-dziejow.pl/`) | `swiadek-dziejow.pl` *(PUBLIC)* | `protected=true` | `9b4dfe441cadaf7bd0202cdb6ce5ee235656a41c` *(merge `PR #33`)* | `/var/www/swiadek-dziejow.pl` (Node `v20.20.2` LTS) + `swiadek-dziejow-articles.service` (`127.0.0.1:3004`); dane: `/var/lib/swiadek-dziejow-articles/articles.json` (**18 opublikowanych artykułów**) |
| **Historia Technologii** (`https://swiadek-dziejow.pl/historia-technologii`) | `swiadek-dziejow-historia-technologii` *(PUBLIC)* | `protected=true` | `650ffc5` *(PR `#1` `epochs-stream`)* | `/var/www/swiadek-dziejow.pl/html/historia-technologii/` (Astro 5 SSG: oś główna + 10 podstron epok + `sitemap.xml`; usługa `:3003` wycofana — zaległa jednostka `failed` na hoście do usunięcia przez ops) |
| **Historia Polski** (`https://swiadek-dziejow.pl/historia-polski/`) | `swiadek-dziejow-historia-polski` *(PRIVATE)* | `protected=false` (`#27`) | `9c91aea` *(eksport kodu `bd81f50`)* | `/var/www/swiadek-dziejow.pl/html/historia-polski/` (Next.js static export: 23 trasy + `sitemap-historia-polski.xml`) |
| **Atlas Historii Świata 3D** (`https://atlas.swiadek-dziejow.pl/`) | `atlas-swiadek-dziejow` *(PRIVATE)* | `protected=false` (`#27`) | `81c1c4e` *(kod `e911848`)* | `/var/www/atlas.swiadek-dziejow.pl/html/` (Vite + `globe.gl`, 167 wydarzeń, `sw.js`, `/404.html`, brak `deploy-manifest.json`) |
| **Milionerzy bez Chleba 1923** (`https://swiadek-dziejow.pl/milionerzy-1923`) | `swiadek-dziejow-milionerzy-1923` *(PUBLIC)* | `protected=true` | `6b82c699435e43cb16387050a1357a2861c0f1b9` | `/var/www/swiadek-milionerzy-1923` + `swiadek-milionerzy-1923.service` (`127.0.0.1:3006`, Next.js `16.4.5` standalone, dane: `persistent-data/`) |
| **Wielki Trebusz 3D** (`https://swiadek-dziejow.pl/wielki-trebusz`) | `swiadek-dziejow-wielki-trebusz` *(PUBLIC)* | `protected=true` | `d05d97b6d4c6f8d46c9f8372ed09034d5d90bd5e` | `/var/www/swiadek-wielki-trebusz` + `swiadek-wielki-trebusz.service` (`127.0.0.1:3007`, Next.js `16.4.5` + R3F standalone, dane: `/var/lib/swiadek-wielki-trebusz`) |
| **Zaszyfrowane Backupy Offsite 3-2-1** | `swiadek-dziejow-backups` *(PRIVATE)* | — | Dzienny push `2026-12-22T03:31Z` | `/mnt/HC_Volume_105684829/backups/daily/` -> `AES-256-CBC PBKDF2` (**`210 000`** iteracji) `swiadek-daily-20261222T033152Z.tar.gz.enc` (`18` artykułów, `offsite_ok: true`) |
| **Toolkit produkcji wideo** | `swiadek-production-kit` *(PUBLIC)* | `protected=true` | `1cc3ebc9` | Poza serwerem WWW (CI + `check-secrets.mjs`) |

### 2. Zakres prac gałęzi `fix/harness-ops-docs-partystage-rfc` (obszar harness/ops/DR/docs)
- **Naprawa i aktualizacja dokumentacji**: poprawiona procedura DR (`-iter 210000`, realne ścieżki backupów i healthchecka), usunięte błędne odniesienia do `:3003` i nieistniejących ścieżek API z `AGENTS.md`, `README.md`, `deployment.md`, `testing.md`, `security.md`, `decisions.md`, `hosting-benchmark.md`, `audit-2026-12-01.md`, `raport-koncowy-2026-12-01.md`, `analytics-mumro.md`; dodano [`audit-2026-12-22.md`](./audit-2026-12-22.md), [`rfc-partystage-integration.md`](./rfc-partystage-integration.md) i [`historical-taxonomy.schema.json`](./historical-taxonomy.schema.json).
- **Bezpieczeństwo systemd, Nginx i skryptów DR/ops**:
  - `deploy/systemd/swiadek-{dziejow-articles,milionerzy-1923,wielki-trebusz}.service`: eliminacja wspólnej `Group=admin` na rzecz dedykowanych grup usług (`Group=swiadek-cms`, `Group=swiadek-milionerzy`, `Group=swiadek-trebusz`) + `usermod -aG` w `scripts/deploy.sh` + utwardzenie (`CapabilityBoundingSet=`, `RestrictAddressFamilies=`, `RestrictNamespaces=true`, `SystemCallArchitectures=native`, `ProtectClock=true`, `UMask=0007`).
  - `scripts/rollback.sh`: zawężony glob usuwania unitów (`swiadek-*.service` / `swiadek-*.timer`), zachowujący katalogi drop-in `swiadek-*.service.d/` pod `set -e`.
  - Usunięcie martwego katalogu `deploy/historia-technologii-shell/` i odniesień w `scripts/deploy.sh`/`rollback.sh`.
  - `scripts/ops/swiadek-restore-drill.sh`: `mktemp -d` (`0700`), ścisła walidacja `ENC_REL` przeciw path traversal, `--no-same-owner` przy `tar`.
  - `scripts/ops/swiadek-backup.sh`: jawne logowanie błędów wysyłki offsite (z redakcją tokenów), zapis `"offsite_ok": false` i wyjście z kodem `1` przy awarii pusha.
  - `scripts/ops/swiadek-healthcheck.sh`: usunięcie legacy `:3003`, kontrola ważności certyfikatów TLS (`>= 21 dni` dla `swiadek-dziejow.pl` i `atlas.swiadek-dziejow.pl`) oraz kontrola jednostek `swiadek-*.service` w stanie `failed`.
  - `scripts/backup-articles.mjs`: obowiązkowa weryfikacja `.sha256` w `--verify` i `--restore` oraz blokada `.lock` przy `--restore` i `--migrate-to`.
  - `deploy/nginx/swiadek-dziejow.pl.conf`: `location = /sitemap.xml` proxujące do `127.0.0.1:3004/sitemap.xml` (do wdrożenia wraz z PR CMS `#35`) oraz zamiana zbędnego `Connection 'upgrade'` na `Connection ""` dla HTTP-only upstreamów `:3006`/`:3007`.
- **Rozbudowa harnessu i CI (`.harness/spec.json`, `scripts/check-harness.mjs`, `.github/workflows/test.yml`, `scripts/deploy.test.mjs`)**:
  - Parser `extractLocationBlocks` odporny na komentarze `#`, cudzysłowy i kwantyfikatory regex `{m,n}`, kontrola `swiadek-proxy-hide-sec.conf` przy `proxy_pass` i `limit_req` przy `/api/`.
  - Reguły `bash -n`, zakaz `Group=admin` + wymóg dyrektyw hardeningowych, zakaz przestarzałych/błędnych ścieżek w `docs/agent/*.md`, zakaz analityki na `404.html`, strażnik `HOLD` PartyStage, spójność `ALLOWED_ANALYTICS_GOALS` (`server.js`) ↔ `GOALS` (`sd-analytics.js`), rozszerzone `SECRET_PATTERNS` i pełny skan plików tekstowych łącznie z `html/historia-polski/_next/`.
  - Macierz CI Node `20` (produkcja) + `22`, `bash -n` i `npm audit --omit=dev`.

### 3. Zweryfikowane procedury kopii zapasowych, monitoringu i rollbacku

- **Kopie zapasowe 3-2-1 i monitoring produkcyjny**:
  - Lokalne archiwa dzienne w `/mnt/HC_Volume_105684829/backups/daily/` (`0700`/`0600`) są szyfrowane poleceniem `openssl enc -aes-256-cbc -pbkdf2 -iter 210000 -salt` (klucz `/etc/swiadek-backup.key`, `0400`) i wypychane do `RolePlayingTech/swiadek-dziejow-backups` przez `swiadek-backup.timer` (`scripts/ops/swiadek-backup.sh`).
  - Lokalne migawki JSON bazy CMS ze skrótem `.sha256` są zapisywane w `/var/lib/swiadek-dziejow-articles/backups/` przez `scripts/backup-articles.mjs`.
  - Skrypt `scripts/ops/swiadek-healthcheck.sh` (`/usr/local/sbin/swiadek-healthcheck.sh`, `swiadek-healthcheck.timer` co 5 min) kontroluje `7` endpointów HTTPS, ważność certyfikatów TLS (`>= 21 dni` dla obu domen), brak jednostek `swiadek-*.service` w stanie `failed`, zajętość `/` i `/mnt/HC_Volume_105684829` (`< 85%`), świeżość i status `offsite_ok: true` ostatniego backupu oraz opcjonalny `ALERT_WEBHOOK_URL` z `/etc/swiadek-healthcheck.env`.
- **Zweryfikowana procedura natychmiastowego rollbacku i odtworzenia DR**:
  - Cofnięcie kodu portalu i konfiguracji systemowej: `./scripts/rollback.sh <TARGET_SHA> [--restore-nginx <STAMP>]` w `/var/www/swiadek-dziejow.pl`.
  - Pełne odszyfrowanie archiwum offsite DR (uwaga na dokładną liczbę iteracji **`210000`** i flagę `--no-same-owner`!):
    ```bash
    DR_DIR="$(mktemp -d /tmp/swiadek-restore.XXXXXX)" && chmod 0700 "$DR_DIR"
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 210000 -pass file:/etc/swiadek-backup.key \
      -in <plik.tar.gz.enc> | tar --no-same-owner -xzf - -C "$DR_DIR"
    (cd "$DR_DIR" && sha256sum -c SHA256SUMS)
    ```
  - Odtworzenie samej bazy artykułów CMS z migawki zweryfikowanej `.sha256` (z automatycznym `.lock`):
    ```bash
    node scripts/backup-articles.mjs --restore /var/lib/swiadek-dziejow-articles/backups/<migawka.json> \
      --target /var/lib/swiadek-dziejow-articles/articles.json && \
      sudo systemctl restart swiadek-dziejow-articles
    ```
  - Nieinwazyjne ćwiczenie DR na żywo: `sudo ./scripts/ops/swiadek-restore-drill.sh`.

### 4. Otwarte bramki zewnętrzne i decyzje właściciela (stan `2026-12-22`)
- **P0 Security (właściciel):** unieważnienie historycznego tokena Meta (`atlas-swiadek-dziejow#1`), usunięcie historycznego klucza GCP (`swiadek-dziejow-historia-polski#4`), odnowienie / przełączenie Google Drive OAuth WS4 na `In production` przed wygaśnięciem `2026-12-24 07:56Z` (`mumro#1387`, `#1255`).
- **P0/P1 Operacje hosta (wymagają zatwierdzenia operatora):** zwolnienie miejsca na `/` (obecnie `84%` wobec progu `85%`), usunięcie martwej jednostki `failed` `/etc/systemd/system/swiadek-historia-technologii.service`, decyzja ws. off-topic artykułu `#18` (`bitcoin-runal-...`, `mumro#1263`, `swiadek-dziejow.pl#38`) oraz lokalnej niezescalonej gałęzi `feat/youtube-seo-hub`.
- **P1 Bramki zewnętrzne:** zebranie 28-dniowego baseline GSC (`swiadek-dziejow.pl#1`), ochrona `main` na prywatnych repo Atlas/Historia Polski (`swiadek-dziejow.pl#27`), domknięcie diagnostyki POST i weekly digest po stronie Mumro (`swiadek-dziejow.pl#18`, `mumro#1418`, `#591`).
- **PartyStage (`Wehikuł czasu`):** twardy `HOLD` do ukończenia v0, RC 13/13, playtestów właściciela i jawnego `GO` (`party-games-platform#117`/`#129`, [`rfc-partystage-integration.md`](./rfc-partystage-integration.md)).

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
