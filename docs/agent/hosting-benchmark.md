# Benchmark zasobów, TCO i architektura hostingu — Świadek Dziejów (`#29`)

**Data pomiaru**: `2026-12-01` · **Źródła danych**: 6-dniowa telemetria systemowa `sysstat` (`sar`, `2026-11-26 .. 2026-12-01` z próbkami co 10 minut) + kontrolowany benchmark współbieżności HTTP (`c=60` HTTPS / `c=50` upstream) na wszystkich 7 powierzchniach ekosystemu.

---

## 1. Rzeczywista konfiguracja instancji produkcyjnej (`hetz-1`)

| Parametr | Wartość zmierzona | Uwagi operacyjne |
| :--- | :--- | :--- |
| **Dostawca i lokalizacja** | Hetzner Cloud, `nbg1-dc3` (Norymberga, `eu-central`) | Opóźnienie sieciowe do Polski `~18–25 ms` |
| **Typ maszyny** | **CX22** (`x86_64`, KVM, 2 współdzielone vCPU Intel Xeon Skylake) | 20 TB/mies. transferu w cenie planu |
| **Pamięć operacyjna i Swap** | `3,7 GiB` RAM + `8,0 GiB` plik wymiany na wolumenie sieciowym | Swap na `/mnt/HC_Volume_105684829/reels-api-swapfile` (`prio -2`) |
| **Dyski** | `38 GB` SSD/NVMe (`/dev/sda1`, `ext4`) + `50 GB` Cloud Volume (`/dev/sdb`, `ext4`) | Po oczyszczeniu buforów CI: `/` `30G/38G` (`84%`, zawiera tymczasowe klony robocze w `/var/tmp`), wolumen `14G/49G` (`29%`) |
| **System operacyjny** | Ubuntu `24.04.3 LTS` (`6.8.0-90-generic`, Nginx `1.24.0`, Node `v20.20.2` LTS) | Uptime `321 dni` (oczekujący restart jądra do `6.8.0-151-generic`); CI weryfikuje Node `20` i `22` |
| **Szacowany koszt miesięczny hosta** | **ok. 6,50–7,10 EUR netto/mies.** (`CX22` ~3,79–4,35 EUR + IPv4 0,50 EUR + Volume 50 GB 2,20 EUR) | Maszyna współdzielona z `pap-staging`, `mumro.io`, `durnoty.pl`, `social-admin-v2`, `shorts-api` i `reels-api` (**efektywny udział Świadka Dziejów: < 2,50 EUR/mies.**) |

---

## 2. Wielodniowa telemetria systemowa `sysstat` (`2026-11-26 .. 2026-12-01`)

Pomiary z `/var/log/sysstat/sa26..sa30` oraz `sa01` (próbkowanie `debian-sa1` co 10 min przez całą dobę):

