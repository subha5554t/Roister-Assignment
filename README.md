# roister — Lead List Qualification

You have a list of leads and an idea of who you want to sell to. This app takes
both and hands back the list of people worth talking to.

**Live app:** https://roister-lead-qualifier.vercel.app
**Code:** https://github.com/subha5554t/Roister-Assignment

The live app runs the real pipeline against Gemini and a Neon Postgres
database. There is no account to create — open it and start a campaign.

---

## The flow

1. **Create a campaign.** Name it, drop in a leads CSV and an ICP PDF. The PDF
   is read for text on the server; the CSV is parsed in your browser.
2. **The ICP turns into two prompts.** One decides whether a *company* fits,
   the other decides whether a *job title* fits. Both are written in plain
   English and both are editable.
3. **The pipeline runs.** Rows are cleaned, unique companies and titles are
   sent to the model in batches, and the surviving leads go through the data
   checks (personal email, domain match, name cleanup).
4. **You get a list.** Qualified leads, the reason each row was kept or
   dropped, and a CSV export.

### What's on each screen

| Screen | Contents |
|---|---|
| Campaigns | Every campaign with its lead count, status and a menu to stop, resume or delete it |
| New campaign | The upload form |
| Campaign → Overview | The funnel: how many rows came in, how many were dropped at each step, how many qualified |
| Campaign → Prompts | The two prompts, with edit / save / re-run |
| Campaign → Files | The CSV and the ICP PDF with their sizes and row counts |
| Campaign → Leads | The results table with filters, search and export |

---

## Running it locally

You need Node 22 or newer, a Postgres database, and an API key for whichever
model you want to use. If you would rather not use a real model yet, set
`LLM_PROVIDER=mock` — the mock classifier is deterministic and costs nothing.

```bash
cp .env.example .env     # then fill in DATABASE_URL and LLM_API_KEY
npm install
npm run migrate          # creates the 9 tables
npm run dev              # http://localhost:3000
```

For a local database instead of Neon, Docker works well:

```bash
docker run -d --name roister-postgres -p 5433:5432 \
  -e POSTGRES_USER=roister -e POSTGRES_PASSWORD=roister -e POSTGRES_DB=roister_test \
  postgres:16
```

Then point `DATABASE_URL` and `DATABASE_URL_UNPOOLED` at
`postgresql://roister:roister@localhost:5433/roister_test`.

The other scripts:

```bash
npm run verify           # typecheck + lint + tests + production build
npm run worker           # 30k-row benchmark (needs a reachable database)
npm run generate         # write a new migration after changing the schema
```

---

## How a campaign actually runs

Everything lives in `src/server/pipeline/engine.ts`. The engine runs one
*stage* per *tick*, and a tick is one HTTP request:

```
import → clean → company_fit → title_fit → finalize → done
```

This shape is not an accident. The app is deployed on Vercel, and Vercel
serverless functions cannot run for longer than a few minutes and cannot
share memory between requests. So instead of a background worker that owns the
campaign, the campaign owns itself in Postgres: each tick reads the current
stage, does one piece of work, writes the new state, and returns. The browser
polls the tick endpoint every couple of seconds while the campaign is running.

Because the state lives in the database and not in a process, a campaign
survives a cold start, a deploy, or a crashed request. It picks up at the
batch it left off at.

**The lease.** Two browser tabs on the same campaign would otherwise fire two
ticks at the same rows. Before doing any work a tick takes a lease on the
campaign row, with a 90-second expiry that it renews while it runs. A second
tick that cannot take the lease simply does nothing. The same lease is what
`Save & re-run` takes, which is why a re-run returns `409` while a tick is in
flight instead of quietly fighting it.

**Stop and resume.** Stopping sets a flag; the current tick finishes and then
the campaign parks in `paused`. Resuming continues from the same stage.

**The stages.**

| Stage | What it does |
|---|---|
| Import | The browser parses the CSV and uploads it in chunks of 2.5 MB or less. Each chunk is idempotent, so a retry cannot duplicate rows. The server computes the derived columns (normalised email, domain, name tokens, company key) once, at ingest. |
| Clean | Pure SQL, no model calls. Blank emails are dropped, malformed emails are dropped, duplicates are removed by normalised email. |
| Company fit | One model call per *unique company*, batched 20 at a time. The same company with 40 rows in the CSV is judged once. |
| Title fit | The same idea for *unique titles*, batched 40 at a time, and only for leads that passed company fit. |
| Finalize | The data checks. Personal-email providers are dropped (unless the company website is that same provider), the email domain is checked against the company website, names and company names are cleaned, and the survivors are marked qualified. |

