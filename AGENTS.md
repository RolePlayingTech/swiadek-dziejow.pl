# Świadek Dziejów — instrukcje dla agentów (`AGENTS.md`)

> Przed rozpoczęciem pracy przeczytaj [aktualny audyt ekosystemu (2026-12-22)](docs/agent/audit-2026-12-22.md), [mapę historyczną (2026-12-01)](docs/agent/audit-2026-12-01.md), [RFC integracji PartyStage (HOLD)](docs/agent/rfc-partystage-integration.md) oraz przewodniki: [wdrożenia](docs/agent/deployment.md), [bezpieczeństwo](docs/agent/security.md), [testowanie](docs/agent/testing.md) i [analityka Mumro](docs/agent/analytics-mumro.md). Reguły kontraktu weryfikuje `npm run check:harness` (`.harness/spec.json`).

## 1. Zakres i źródła prawdy
- **To repozytorium (`RolePlayingTech/swiadek-dziejow.pl`, PUBLIC, `protected=true`)**: statyczne strony portalu w `html/`, bez-zależnościowy serwis Node.js `articles-cms/` (`127.0.0.1:3004`, Node `20 LTS`), konfiguracja Nginx w `deploy/nginx/`, jednostki i timery systemd w `deploy/systemd/` oraz skrypty operacyjne i DR w `scripts/`.
- **Dane produkcyjne CMS**: żywa baza artykułów znajduje się na serwerze poza repozytorium w `/var/lib/swiadek-dziejow-articles/articles.json` (`ARTICLES_DATA_DIR`, lokalne migawki w `/var/lib/swiadek-dziejow-articles/backups/`). Lokalny podgląd `npm run dev` korzysta z izolowanego katalogu `articles-cms/.local-data/` inicjalizowanego z `articles-cms/fixtures/articles.seed.json`. Nigdy nie nadpisuj produkcyjnej bazy plikiem z Git.
- **Historia Polski (`/historia-polski/`)**: kod źródłowy leży w prywatnym repozytorium `RolePlayingTech/swiadek-dziejow-historia-polski`; katalog `html/historia-polski/` jest statycznym eksportem Next.js. Nie edytuj ręcznie zminifikowanych chunków JS.
- **Historia Technologii (`/historia-technologii`)**: publiczne repozytorium `RolePlayingTech/swiadek-dziejow-historia-technologii` (Astro 5 SSG, `protected=true`), serwowane bezpośrednio przez Nginx ze statycznego eksportu w `html/historia-technologii/` (dawny demon Node został wycofany w `#21`). Nie edytuj ręcznie wygenerowanych artefaktów bez synchronizacji ze źródłami.
- **Atlas (`atlas.swiadek-dziejow.pl`)**: prywatne repozytorium `RolePlayingTech/atlas-swiadek-dziejow` (Vite + `globe.gl`), serwowane z `/var/www/atlas.swiadek-dziejow.pl/html`.
- **Milionerzy 1923 (`/milionerzy-1923`)**: `RolePlayingTech/swiadek-dziejow-milionerzy-1923` (`127.0.0.1:3006`, `User=swiadek-milionerzy`, `Group=swiadek-milionerzy`, dane w `/var/www/swiadek-milionerzy-1923/persistent-data/`).
- **Wielki Trebusz (`/wielki-trebusz`)**: `RolePlayingTech/swiadek-dziejow-wielki-trebusz` (`127.0.0.1:3007`, `User=swiadek-trebusz`, `Group=swiadek-trebusz`, dane w `/var/lib/swiadek-wielki-trebusz`).
- **Kopie zapasowe DR 3-2-1 i narzędzia**: zaszyfrowane kopie offsite (`AES-256-CBC PBKDF2`, `210 000` iteracji) trafiają do prywatnego `RolePlayingTech/swiadek-dziejow-backups`; poza serwerem WWW utrzymywany jest również toolkit produkcyjny `RolePlayingTech/swiadek-production-kit`.

