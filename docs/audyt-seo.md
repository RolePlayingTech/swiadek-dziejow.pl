# Audyt SEO i wydajności Świadka Dziejów

1 grudnia 2026 r. · [swiadek-dziejow.pl](https://swiadek-dziejow.pl/)

## Zmiany

| Obszar | Stan wyjściowy | Wdrożenie |
| --- | --- | --- |
| Adresy | `www`, `index.html`, końcowe ukośniki i rozszerzenia HTML tworzyły duplikaty. Mapa podawała adres Historii Polski z przekierowaniem. | Przekierowania 301 zachowują parametry. Adresy w mapach, linki i canonical są zgodne. Eksporty danych Next.js mają nagłówek `X-Robots-Tag: noindex`. |
| Odkrywanie treści | Główny HTML nie miał linków do pojedynczych esejów ani do dwóch nowszych doświadczeń. Historia technologii była zapowiadana mimo działającej aplikacji. | Dodano linki do wybranych esejów, Historii Technologii, Milionerów bez chleba i Wielkiego Trebusza. Przy przewijaniu do artykułów strona nadal pobiera najnowsze wpisy. |
| Artykuły | Archiwum zgłaszało nową datę modyfikacji przy każdym pobraniu mapy. Dwa artykuły zawierały niedostępne ilustracje. | Uporządkowano daty, nawigację okruszkową i JSON-LD. Uszkodzone ilustracje zastąpiono krótkimi fragmentami tekstu do czasu odzyskania oryginałów. |
| Obrazy i CSS | Atlas na stronie głównej miał 665 180 B. Jedna plansza była zapisana w HTML jako base64, a duży obraz Enigmy ważył 3,5 MB. | Użyto WebP, obraz Atlasu ma 49 284 B. Plansza potopu jest osobnym plikiem z określonymi wymiarami. Style artykułów są współdzielonym plikiem. |
| Fonty i transport | Zewnętrzne arkusze i kilka zestawów fontów opóźniały renderowanie. CSS i JS na głównej domenie były przesyłane bez gzip. | Fraunces i Inter są lokalne, z zestawem znaków obejmującym polski. Przeglądarka może pozostać przy kroju zastępczym przy wolnym pierwszym pobraniu. Menu mobilne ustala układ przed renderem. Nginx kompresuje zasoby tekstowe i ustawia cache dla WebP i WOFF2. |
| Błędy | Ogólne 404 zwracało domyślną stronę Nginx. Szablon brakującego artykułu wskazywał canonical do archiwum. | Własna strona 404 i prawdziwy status HTTP 404. Brakujący artykuł ma `noindex` i link do archiwum. |

Zmiany adresów i danych strukturalnych oparto na wytycznych Google. [Canonical](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls) · [Mapy witryn](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap) · [Linki](https://developers.google.com/search/docs/crawling-indexing/links-crawlable) · [Article](https://developers.google.com/search/docs/appearance/structured-data/article)

## Pomiar

Mobilny Lighthouse 12.8.2 z Chromium bez cache i domyślną symulacją mobilną. Oba pomiary dotyczyły publicznego adresu i wykonano je z klienta na hoście serwisu. Pojedyncze przebiegi pokazują koszt ładowania w laboratorium. Dane rzeczywiste i widoczność w wynikach wymagają dostępu do Search Console. [Core Web Vitals](https://web.dev/articles/vitals)

| Strona główna | Przed | Po wdrożeniu |
| --- | ---: | ---: |
| Performance | 63/100 | 96/100 |
| SEO | 100/100 | 100/100 |
| LCP | 5,13 s | 2,65 s |
| CLS | 0,180 | 0,000 |
| Transfer | 1 632 kB | 405 kB |

Transfer strony głównej spadł o około 75%. HTML artykułu o potopie po kompresji zmniejszył się z 145 kB do 17 kB. Plansza ładuje się osobno po zbliżeniu do ilustracji. Jeden z głównych skryptów Historii Polski zmniejszył transfer z 276 kB do 114 kB dzięki gzip.

Na produkcji sprawdzono HTTP 200, canonical i opisy wszystkich 18 adresów z map, przekierowania, błędy 404, obrazy artykułów i JSON-LD. W przeglądarce sprawdzono menu mobilne, listę najnowszych artykułów, wejście do osi czasu oraz odnośniki dostępne bez JS. Test CMS potwierdził też wykluczenie szkiców z mapy.

Do powtórzenia pomiaru w środowisku z Chromium:

```bash
npx lighthouse@12.8.2 https://swiadek-dziejow.pl/ --only-categories=performance,seo
```

[Wdrożenie SEO i wydajności #7](https://github.com/RolePlayingTech/swiadek-dziejow.pl/pull/7) · [Stabilizacja menu mobilnego #8](https://github.com/RolePlayingTech/swiadek-dziejow.pl/pull/8)

## Serwer i osobne aplikacje

Host obsługuje kilka aplikacji. W próbce miał 2 vCPU, 3,7 GiB RAM, około 1,9 GiB dostępnej pamięci i około 2,3 GiB zajętego swapu. `vmstat` pokazał aktywne odczyty ze swapu i krótkie skoki oczekiwania na dysk. Strona główna i CMS w próbkach HTTP zwracały pierwszy bajt w około 50–270 ms. Pojedyncze odpowiedzi Milionerów i Wielkiego Trebusza miały TTFB powyżej 3 s. Przed decyzją o rozbudowie serwera potrzeba pomiarów w kilku porach oraz rozdzielenia wyników per aplikacja. [Zadanie #2](https://github.com/RolePlayingTech/swiadek-dziejow.pl/issues/2)

Historia Polski dostarcza w HTML ekran wejściowy. Rozdziały otwiera skrypt. Zmiany w tym repozytorium obejmują metadane gotowego eksportu, transport i linkowanie. Osobne adresy rozdziałów wymagają pracy nad źródłem aplikacji. [Zadanie #6](https://github.com/RolePlayingTech/swiadek-dziejow.pl/issues/6)

## Zadania GitHub

| Priorytet | Zadanie |
| --- | --- |
| P1 | [#1 Search Console i punkt odniesienia SEO](https://github.com/RolePlayingTech/swiadek-dziejow.pl/issues/1) |
| P1 | [#6 Osobne adresy rozdziałów Historii Polski](https://github.com/RolePlayingTech/swiadek-dziejow.pl/issues/6) |
| P1 | [#3 Trwałe ilustracje i import z Mumro](https://github.com/RolePlayingTech/swiadek-dziejow.pl/issues/3) |
| P2 | [#2 Aplikacje, Atlas i monitoring hosta](https://github.com/RolePlayingTech/swiadek-dziejow.pl/issues/2) |
| P2 | [#4 Strony filmów i transkrypcje](https://github.com/RolePlayingTech/swiadek-dziejow.pl/issues/4) |
| P2 | [#5 Rozwój tekstów i źródeł](https://github.com/RolePlayingTech/swiadek-dziejow.pl/issues/5) |

Wersje lokalne krojów pochodzą z dystrybucji Google Fonts. W repozytorium znajdują się licencje SIL OFL. [Fraunces](../html/assets/fonts/fraunces-OFL.txt) · [Inter](../html/assets/fonts/inter-OFL.txt)