---

## The prompts

Each campaign has exactly two prompts, and both are generated from the ICP
document when the campaign starts.

The company-fit prompt asks the model to judge whether a company matches the
ICP's industry, headcount range, geography and disqualifiers. The title-fit
prompt asks whether a job title is one of the buyer roles the ICP names. Both
come with a fixed output contract — the model has to answer with a verdict and
a reason and nothing else. That contract is appended by the server, so it
cannot be edited away, and it is shown under the editor so you can see exactly
what the model is being asked for.

### Versions

Every save creates a new version row instead of changing the old one. This is
not bookkeeping for its own sake: the fit results are cached per prompt
version, so a new version invalidates exactly the right results and nothing
else. The old verdict stays on disk next to the old prompt that produced it.

The campaign also records *which* version it is currently being scored with.
Editing a prompt does not change what the campaign is scored with, only
re-running it does. That distinction is what keeps the "Prompts used" panel
honest.

| Action | What happens |
|---|---|
| **Save** | Stores the edit as a new version. The campaign keeps using the version it had. |
| **Save & re-run** | Stores the edit and re-scores the campaign with it, in one request. Only the edited kind is re-scored; the other kind keeps its verdicts, because its prompt did not change. |
| **Reset to generated** | Generates both prompts from the ICP again and stores them as new versions. |

The Leads tab has a **Prompts used** panel that names the versions behind the
current list and lets you read the prompt text itself. The Overview tab shows
the same thing.

---

## Working at 30,000 rows

`npm run worker` seeds 30,000 synthetic leads and runs the real engine over
them with the mock provider. Measured on this machine (local Postgres, 30k
rows, 500 unique companies, 4 unique titles):

```
Seeded in                 1.04 s
Ticks                     5
Pipeline time            14.34 s
Total time               15.51 s
Qualified               16380
Dropped                 13620  (360 personal email, 1500 domain mismatch, 11760 company no fit)
```

The mock provider is what makes that number meaningful — it isolates the
database work from the model work. The same pipeline against real Gemini on
the 337-row sample file took about 10 seconds across 5 ticks.

Four things keep the row count from being a problem:

- The browser parses the CSV in a worker and uploads it in chunks, so no
  single request is large enough to hit a body limit.
- Cleaning is set-based SQL. It is one statement over 30,000 rows, not 30,000
  statements.
- The model only ever sees *unique* companies and titles. On the 337-row
  sample, 210 surviving leads collapse to 199 companies and 88 titles, which
  is 287 model calls instead of 420.
- The leads table is paginated in SQL and the export streams, so browsing and
  downloading a 30k-row campaign does not load the table into memory.

One bug worth mentioning, because it only showed up at this scale: the
finalize stage used to write one `UPDATE` per dropped lead. On a campaign
where 18,240 leads failed the domain check that was 18,240 round trips and 46
seconds — longer than a tick is allowed to run. It now groups the drops by
reason and writes them in batches of 1,000, and the same stage handles 30,000
candidates in under two seconds.

---

## The stack

| | |
|---|---|
| Next.js 16 (App Router) + React 19 | The whole app is a server-rendered Next.js app with route handlers for the API. Server components read the database directly; the interactive tabs are client components on TanStack Query. |
| TypeScript | Strict mode, no `any` in the domain layer. |
| Tailwind 4 + shadcn/ui | The components are shadcn primitives in `src/components/ui`, so they are ours to edit rather than a dependency to fight. |
| Drizzle ORM + Postgres (Neon) | Nine tables. Drizzle gives typed queries and real migrations; Neon gives a pooled URL for runtime and an unpooled one for migrations. |
| Zod | Every request body and query parameter is validated at the edge of the route handler. Every model response is validated before it reaches the database. |
| PapaParse | Streaming CSV parsing in the browser, in a worker. |
| tldts | Registrable-domain extraction, so `mail.example.co.uk` and `example.co.uk` compare correctly. |
| unpdf | PDF text extraction for the ICP document. |

### Where the code lives

```
src/
  core/       pure domain logic, no database and no Next.js imports
              email, domain, name and company-name cleaning, preprocessing,
              stats invariants, the prompt output contract
  server/
    db/       schema and the Postgres client
    repos/    typed queries per table
    pipeline/ the engine, the lease, and one file per stage
    llm/      provider clients, retry, batching, prompt templates
  app/        routes, API handlers and the pages
  components/ the UI
scripts/      the 30k benchmark
tests/        the vitest suite
```

The rule that keeps this from turning into spaghetti: `src/core` never imports
anything from `src/server`, and the stage files never import each other. Only
the engine knows the order of the stages.

