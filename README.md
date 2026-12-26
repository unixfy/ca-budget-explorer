# ca-budget-explorer

Interactive explorer to understand the very complex CA state budget — expenditures and revenues,
drillable to every published line item, built only from official sources (ebudget.ca.gov / DOF).

## Run

```sh
npm install
npm run dev          # http://localhost:5173 -> /2026-27/enacted
npm run build        # Cloudflare Worker (server-rendered) in .svelte-kit/cloudflare/
npm run preview      # build, then serve the production Worker locally (wrangler dev, local D1/R2)
npm run deploy       # create the R2 bucket + D1 database if missing, apply D1 migrations, build, deploy
npm run check        # type check
```

Pushes to `main` deploy automatically (`.github/workflows/deploy.yml`: tests, type check, then
`npm run deploy`); run it by hand with `gh workflow run deploy.yml`.

## Data

Canonical, year-agnostic contract: `src/lib/data/schema.ts`. Each dataset is one fiscal year at one
point in time: `governors-budget` (January), `may-revision` (May) or `enacted` (June/July), e.g.
`/2026-27/enacted`. Old one-letter links (`/2026-27/e`) redirect.

In production the data lives in **R2** (`cabudget-data`, files under
`data/{fy}/{pointInTime}/{versionHash}/`) and **D1** (`cabudget-meta`: which version of each dataset
is live, plus run history). The Worker serves `/data/**` from them; `scripts/etl/run.ts` builds and
publishes. Locally, `static/data/` is used instead (`npm run data:pull` fills it from R2).

Run the ETL steps by hand (same steps the pipeline runs):

```sh
A="--fiscal-year 2026-27 --point-in-time enacted"
npm run etl:exp     -- $A   # ebudget JSON API + department PDFs -> expenditures, departments/*, funds, search, meta
npm run etl:rev     -- $A   # DOF Summary Schedules 1/6/8/9/10 + fund condition statements -> revenues, flows
npm run etl:patch   -- $A   # merge revenue totals + search entries into meta/search
npm run etl:type    -- $A   # every program row -> bytype (what the money pays for; rules in scripts/etl/lib/spend-types.ts)
npm run etl:recon   -- $A   # cross-checks against DOF's own totals -> reconciliation
npm run etl:sources -- $A   # catalog of every source file used -> sources-catalog
```

Or the whole pipeline against local D1/R2 (no Cloudflare account needed):

```sh
npx wrangler d1 migrations apply cabudget-meta --local
npm run pipeline -- build --local --fiscal-year 2026-27 --point-in-time enacted
npm run preview
```

Raw downloads are cached in `data-raw/` (gitignored); re-runs are offline. Amounts are in thousands of dollars.

The May Revision is January's Governor's Budget detail plus one May-change line per department: ebudget
publishes only department-level changes in May, and no revenue schedules.

Fund filter note: the default view is "State + federal funds" ($538.9B in 2026-27). The "State
funds" choice is DOF's headline figure (General + special + bond; $351.7B). Neither is
DOF's "all funds" figure ($793.7B), which also counts reimbursements and nongovernmental cost
funds; those double-count, so the explorer reports them separately and never adds them to totals.

## Operations

`.github/workflows/data.yml` runs `scripts/etl/run.ts scheduled` every day at 14:00 UTC:

- **Daily:** looks for newly published datasets (current and next fiscal year) and builds them,
  and rebuilds staged ones (a no-op when nothing upstream changed).
- **Sundays:** also rebuilds every live dataset (a no-op when nothing upstream changed) and prunes
  old versions from R2 (keeps the live one, the 3 before it, and recent staged builds).
- **Every build:** downloads everything fresh, builds twice and requires byte-identical output,
  requires at least as many reconciliation checks to pass as the live version, uploads, then flips
  the D1 pointer last. Any failure leaves the site on the previous version.
- **Pull requests that touch `scripts/etl/`** run `run.ts replay`: each live dataset is rebuilt
  offline from its archived raw inputs (`raw/{fy}/{pit}/{inputsHash}.tar.gz`) with the PR's code,
  and the output hash must equal the live version's. A mismatch fails the check and lists the files
  that differ; if the output change is intended, merge anyway and the next build publishes it. Locally:
  `node scripts/etl/run.ts replay --local [--fiscal-year FY --point-in-time POINT]`. Pull requests
  from forks get no secrets, so the replay is skipped there.
- **First dataset of a new fiscal year** is _staged_, not published. A person reviews it first.
  So is every build of a year without `scripts/etl/years/<fy>.ts` (the hand-entered chart
  transcriptions and year notes): the staged-review issue says to add it.

Problems arrive as GitHub issues (GitHub emails you):

| Label                           | Meaning                                                                         | What to do                                                                                 |
| ------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `pipeline:staged-review`        | A build is waiting for review                                                   | `npm run data:pull -- --staged FY/POINT`, `npm run dev`, then promote (below)              |
| `pipeline:build-failed`         | A build failed                                                                  | Open the run log in the issue; fix; re-run the workflow                                    |
| `pipeline:format-drift`         | A source no longer looks as the parsers expect (header, JSON field, empty list) | The issue names the file/URL, expected vs. found; fix the parser in `scripts/etl/`, re-run |
| `pipeline:publication-overdue`  | A publication is >7 days past its usual date                                    | Check ebudget.ca.gov and the latest run                                                    |
| `pipeline:prep-new-fiscal-year` | Opens Dec 1 for January's Governor's Budget                                     | Copy `scripts/etl/years/2026-27.ts` to `years/<fy>.ts` and update the transcriptions       |
| `pipeline:token-expiring`       | The Cloudflare token expires within 30 days                                     | Roll it (below)                                                                            |

Common commands (`gh workflow run data.yml -f command=... -f fiscal_year=... -f point_in_time=...`):

- **Promote** a staged build: `command=promote`.
- **Roll back** to an earlier version: `command=promote` with `-f version=<16-hex hash>` (hashes are
  in D1 `runs` and the run logs).
- **Force a rebuild:** `command=build` with `-f force=true`.
- **Prune by hand:** `command=prune` (dry run unless `-f dry_run=false`).
- **Roll the token:** create a new one (permissions below), then `gh secret set CLOUDFLARE_API_TOKEN`.

### One-time setup

1. Create a Cloudflare API token (dashboard → My Profile → API Tokens → Create Token → Custom),
   with an expiry date and these account permissions: **Workers Scripts: Edit**, **D1: Edit**,
   **Workers R2 Storage: Edit** (add **Account Settings: Read** if wrangler asks for it).
2. `gh secret set CLOUDFLARE_API_TOKEN` and paste it. If the token can see more than one account,
   also `gh secret set CLOUDFLARE_ACCOUNT_ID`.
3. Deploy once: `CLOUDFLARE_API_TOKEN=... npm run deploy`. Its first step (`npm run cf:setup`)
   creates the R2 bucket and D1 database if they don't exist; everything finds them by name, so
   there are no IDs to commit. If Wrangler does write IDs into `wrangler.jsonc`, committing them is
   harmless.
4. Merge to `main` (scheduled workflows only run from the default branch), then
   `gh workflow run data.yml -f command=build -f fiscal_year=2026-27 -f point_in_time=enacted`.
   It will be staged (first dataset): review and promote it.
5. `static/data/` is gitignored: never deploy with a pulled copy in it (`npm run data:pull`), since
   bundled files are served before the Worker and would shadow R2.
