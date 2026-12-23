# Analityka Mumro i pomiar konwersji (`wa_DRu7oiXMoXiW117JsnANN4fb`)

Dokument definiuje architekturę analityki ekosystemu **Świadek Dziejów**, słownik danych (**metryki mierzone vs estymowane**), kontrakt kolektora [`html/assets/sd-analytics.js`](../../html/assets/sd-analytics.js), agregator first-party `POST/GET /api/mumro/article-metrics` oraz wnioski diagnostyczne dla zgłoszenia `#18`.

---

## 1. Złota zasada: dane mierzone vs estymowane

W raportach, audytach i opisach PR obowiązuje ścisły rozdział telemetrii rzeczywistej od estymacji:

| Kategoria | Status | Źródło prawdy i definicja |
|---|---|---|
| **Odsłony (`pageviews`), sesje (`sessions`), odwiedzający (`visitors`)** | **MIERZONE** | Rekordy `event_type="pageview"` w `website_analytics_events` (`app.mumro.io`, `site_id=2`) oraz dzienne liczniki w `/api/mumro/article-metrics`. |
| **Źródła ruchu (`referrer_host`) i kampanie UTM (`us, um, uc, uco, ut`)** | **MIERZONE** | Nagłówek `document.referrer` oraz parametry `utm_*` utrwalane na czas sesji w `sessionStorage` (`mumro_wa_utm_<host>`). |
| **Kliknięcia wyjściowe na YouTube (`outbound_youtube_click`)** | **MIERZONE** | Kliknięcie w kartę filmu, link kanału lub CTA prowadzące na `youtube.com` / `youtu.be` (z identyfikatorem filmu `video_id` i sekcją `placement`). |
| **Intencja odtworzenia wideo w artykule (`video_embed_play_intent`)** | **MIERZONE (intencja)** | Kliknięcie użytkownika w fasadę `.yt-frame[data-yt]` ładujące `youtube-nocookie.com/embed/<id>?autoplay=1`. **Uwaga:** rzeczywisty czas oglądania (*Watch Time / Retention*) wewnątrz iframe'a YouTube jest mierzony wyłącznie w **YouTube Studio**, nigdy nie wolno go zgadywać z liczby kliknięć fasady. |
| **Ukończenie lektury eseju (`article_read_complete`)** | **PROXY / HEURYSTYKA** | Zdarzenie wyzwalane jednokrotnie w sesji po spełnieniu obu warunków: przewinięcie treści `.article-body` do `>= 80%` wysokości **oraz** `>= 45 s` aktywnego czasu karty (`document.visibilityState !== "hidden"`). Dla rozdziałów Historii Polski (`hp_journey_complete`): `>= 80%` + `>= 30 s`. |
| **Deklarowany czas czytania (`metadata.reading_time`)** | **ESTYMOWANE** | Statyczne wyliczenie z liczby słów (~200 słów/min), nie czas spędzony przez czytelnika. |

---

## 2. Zweryfikowany baseline pomiarowy Mumro (`2026-06-18` – `2026-12-01`)

Dane odczytane w trybie `READ ONLY` dla `organization_id=4`, `site_id=2` (`swiadek-dziejow.pl`, token publiczny `wa_DRu7oiXMoXiW117JsnANN4fb`):

- **Cały okres (`2026-06-18` – `2026-12-01`)**: `1 586` odsłon (`pageviews`), `1 082` unikalnych odwiedzających (`visitors`), `1 310` sesji, współczynnik sesji jedno-odsłonowych `88,5%`, `0` zarejestrowanych konwersji (`et=conversion`), `0` wizyt z parametrami UTM.
- **Ostatnie 30 dni (`2026-11-02` – `2026-12-01`)**: `550` odsłon (`+57,1%` m/m), `387` odwiedzających (`+40,2%` m/m), `479` sesji (w tym `375` odsłon organicznych 2–30 XI przy średniej `12,9`/dzień oraz `175` odsłon 1 XII podczas wdrożeń i testów).
- **Źródła zewnętrzne (cały okres)**: `Direct` (`688`), `Google Search + Android Google App` (`656` — `73,1%` ruchu zewnętrznego), `facebook.com` (`207`), `bing.com` (`11`), `t.co` (`6`), `duckduckgo.com` (`5`), `atlas.swiadek-dziejow.pl` (`4`), `instagram.com` (`4`), `youtube.com` (`0` z braku kart końcowych i linków UTM pod filmami).
- **Artykuły dodane poza Mumro**: są rejestrowane w surowych zdarzeniach `website_analytics_events` (np. Cuszima `13` PV, Pol Pot `10` PV, Pechowe miejsca `3` PV), lecz w widoku `by_article` Mumro mają `article_id = NULL`. Lukę tę zamyka agregator first-party `/api/mumro/article-metrics` indeksujący ruch bezpośrednio po `slug` i `video_id`.

