# Testowanie i weryfikacja jakości (`testing.md`)

## 1. Warstwy testów automatycznych

1. **Walidacja harnessu, konfiguracji i higieny repozytorium (`npm run check:harness`)**:
   - Weryfikuje obecność wymaganych dokumentów (w tym poprawność składni plików `.json` jak `historical-taxonomy.schema.json`), skryptów i konfiguracji z `.harness/spec.json`.
   - Parsuje bloki `location` w plikach Nginx (z obsługą komentarzy `#`, stringów i kwantyfikatorów regex `{m,n}`) i egzekwuje:
     - jawne HTTP/2 na porcie 443,
     - dołączanie `swiadek-security-headers.conf` w każdym bloku z `add_header` lub `swiadek-static-csp.conf`,
     - dołączanie `swiadek-proxy-hide-sec.conf` w każdym bloku z `proxy_pass`,
     - obecność `limit_req` w każdym bloku `/api/`.
   - Sprawdza składnię wszystkich skryptów powłoki (`bash -n scripts/**/*.sh`).
   - Kontroluje izolację systemd (`deploy/systemd/swiadek-*.service`): zakazuje współdzielonej grupy `Group=admin` i wymaga kompletu dyrektyw utwardzających na usługach `Type=simple`.
   - Pilnuje spójności zestawu celów analityki (`ALLOWED_ANALYTICS_GOALS` w `articles-cms/server.js` vs `GOALS` w `html/assets/sd-analytics.js`), braku tagów analitycznych na stronach `404.html`, strażnika `HOLD` dla integracji PartyStage oraz braku znanych przestarzałych/widmowych odniesień w `docs/agent/*.md` i `AGENTS.md`.
   - Skanuje **wszystkie** śledzone pliki tekstowe (włącznie z `html/historia-polski/_next/`, z wyłączeniem wyłącznie plików binarnych) pod kątem kluczy Google Cloud (`AIza`, `AQ.`), OAuth (`GOCSPX-`), Meta (`EAA`), Instagram, GitHub PAT, AWS (`AKIA`), OpenAI (`sk-proj-`), Anthropic (`sk-ant-`), Stripe (`sk_live_`), Slack (`xox*`), kluczy PEM oraz plików `.env*`.

2. **Testy jednostkowe, bezpieczeństwa, współbieżności i deploy/DR (`npm test`)**:
   - Uruchamiane w izolowanym katalogu tymczasowym (`os.tmpdir()`) bez dotykania danych produkcyjnych.
   - `articles-cms/server.test.js`:
     - normalizacja typografii, widoczność szkiców (`draft` -> `404` + `noindex`), wykluczenie szkiców z `sitemap.xml` i feedów,
     - zgodność skrótu SHA-256 skryptu `PAGE_SCRIPT` z nagłówkiem `Content-Security-Policy`,
     - **test współbieżności (`#10`)**: `>= 60` równoległych żądań `POST /api/mumro/articles` dla różnych artykułów oraz równoczesne aktualizacje tego samego `external_id`,
     - **testy XSS i allowlisty HTML (`#11`)**: zagnieżdżone tagi `<sc<script></script>ript>`, encje w `href`/`src`, `<svg/onload>`, `<form>`, `<style>`, `position:fixed`, niedozwolone `<iframe>` vs dozwolone YouTube oraz payloady XSS w polach metadanych,
     - **testy walidacji `422`, stabilności slugów `301` i idempotencji (`#12`, `#3`)**: odrzucanie wygasających linków S3/MinIO i dużych `data:image/*`, zamrożenie opublikowanego sluga przy zmianie tytułu, przekierowanie `301` z `previous_slugs`, niezmienność `updated_at`,
     - generowanie danych strukturalnych `Article`, `BreadcrumbList`, `VideoObject`, `CollectionPage` oraz filtrowanie `?q=` / `?tag=`.
   - `scripts/deploy.test.mjs`:
     - atomowe wdrożenie w izolowanym repozytorium testowym, walidacja docelowego SHA w `git worktree` przed mutacją checkoutu, auto-rollback przy błędzie `nginx -t` lub `smoke-test`,
     - zachowanie katalogów drop-in `swiadek-*.service.d/` podczas rollbacku,
     - weryfikacja wymogu `.sha256` i `.lock` w `scripts/backup-articles.mjs` (`--verify` i `--restore`),
     - testy negatywne reguł `scripts/check-harness.mjs` (kwantyfikatory regex, `limit_req`, zakaz `Group=admin`, strażnik `HOLD` PartyStage).

3. **Testy przeglądarkowe Playwright E2E + dostępność `axe-core` (`npm run test:e2e`)**:
   - Uruchamiają lokalny `dev-server.js` na wolnym porcie z izolowanym katalogiem danych CMS.
   - Sprawdzają widoki desktop (`1440x900`) oraz mobile (`390x844` i `320x640`):
     - spójną nawigację, otwieranie menu mobilnego i zamykanie klawiszem `Escape`,
     - brak poziomego przewijania (`scrollWidth <= innerWidth`) i `0` błędów konsoli JS,
     - działanie wyszukiwarki i filtrów tagów na `/artykuly-historyczne`,
     - przyklejony spis treści (`.toc` `position: sticky`) oraz fasadę wideo YouTube `.yt-frame`,
     - `CLS < 0.01` na `/warsztat-historyczny` i działanie strony przy wyłączonym JavaScript,
     - automatyczny skan reguł WCAG 2.1 A/AA przez `axe-core` na głównych widokach.

4. **Powdrożeniowy smoke-test HTTP (`npm run smoke`)**:
   - Sprawdza statusy `200`, `301`, `404`, `canonical`, `noindex`, `robots.txt`, `sitemap.xml`, RSS, skrót CSP oraz (z flagą `--check-upstreams`) statyczne `/historia-technologii`, aplikacje satelitarne `3006`/`3007` (`milionerzy-1923`, `wielki-trebusz`) i `atlas.swiadek-dziejow.pl`.

## 2. Ciągła integracja (`.github/workflows/test.yml`)
- Macierz Node.js **`20`** (parytet z produkcją `v20.20.2` LTS) oraz **`22`** dla `unit-and-harness` (w tym `bash -n scripts/*.sh scripts/ops/*.sh`, `npm audit --omit=dev` i `npm test`).
- Job `e2e-playwright` uruchamiany na Node `20` z przeglądarką Chromium.
