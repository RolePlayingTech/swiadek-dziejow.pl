# Log trwałych decyzji (ADR-lite)

| Data | Decyzja | Powód / dowód | Status |
| --- | --- | --- | --- |
| 2026-12-01 | Git `articles-cms/data/articles.json` nie jest źródłem prawdy o produkcyjnych danych. | 6 publikacji w Git vs 10 w publicznej liście i 9 w Mumro. | Potwierdzone; migracja oczekuje #9 |
| 2026-12-01 | Źródłem implementacji „Historia Polski” jest `RolePlayingTech/swiadek-dziejow-historia-polski`. | Repo prywatne zawiera Next.js i 22 rozdziały. | Potwierdzone; sprawdzić build vs export |
| 2026-12-01 | Nie aktualizować produkcyjnego eksportu przed audytem brakujących mediów. | 23 ścieżki w historyData bez plików w dwóch repo Git. | Guardrail do czasu `historia-polski#1` |
| 2026-12-01 | Osobne workspace Mumro dla Świadka (4) i produktu Mumro (7). | Connector zwraca dwa niezależne konteksty. | Potwierdzone |
| 2026-12-01 | Rozwój workflow artykułów powiązanych z filmami pozostaje otwarty. | Właściciel przekaże wymagania później. | Nieprojektowane |

Nowe decyzje dopisuj dopiero po uzgodnieniu i sprawdzeniu wpływu na istniejący kod. Nie zapisuj tokenów, adresów prywatnych serwerów ani produkcyjnych danych w tym pliku.