---

## 3. Kontrakt techniczny kolektora (`sd-analytics.js` + Mumro `collect.gif`)

### 3.1. Dlaczego `GET` z `keepalive`, a nie `navigator.sendBeacon()`
Endpoint Mumro `https://app.mumro.io/api/website-analytics/collect.gif` akceptuje **wyłącznie metodę `GET`**. Wywołanie `navigator.sendBeacon()` wysyła żądanie `POST`, co skutkuje błędem **`HTTP 405 Method Not Allowed`** i cichą utratą konwersji wyjściowych.

Dlatego [`html/assets/sd-analytics.js`](../../html/assets/sd-analytics.js) wysyła zdarzenia do Mumro przez:
- `fetch(gifUrl, { method: "GET", mode: "no-cors", keepalive: true, credentials: "omit" })` dla nawigacji wyjściowych (np. kliknięcie w YouTube), z fallbackiem `new Image().src = gifUrl`,
- `new Image().src = gifUrl` dla zdarzeń śródstronicowych.

Na stronach posiadających już tag `<script async src="https://app.mumro.io/api/website-analytics/script.js?p=wa_DRu7oiXMoXiW117JsnANN4fb"></script>`, `sd-analytics.js` ustawia `skipMumro: true` dla pierwszej odsłony dokumentu (brak duplikacji `pageview` w Mumro), przejmując:
1. Kolejne przejścia SPA (`history.pushState` / `popstate`),
2. Wszystkie `16` celów konwersji (`et=conversion&goal=<goal_key>`), które Mumro wyklucza z mianownika `bounce_rate_pct` i prezentuje w `conversion_breakdown` (limit 20 kluczy),
3. Zapis zero-PII do lokalnego agregatora `POST /api/mumro/article-metrics`.

Strony błędów (`404.html` oraz odpowiedzi `404` z `articles-cms/server.js`) **nie ładują skryptów analitycznych**, aby błędy skanerów i literówki URL nie zawyżały odsłon ani współczynnika odrzuceń.

### 3.2. Kanoniczna taksonomia 16 celów (`goal_key`)

Budżet `conversion_breakdown` w Mumro wynosi maksymalnie 20 kluczy — nie wolno wstawiać dynamicznych slugów ani ID filmów do pola `goal` (kontekst trafia do `ut = vid:<id>_loc:<placement>` oraz do pól `slug`, `video_id`, `placement` w `/api/mumro/article-metrics`):

| `goal_key` | Obszar | Wyzwalacz |
|---|---|---|
| `video_embed_play_intent` | Artykuły / aplikacje | Kliknięcie w fasadę wideo `.yt-frame[data-yt]` / `.youtube-facade-btn` |
| `outbound_youtube_click` | Cały ekosystem | Kliknięcie w link prowadzący do filmu, Shorts lub kanału `@swiadek_dziejow` na YouTube |
| `outbound_source_click` | Artykuły / warsztat | Kliknięcie w zewnętrzne źródło bibliograficzne lub muzealne wewnątrz tekstu |
| `social_outbound_click` | Cały ekosystem | Kliknięcie w profil społecznościowy (Instagram, Facebook, X, LinkedIn) |
| `eco_cross_nav` | Cały ekosystem | Przejście między modułami ekosystemu (np. Portal → Atlas, Artykuły → Wielki Trebusz) |
| `article_read_complete` | Artykuły CMS | Przewinięcie `.article-body` do `>= 80%` oraz `>= 45 s` aktywnej lektury |
| `workshop_engage` | Warsztat historyczny | Kliknięcie `#printWorkshop` lub rozwinięcie `>= 2` wskazówek `<details>` |
| `hp_timeline_engage` | Historia Polski | Interakcja z osią czasu lub wybór rozdziału |
| `hp_journey_complete` | Historia Polski | Przeczytanie rozdziału (`>= 80%` + `>= 30 s` aktywnego czasu) |
| `tech_epoch_milestone` | Historia Technologii | Odkrycie kamienia milowego / epoki technologicznej |
| `atlas_explore_engage` | Atlas Świadka Dziejów | Wybór wydarzenia na globie 3D lub użycie filtra kolekcji |
| `milionerzy_start` | Milionerzy 1923 | Rozpoczęcie symulacji hiperinflacji 1923 |
| `milionerzy_complete` | Milionerzy 1923 | Ukończenie pełnego scenariusza reformy Grabskiego |
| `trebusz_first_shot` | Wielki Trebusz | Oddanie pierwszego strzału w symulatorze 3D |
| `trebusz_complete` | Wielki Trebusz | Ukończenie wyzwania oblężniczego |
| `game_share_card` | Gry i symulacje | Pobranie lub udostępnienie karty wyniku |