## 2. Rzeczywiste komendy w tym repozytorium
- `npm run dev` — lokalny serwer portalu (`http://127.0.0.1:8080`) + potomny CMS (`:3004`) na izolowanych danych lokalnych.
- `npm test` — `check:harness` + testy jednostkowe/bezpieczeństwa/współbieżności CMS (`articles-cms/server.test.js`) + testy atomowego wdrożenia, rollbacku i backupu (`scripts/deploy.test.mjs`).
- `npm run test:e2e` — testy przeglądarkowe Playwright E2E (desktop `1440x900` + mobile `390x844`/`320x640`, nawigacja, wyszukiwarka/tagi, `axe-core` WCAG 2.1 A/AA, przekierowania 301 i 404).
- `npm run check:harness` — weryfikacja `.harness/spec.json`, składni `bash -n`, reguł Nginx (`add_header`, `proxy_hide_header`, `limit_req`), izolacji systemd (zakaz `Group=admin`), spójności celów analityki, braku analityki na `404.html`, strażnika HOLD PartyStage oraz skanu przeciw wyciekowi sekretów.
- `npm run smoke -- --base-url http://127.0.0.1:8080` — szybki smoke-test HTTP/SEO/CSP (z `--check-upstreams --require-hsts` po wdrożeniu).
- `bash -n scripts/*.sh scripts/ops/*.sh` — weryfikacja składni skryptów wdrożeniowych i operacyjnych.
- `./scripts/deploy.sh [--dry-run] [--with-system]` oraz `./scripts/rollback.sh [TARGET_SHA]` — atomowe wdrożenie z weryfikacją w `git worktree`, backupem i auto-rollbackiem.

## 3. Zasady bezpieczeństwa, prywatności i pracy wieloagentowej
- Pracuj na osobnych gałęziach od `origin/main` i otwieraj PR z rzeczywistymi wynikami testów; nie wykonuj `push --force` ani bezpośrednich zmian na produkcyjnym `/var/www/` bez zatwierdzenia i zweryfikowanego backupu.
- **Zero sekretów w repozytorium, logach, commitach i opisach PR.** Sekret `MUMRO_CMS_SECRET` rezyduje wyłącznie w `/etc/swiadek-dziejow-articles.env`, klucze HMAC gier w `/etc/swiadek-milionerzy-1923.env` i `/etc/swiadek-wielki-trebusz.env`, a klucz szyfrowania backupu w `/etc/swiadek-backup.key` (`0400`).
- Zachowaj 100% istniejących publicznych adresów URL artykułów (w razie jawnej zmiany sluga utrzymuj `301` z `previous_slugs`).
- **Kontrakt integracji Mumro i analityki**: Mumro nie jest wymagane do publikacji treści na portalu — artykuły można dodawać bezpośrednio do produkcyjnego pliku JSON CMS (z ilustracjami w `html/assets/articles/`), zachowując zgodność `/api/mumro/articles`, first-party metryk `POST/GET /api/mumro/article-metrics` i skryptu `wa_DRu7oiXMoXiW117JsnANN4fb`.
- **PartyStage (`Wehikuł czasu`) — stan `HOLD`**: dopóki `.harness/spec.json` (`partystage_integration.status`) wynosi `"HOLD"`, nie dodawaj publicznych banerów ani linków promocyjnych do `partystage.pl`/`partystage.fun` w `html/` (zob. [RFC PartyStage](docs/agent/rfc-partystage-integration.md)).
- Po zakończeniu zadania wypełnij [szablon handoffu](docs/agent/handoff.md) i w razie zmian architektonicznych dopisz wpis do [logu decyzji](docs/agent/decisions.md). Nigdy nie oznaczaj testu jako `PASS`, jeśli wykonano jedynie analizę statyczną.

## Osąd techniczny i malejące korzyści

- Zacznij od realnego wymagania, błędu lub udokumentowanego ryzyka. Wybieraj najprostsze niezawodne rozwiązanie zgodne z istniejącymi wzorcami; preferencja stylistyczna nie jest błędem.
- Przed nietrywialnym refaktorem, nową abstrakcją, zależnością lub dodatkowym zabezpieczeniem oceń konkretną korzyść, prostszą alternatywę (również brak zmiany) i koszt utrzymania oraz regresji. Nie cofaj uzasadnionych decyzji poprzedniego agenta bez nowych dowodów.
- W audycie oddziel błędy i istotne ryzyka od opcjonalnych pomysłów. Nie wymyślaj problemów ani nie wdrażaj automatycznie wszystkich sugestii. Preferuj skupione zmiany i testy proporcjonalne do ryzyka.
- Zakończ iterację po spełnieniu kryteriów akceptacji i obowiązujących bramek jakości, gdy brak istotnej dalszej korzyści. W istniejącym PR/handoff krótko uzasadnij zakończenie lub odłóż zasadne dalsze prace. Audyt bez zmian jest poprawnym wynikiem.
- Nie oznacza to pomijania wymaganych testów, bezpieczeństwa, poprawności, dostępności, integralności danych, uzgodnionych prac architektonicznych ani zgód. Autonomia obejmuje decyzję, czego nie zmieniać.
- Zachowaj dokładność historyczną, źródła, kontrakty CMS i istniejące bramki wdrożeniowe.
