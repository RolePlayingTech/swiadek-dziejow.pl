# Wdrożenia, backup 3-2-1, monitoring i rollback (`deployment.md`)

## 1. Architektura uruchomieniowa na serwerze Hetzner (`nbg1`)
- **Katalog kodu portalu**: `/var/www/swiadek-dziejow.pl` (gałąź `main`, Node `v20.20.2` LTS).
- **Publiczny katalog statyczny Nginx**: `/var/www/swiadek-dziejow.pl/html` (w tym statyczne eksporty `/historia-polski/` oraz `/historia-technologii/`).
- **Usługa CMS artykułów**: `swiadek-dziejow-articles.service` (`127.0.0.1:3004`, dedykowany nieuprzywilejowany użytkownik `swiadek-cms` i dedykowana grupa `swiadek-cms`, `ProtectHome=true`, `CapabilityBoundingSet=`, plik środowiskowy `/etc/swiadek-dziejow-articles.env`). Operator `admin` należy do grup uzupełniających usług (`usermod -aG swiadek-cms admin`) — usługi nie współdzielą grupy `admin`.
- **Trwałe dane artykułów CMS**: `/var/lib/swiadek-dziejow-articles/articles.json` (lokalne migawki w `/var/lib/swiadek-dziejow-articles/backups/`, codzienne archiwa na wolumenie `/mnt/HC_Volume_105684829/backups/daily/` oraz szyfrowane kopie offsite AES-256 w prywatnym repozytorium `RolePlayingTech/swiadek-dziejow-backups`).
- **Dynamiczny indeks `/sitemap.xml`**: `deploy/nginx/swiadek-dziejow.pl.conf` kieruje `location = /sitemap.xml` przez `proxy_pass http://127.0.0.1:3004/sitemap.xml` (z `swiadek-security-headers.conf` i `swiadek-proxy-hide-sec.conf`), aby `<lastmod>` podmapy `/artykuly-historyczne/sitemap.xml` odświeżało się automatycznie po publikacji artykułów (`#35`; wdrożenie konfiguracji Nginx wymaga jednoczesnej obecności trasy `/sitemap.xml` w `articles-cms/server.js`).
- **Aplikacje satelitarne**:
  - `/historia-polski/` — statyczny eksport Next.js z `RolePlayingTech/swiadek-dziejow-historia-polski` w `/var/www/swiadek-dziejow.pl/html/historia-polski/`
  - `/historia-technologii` — czysty statyczny eksport Astro 5 SSG z `RolePlayingTech/swiadek-dziejow-historia-technologii` w `/var/www/swiadek-dziejow.pl/html/historia-technologii/` (dawna usługa standalone została wycofana w `#21`)
  - `127.0.0.1:3006` — `swiadek-milionerzy-1923.service` (`/milionerzy-1923`, użytkownik `swiadek-milionerzy`, grupa `swiadek-milionerzy`, dane w `/var/www/swiadek-milionerzy-1923/persistent-data`)
  - `127.0.0.1:3007` — `swiadek-wielki-trebusz.service` (`/wielki-trebusz`, użytkownik `swiadek-trebusz`, grupa `swiadek-trebusz`, dane w `/var/lib/swiadek-wielki-trebusz`)
  - `atlas.swiadek-dziejow.pl` — statyczna aplikacja 3D w `/var/www/atlas.swiadek-dziejow.pl/html`

## 2. Atomowa procedura wdrożenia (`scripts/deploy.sh`)

1. **Test próbny (weryfikacja docelowego SHA z `origin/main` w izolowanym `git worktree` bez zmian produkcyjnych):**
   ```bash
   ./scripts/deploy.sh --dry-run
   ```
2. **Standardowe wdrożenie zmian HTML/CSS/JS/CMS:**
   ```bash
   ./scripts/deploy.sh
   ```
   Skrypt automatycznie:
   - pobiera `origin/main` i uruchamia `node scripts/check-harness.mjs` oraz `npm test` **na pobranym docelowym SHA w tymczasowym `git worktree` jeszcze przed jakąkolwiek modyfikacją katalogu `/var/www/swiadek-dziejow.pl`**,
   - wykonuje zweryfikowany sumą SHA-256 backup `/var/lib/swiadek-dziejow-articles/articles.json` (nigdy nie nadpisując żywej bazy plikiem z repozytorium),
   - wykonuje `git merge --ff-only` i zapisuje `html/deploy-manifest.json` (`noindex`),
   - restartuje `swiadek-dziejow-articles.service` i uruchamia pełny `scripts/smoke-test.mjs`,
   - **w razie niepowodzenia walidacji lub `smoke-test.mjs` automatycznie wycofuje kod, `deploy-manifest.json`, konfigurację Nginx i jednostki systemd do poprzedniego sprawnego SHA (`auto_rollback`), pozostawiając produkcyjną bazę `articles.json` oraz katalogi drop-in `swiadek-*.service.d/` nienaruszone**.
3. **Wdrożenie obejmujące także aktualizację jednostek systemd, timerów, skryptów operacyjnych i konfiguracji Nginx:**
   ```bash
   ./scripts/deploy.sh --with-system
   ```
   Archiwizuje dotychczasowe pliki Nginx, snippety, jednostki `swiadek-*.{service,timer}` oraz skrypty `/usr/local/sbin/swiadek-*.sh` w `/var/backups/swiadek-nginx/<STAMP>/`, zakłada brakujących użytkowników systemowych (`swiadek-cms`, `swiadek-milionerzy`, `swiadek-trebusz`) wraz z ich dedykowanymi grupami i dodaje użytkownika `admin` do grup uzupełniających (`usermod -aG`), waliduje `sudo nginx -t` przed przeładowaniem i automatycznie przywraca kopię w razie błędu.

