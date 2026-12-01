# Bezpieczeństwo aplikacji i serwera WWW (`security.md`)

## 1. Zarządzanie sekretami
- Żadne tokeny, klucze API ani hasła nie mogą być zapisywane w plikach śledzonych przez Git, testach, komentarzach ani opisach PR.
- Sekret autoryzujący webhook `GET/POST /api/mumro/articles` (`MUMRO_CMS_SECRET`) znajduje się wyłącznie w pliku `/etc/swiadek-dziejow-articles.env` (`0600`). Porównanie tokenu odbywa się w stałym czasie przez `crypto.timingSafeEqual` (`articles-cms/server.js`).
- Skrypt `scripts/check-harness.mjs` skanuje śledzone pliki tekstowe pod kątem wzorców kluczy i tokenów przy każdym uruchomieniu `npm test` w CI.

## 2. Sanitizacja HTML i ochrona przed XSS (`articles-cms/sanitize-html.js`)
- Treść `content_html` przechodzi przez bez-zależnościowy tokenizer allowlistowy, który odtwarza wynikowy HTML wyłącznie ze zwalidowanych tagów i atrybutów.
- Przed sprawdzeniem protokołu URL i deklaracji CSS dekodowane są encje nazwane, dziesiętne i szesnastkowe oraz usuwane znaki sterujące ASCII — blokuje to m.in. `href="&#106;avascript:..."`, `java&#x09;script:`, `vbscript:`, `data:text/html`, `data:image/svg+xml` oraz zagnieżdżenia `<sc<script></script>ript>`.
- Tagi `<script>`, `<style>`, `<svg>`, `<math>`, `<form>`, `<object>`, `<embed>`, `<link>`, `<meta>`, `<base>` oraz wszystkie atrybuty `on*` i style pozycjonujące (`position`, `z-index`, `inset`) są bezwarunkowo odrzucane.
- Tagi `<iframe>` są dopuszczone wyłącznie dla `https://www.youtube.com/embed/<ID>` oraz `https://www.youtube-nocookie.com/embed/<ID>` (bez `srcdoc`) i przekształcane w lekką fasadę click-to-play `.yt-embed`.
- Wszystkie pola tekstowe i metadane (`title`, `excerpt`, `metadata.reading_time`, `metadata.topic`, `metadata.seo_title`, `metadata.meta_description`, `metadata.author_name`) przechodzą przez `escapeHtml` / `escapeAttr`.

## 3. Content Security Policy i nagłówki HTTP
- **CMS (`/artykuly-historyczne*`)**: wysyła ścisły `Content-Security-Policy` bez `'unsafe-inline'` w `script-src`; jedyny wbudowany skrypt progresywny `PAGE_SCRIPT` jest autoryzowany dynamicznym skrótem `'sha256-...'` wyliczanym przy starcie procesu.
- **Nginx (`deploy/nginx/snippets/swiadek-security-headers.conf`)**: wymusza `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `X-Frame-Options: SAMEORIGIN` oraz `server_tokens off;`.
- **Reguła dziedziczenia `add_header` w Nginx**: każdy blok `location`, który definiuje własny `add_header` (np. `Cache-Control`, `Link`, `X-Robots-Tag`), musi jawnie dołączać `include /etc/nginx/snippets/swiadek-security-headers.conf;`. Zasada ta jest automatycznie egzekwowana przez `scripts/check-harness.mjs`.
- **Ochrona API CMS w Nginx**: endpoint `= /api/mumro/articles` posiada ograniczenie `limit_req` (`30r/m`, `burst=20`, status `429`), `client_max_body_size 1m` (oraz `MAX_BODY_BYTES = 512 KiB` w Node.js) i jawne timeouty proxy.

## 4. Izolacja danych i uprawnienia plików
- Katalog publiczny `html/` nie może zawierać plików ani katalogów `world-writable` (`0755` dla katalogów, `0644` dla plików).
- Jednostka `deploy/systemd/swiadek-dziejow-articles.service` stosuje `NoNewPrivileges=true`, `PrivateTmp=true`, `ProtectSystem=strict`, `ProtectHome=read-only` i ogranicza zapis wyłącznie do `ReadWritePaths=/var/lib/swiadek-dziejow-articles`.
