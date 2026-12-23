# RFC: Integracja „Świadek Dziejów × PartyStage: Wehikuł czasu”

- **Status:** **`HOLD`** (twarda blokada wdrożenia promocyjnego — egzekwowana przez `.harness/spec.json` i `scripts/check-harness.mjs`)
- **Data:** `2026-12-22`
- **Źródła nadrzędne:** `RolePlayingTech/party-games-platform` — `docs/TIME_MACHINE.md`, EPIC `#117`, nadrzędna decyzja właściciela `#129` (`2026-12-22`), sub-issues `#118–#125`, `#130`, `#131`; `RolePlayingTech/swiadek-dziejow.pl#46`, `#38`, `#37`, `#40`.
- **Wspólny kontrakt danych:** [`docs/agent/historical-taxonomy.schema.json`](./historical-taxonomy.schema.json)

---

## 1. Cel i kontekst produktowy

**Świadek Dziejów: Wehikuł czasu** (EN: *The Timekeeper: Time Machine*) jest nową grą historyczną rozwijaną na wspólnej platformie wielogrowej **PartyStage** (`RolePlayingTech/party-games-platform`, domeny produkcyjne `https://partystage.pl` i `https://partystage.fun`):

- **Wersja v0 (`#129`)**: permanentnie darmowy tryb **solo bez logowania, płatności, instalacji i QR** (~5 krótkich pytań w rundzie z banku ~10–15 niezależnie zweryfikowanych faktów PL/EN, jedna mechanika datowania/epoki, reveal ze zweryfikowanym źródłem, wynik, powtórka i spoiler-free share/deep link).
- **Tryb grupowy (multiplayer)**: oparty na istniejących pokojach PartyStage (TV/QR/phone-only), goście zawsze grają bezpłatnie bez konta, gospodarz korzysta z darmowego trialu lub jednego z dwóch jednorazowych karnetów `platform.all` (`5 PLN / 168h` lub `100 PLN / 8760h`, `#130`).
- **Docelowy lejek strategiczny (po `GO`)**: treści Świadka Dziejów (Rolki/Shorts/YouTube, artykuły, rozdziały Historii Polski, Atlas 3D) → stabilny deep link do darmowej rozgrywki solo → powrót z ekranu *reveal* do pogłębionych źródeł na `swiadek-dziejow.pl` lub dobrowolne przejście do gry grupowej na PartyStage.

---

## 2. Architektura hostingu, domen i bezpieczeństwa (zero sprzężenia runtime)

### Decyzja: osobna domena produktu `partystage.pl` (BEZ reverse-proxy na `swiadek-dziejow.pl`)

| Obszar | Rozwiązanie docelowe | Uzasadnienie |
| :--- | :--- | :--- |
| **Hosting i routing** | Gra działa wyłącznie na **`https://partystage.pl`** (PL) i **`https://partystage.fun`** (EN). **Nie** tworzyć `proxy_pass /partystage` ani subścieżki na `swiadek-dziejow.pl`. | PartyStage posiada własne konta użytkowników, pokoje realtime (WebSockets `/ws`), PostgreSQL i warstwę płatności PSP. Oddzielna domena izoluje blast radius, cykle wydawnicze i polityki bezpieczeństwa. |
| **Cookies i prywatność** | Zero współdzielonych cookies, zero cross-domain `localStorage`, zero współdzielonych identyfikatorów użytkowników. | `swiadek-dziejow.pl` pozostaje statyczno-redakcyjnym portalem bez kont i bez cookies sesyjnych; brak mieszania reżimu zgód/RODO z platformą kontową i PSP. |
| **CSP i nagłówki** | Brak zmian i brak luzowania `script-src`, `connect-src` lub `frame-src` na `swiadek-dziejow.pl`. Brak osadzania checkoutu lub gry w `<iframe>`. | Przejście odbywa się wyłącznie standardowym łączem HTTPS (`rel="noopener"`). Zapewnia `0` naruszeń CSP i `0 KB` dodatkowego JS na portalu. |
| **Opcjonalny skrót URL (po `GO`)** | Dopiero po decyzji `GO` dopuszczalny jest lekki opisowy landing `/wehikul-czasu` lub przekierowanie `302/307` z czystymi parametrami UTM na kanoniczny URL solo w `partystage.pl`. | Daje czytelny, zapamiętywalny adres w materiałach wideo bez wiązania backendów. |

---

## 3. Kontrakt UX, nawigacji i kontekstowych CTA (wdrażany wyłącznie po `GO`)

1. **Karta na stronie głównej (`html/index.html`, sekcja `#symulacje`)**: trzecia karta obok *Milionerów 1923* i *Wielkiego Trebusza* z jednoznacznym opisem modelu: *„Bezpłatna gra solo bez logowania · opcjonalny tryb grupowy na PartyStage”* (pełna transparentność, brak ukrytego paywalla).
2. **Kontekstowe CTA w artykułach, Historii Polski i Atlasie**: lekki boks pod treścią (przed stopką) dobierany po wspólnym `era_id` z `historical-taxonomy.schema.json` (np. przy artykułach o Piastach, Kłuszynie lub Gutenbergu), kierujący do darmowej rundy solo.
3. **Pętla powrotna z ekranu `reveal` w PartyStage**: po zatwierdzeniu odpowiedzi przez gracza (nigdy przed reveal!) karta faktu może wyświetlać zweryfikowane źródło oraz link *„Czytaj więcej na Świadek Dziejów”* oznaczony `?utm_source=partystage&utm_medium=game_reveal&utm_campaign=wehikul_czasu`.
4. **Bezpieczna degradacja**: CTA sterowane jawną flagą konfiguracyjną (brak twardej zależności dostępności `partystage.pl` dla renderowania stron `swiadek-dziejow.pl`).

