# Chennai gate + SEO P0 (2 Jan 2027)

Salman's decision: Pilot Mama publicly shows only companies with a
current Chennai-area opening; those companies show **all their India
jobs** (incl. Remote-India). Companies with no Chennai opening are
removed reversibly (source paused, jobs expired, rows kept). Non-India
jobs never show publicly. Only active jobs, latest first. New
companies only with a Chennai opening.

## How it works

- **Chennai-area predicate** (`backend/src/utils/chennaiArea.ts`):
  exact audit terms (Chennai/Madras, OMR corridor, city localities,
  industrial belt; GST Road only with Chennai/TN context).
  Multi-location postings including a Chennai term count. Other TN
  cities, generic "Tamil Nadu"/"India", Remote-India do **not** count
  as Chennai.
- **Display gate** (`backend/src/services/publicGate.service.ts`):
  computed snapshot, no migration. One slim query over candidate-visible
  jobs, exact predicates in JS, cached 60s
  (`PUBLIC_GATE_CACHE_MS`). Public jobs/companies/suggestions/
  recommendations/agent/alerts/detail all apply it. Gated-out job
  detail = public 404; admin + owning employer/staff keep access;
  candidate applications/saved history untouched.
- **Ingestion**: `INGESTION_LOCATION_FILTER=india` now applies to
  **every** source (grandfather exemption removed). Explicit per-source
  override honoured only when narrower; `off` cannot widen. World jobs
  expire via normal reconciliation / stale expiry (rows kept).
- **Pausing**: `backend/scripts/pauseNoChennaiSources.ts` (dry-run
  default). Paused = `enabled=false` +
  `discoveryMetadata.pausedReason='no-chennai-openings-2027-01'` +
  ingested jobs expired via existing mechanism. Employer/staff jobs
  never touched; they follow the same public gate (an employer company
  qualifies through its own Chennai posting).
- **Probe**: end of each sync-all, at most
  `PAUSED_SOURCE_PROBE_PER_RUN` (default 1) paused sources, stalest
  first, each at most once per 7 days, discovery-only. Chennai opening
  found → re-enable + normal sync. Paused sources are never in the
  normal sync queue.
- **New companies**: after a trustworthy (non-PARTIAL) first sync with
  zero Chennai jobs, the source is paused again automatically
  (`pausedNoChennai: true` in the onboard result).
- **SEO**: logged-out `/` = "Jobs in Chennai" landing (live count,
  search, latest Chennai jobs, top companies, area links ≥10 jobs);
  logged-in dashboard unchanged. `/jobs/<uuid>-<slug>` job pages in the
  SPA + server-rendered HTML for bots/share crawlers (Vercel UA rewrite
  → backend `/seo/jobs/:idSlug`) with JobPosting JSON-LD (real fields
  only), canonical, per-job OG, WhatsApp share. Expired/gated job HTML
  = **410 Gone**, unknown id = 404. `/robots.txt` + dynamic
  `/sitemap.xml` (landing, browse, gated companies, Chennai jobs,
  cap 45k) served by backend, rewritten on pilotmama.in. Company-name
  cleanup is display-layer only (`utils/companyNameDisplay.ts`); stored
  names unchanged, admin sees raw names.
- **Deferred**: dedicated category/area landing pages (only build with
  ≥10 real jobs each and Search Console data; area chips link to
  filtered `/jobs` meanwhile). Stored `isChennaiArea` boolean/index is
  the P1 optimisation if the snapshot query ever hurts latency. Legacy
  prototype `/api/jobs` (separate store, authenticated interview page
  only) is not gated — it has no company linkage.

## Deploy + data steps (coordinator)

1. Merge/push branch; deploy backend (Cloud Run) with existing env
   (`INGESTION_LOCATION_FILTER=india` stays; optional
   `PAUSED_SOURCE_PROBE_PER_RUN=1`, `PUBLIC_GATE_CACHE_MS=60000`).
   No migration.
2. Deploy frontend (Vercel) — rewrites for `/robots.txt`,
   `/sitemap.xml`, bot `/jobs/:idSlug` go live with it.
3. Verify: `https://pilotmama.in/` logged-out landing + count;
   `/robots.txt`, `/sitemap.xml`; a Chennai job page; a gated-out job
   URL returns 404 (API) / 410 (bot HTML); admin sources/jobs still
   list everything.
4. Dry-run pause plan against prod DB and review counts/names:
   `cd backend && npx tsx scripts/pauseNoChennaiSources.ts`
5. Apply: `npx tsx scripts/pauseNoChennaiSources.ts --apply`
   (add `--include-zero-job-sources` only if Salman agrees to also
   pause zero-job sources — default keeps possibly-broken Chennai
   boards enabled).
6. Submit sitemap in Google Search Console + Bing Webmaster
   (Salman one-by-one steps), request indexing for `/`.

## Rollback

- Display gate: revert the deploy (gate is code-only, no data change).
- Paused sources: `npx tsx scripts/pauseNoChennaiSources.ts --rollback`
  then resync (sync-all) to restore their India jobs.
- Ingestion scope: setting `INGESTION_LOCATION_FILTER=off` re-widens
  ingestion on next syncs (expired world jobs reactivate if still on
  the career page).
