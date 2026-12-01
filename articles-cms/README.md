# Swiadek Dziejow Articles CMS

Small Node.js service used as a Mumro custom CMS target for historical articles.

## Public routes

- `GET /artykuly-historyczne` - article index (hero, featured latest article, grid)
- `GET /artykuly-historyczne/:slug` - public article page (auto table of contents, reading
  progress, share links, related articles, Article JSON-LD)
- `GET /artykuly-historyczne/feed.json` - latest public articles for the home page embed
- `GET /artykuly-historyczne/feed.xml` - RSS 2.0 feed (latest 20 public articles)
- `GET /artykuly-historyczne/sitemap.xml` - sitemap of public article pages

The article pages load locally hosted Fraunces and Inter fonts and shared
styles from the site's `/assets/` directory. Use the root project's
`npm run dev` to preview both the CMS and its static assets.

The article interaction script is allowed by its SHA-256 hash in the CSP. The
hash is computed from `PAGE_SCRIPT` at startup, so video controls and reading
navigation work without enabling arbitrary inline JavaScript.

Titles, excerpts and article HTML use short hyphens. Existing records are
normalized when read, and new Mumro imports are normalized before storage.
Article identifiers, slugs, publication states and timestamps are preserved.

## Validation

Run `npm test` to exercise the HTTP routes with an isolated temporary data
directory. The test checks text normalization, draft visibility, JSON/RSS output
the CSP hash, canonical redirects, draft exclusion from the sitemap, and Article
and BreadcrumbList structured data.

## Mumro route

- `GET /api/mumro/articles` - Mumro CMS health-check, requires `Authorization: Bearer <MUMRO_CMS_SECRET>`
- `POST /api/mumro/articles` - upserts article payload sent by Mumro

The service expects Mumro's custom CMS payload with `article` and `site` objects.
Published articles are public immediately. Future articles become public after
their scheduled date. Drafts are stored but not listed publicly.

## Runtime & Data Separation

Systemd unit (`deploy/systemd/swiadek-dziejow-articles.service`):

```bash
systemctl status swiadek-dziejow-articles.service
```

Environment file:

```text
/etc/swiadek-dziejow-articles.env
```

The env file stores the shared Mumro CMS secret and must not be committed or
served publicly.

Production data file (`ARTICLES_DATA_DIR`):

```text
/var/lib/swiadek-dziejow-articles/articles.json
```

Local development (`npm run dev` without `ARTICLES_DATA_DIR`) uses the untracked
`articles-cms/.local-data/articles.json` seeded automatically from
`articles-cms/fixtures/articles.seed.json`. Backups and migrations are managed via
`node scripts/backup-articles.mjs`.