---

## 4. Kontrakt analityki, UTM i prywatności (`#37`, `#40`, `party-games-platform#123`)

- **Budżet kluczy Mumro (limit 20 kluczy `conversion_breakdown`)**:
  - Aktualnie `sd-analytics.js` i `articles-cms/server.js` używają **`16/20`** kluczy `goal_key`.
  - Na integrację PartyStage rezerwujemy dokładnie **1 nowy klucz**: **`outbound_partystage_click`** (dodawany do `ALLOWED_ANALYTICS_GOALS` i `GOALS` dopiero po `GO`, pozostawiając **3 wolne sloty** na przyszłość).
- **Kanoniczny schemat parametrów UTM (zero PII, zero spoilerów, zero ID prywatnych pokoi)**:
  ```text
  https://partystage.pl/<kanoniczna-sciezka-solo>?utm_source=swiadek_dziejow&utm_medium=<home|article|chapter|atlas>&utm_campaign=wehikul_czasu&utm_content=<slug_lub_era_id>
  ```
- **Reguły prywatności i higieny danych**:
  - Pełne poszanowanie `navigator.doNotTrack === "1"` oraz `navigator.globalPrivacyControl === true` — przy aktywnym DNT/GPC `outbound_partystage_click` nie jest wysyłane.
  - Wartość `utm_content` ograniczona wyłącznie do zsanitizowanego `slug` / `era_id` (`^[a-z0-9_-]{1,80}$`) — zakaz przekazywania danych osobowych, tokenów sesji, zapytań wyszukiwarki, odpowiedzi gry ani ID prywatnych pokoi.
  - Po stronie `partystage.pl` agregowany jest niezależny, consent-aware lejek first-party (`landing_view → solo_start → solo_complete → share_click / room_create_intent`), bez łączenia identyfikatorów użytkowników między domenami.

---

## 5. Wspólna taksonomia i rygor jakości faktów historycznych

Wszelkie fakty historyczne współdzielone lub eksportowane ze Świadka Dziejów do korpusu *Wehikułu czasu* (`party-games-platform#119`) muszą przechodzić walidację zgodną ze schematem [`docs/agent/historical-taxonomy.schema.json`](./historical-taxonomy.schema.json):

- Jednokierunkowy przepływ przez jawny eksport/PR (brak współdzielonej bazy danych w runtime).
- Każdy fakt wymaga: stabilnego `id` + `version`, kanonicznego `era_id`, `event_id` (zgodnego z Atlasem 3D), precyzyjnego `year_or_range`, krótkiego wyjaśnienia po `reveal`, co najmniej **1 zweryfikowanego wiarygodnego źródła HTTPS** (dla dat/faktów spornych: **2 niezależne źródła** albo wykluczenie faktu z banku pytań) oraz `independent_review_status` (zasada z `#119`: **`source_checked` NIE oznacza `approved`**).
- Media (opcjonalne) wymagają pełnego `rights_manifest` (licencja komercyjna, autor, źródło, atrybucja; zakaz oznaczania grafik AI jako archiwaliów, zakaz hotlinkowania).
- **Zakaz wycieku odpowiedzi**: serwerowe klucze odpowiedzi nigdy nie mogą trafić do bundla klienta, metadanych OG, `alt`, URL ani publicznych cache'y.

---

## 6. Twardy stan `HOLD` i checklista bramki wejścia (`GO`)

### Stan obecny (`HOLD` — obowiązujący)
- `.harness/spec.json` utrzymuje `"partystage_integration": { "status": "HOLD" }`.
- `scripts/check-harness.mjs` automatycznie **blokuje** pojawienie się jakichkolwiek linków `partystage.pl` / `partystage.fun` w `html/*.html` i `html/assets/*.js` dopóki status wynosi `HOLD`.
- **Zabronione w trakcie `HOLD`:** publikacja banerów/CTA na produkcji `swiadek-dziejow.pl`, aktywacja GA4, automatyczna wysyłka kampanii/rolek Mumro, uruchamianie realnych płatności.

### Warunki otwarcia bramki `GO` (wszystkie wymagane przed zmianą statusu na `ACTIVE`)
- [ ] W `RolePlayingTech/party-games-platform` wdrożono grywalny **Wehikuł czasu v0** (`#117`, `#129`, `#118–#125`), zakończono pozytywne niezależne review i pełną bramkę `gate:rc` (13/13) na czystym SHA.
- [ ] Właściciel wykonał ręczny playtest na docelowych domenach `partystage.pl` / `partystage.fun` i udzielił **jawnej decyzji `GO`** na promocję z portalu `swiadek-dziejow.pl`.
- [ ] Zamrożono kanoniczny, stabilny URL solo gry na `partystage.pl` (z `HTTP 200`, `canonical`/`og`/`hreflang`, bez wycieków odpowiedzi).
- [ ] W `swiadek-dziejow.pl` dodano `outbound_partystage_click` do obu list (`ALLOWED_ANALYTICS_GOALS` w `server.js` oraz `GOALS` w `sd-analytics.js`), zaktualizowano `.harness/spec.json` (`status: "ACTIVE"`), dodano testy E2E Playwright (UTM bez PII, DNT/GPC, `rel="noopener"`, brak degradacji WCAG/LCP/CLS) oraz opcjonalny check w `scripts/smoke-test.mjs --check-upstreams`.