---

## 4. Szablon UTM dla opisów filmów i komentarzy na YouTube

Aby zamknąć lukę `youtube.com = 0` w atrybucji (przeglądarki mobilne i aplikacja YouTube często przycinają nagłówek `Referer`), każdy link do portalu w opisach filmów, przypiętych komentarzach i kartach społeczności na YouTube powinien stosować szablon:

```text
https://swiadek-dziejow.pl/artykuly-historyczne/<slug>?utm_source=youtube&utm_medium=video_desc&utm_campaign=<youtube_video_id>
```

Przykłady gotowe do wklejenia:
- **Cuszima (`Bd5HwWzBNY0`)**:
  `https://swiadek-dziejow.pl/artykuly-historyczne/ii-eskadra-pacyfiku-bitwa-pod-cuszima-1904-1905?utm_source=youtube&utm_medium=video_desc&utm_campaign=Bd5HwWzBNY0`
- **5 najbardziej pechowych miejsc (`YEE7k9hQVOI`)**:
  `https://swiadek-dziejow.pl/artykuly-historyczne/5-najbardziej-pechowych-miejsc-na-swiecie?utm_source=youtube&utm_medium=video_desc&utm_campaign=YEE7k9hQVOI`
- **Przypięty komentarz**: zmień `utm_medium=pinned_comment`.
- **YouTube Shorts**: zmień `utm_medium=shorts`.

---

## 5. Separacja domen (`swiadek-dziejow.pl` vs `atlas.swiadek-dziejow.pl`) i API `/api/mumro/article-metrics`

Zgodnie z wymaganiem `#26` (*„nie mieszać domen w statystykach”*):
1. Skrypt Mumro weryfikuje nagłówek `Origin`/`Referer` przeciwko domenie `Site.domain = "swiadek-dziejow.pl"` i odrzuca zdarzenia z subdomen statusem `202 {"accepted": false, "reason": "domain_mismatch"}`.
2. `sd-analytics.js` **nigdy nie podszywa** `atlas.swiadek-dziejow.pl` pod token `wa_DRu7oiXMoXiW117JsnANN4fb`. Gdy dla Atlasu zostanie utworzona osobna usługa w Mumro, wystarczy przekazać jej token w `VITE_MUMRO_TRACKING_ID` (lub atrybucie `<html data-mumro-id="wa_...">`).
3. Jednocześnie `sd-analytics.js` raportuje agregaty zero-PII do lokalnego endpointu `POST https://swiadek-dziejow.pl/api/mumro/article-metrics`, który przechowuje osobne kubły `hosts["swiadek-dziejow.pl"]` i `hosts["atlas.swiadek-dziejow.pl"]` w `${ARTICLES_DATA_DIR}/analytics-rollup.json` (`/var/lib/swiadek-dziejow-articles/analytics-rollup.json`).
4. Nagłówek `Access-Control-Allow-Origin` dla `/api/mumro/article-metrics` jest wystawiany **wyłącznie** dla `https://atlas.swiadek-dziejow.pl` (obce domeny `Origin` otrzymują `403`). Odczyt `GET /api/mumro/article-metrics` wymaga autoryzacji `Authorization: Bearer $MUMRO_CMS_SECRET`.

### Integracja w aplikacjach satelitarnych

Każda aplikacja na `swiadek-dziejow.pl/*` (oraz Atlas po załadowaniu `sd-analytics.js`) może wywoływać globalny helper:

```js
// Bezpieczne wywołanie celu konwersji (no-op przy DNT/GPC lub przed załadowaniem skryptu)
window.sdTrack?.("trebusz_first_shot", {
  placement: "sim_canvas",
  once: true, // opcjonalna deduplikacja w obrębie sesji
});

// Lub przez pełny obiekt API:
window.SwiadekAnalytics?.trackGoal("tech_epoch_milestone", {
  placement: "epoka_pary",
  dedupeKey: "epoch:epoka_pary",
});
```

Deklaratywnie w HTML wystarczy dodać atrybuty `data-sd-goal`, `data-sd-video` (opcjonalnie) oraz `data-sd-placement`:

```html
<a href="https://www.youtube.com/watch?v=Bd5HwWzBNY0"
   data-sd-goal="outbound_youtube_click"
   data-sd-video="Bd5HwWzBNY0"
   data-sd-placement="hero_cta">Obejrzyj film</a>
```

---

## 6. Podsumowanie diagnostyki zgłoszenia `#18` (tryb READ ONLY)

Weryfikacja wykonana bez modyfikacji danych produkcyjnych Mumro:
1. **`ArticleJob #27` (`2026-11-28`, `strategy:run:55:article`)**: agent wyszukujący źródła wybrał 3 pliki PDF po HTTP (`polska1918-89.pl/pdf/*.pdf`), wyekstrahował nagłówek autora PDF (`"SEBASTIAN LIGARSKI, IPN SZCZECIN"`) jako roboczy tytuł zadania, a krok `editorial_revision` (`deepseek-flash`) osiągnął pułap `output_tokens = 16 292 / 16 384` (`99,4%`), urywając odpowiedź przed domknięciem weryfikatora redakcyjnego (`status="failed"`, `error=null`).
2. **`Schedule #2` / `Draft #56` (`held:insufficient_verified_window_sources`)**: harmonogram miał ustawione `delivery_mode="draft_only"` oraz okno `lookback_days=0, lookahead_days=7`; uruchomienie 25 XI prawidłowo wstrzymało publikację, ponieważ wyszukiwarka zwróciła źródła spoza okna lub niskiej jakości (`studocu.id`, YouTube Shorts, artykuły z 11–22 XI).
3. **`Drafts #44 i #48` (`cms_delivery_state="blocked"`, `last_publish_error=null`)**: szkice wygenerowano bez aktywnej flagi autoryzacji automatycznej publikacji (`cms_authorization=null`), a ilustracja `MediaAsset #1851` w szkicu `#48` posiada `moderation_status="review_required"` — wymaga zatwierdzenia przez właściciela w interfejsie Mumro przed wysyłką do `/api/mumro/articles`.

---

## 7. Aktualizacja po audycie `2026-12-22` (`#37`, `#40`, satelity i rezerwa PartyStage)

1. **Jednolity kontrakt endpointu**: jedynym i kanonicznym endpointem first-party rollupu w CMS jest `POST/GET /api/mumro/article-metrics` (starsze wpisy w dokumentacji z 1 XII zostały poprawione).
2. **Wykryte luki wymagające naprawy w Fazie 2 (`#37`, `#40`)**:
   - Sprawdzenie sygnału Global Privacy Control musi używać standardowego `navigator.globalPrivacyControl === true` (nie `window.globalPrivacyControl`).
   - Zewnętrzny skrypt `https://app.mumro.io/api/website-analytics/script.js` ignoruje obecnie `DNT`/`GPC`/boty i zapisuje identyfikatory bezwarunkowo — zgłoszenie po stronie `RolePlayingTech/mumro` oraz minimalizacja przekazywanego URL/referrera po stronie `sd-analytics.js` (`#40`).
   - Aplikacje satelitarne (`historia-polski` → `HTTP 422`, `milionerzy-1923` → brak DNT/GPC/`vid`/`sid`, `historia-technologii`/`wielki-trebusz` → niezgodny klucz UTM `sessionStorage`) wymagają wyrównania do wspólnego klucza `mumro_wa_utm_<host>` i schematu zero-PII `POST /api/mumro/article-metrics`.
3. **Budżet kluczy Mumro pod przyszłą integrację PartyStage (`HOLD`)**: obecnie aktywnych jest `16/20` kluczy `goal_key`. W [RFC integracji PartyStage](rfc-partystage-integration.md) zarezerwowano dokładnie **1** nowy klucz (`outbound_partystage_click`, do dodania dopiero po decyzji właściciela `GO`), pozostawiając `3` sloty rezerwy.
