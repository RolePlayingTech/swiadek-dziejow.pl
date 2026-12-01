# Bezpieczeństwo aplikacji i serwera WWW (`security.md`)

## 1. Zarządzanie sekretami i ochrona przed wyciekiem
- Żadne tokeny, klucze API, pliki `.env` (poza szablonami `.env.example`) ani hasła nie mogą być zapisywane w plikach śledzonych przez Git, testach, logach, komentarzach ani opisach PR.
- Sekret autoryzujący webhook `GET/POST /api/mumro/articles` oraz odczyt metryk `GET /api/mumro/article-metrics` (`MUMRO_CMS_SECRET`) znajduje się wyłącznie w `/etc/swiadek-dziejow-articles.env` (`0600 root:root`). Porównanie tokenu odbywa się w stałym czasie przez `crypto.timingSafeEqual`.
- Klucze HMAC gier znajdują się wyłącznie w `/etc/swiadek-milionerzy-1923.env` oraz `/etc/swiadek-wielki-trebusz.env` (`0400 root:root`), a klucz szyfrowania kopii zapasowych offsite w `/etc/swiadek-backup.key` (`0400 root:root`). Żaden z tych plików nie jest dołączany do archiwów backupowych.
- Skrypt `scripts/check-harness.mjs` weryfikuje `git ls-files` przy każdym uruchomieniu `npm test` (oraz w stagingowym `git worktree` podczas `deploy.sh`), blokując śledzone pliki `.env*` oraz wzorce kluczy Google Cloud/Gemini (`AIza...`), Vertex AI Express (`AQ....`), OAuth (`GOCSPX-...`), Meta/Facebook (`EAA...`), Instagram (`IGQV...`/`IGAA...`), GitHub PAT, AWS (`AKIA...`), `sk_...` i bloków PEM.

## 2. Sanitizacja HTML i ochrona przed XSS (`articles-cms/sanitize-html.js`)
- Treść `content_html` przechodzi przez bez-zależnościowy tokenizer allowlistowy, który odtwarza wynikowy HTML wyłącznie ze zwalidowanych tagów i atrybutów po zdekodowaniu encji HTML i odrzuceniu znaków sterujących ASCII.
- Tagi `<script>`, `<style>`, `<svg>`, `<math>`, `<form>`, `<object>`, `<embed>`, `<link>`, `<meta>`, `<base>` oraz atrybuty `on*` i style pozycjonujące (`position`, `z-index`, `inset`) są bezwarunkowo odrzucane.
- Tagi `<iframe>` są dopuszczone wyłącznie dla `https://www.youtube.com/embed/<ID>` oraz `https://www.youtube-nocookie.com/embed/<ID>` i przekształcane w fasadę click-to-play `.yt-embed`.

## 3. Content Security Policy, HTTP/2, Rate Limiting i nagłówki Nginx
- **Pełne pokrycie CSP (`7/7` powierzchni)**:
  - **CMS (`/artykuly-historyczne*`)**: ścisły `Content-Security-Policy` bez `'unsafe-inline'` w `script-src` (dynamiczny skrót `'sha256-...'`), `frame-src` zawężony do `youtube.com` i `youtube-nocookie.com`, `connect-src 'self' https://app.mumro.io`.
  - **Strony statyczne portalu, Historia Polski, Historia Technologii i Atlas (`deploy/nginx/snippets/swiadek-static-csp.conf`)**: wymuszają `Content-Security-Policy` blokujący `object-src`, obce ramki (`frame-ancestors 'self'`) i nieautoryzowane źródła skryptów/połączeń, z jawnym dopuszczeniem analityki `https://app.mumro.io`, pierwszostronnego endpointu `https://swiadek-dziejow.pl` oraz fasad YouTube.
  - **Aplikacje Next.js (`/milionerzy-1923`, `/wielki-trebusz`)**: wysyłają własne nagłówki CSP dopasowane do WebGL/WASM i analityki.
- **Nagłówki transportowe i HTTP/2 (`deploy/nginx/snippets/swiadek-security-headers.conf`)**: jawne `listen 443 ssl http2;`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `X-Frame-Options: SAMEORIGIN` oraz `server_tokens off;`. Regułę dziedziczenia `add_header` w blokach `location` automatycznie kontroluje `scripts/check-harness.mjs`.
- **Ochrona endpointów API (`limit_req`)**:
  - `= /api/mumro/articles`: `30r/m` (`burst=20`, `client_max_body_size 1m`).
  - `= /api/mumro/article-metrics`: `60r/m` (`burst=40`, `client_max_body_size 64k`).
  - `^~ /milionerzy-1923/api/` oraz `^~ /wielki-trebusz/api/`: `60r/m` (`burst=30`, `client_max_body_size 256k`).

## 4. Zapora sieciowa i izolacja usług systemowych
- **Zapora hosta (`ufw`)**: domyślna polityka `deny (incoming)`, `allow (outgoing)`; z zewnątrz otwarte są wyłącznie porty `22/tcp` (SSH z uwierzytelnianiem wyłącznie kluczem publicznym + `fail2ban`), `80/tcp` i `443/tcp` (Nginx). Wszystkie procesy aplikacyjne nasłuchują wyłącznie na `127.0.0.1`.
- **Izolacja systemd**: usługi `swiadek-dziejow-articles.service` (`User=swiadek-cms`), `swiadek-milionerzy-1923.service` (`User=swiadek-milionerzy`) i `swiadek-wielki-trebusz.service` (`User=swiadek-trebusz`) działają na dedykowanych kontach bez uprawnień `sudo` z włączonym `ProtectHome=true`, `ProtectSystem=strict`, `NoNewPrivileges=true`, `PrivateTmp=true`, `PrivateDevices=true`, `ProtectKernelTunables=true`, `ProtectKernelModules=true`, `ProtectControlGroups=true` oraz `RestrictSUIDSGID=true`.
