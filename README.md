# Świadek Dziejów

Projekt Grzegorza Stuczyńskiego / roleplayinglife, łączący historię, nowe technologie
i edukację: interaktywna Historia Polski, Historia Technologii, Atlas 3D, artykuły,
filmy, gry edukacyjne i warsztat czytania źródeł.

- Strona: https://swiadek-dziejow.pl
- Atlas 3D: https://atlas.swiadek-dziejow.pl
- YouTube: https://www.youtube.com/@swiadek_dziejow
- Autor i materiały: https://swiadek-dziejow.pl/o-projekcie

## SEO, audyty i dokumentacja

- [Audyt ekosystemu (2026-12-22)](docs/agent/audit-2026-12-22.md) · [Raport modernizacji (2026-12-01)](docs/agent/raport-koncowy-2026-12-01.md) · [Audyt SEO](docs/audyt-seo.md)
- [Instrukcje dla agentów](AGENTS.md) · [Wdrożenia i DR 3-2-1](docs/agent/deployment.md) · [Bezpieczeństwo](docs/agent/security.md) · [Testowanie](docs/agent/testing.md) · [Analityka Mumro](docs/agent/analytics-mumro.md) · [RFC PartyStage (HOLD)](docs/agent/rfc-partystage-integration.md)
- [Otwarte zadania](https://github.com/RolePlayingTech/swiadek-dziejow.pl/issues) · [Mapa witryny](https://swiadek-dziejow.pl/sitemap.xml)

## Uruchomienie lokalne

Wymagany Node.js 20 LTS lub nowszy (produkcja pracuje na Node `v20.20.2`, CI weryfikuje Node `20` i `22`). Serwery korzystają wyłącznie z modułów wbudowanych Node.js, bez zewnętrznych zależności produkcyjnych.

```bash
npm run dev
```

Strona działa pod `http://127.0.0.1:8080`. Serwer uruchamia także CMS artykułów na
porcie `3004` z izolowanym katalogiem `articles-cms/.local-data/` inicjalizowanym z `articles-cms/fixtures/articles.seed.json`. Jeśli porty są zajęte, można podać własne:

```bash
DEV_PORT=8088 CMS_PORT=3014 npm run dev
```

Przy testowaniu importu artykułów ustaw `ARTICLES_DATA_DIR` na osobny katalog,
aby nie zmieniać właściwych danych. Konfigurację integracji opisuje
[README CMS](articles-cms/README.md).

## Struktura repozytorium

| Katalog / plik | Zawartość |
| --- | --- |
| `html/index.html` | Strona główna, karty ekosystemu i wybór filmów |
| `html/o-projekcie.html` | Biogram, osobiste profile autora, opis dorobku i prywatność |
| `html/warsztat-historyczny.html` | Warsztat czytania źródeł z pytaniami, wskazówkami i drukiem |
| `html/404.html` | Dedykowana strona błędu 404 (`noindex`, zero skryptów analitycznych) |
| `html/assets/` | Style, skrypty (`home.js`, `sd-analytics.js`), fonty i ilustracje |
| `html/historia-polski/` | Statyczny eksport Next.js aplikacji Historia Polski (23 trasy) |
| `html/historia-technologii/` | Statyczny eksport Astro 5 SSG aplikacji Historia Technologii (oś + 10 epok) |
| `articles-cms/` | Serwer artykułów, walidator/sanitizer HTML oraz integracja z Mumro i `/api/mumro/article-metrics` |
| `deploy/nginx/` | Konfiguracja vhostów (`swiadek-dziejow.pl`, `atlas.swiadek-dziejow.pl`) i snippetów CSP/bezpieczeństwa |
| `deploy/systemd/` | Utwardzone jednostki usług i timery (`articles`, `milionerzy-1923`, `wielki-trebusz`, `backup`, `healthcheck`) |
| `scripts/` | `deploy.sh`, `rollback.sh`, `check-harness.mjs`, `backup-articles.mjs`, `smoke-test.mjs`, `deploy.test.mjs`, `ops/*` |
| `.harness/spec.json` | Maszynowy kontrakt repozytorium i ekosystemu weryfikowany przez `npm run check:harness` |
| `docs/agent/` | Audyty, ADR (`decisions.md`), handoffy, runbooki operacyjne, RFC PartyStage i JSON Schema taksonomii |
| `tests/e2e/` | Testy przeglądarkowe Playwright E2E + `axe-core` WCAG 2.1 A/AA |

## Mapa repozytoriów ekosystemu (`RolePlayingTech/*`)

| Moduł | Repozytorium | Widoczność | Model uruchomienia |
| --- | --- | :---: | --- |
| Portal główny + CMS | `RolePlayingTech/swiadek-dziejow.pl` | PUBLIC | Nginx + Node.js `:3004` (`swiadek-dziejow-articles.service`) |
| Historia Polski | `RolePlayingTech/swiadek-dziejow-historia-polski` | PRIVATE | Statyczny eksport Next.js → `html/historia-polski/` |
| Historia Technologii | `RolePlayingTech/swiadek-dziejow-historia-technologii` | PUBLIC | Statyczny eksport Astro 5 SSG → `html/historia-technologii/` |
| Atlas Świata 3D | `RolePlayingTech/atlas-swiadek-dziejow` | PRIVATE | Statyczna SPA Vite + `globe.gl` (`atlas.swiadek-dziejow.pl`) |
| Milionerzy 1923 | `RolePlayingTech/swiadek-dziejow-milionerzy-1923` | PUBLIC | Next.js standalone `:3006` (`swiadek-milionerzy-1923.service`) |
| Wielki Trebusz 3D | `RolePlayingTech/swiadek-dziejow-wielki-trebusz` | PUBLIC | Next.js + R3F standalone `:3007` (`swiadek-wielki-trebusz.service`) |
| Backupy DR 3-2-1 | `RolePlayingTech/swiadek-dziejow-backups` | PRIVATE | Zaszyfrowane kopie offsite (`AES-256-CBC PBKDF2`, `210 000` iter.) |
| Toolkit wideo | `RolePlayingTech/swiadek-production-kit` | PUBLIC | Narzędzia produkcji dokumentów AI (poza serwerem WWW) |

Stronę główną i podstrony statyczne edytuje się bez etapu budowania. Źródła aplikacji satelitarnych leżą w dedykowanych repozytoriach powyżej — nigdy nie edytuj ręcznie zminifikowanych chunków w `html/historia-polski/` ani `html/historia-technologii/`.

## Aktualizacja materiałów

Sekcja filmowa zawiera ręcznie wybrane materiały z kanału. Po zmianie wyboru
zaktualizuj identyfikatory filmów, tytuły, długości i miniatury w `html/index.html`.
Pochodzenie użytych miniatur opisuje [dokumentacja materiałów](docs/materialy-wideo.md).

Po zmianie CSS lub JS zaktualizuj parametr wersji `?v=` w odwołaniach HTML.
Nowe wersje grafik i fontów nazwij osobno, aby przeglądarki pobrały zmienione pliki.
Ilustracje w treści są podawane w WebP, a obrazy do podglądów udostępnień w JPG (`1200×630`).

## Wdrożenie

Nginx czyta pliki publiczne z katalogu `html/` produkcyjnego checkoutu.
Produkcyjne dane artykułów CMS rezydują poza repozytorium w `/var/lib/swiadek-dziejow-articles/articles.json` (`ARTICLES_DATA_DIR` w [jednostce systemd](deploy/systemd/swiadek-dziejow-articles.service)), dzięki czemu `git merge --ff-only origin/main` nigdy nie nadpisuje żywych publikacji.

Zalecane atomowe wdrożenie z weryfikacją docelowego SHA w izolowanym `git worktree`, backupem artykułów, manifestem SHA i automatycznym rollbackiem przy błędzie:

```bash
./scripts/deploy.sh --dry-run
./scripts/deploy.sh [--with-system]
```

Szczegółowe procedury wdrożenia, aktualizacji Nginx/systemd (`--with-system`), backupu 3-2-1, testu DR oraz rollbacku (`./scripts/rollback.sh`) opisują [instrukcja wdrożeń](docs/agent/deployment.md) oraz [AGENTS.md](AGENTS.md).

## Sprawdzenie i testy

```bash
npm run check:harness
bash -n scripts/*.sh scripts/ops/*.sh
npm test
npm run test:e2e
npm run smoke -- --base-url http://127.0.0.1:8080
```

- `npm run check:harness` weryfikuje `.harness/spec.json`, reguły Nginx (`add_header`, `proxy_hide_header`, `limit_req`), izolację systemd, `bash -n`, spójność celów analityki, zakaz analityki na `404.html`, strażnik HOLD PartyStage oraz skan sekretów we wszystkich śledzonych plikach tekstowych.
- `npm test` uruchamia `check:harness`, testy jednostkowe/bezpieczeństwa/współbieżności CMS (`articles-cms/server.test.js`) oraz testy wdrożenia, rollbacku i CLI backupu (`scripts/deploy.test.mjs`).
- `npm run test:e2e` uruchamia testy przeglądarkowe Playwright (desktop + mobile) oraz kontrolę dostępności WCAG 2.1 A/AA (`axe-core`).