---

## Environment variables

| Variable | Required | Default | What it does |
|---|---|---|---|
| `DATABASE_URL` | yes | — | Pooled Postgres connection (Neon's `-pooler` host) |
| `DATABASE_URL_UNPOOLED` | for migrations | — | Direct connection, used by `drizzle-kit migrate` |
| `LLM_PROVIDER` | yes | `gemini` | `gemini`, `openai-compatible` or `mock` |
| `LLM_API_KEY` | unless `mock` | — | Key for the chosen provider |
| `LLM_BASE_URL` | for `openai-compatible` | — | Endpoint base URL |
| `LLM_MODEL` | yes | `gemini-3.8-flash` | Primary model |
| `LLM_MODEL_FALLBACKS` | no | — | Comma-separated models to try when the primary is out of quota or retired |
| `LLM_CONCURRENCY` | no | `6` | How many model requests run at once |
| `LLM_COMPANY_BATCH_SIZE` | no | `20` | Companies per batch |
| `LLM_TITLE_BATCH_SIZE` | no | `40` | Titles per batch |
| `LLM_TIMEOUT_MS` | no | `60000` | Per-request timeout |
| `APP_URL` | yes | `http://localhost:3000` | The app's own base URL |
| `WORKER_SECRET` | yes | — | Idempotency key for tick calls |
| `TICK_BUDGET_MS` | no | `45000` | How long one tick may run |
| `LEASE_TTL_MS` | no | `90000` | Lease lifetime, renewed at a third of it |
| `MAX_CSV_ROWS` | no | `50000` | Hard cap on rows per CSV |
| `MAX_ICP_BYTES` | no | `4194304` | Hard cap on the ICP PDF (4 MB) |

The batch size and concurrency can also be changed from the Settings page,
which stores them in the database so they survive a restart.

---

## Tests

`npm run verify` runs the whole gate: TypeScript, ESLint, the vitest suite
(383 tests across 22 files) and a production build. It has to be green before
anything gets committed.

The suite is local-only and git-ignored — it is not part of the published
repository. It covers the cleaning rules against the spec tables, the prompt
versioning and the re-run path, the API contracts, and the stats invariants
that have to hold after every stage.

The invariants are worth spelling out, because they are what makes a number on
the Overview tab trustworthy:

```
imported = blank + malformed + duplicate + after_cleaning
after_cleaning = company_fit + company_no_fit + company_errors
company_fit = title_fit + title_no_fit + title_errors
title_fit = personal_email + domain_mismatch + qualified
companies_scored <= unique_companies
```

They are asserted after every stage and logged, so a mismatch fails loudly
rather than producing a plausible-looking wrong number.

---

## Deploying

The app is on Vercel, connected to the GitHub repository, so a push to `main`
deploys it. The database is Neon Postgres with three branches: `main` for
production, `dev` and `test` for everything else.

Deploying it yourself:

1. Create a Neon project and run `DATABASE_URL_UNPOOLED=<unpooled-url> npm run migrate`.
2. Create a Vercel project from this repository.
3. Set the environment variables from the table above for both Production and
   Preview.
4. Deploy. The tick and import routes set `maxDuration = 60`, which is the
   limit of the current Vercel plan.

Two things to know if you point this at a different model: the Gemini free
tier allows 20 requests per day *per model*, and a 30k-row campaign needs
roughly 100–200 requests. The engine survives that — it is resumable, and
results are cached per prompt version, so it picks up where it left off — but
one day's free quota will not finish a 30k run. Use a paid key or the mock
provider for the full scale.

---

## Things I would change

- **No authentication.** Anyone with the URL can start a campaign and spend
  model credits. It was left out because the brief describes an internal tool,
  but it is the first thing to add before this is exposed more widely.
- **The domain check is strict.** If a CSV row has no company website, the
  match cannot be proven and the row is dropped as a domain mismatch. A
  `gmail.com` address only counts as a personal address when the company
  website is something else — if the company's own site is `gmail.com`, the
  row is kept. Both rules are what the spec asks for, and both surprise people,
  so the reason is shown next to every dropped row.
- **The mock provider is a hash.** It is perfect for tests and for measuring
  the database work, but it never gets better and it does not read the prompt.
- **Cold starts.** The first tick after a period of inactivity pays the
  serverless cold start, a couple of seconds. The lease covers the gap.
- **One model call per unique unit.** A campaign where every lead is a
  different company costs one call per lead. Batching is per company and per
  title because that is what the prompts ask for; batching across companies
  with a shared context would be the next optimisation.