| Dzień | Śr. CPU `%user` | Śr. CPU `%system` | Śr. `%iowait` | Śr. `%idle` | Load Avg (`1m / 5m / 15m`) | Wolny + cache RAM (`GiB`) | Użyty Swap (`GiB`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `2026-11-26` | `3,00%` | `1,00%` | `0,02%` | **`95,96%`** | `0,09 / 0,09 / 0,08` | `~2,06 GiB` | `2,32 GiB` (`28,99%`) |
| `2026-11-27` | `3,00%` | `0,99%` | `0,03%` | **`95,96%`** | `0,12 / 0,10 / 0,08` | `~1,99 GiB` | `2,27 GiB` (`28,41%`) |
| `2026-11-28` | `3,00%` | `1,01%` | `0,03%` | **`95,95%`** | `0,10 / 0,09 / 0,07` | `~1,99 GiB` | `2,26 GiB` (`28,23%`) |
| `2026-11-29` | `3,04%` | `1,03%` | `0,03%` | **`95,90%`** | `0,10 / 0,09 / 0,08` | `~1,97 GiB` | `2,26 GiB` (`28,24%`) |
| `2026-11-30` | `3,01%` | `0,99%` | `0,04%` | **`95,95%`** | `0,11 / 0,09 / 0,07` | `~1,98 GiB` | `2,26 GiB` (`28,23%`) |
| **Ruch sieciowy (`eth0`)** | \multicolumn{7}{l}{Średnio `34,9 kB/s` RX i `27,6 kB/s` TX; łącznie przez `321 dni`: `392,7 GB` RX + `323,3 GB` TX (**ok. 22 GB/mies.** wobec **20 000 GB/mies.** w limicie planu = **`0,11%` wykorzystania transferu**)} |

### Wnioski z telemetrii hosta
1. **Zapas mocy CPU i łącza jest ponad 20-krotny**: procesor przez całą dobę pozostaje w **~96% bezczynny** (`iowait <= 0,04%`), przy czym głównym stałym konsumentem CPU w tle jest demon `dockerd` (healthchecki 4 kontenerów spoza ekosystemu Świadka Dziejów).
2. **Wąskim gardłem na współdzielonym `CX22` jest wyłącznie pamięć RAM (`3,7 GiB`) i pojemność dysku głównego `/` (`38 GB`)**:
   - Wszystkie usługi *Świadka Dziejów* łącznie zajmują w spoczynku jedynie **ok. `324 MB` RSS** (`articles-cms` `~50–69 MB`, `milionerzy-1923` `~70–107 MB`, `wielki-trebusz` `~78–90 MB`, `historia-technologii` `~53–58 MB` — **po wycofaniu `:3003` na rzecz eksportu statycznego spadnie do ok. `266 MB` RSS**).
   - Stałe zużycie `2,3–2,7 GiB` pliku wymiany wynika z koegzystencji ponad 10 innych usług na tym samym hoście (`dockerd` + PostgreSQL 18 + `shorts-api` + `reels-api`, 3 procesy `pap-staging`, `mumro`, `durnoty`, `social-admin-v2`, sesje CLI). Wypychanie nieaktywnych stron pamięci procesów Node.js do pliku wymiany na wolumenie sieciowym tłumaczy piki TTFB (`150–450 ms`) przy zimnym wybudzeniu procesu.

---

## 3. Benchmark wydajności HTTP i pamięci 7 powierzchni ekosystemu (stan bazowy `BEFORE`)

Pomiar wykonany przy kontrolowanym obciążeniu współbieżnym (`c=60`, `180` żądań przez HTTPS/Nginx oraz `c=50`, `150` żądań bezpośrednio do upstreamu; **`0%` błędów HTTP 5xx/4xx**):

| Powierzchnia / Endpoint | Architektura | RPS (HTTPS) | TTFB mediana (1x) | Latencja `p50 / p95 / p99` (`c=60`) | Narzut RAM pod obciążeniem | Główny czynnik kosztu i kierunek optymalizacji |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `/` (Portal główny) | Statyczny HTML Nginx | **`246,3 RPS`** | `58,3 ms` | `204 / 322 / 338 ms` | Nginx `4,8 MB` stałe | Optymalne (`gzip_static on;` + CSP) |
| `/historia-polski/` | Statyczny eksport Next.js | **`144,6 RPS`** | `49,5 ms` | `291 / 708 / 732 ms` | Nginx `4,8 MB` stałe | Optymalny model serwowania (`0 MB` Node RAM) |
| `atlas.swiadek-dziejow.pl/` | Statyczna SPA Vite | **`335,3 RPS`** | `61,2 ms` | `135 / 253 / 255 ms` | Nginx `4,8 MB` stałe | Serwerowo wzorcowe; optymalizacja dotyczy bundla WebGL i tekstur `.webp` po stronie klienta |
| `/artykuly-historyczne` (indeks) | Node.js CMS (`:3004`) | **`95,8 RPS`** (`241` direct) | `81,4 ms` | `525 / 760 / 792 ms` | `~50 MB` | Lekki proces bez zależności |
| `/artykuly-historyczne/<slug>` | Node.js CMS (`:3004`) | **`37,1 RPS`** | `70,1 ms` | `1490 / 2980 / 3275 ms` | `49,7 -> 155,4 MB` | Synchroniczna re-sanityzacja HTML przy każdym `GET` -> **cache wyrenderowanego HTML po `(mtimeMs, size, slug)` podnosi wydajność ~8–10x** |
| `/historia-technologii` | Next.js standalone (`:3003`) | `138,0 RPS` | `78,7 ms` | `325 / 512 / 551 ms` | `52,5 -> 84,8 MB` | **0 stanu serwerowego!** Przepisanie na czysty eksport statyczny uwalnia `:3003` i `~50–85 MB` RAM+swap oraz przyspiesza odpowiedź do poziomu statycznego Nginx (`>240 RPS`) |
| `/milionerzy-1923` | Next.js standalone (`:3006`) | `31,6 RPS` | `105,0 ms` | `1680 / 2636 / 2919 ms` | `69,9 -> 126,7 MB` | Wymaga backendu dla `/api/stats` (`persistent-data/`), ale strona `/` wymuszała dynamiczne SSR (`no-store`) i obrazy `max-age=0` -> **prerendering statyczny `/` + 30d cache mediów w Nginx** |
| `/wielki-trebusz` | Next.js standalone (`:3007`) | `36,3 RPS` | `94,6 ms` | `1335 / 2335 / 2484 ms` | `78,2 -> 133,7 MB` | Wymaga backendu dla `/api/community` (`/var/lib/swiadek-wielki-trebusz`), ale `/` wymuszała dynamiczne SSR (`no-store`) -> **prerendering statyczny `/` + lazy audio + 30d cache mediów w Nginx** |

---

## 4. Porównanie 3 wariantów architektury i TCO

| Kryterium | Wariant A: Obecny Hetzner + prawymiarowanie do **CX32** *(lub oczyszczony CX22)* | Wariant B: Hybryda **Cloudflare Pages / S3+CDN** (statyczne) + mały VPS dla `:3004/:3006/:3007` | Wariant C: **Dedykowany osobny VPS Hetzner CX22 / CAX11** wyłącznie pod ekosystem Świadek Dziejów |
| :--- | :--- | :--- | :--- |
| **Szacowany koszt miesięczny** | **CX22**: `~6,80 EUR/mies.` łącznie (`<2,50 EUR` udział Świadka)<br>**Upgrade do CX32** (`4 vCPU, 8 GB RAM, 80 GB NVMe`): **`~9,80–10,50 EUR/mies.` łącznie** (`+~3,00 EUR/mies.`) | **ok. 4,50–6,80 EUR/mies.** (nadal wymagany VPS dla CMS artykułów i API gier `:3006/:3007`; Pages `0 EUR`) | **ok. 4,30–4,85 EUR/mies.** (`CAX11` Arm64 lub `CX22` x86, `4 GB RAM`, `40 GB NVMe`, `20 TB` transferu) + szyfrowany offsite backup (`0 EUR` GitHub Private / `<0,50 EUR` R2/B2) |
| **Wydajność TTFB i CWV w Polsce** | Bardzo wysoka (`nbg1` ~20 ms RTT; statyczny Nginx `>240 RPS`; z `8 GB` RAM zero swap-in pików) | Statyczne assety szybkie z edge CDN, lecz podścieżki `/artykuly-historyczne`, `/milionerzy-1923`, `/wielki-trebusz` na tej samej domenie głównej `swiadek-dziejow.pl` wymagają Cloudflare Workers lub proxy przez cały ruch | **Najwyższa i najbardziej przewidywalna**: `<300 MB` zajętego RAM z `4 GB` (`0 B` użycia swapu!), `40 GB` dysku wyłącznie dla portalu (`<12%` zajętości) |
| **Złożoność operacyjna i ryzyko regresji URL** | **Najniższa** — brak migracji DNS i certyfikatów; atomowy `deploy.sh` + jednokomendowy `rollback.sh` w jednym miejscu | **Wysoka** — rozbicie jednej domeny `swiadek-dziejow.pl` (mieszającej statyczne `/historia-polski/` i `/historia-technologii/` z dynamicznymi `/artykuly-historyczne`, `/milionerzy-1923`, `/wielki-trebusz`) między Pages a VPS wymaga warstwy routującej Workerów i dwóch różnych pipeline'ów rollbacku | **Niska** — identyczny stos `Nginx + systemd + deploy.sh`, jednorazowe przeniesienie vhostów i rekordu `A` (`TTL 300s`, zero downtime) |
| **Bezpieczeństwo i izolacja (blast radius)** | Średnia na współdzielonym hoście (zminimalizowana przez UFW, osobnych użytkowników `swiadek-*` i `ProtectHome=true`) | Dobra dla części statycznej, bez zmian dla części VPS | **Wzorcowa** — pełna separacja produkcyjnego portalu od środowisk developerskich/stagingowych (`pap-staging`, `mumro`, `shorts-api`) |
| **Odporność DR / Vendor Lock-in** | Zero lock-in (czysty Linux + Docker/systemd + Nginx); wymaga szyfrowanego offsite backupu poza Hetznerem (wdrożone w `#28`) | Uzależnienie routingu sub-ścieżek domeny głównej od logiki Cloudflare Workers | Zero lock-in; pełna przenaszalność na dowolny VPS (OVH, Netcup, Scaleway, AWS Lightsail) w `<15 min` ze skryptów IaC w `deploy/` |

---

## 5. Rekomendacja architektoniczna i plan działania

1. **Decyzja krótkoterminowa (natychmiastowe ROI bez migracji DNS — Wariant A z optymalizacją statyczną)**:
   - **Pozostać na Hetzner Cloud (`nbg1`)** — przy obecnym ruchu organicznym (`~550` odsłon/30 dni, `~22 GB/mies.` transferu i `96%` wolnego CPU) migracja do chmur hiperskalowych lub rozbijanie domeny `swiadek-dziejow.pl` na Cloudflare Workers + VPS (Wariant B) **nie daje oszczędności finansowej (`0 EUR`)**, a zwiększa złożoność routingu, nagłówków CSP i procedury rollbacku.
   - **Wdrożono 2026-12-01 (`PR #32`, `#21`)**: bezstanowy serwer Node.js `Historia Technologii` został zastąpiony czystym eksportem statycznym Astro 5 SSG serwowanym przez Nginx (`html/historia-technologii/`), pozostawiając procesy Node.js wyłącznie tam, gdzie istnieje realny zapis serwerowy (`:3004` CMS artykułów i metryk, `:3006` księga wyników Milionerów, `:3007` statystyki społeczności Wielkiego Trebusza — z prerenderingiem statycznym ich głównego HTML oraz 30-dniowym cachem multimediów w Nginx). *(Uwaga operacyjna 2026-12-22: stara wyłączona jednostka `swiadek-historia-technologii.service` na hoście pozostała w stanie `failed` i wymaga usunięcia, a zajętość `/` wynosi `84%` — zob. [audit-2026-12-22.md](audit-2026-12-22.md)).*
   - **Jeśli `hetz-1` ma nadal współdzielić zasoby z `pap-staging`, `mumro` i kontenerami Docker**: wykonanie w panelu Hetzner bezprzestojowego skalowania w górę **CX22 -> CX32 (`8 GB RAM / 80 GB NVMe`, dopłata ok. `+3 EUR/mies.`)** natychmiast eliminuje `2,3 GiB` użycia swapu oraz podnosi wolne miejsce na `/` z `6 GB` do `>45 GB` (najwyższy zwrot z każdego wydanego euro).
2. **Decyzja średnioterminowa (przy wzroście ruchu > 50 tys. sesji/mies. lub potrzebie ścisłej separacji środowisk — Wariant C)**:
   - Wydzielenie dedykowanej instancji **Hetzner CX22 / CAX11 (~4,50 EUR/mies.)** wyłącznie pod ekosystem *Świadek Dziejów* z użyciem wersjonowanych plików IaC (`deploy/nginx/`, `deploy/systemd/`, `scripts/deploy.sh --with-system`) i przetestowanego w `#28` skryptu odtwarzania z szyfrowanego repozytorium offsite (`RTO < 5 s` dla warstwy danych i CMS, `< 15 min` dla czystej maszyny).