## 3. Jednokomendowy Rollback (`scripts/rollback.sh`)

Powrót do poprzedniego commita zapisanego w `html/deploy-manifest.json`:
```bash
./scripts/rollback.sh
```
Powrót do wskazanego SHA wraz z odtworzeniem snapshotu konfiguracji systemowej/Nginx (oraz opcjonalnie bazy artykułów):
```bash
./scripts/rollback.sh <TARGET_SHA> \
  --restore-nginx <STAMP> \
  [--restore-articles /var/lib/swiadek-dziejow-articles/backups/articles-<STAMP>.json]
```
Uwaga: `scripts/rollback.sh` usuwa podczas przywracania wyłącznie pliki `swiadek-*.service` oraz `swiadek-*.timer` (nie rusza katalogów drop-in `swiadek-*.service.d/`). `scripts/backup-articles.mjs --restore` wymaga poprawnego pliku kontrolnego `.sha256` oraz zakłada plik blokady `.lock` na czas atomowej podmiany.

## 4. Strategia Backupu 3-2-1 i Test Odtworzenia (`#28`)
- **Jednostka cykliczna**: `deploy/systemd/swiadek-backup.timer` (`03:30 UTC` codziennie, retencja 14 dni) uruchamia `/usr/local/sbin/swiadek-backup.sh` (`scripts/ops/swiadek-backup.sh`).
- **Zawartość archiwum (zero sekretów)**: `articles.json` (+ `analytics-rollup.json`), ilustracje `html/assets/articles/`, dane `swiadek-wielki-trebusz` i `milionerzy-1923/persistent-data`, manifest wdrożenia oraz konfiguracje Nginx i systemd (`SHA256SUMS` wewnątrz paczki). Pliki `/etc/*.env`, `/etc/swiadek-backup.key` oraz klucze prywatne TLS nigdy nie trafiają do archiwów.
- **3 kopie / 2 nośniki / 1 szyfrowana lokalizacja zewnętrzna**:
  1. Dane produkcyjne na dysku systemowym NVMe (`/var/lib/...`, `/var/www/...`).
  2. Lokalna kopia na osobnym wolumenie blokowym `/mnt/HC_Volume_105684829/backups/daily/swiadek-daily-<TS>.tar.gz` (`0600`).
  3. **Prawdziwy szyfrowany backup offsite**: archiwum szyfrowane kluczem symetrycznym `/etc/swiadek-backup.key` (`0400 root:root`, `AES-256-CBC` + `PBKDF2` **`210 000`** iteracji, z weryfikacją odszyfrowania w locie) i wypychane jako `.tar.gz.enc` + `.sha256` do prywatnego repozytorium zewnętrznego `RolePlayingTech/swiadek-dziejow-backups` (oraz opcjonalnie przez `OFFSITE_RCLONE_TARGET` w `/etc/swiadek-backup.env`). W razie błędu `git push` skrypt loguje szczegół błędu (bez tokenów), zapisuje `"offsite_ok": false` w `last-backup-status.json` i kończy się kodem błędu `1`.
- **Nieinwazyjny test Disaster Recovery (`scripts/ops/swiadek-restore-drill.sh`)**:
  ```bash
  sudo ./scripts/ops/swiadek-restore-drill.sh
  ```
  Tworzy izolowany katalog tymczasowy przez `mktemp -d` (`0700`), klonuje świeżą kopię z repozytorium offsite, waliduje ścieżkę `encrypted_archive` przeciw path traversal, weryfikuje sumy SHA-256, odszyfrowuje paczkę (`-iter 210000`) i rozpakowuje ją z flagą `--no-same-owner`, uruchamia tymczasową instancję `articles-cms` na wolnym porcie i mierzy rzeczywiste `RTO` oraz `RPO`.

## 5. Monitoring i Alertowanie (`swiadek-healthcheck.timer`)
- Uruchamiany co 5 minut skrypt `scripts/ops/swiadek-healthcheck.sh`:
  - sprawdza status `HTTP 200` i `TTFB` wszystkich 7 powierzchni ekosystemu oraz wykonuje jednokrotny auto-restart uszkodzonej usługi systemd,
  - kontroluje ważność certyfikatów TLS dla `swiadek-dziejow.pl` oraz `atlas.swiadek-dziejow.pl` (próg alarmowy `TLS_MIN_DAYS=21`),
  - wykrywa jednostki `swiadek-*.service` w stanie `failed`,
  - kontroluje zajętość dysków `/` oraz `/mnt/HC_Volume_105684829` (próg alarmowy `DISK_WARN_PCT=85%`),
  - weryfikuje świeżość ostatniego backupu (`<= 30h`) oraz potwierdzenie wysyłki offsite (`offsite_ok: true`) w `last-backup-status.json`,
  - w stanie `DEGRADED` wysyła powiadomienie JSON na `ALERT_WEBHOOK_URL` (konfigurowane w `/etc/swiadek-healthcheck.env` z 30-minutowym tłumieniem powtórzeń).

## 6. Publikacja nowych artykułów i Google Search Console (`#1`)
- Artykuły można publikować niezależnie od Mumro bezpośrednio w `/var/lib/swiadek-dziejow-articles/articles.json` po wcześniejszym wykonaniu `node scripts/backup-articles.mjs` i wgraniu ilustracji `.webp` + karty `1200x630` `-social.jpg` do `html/assets/articles/`.
- Mapa główna `https://swiadek-dziejow.pl/sitemap.xml` oraz `https://atlas.swiadek-dziejow.pl/sitemap.xml` są podłączone do Google Search Console (stan `ready` potwierdzony 2026-12-22; trwa zbieranie 28-dniowego baseline w `#1`).
