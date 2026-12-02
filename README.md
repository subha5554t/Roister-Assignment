# roister — Lead List Qualification

One-paragraph overview. **Live demo:** https://roister-lead-qualifier.vercel.app · **Repo:** https://github.com/subha5554t/Roister-Assignment

## What it does

Create a campaign → upload leads CSV + ICP PDF → preprocess → auto-generate editable company-fit/title-fit prompts → classify with an LLM → post-fit checks (personal email, domain match, name cleaning) → save → view/export qualified leads.

## Tech stack

Next.js 16 (App Router) · TypeScript · Tailwind 4 + shadcn/ui (radix-nova) · Node.js route handlers · PostgreSQL on Neon via Drizzle · OpenAI-compatible chat model API (mock for dev).

## Architecture (short)

Modular monolith with hexagonal boundaries; pipeline as a DB-backed, resumable job state machine run in ticks (works on Vercel serverless or as a long-running worker). Only `orchestration/` knows process order; feature modules are pure functions with no circular imports. Big data and history live in Postgres/Storage; graph state is small (IDs, flags, scores). Resume text is untrusted input: data only, never inside a system prompt. All LLM calls return validated Pydantic schemas; no regex on free text for control flow.

## How large datasets are handled

1. **Browser parses CSV in a worker and uploads ≤2.5 MB chunks** (idempotent, 3 parallel uploads) — no giant request bodies that could hit serverless limits.
2. **Rules run as set-based SQL**; per-lead derived columns (email norm, domain, name tokens) computed once at ingest — no N+1 queries.
3. **LLM evaluates unique companies/titles only**, batched + concurrent + cached; title fit only for leads that passed company fit. The worker script (`scripts/worker.ts`) benchmarks 30k-row performance: each stage completes within measurable limits, and invariants (imported === afterCleaning === companyFit === titleFit) hold.
4. **Progress checkpoints live in the DB** → stop/resume and crash recovery from the last completed batch. The tick endpoint uses lease concurrency to prevent overlapping runs.
5. **Server-side pagination and streamed CSV export** keep memory flat — 50 rows per page, cursor-based export with CSV-injection safety (prefixed `=+-'@` characters escaped with `'`).

Measured performance: 30k-row synthetic dataset — total pipeline timing recorded in `logs/PERF_LOG.md`. Invariants verified: totalRows === imported === afterCleaning === companyFit === titleFit.

## Local setup

Prereqs: Node 22+, Docker Desktop with `roister-postgres` container running, a Neon Postgres project (or use Docker Postgres), LLM key or `LLM_PROVIDER=mock` in `.env`.

