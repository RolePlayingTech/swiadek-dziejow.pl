# Testowanie i weryfikacja jakości (`testing.md`)

## 1. Warstwy testów automatycznych

1. **Walidacja harnessu i higieny repozytorium (`npm run check:harness`)**:
   - Weryfikuje obecność wymaganych dokumentów, skryptów i konfiguracji z `.harness/spec.json`.
   - Sprawdza, czy żaden blok `location` w plikach Nginx nie gubi nagłówków bezpieczeństwa przez `add_header`.
   - Skanuje śledzone pliki tekstowe pod kątem przypadkowo zatwierdzonych tokenów lub kluczy prywatnych.

2. **Testy jednostkowe, bezpieczeństwa i obciążeniowe CMS (`npm test`)**:
   - Uruchamiane w izolowanym katalogu tymczasowym (`os.tmpdir()`) bez dotykania żadnych danych produkcyjnych.
   - Obejmują:
     - normalizację typografii, widoczność szkiców (`draft` -> `404` + `noindex`), wykluczenie szkiców z `sitemap.xml` i feedów,
     - zgodność skrótu SHA-256 skryptu `PAGE_SCRIPT` z nagłówkiem `Content-Security-Policy`,
     - **test współbieżności (`#10`)**: `>= 60` równoległych żądań `POST /api/mumro/articles` dla różnych artykułów oraz równoczesne aktualizacje tego samego `external_id` (weryfikacja braku utraconych zapisów, duplikatów i osieroconych plików `.tmp`),
     - **testy XSS i allowlisty HTML (`#11`)**: zagnieżdżone tagi `<sc<script></script>ript>`, encje w `href`/`src`, `<svg/onload>`, `<form>`, `<style>`, `position:fixed`, niedozwolone `<iframe>` vs dozwolone YouTube oraz payloady XSS w `metadata.reading_time`, `topic`, `seo_title` i `meta_description`,
     - **testy walidacji `422`, stabilności slugów `301` i idempotencji (`#12`, `#3`)**: odrzucanie wygasających linków `X-Amz-Expires` i dużych `data:image/*`, zamrożenie opublikowanego sluga przy zmianie tytułu, przekierowanie `301` ze starego sluga z `previous_slugs`, niezmienność `updated_at` przy powtórnym identycznym `POST`,
     - generowanie danych strukturalnych `Article`, `BreadcrumbList`, `VideoObject`, `FAQPage` i `CollectionPage` oraz filtrowanie `?q=` / `?tag=`.

3. **Testy przeglądarkowe Playwright E2E + dostępność `axe-core` (`npm run test:e2e`)**:
   - Uruchamiają lokalny `dev-server.js` na wolnym porcie z izolowanym katalogiem danych CMS.
   - Sprawdzają widoki desktop (`1440x900`) oraz mobile (`390x844` i `320x640`):
     - spójną nawigację, otwieranie menu mobilnego i zamykanie klawiszem `Escape`,
     - brak poziomego przewijania (`scrollWidth <= innerWidth`) i `0` błędów konsoli JS,
     - działanie wyszukiwarki i filtrów tagów na `/artykuly-historyczne`,
     - przyklejony spis treści (`.toc` `position: sticky`) oraz fasadę wideo YouTube `.yt-frame`,
     - `CLS < 0.01` na `/warsztat-historyczny` i działanie strony przy wyłączonym JavaScript,
     - automatyczny skan reguł WCAG 2.1 A/AA przez `axe-core` na głównych widokach.

4. **Poudrożeniowy smoke-test HTTP (`npm run smoke`)**:
   - Sprawdza statusy `200`, `301`, `404`, `canonical`, `noindex`, `robots.txt`, `sitemap.xml`, RSS, skrót CSP oraz (z flagą `--check-upstreams`) aplikacje satelitarne `3003/3006/3007` i Atlas.
