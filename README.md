# Świadek Dziejów

Projekt Grzegorza Stuczyńskiego / roleplayinglife, łączący historię, nowe technologie
i edukację: interaktywna Historia Polski, artykuły, filmy i warsztat czytania źródeł.

- Strona: https://swiadek-dziejow.pl
- YouTube: https://www.youtube.com/@swiadek_dziejow
- Autor i materiały: https://swiadek-dziejow.pl/o-projekcie

## SEO i wydajność

[Audyt techniczny i wyniki pomiarów](docs/audyt-seo.md) · [Otwarte zadania](https://github.com/RolePlayingTech/swiadek-dziejow.pl/issues) · [Mapa witryny](https://swiadek-dziejow.pl/sitemap.xml)

## Uruchomienie lokalne

Wymagany Node.js 20 lub nowszy. Serwery korzystają z modułów wbudowanych, bez
zewnętrznych zależności produkcyjnych.

```bash
npm run dev
```

Strona działa pod `http://127.0.0.1:8080`. Serwer uruchamia także CMS artykułów na
porcie 3004. Jeśli porty są zajęte, można podać własne:

```bash
DEV_PORT=8088 CMS_PORT=3014 npm run dev
```

Przy testowaniu importu artykułów ustaw `ARTICLES_DATA_DIR` na osobny katalog,
aby nie zmieniać właściwych danych. Konfigurację integracji opisuje
[README CMS](articles-cms/README.md).

## Struktura

| Katalog / plik | Zawartość |
| --- | --- |
| `html/index.html` | Strona główna i wybór filmów |
| `html/o-projekcie.html` | Biogram, osobiste profile autora i opis dorobku |
| `html/warsztat-historyczny.html` | Warsztat z pytaniami, wskazówkami i drukiem |
| `html/assets/` | Style, skrypty i ilustracje |
| `html/historia-polski/` | Statyczny eksport aplikacji Next.js |
| `articles-cms/` | Serwer artykułów oraz integracja z Mumro |
| `deploy/nginx/` | Konfiguracja domeny, przekierowań, cache i proxy |
| `docs/` | Audyt SEO, źródła i dokumentacja projektu |

Stronę główną i podstrony edytuje się bez etapu budowania. Repozytorium zawiera
gotowy eksport Historii Polski; pierwotne komponenty i konfiguracja tej aplikacji
nie są tutaj dostępne. Atlas jest oddzielną aplikacją.

## Aktualizacja materiałów

Sekcja filmowa zawiera ręcznie wybrane materiały z kanału. Po zmianie wyboru
zaktualizuj identyfikatory filmów, tytuły, długości i miniatury w `html/index.html`.
Przycisk „Najnowsze filmy na kanale” prowadzi bezpośrednio do aktualnych publikacji
na YouTube. Pochodzenie użytych miniatur opisuje
[dokumentacja materiałów](docs/materialy-wideo.md).

Po zmianie CSS lub JS zaktualizuj parametr wersji `?v=` w odwołaniach HTML.
Nowe wersje grafik i fontów nazwij osobno, aby przeglądarki pobrały zmienione pliki.
Ilustracje w treści są podawane w WebP, a obrazy do podglądów udostępnień w JPG.

## Wdrożenie

Nginx czyta pliki publiczne z katalogu `html/` produkcyjnego checkoutu.
Produkcyjne dane artykułów CMS rezydują poza repozytorium w `/var/lib/swiadek-dziejow-articles/articles.json` (`ARTICLES_DATA_DIR` w [jednostce systemd](deploy/systemd/swiadek-dziejow-articles.service)), dzięki czemu `git merge --ff-only origin/main` nigdy nie nadpisuje żywych publikacji.

Zalecane wdrożenie ze sprawdzeniem preflight, backupem artykułów, manifestem SHA i automatycznym smoke-testem:

```bash
./scripts/deploy.sh
```

Szczegółowe procedury wdrożenia, aktualizacji Nginx (`--with-system`), publikacji artykułów bez udziału Mumro oraz rollbacku (`./scripts/rollback.sh`) opisują [instrukcja wdrożeń](docs/agent/deployment.md) oraz [AGENTS.md](AGENTS.md).

## Sprawdzenie

```bash
npm test
npm run test:e2e
```

`npm test` weryfikuje kontrakt harnessu, skanuje repozytorium przeciw wyciekowi sekretów oraz uruchamia testy jednostkowe, bezpieczeństwa (allowlista HTML/XSS) i współbieżności CMS na izolowanych danych tymczasowych. `npm run test:e2e` uruchamia testy przeglądarkowe Playwright (desktop + mobile) oraz kontrolę dostępności WCAG (`axe-core`).
