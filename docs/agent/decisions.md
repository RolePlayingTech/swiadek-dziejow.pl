# Log trwałych decyzji architektonicznych (ADR-lite)

| Data | Decyzja | Powód / dowód | Status |
| --- | --- | --- | --- |
| 2026-12-01 | Produkcyjne dane CMS przechowywane w `/var/lib/swiadek-dziejow-articles/articles.json` poza drzewem Git (`ARTICLES_DATA_DIR`). | 10 opublikowanych artykułów na produkcji vs 6 w starszym snapshocie Git; ochrona przed nadpisaniem podczas `git merge` (`#9`). | Wdrożone w kodzie i unit systemd |
| 2026-12-01 | Lokalny `npm run dev` używa nieśledzonego `articles-cms/.local-data/` inicjalizowanego z `articles-cms/fixtures/articles.seed.json`. | Czysty `git status` podczas pracy lokalnej i natychmiastowy zestaw artykułów testowych bez 156 KB base64. | Wdrożone |
| 2026-12-01 | Allowlistowy tokenizer HTML (`articles-cms/sanitize-html.js`) + CSP ze skrótem SHA-256 skryptu `PAGE_SCRIPT`. | Regexowy filtr HTML dopuszczał obejścia encjami i zagnieżdżeniami; CSP blokuje inline JS, a tokenizer chroni strukturę DOM (`#11`). | Wdrożone |
| 2026-12-01 | Zamrażanie publicznych slugów i obsługa `previous_slugs` przez `301 Moved Permanently`. | Ochrona zaindeksowanych adresów URL w Google przy edycji tytułów oraz bezpieczna migracja slugów (`#12`). | Wdrożone |
| 2026-12-01 | Odrzucanie wygasających URL-i S3/MinIO (`X-Amz-Expires`) i dużych `data:image/*` na wejściu API CMS (`422`). | Zapobieganie martwym ilustracjom (`403`/`404`) i puchnięciu pliku JSON bazy artykułów (`#3`). | Wdrożone |
| 2026-12-01 | Publikacja nowych artykułów SEO bezpośrednio w bazie CMS i `html/assets/articles/` bez zależności od Mumro. | Decyzja właściciela w `#22`: Mumro służy opcjonalnie jako webhook API i bezciasteczkowa analityka `wa_DRu7oiXMoXiW117JsnANN4fb`. | Obowiązujące |
| 2026-12-01 | Źródłem aplikacji „Historia Polski” jest prywatne repo `RolePlayingTech/swiadek-dziejow-historia-polski`, a „Historii Technologii” lokalny projekt właściciela `C:\repos\swiadek-dziejow\technologia`. | Potwierdzone podczas inwentaryzacji serwera Hetzner (`#6`, `#19`, `#21`). | Potwierdzone |

Nowe decyzje dopisuj z datą i odniesieniem do konkretnego zgłoszenia lub PR. Nigdy nie umieszczaj tu sekretów ani tokenów.
