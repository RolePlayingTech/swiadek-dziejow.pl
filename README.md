# Świadek Dziejów

Projekt Grzegorza Stuczyńskiego / roleplayinglife, łączący historię, nowe technologie
i edukację: interaktywna Historia Polski, artykuły, filmy i warsztat czytania źródeł.

- Strona: https://swiadek-dziejow.pl
- YouTube: https://www.youtube.com/@swiadek_dziejow
- Autor i materiały: https://swiadek-dziejow.pl/o-projekcie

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
| `docs/` | Analiza projektu i przygotowanie zgłoszenia stypendialnego |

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
Na serwerze produkcyjnym zasoby statyczne są przechowywane w cache przeglądarki.
Po zmianie serwera CMS należy ponownie uruchomić usługę artykułów.

## Sprawdzenie

```bash
npm test
```

Test uruchamia osobny CMS na wolnym porcie i używa danych tymczasowych. Sprawdza
normalizację interpunkcji, publikowane kanały, ukrywanie szkiców i politykę CSP
dla skryptu artykułów. Nie modyfikuje danych projektu.
