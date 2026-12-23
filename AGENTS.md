# Świadek Dziejów — instrukcje dla agentów (`AGENTS.md`)

> Przed rozpoczęciem pracy przeczytaj [mapę systemu i audyt](docs/agent/audit-2026-12-01.md) oraz szczegółowe przewodniki: [wdrożenia](docs/agent/deployment.md), [bezpieczeństwo](docs/agent/security.md) i [testowanie](docs/agent/testing.md). Reguły kontraktu weryfikuje `npm run check:harness` (`.harness/spec.json`).

## 1. Zakres i źródła prawdy
- **To repozytorium (`RolePlayingTech/swiadek-dziejow.pl`)**: statyczne strony portalu w `html/`, bez-zależnościowy serwis Node.js `articles-cms/` (`127.0.0.1:3004`), konfiguracja Nginx w `deploy/nginx/`, jednostka systemd w `deploy/systemd/` oraz skrypty operacyjne w `scripts/`.
- **Dane produkcyjne CMS**: żywa baza artykułów znajduje się na serwerze poza repozytorium w `/var/lib/swiadek-dziejow-articles/articles.json` (`ARTICLES_DATA_DIR`). Lokalny podgląd `npm run dev` korzysta z izolowanego katalogu `articles-cms/.local-data/` inicjalizowanego z `articles-cms/fixtures/articles.seed.json`. Nigdy nie nadpisuj produkcyjnej bazy plikiem z Git.
- **Historia Polski (`/historia-polski/`)**: kod źródłowy leży w prywatnym repozytorium `RolePlayingTech/swiadek-dziejow-historia-polski`; katalog `html/historia-polski/` jest statycznym eksportem Next.js. Nie edytuj ręcznie zminifikowanych chunków JS.
- **Atlas (`atlas.swiadek-dziejow.pl`)**: prywatne repozytorium `RolePlayingTech/atlas-swiadek-dziejow` (Vite + `globe.gl`), serwowane z `/var/www/atlas.swiadek-dziejow.pl/html`.
- **Milionerzy 1923 (`/milionerzy-1923`)**: `RolePlayingTech/swiadek-dziejow-milionerzy-1923` (`127.0.0.1:3006`, dane w `persistent-data/`).
- **Wielki Trebusz (`/wielki-trebusz`)**: `RolePlayingTech/swiadek-dziejow-wielki-trebusz` (`127.0.0.1:3007`, dane w `/var/lib/swiadek-wielki-trebusz`).
- **Historia Technologii (`/historia-technologii`)**: Next.js standalone na `127.0.0.1:3003` w `/var/www/historia-technologii` (zbudowany ze źródeł właściciela `C:\repos\swiadek-dziejow\technologia` — do czasu wgrania repozytorium źródłowego zgodnie z `#21` nie nadpisywać artefaktu bez backupu).

## 2. Rzeczywiste komendy w tym repozytorium
- `npm run dev` — lokalny serwer portalu (`http://127.0.0.1:8080`) + potomny CMS (`:3004`) na izolowanych danych lokalnych.
- `npm test` — testy jednostkowe, bezpieczeństwa (XSS/allowlist), współbieżności (`>= 60` równoległych zapisów) i kontraktu HTTP CMS (`articles-cms/server.test.js`) + `check:harness`.
- `npm run test:e2e` — testy przeglądarkowe Playwright E2E (desktop `1440x900` + mobile `390x844`, nawigacja, wyszukiwarka/tagi, `axe-core` WCAG A/AA, przekierowania 301 i 404).
- `npm run check:harness` — weryfikacja spójności `.harness/spec.json`, reguł `add_header` w Nginx oraz skan przeciw wyciekowi sekretów.
- `npm run smoke -- --base-url http://127.0.0.1:8080` — szybki smoke-test HTTP/SEO/CSP.
- `./scripts/deploy.sh [--dry-run] [--with-system]` oraz `./scripts/rollback.sh [TARGET_SHA]` — audytowalne wdrożenie z backupem i rollbackiem.

## 3. Zasady bezpieczeństwa i pracy wieloagentowej
- Pracuj na osobnych gałęziach i otwieraj PR z rzeczywistymi wynikami testów; nie wykonuj `push --force` ani bezpośrednich zmian na produkcyjnym `/var/www/` bez zatwierdzenia i zweryfikowanego backupu.
- **Zero sekretów w repozytorium, logach, commitach i opisach PR.** Sekret `MUMRO_CMS_SECRET` rezyduje wyłącznie w `/etc/swiadek-dziejow-articles.env` na serwerze.
- Zachowaj 100% istniejących publicznych adresów URL artykułów (w razie jawnej zmiany sluga utrzymuj `301` z `previous_slugs`).
- Mumro nie jest wymagane do publikacji treści na portalu — artykuły można dodawać bezpośrednio do produkcyjnego pliku JSON CMS (z ilustracjami w `html/assets/articles/`), zachowując zgodność kontraktu `/api/mumro/articles` i skryptu analityki `wa_DRu7oiXMoXiW117JsnANN4fb`.
- Po zakończeniu zadania wypełnij [szablon handoffu](docs/agent/handoff.md) i w razie zmian architektonicznych dopisz wpis do [logu decyzji](docs/agent/decisions.md). Nigdy nie oznaczaj testu jako `PASS`, jeśli wykonano jedynie analizę statyczną.

## Osąd techniczny i malejące korzyści

- Zacznij od realnego wymagania, błędu lub udokumentowanego ryzyka. Wybieraj najprostsze niezawodne rozwiązanie zgodne z istniejącymi wzorcami; preferencja stylistyczna nie jest błędem.
- Przed nietrywialnym refaktorem, nową abstrakcją, zależnością lub dodatkowym zabezpieczeniem oceń konkretną korzyść, prostszą alternatywę (również brak zmiany) i koszt utrzymania oraz regresji. Nie cofaj uzasadnionych decyzji poprzedniego agenta bez nowych dowodów.
- W audycie oddziel błędy i istotne ryzyka od opcjonalnych pomysłów. Nie wymyślaj problemów ani nie wdrażaj automatycznie wszystkich sugestii. Preferuj skupione zmiany i testy proporcjonalne do ryzyka.
- Zakończ iterację po spełnieniu kryteriów akceptacji i obowiązujących bramek jakości, gdy brak istotnej dalszej korzyści. W istniejącym PR/handoff krótko uzasadnij zakończenie lub odłóż zasadne dalsze prace. Audyt bez zmian jest poprawnym wynikiem.
- Nie oznacza to pomijania wymaganych testów, bezpieczeństwa, poprawności, dostępności, integralności danych, uzgodnionych prac architektonicznych ani zgód. Autonomia obejmuje decyzję, czego nie zmieniać.
- Zachowaj dokładność historyczną, źródła, kontrakty CMS i istniejące bramki wdrożeniowe.
