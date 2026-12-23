# Handoff — raporty odbiorcze i szablon wykonania zadania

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
