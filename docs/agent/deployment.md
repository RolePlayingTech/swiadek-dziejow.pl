# Wdrożenia, backup, monitoring i rollback (`deployment.md`)

## 1. Architektura uruchomieniowa na serwerze Hetzner
- **Katalog kodu portalu**: `/var/www/swiadek-dziejow.pl` (gałąź `main`).
- **Publiczny katalog statyczny Nginx**: `/var/www/swiadek-dziejow.pl/html`.
- **Usługa CMS artykułów**: `swiadek-dziejow-articles.service` (`127.0.0.1:3004`, plik środowiskowy `/etc/swiadek-dziejow-articles.env`).
- **Trwałe dane artykułów CMS**: `/var/lib/swiadek-dziejow-articles/articles.json` (kopie zapasowe w `/var/lib/swiadek-dziejow-articles/backups/` oraz cykliczne kopie na wolumenie `/mnt/HC_Volume_105684829/backups/daily/`).
- **Aplikacje satelitarne za Nginx**:
  - `127.0.0.1:3003` — `swiadek-historia-technologii.service` (`/historia-technologii`)
  - `127.0.0.1:3006` — `swiadek-milionerzy-1923.service` (`/milionerzy-1923`)
  - `127.0.0.1:3007` — `swiadek-wielki-trebusz.service` (`/wielki-trebusz`)
  - `atlas.swiadek-dziejow.pl` — statyczna SPA w `/var/www/atlas.swiadek-dziejow.pl/html`

## 2. Standardowa procedura wdrożenia (`scripts/deploy.sh`)

1. **Test próbny (preflight bez zmian produkcyjnych):**
   ```bash
   ./scripts/deploy.sh --dry-run
   ```
2. **Standardowe wdrożenie zmian HTML/CSS/JS/CMS:**
   ```bash
   ./scripts/deploy.sh
   ```
   Skrypt automatycznie:
   - uruchamia `node scripts/check-harness.mjs` oraz `npm test`,
   - wykonuje zweryfikowany sumą SHA-256 backup `/var/lib/swiadek-dziejow-articles/articles.json`,
   - pobiera `origin/main` i wykonuje bezpieczny `git merge --ff-only origin/main`,
   - zapisuje `html/deploy-manifest.json` z dokładnym `git_sha`, `previous_sha` i czasem wdrożenia (`noindex`),
   - restartuje `swiadek-dziejow-articles.service`,
   - wykonuje pełny `scripts/smoke-test.mjs` na wszystkich trasach, przekierowaniach 301, 404, nagłówkach HSTS/CSP i upstreamach `3003/3004/3006/3007` + Atlasie.
3. **Wdrożenie obejmujące także aktualizację jednostek systemd lub konfiguracji Nginx:**
   ```bash
   ./scripts/deploy.sh --with-system
   ```
   Archiwizuje dotychczasowe pliki z `/etc/nginx/sites-available/` w `/var/backups/swiadek-nginx/`, instaluje snippety bezpieczeństwa oraz vhosty, waliduje `sudo nginx -t` i przeładowuje Nginx.

## 3. Jednokomendowy Rollback (`scripts/rollback.sh`)

Powrót do poprzedniego commita zapisanego w `html/deploy-manifest.json`:
```bash
./scripts/rollback.sh
```
Lub powrót do wskazanego SHA wraz z odtworzeniem snapshotu artykułów i kopii Nginx:
```bash
./scripts/rollback.sh <TARGET_SHA> \
  --restore-articles /var/lib/swiadek-dziejow-articles/backups/articles-<STAMP>.json \
  --restore-nginx <STAMP>
```

## 4. Publikacja nowych artykułów bez udziału Mumro
1. Wgraj zoptymalizowane ilustracje `.webp` (`800–1200 px`) oraz kartę `.jpg` (`1200x630` pod OpenGraph) do `html/assets/articles/`.
2. Wykonaj snapshot bazy: `node scripts/backup-articles.mjs`.
3. Dopisz lub zaktualizuj rekord w `/var/lib/swiadek-dziejow-articles/articles.json` (`"status": "published"`, z unikalnym `external_id`, `slug`, `metadata.topic`, `metadata.og_image`, opcjonalnie `metadata.seo_title`, `metadata.meta_description`, `metadata.video`, `metadata.faq`) i zapisz plik atomowo (CMS wykryje zmianę `mtimeMs` automatycznie bez restartu).
4. Zweryfikuj publiczny URL, JSON-LD i mapę witryny poleceniem `npm run smoke`.

## 5. Gotowość pod Google Search Console (`Issue #1`)
- Mapa główna `https://swiadek-dziejow.pl/sitemap.xml` spina `sitemap-pages.xml` i `/artykuly-historyczne/sitemap.xml` z deterministycznymi polami `<lastmod>`.
- Aby podłączyć usługę domenową w Google Search Console (obejmującą `swiadek-dziejow.pl` oraz `atlas.swiadek-dziejow.pl`), właściciel dodaje w panelu DNS domeny rekord `TXT` wygenerowany przez GSC (`google-site-verification=...`), a następnie zgłasza `https://swiadek-dziejow.pl/sitemap.xml`.