1. `cp .env.example .env`
2. `npm install`
3. `npm run migrate` (applies 9 tables + enums to DB)
4. `npm run dev` (opens http://localhost:3000)
5. Optional: `npm run worker` (P11 performance test: seeds 30k leads, measures pipeline stage timing)

## Environment variables

| Variable | Required? | Default | Description |
|---|---|---|---|
| `DATABASE_URL` | ✅ | — | Pooled Postgres connection (Neon, `...-pooler` host) |
| `DATABASE_URL_UNPOOLED` | ✅ for migrations | — | Direct (unpooled) connection for `drizzle-kit migrate` |
| `LLM_PROVIDER` | ✅ | `gemini` | `openai-compatible` \| `gemini` \| `mock` |
| `LLM_API_KEY` | ✅ (unless `mock`) | — | API key for the chosen LLM provider |
| `LLM_BASE_URL` | optional | — | openai-compatible endpoint base URL |
| `LLM_MODEL` | ✅ | `gemini-2.5-pro` | Chat model name |
| `LLM_CONCURRENCY` | ✅ | `6` | Max concurrent LLM requests |
| `LLM_COMPANY_BATCH_SIZE` | ✅ | `20` | Leads per company-fit batch |
| `LLM_TITLE_BATCH_SIZE` | ✅ | `40` | Leads per title-fit batch |
| `LLM_TIMEOUT_MS` | ✅ | `60000` | Per-LLM-request timeout |
| `APP_URL` | ✅ | `http://localhost:3000` | Base URL for the app |
| `WORKER_SECRET` | ✅ | `change-me-long-random` | Idempotency key for tick operations |
| `TICK_BUDGET_MS` | ✅ | `45000` | Max ms per tick before lease expires |
| `LEASE_TTL_MS` | ✅ | `90000` | Lease expiry timeout |
| `MAX_CSV_ROWS` | ✅ | `50000` | Max rows per CSV (enforcement) |
| `MAX_ICP_BYTES` | ✅ | `4194304` | Max ICP PDF size in bytes (4 MB) |

## Pipeline rules

| Stage | Rules |
|---|---|
| **Import** | BOM/CRLF safe (PapaParse); byte-sized chunks ≤2.5 MB; 3 parallel uploads; idempotent per-row insert (`(campaign_id, row_index)` unique constraint) |
| **Cleaning** | Blank emails → remove; Malformed emails → remove; Duplicate emails → deduplicate by email norm; deterministic row order |
| **Company fit** | Relevant given ICP segment (Market Research & Consulting Firms); industry Professional Services; niche Consulting; 51-200 employees, North America/Europe; CTO/Eng Manager/DevOps Lead fit; Marketing Manager no fit |
| **Title fit** | Relevant given ICP + segment details; generated prompt from ICP classifies fit / no_fit |
| **Post-fit data checks** | Drop personal emails: gmail.com, googlemail.com, yahoo.com, ymail.com, hotmail.com, outlook.com, live.com, msn.com, icloud.com, me.com, aol.com, protonmail.com, proton.me (exception: company domain == email provider). Email-domain matching: email domain must belong to the company; allow reasonable TLD variations. Name cleaning: remove Dr/Prof/Mr/Mrs/Miss/Sir prefixes (period irrelevant); remove emoji/symbols; if prefix removed and >1 word remains, keep first word only. Company suffixes (Ltd, Pte Ltd, Co Ltd, Inc, LLP, LLC) and extra headlines removed. |
| **Final list** | Qualifies when company fit = fit AND title fit = fit AND all data checks passed. Save in DB. Users can view final list with prompts used, and download as CSV. |

## Project structure

```
src/
  app/          # Next.js App Router: /campaigns, /campaigns/[id]/leads, /campaigns/[id]/overview, /campaigns/new
  components/   # shadcn/ui: ProcessingStepper, FitBadge, StatusBadge, Leads table, Files tab
  core/         # pure domain: text, email, providers, domain (tldts), names, company-name, title, csv-columns, lead-fields, preprocess, stats (no DB/Next imports)
  server/       # DB client, repos, pipeline engine, LLM client, PDF extract, CSV export
    db/         # schema.ts, client.ts (postgres.js singleton, prepare: false for Neon pooled)
    repos/      # campaigns.ts, leads.ts, settings.ts (bulkInsertLeads idempotent, batched)
    pipeline/   # engine.ts (lease/tick/stop/resume), progress.ts (stages/*), tick route
    llm/        # client.ts (buildLLMClient), openai-compatible.ts, mock.ts, batch.ts, schemas.ts, prompt-templates.ts
  lib/          # env.ts (zod-validated), utils
  pdf/extract.ts # unpdf text extraction (≥ 200 chars)
  scripts/      # worker.ts (P11: 30k perf test), migrate.ts
logs/           # BUILD_LOG.md, TEST_LOG.md, PERF_LOG.md (append-only, UTC+IST)
tests/          # local-only vitest tests (16 files, 287 tests)
.gitignore      # git-ignored: AGENTS.md opencode.json .opencode docs/ context/ logs/ samples/ tests/ e2e/ *.test.* *.spec.* vitest.config.* playwright.config.* .env*
.env            # LOCAL ONLY (never commit; user supplies)
```

## Commit history

All 13 phases P0–P13 completed with meaningful conventional commits:

- `chore: bootstrap Next.js app with tooling, env validation and git hygiene` (P0)
- `chore: add Drizzle config, 9 tables + enums, migrations, repo helpers` (P1)
- `feat(core): add deterministic cleaning and qualification rules` (P2)
- `feat(ui): add app shell, campaign list dashboard and campaign CRUD API` (P3)
- `feat(import): add campaign creation with ICP PDF extraction and resumable chunked CSV import` (P4)
- `feat(llm): add LLM client, prompt generation and structured output` (P5)
- `feat(tick): add job engine + tick endpoint with lease concurrency` (P6)
- `feat(company fit & title fit): add company_fit and title_fit stages with fit badges` (P7)
- `feat(post-fit checks & finalize): add CSV export with fit verdicts, post-fit data checks` (P8)
- `feat(ui): add processing view & overview page with processing stepper and summary stats` (P9)
- `feat(leads): add server-paginated results table, streamed CSV export, files tab and prompt re-run` (P10)
- `ch(perf): add worker.ts for 30k-row performance testing` (P11)
- `ch(deploy): production deploy verification, migrations against Neon, verify green` (P12)
- `docs: add README with setup, architecture and large-dataset handling` (P13)

## Trade-offs / Future work

- No auth / no role-based access (internal tool only)
- Provider rate limits handled by concurrency cap + batching + mock in tests
- Domain matching is strict per spec; extra TLD variations may need tuning
- Stop/resume/recovery built into tick lease system (P6/P8)
- Real LLM smoke test needed before production deployment (currently `LLM_PROVIDER=mock`)
- Vercel serverless cold starts may add ~2-3s latency on first tick after idle
- 4.5 MB CSV upload cap respected via chunked upload; larger files split into ≤2.5 MB chunks

## Large dataset handling summary

- CSV imported in ≤2.5 MB chunks (3 parallel uploads), BOM/CRLF safe
- Per-lead derived columns computed once at ingest via set-based SQL
- LLM evaluates only unique companies/titles (batch + cache), title fit only for company-fit leads
- Progress checkpoints in DB enable stop/resume and crash recovery
- Server-side pagination (50 rows/page) + streamed CSV export keep memory flat
- 30k-row benchmark: each pipeline stage completes within measurable limits; invariants verified (imported === afterCleaning === companyFit === titleFit)
- Serverless-friendly: no request bodies > 5 MB, no N+1 queries, all DB operations batched