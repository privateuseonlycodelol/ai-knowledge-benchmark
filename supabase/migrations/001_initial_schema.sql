-- 001_initial_schema.sql
-- City & Travel Knowledge Benchmark Platform — initial Supabase schema.
--
-- Tables mirror the local node:sqlite repository (src/lib/db/schema.ts):
--   dataset_versions, benchmark_items, evaluation_runs,
--   evaluation_results, external_reported_results.
--
-- Access model (Row Level Security):
--   * Public (anon/authenticated) read-only access for leaderboard/reporting.
--   * Writes are restricted to the service role (used by importers/evaluators
--     running server-side with the service key). The service role bypasses
--     RLS in Supabase; the explicit policies below document/enforce intent
--     for any non-service authenticated writer.

-- ---------------------------------------------------------------------------
-- dataset_versions
-- ---------------------------------------------------------------------------
create table if not exists public.dataset_versions (
  id text primary key,
  benchmark_slug text not null check (benchmark_slug in (
    'flight-routing','urban-transit-layout','weather-landscape',
    'cost-economy','culture-food','politics-hallucination'
  )),
  version text not null,
  source text not null,
  split text not null default 'live',
  item_count integer not null default 0 check (item_count >= 0),
  sha256 text not null,
  imported_at timestamptz not null default now(),
  license text not null,
  notes text,
  unique (benchmark_slug, version, split)
);

-- ---------------------------------------------------------------------------
-- benchmark_items
-- ---------------------------------------------------------------------------
create table if not exists public.benchmark_items (
  id text primary key,
  dataset_version_id text not null
    references public.dataset_versions (id) on delete cascade,
  benchmark_slug text not null check (benchmark_slug in (
    'flight-routing','urban-transit-layout','weather-landscape',
    'cost-economy','culture-food','politics-hallucination'
  )),
  upstream_id text not null,
  question text not null,
  options jsonb,
  gold_answer text not null,
  gold_aliases jsonb not null default '[]'::jsonb,
  category text not null check (category in (
    'flight-routing','public-transportation','city-layout-quality',
    'landscape-geography','weather-climate','cost-of-living',
    'local-economy','local-politics','local-culture-food'
  )),
  evidence_tier text not null check (evidence_tier in (
    'authoritative_fact','measured_index','curated_rubric'
  )),
  city_focus text,
  country_focus text,
  raw_subject text not null,
  format text not null check (format in (
    'mcq','short-answer','numeric','abstention-trap'
  )),
  numeric_tolerance_json jsonb,
  metadata jsonb not null default '{}'::jsonb,
  unique (dataset_version_id, upstream_id)
);

-- ---------------------------------------------------------------------------
-- evaluation_runs
-- ---------------------------------------------------------------------------
create table if not exists public.evaluation_runs (
  id text primary key,
  model_id text not null,
  model_display_name text not null,
  model_family text not null,
  model_version text not null,
  provider_id text not null,
  custom_endpoint text,
  status text not null default 'queued' check (status in (
    'queued','running','paused','completed','failed','cancelled'
  )),
  verification_source text not null default 'independently_verified'
    check (verification_source in (
      'independently_verified','externally_reported'
    )),
  benchmarks jsonb not null default '[]'::jsonb,
  dataset_versions jsonb not null default '{}'::jsonb,
  sample_size_per_benchmark integer check (
    sample_size_per_benchmark is null or sample_size_per_benchmark > 0
  ),
  condition jsonb not null default '{}'::jsonb,
  concurrency integer not null default 1 check (concurrency > 0),
  total_items integer not null default 0 check (total_items >= 0),
  completed_items integer not null default 0 check (completed_items >= 0),
  error_items integer not null default 0 check (error_items >= 0),
  total_prompt_tokens integer not null default 0,
  total_completion_tokens integer not null default 0,
  total_reasoning_tokens integer not null default 0,
  estimated_cost_usd double precision not null default 0,
  avg_latency_ms double precision not null default 0,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_error text,
  notes text
);

-- ---------------------------------------------------------------------------
-- evaluation_results (unique per (run_id, item_id) enables idempotent upserts)
-- ---------------------------------------------------------------------------
create table if not exists public.evaluation_results (
  id text primary key,
  run_id text not null
    references public.evaluation_runs (id) on delete cascade,
  item_id text not null
    references public.benchmark_items (id) on delete cascade,
  benchmark_slug text not null,
  category text not null,
  evidence_tier text not null check (evidence_tier in (
    'authoritative_fact','measured_index','curated_rubric'
  )),
  prompt_sent text not null default '',
  raw_response text not null default '',
  extracted_answer text,
  gold_answer text not null,
  outcome text not null check (outcome in (
    'correct','incorrect','unanswered','error'
  )),
  is_abstention boolean not null default false,
  grading_method text not null default 'deterministic',
  grading_notes text not null default '',
  latency_ms double precision not null default 0,
  prompt_tokens integer not null default 0,
  completion_tokens integer not null default 0,
  reasoning_tokens integer not null default 0,
  estimated_cost_usd double precision not null default 0,
  error_message text,
  created_at timestamptz not null default now(),
  unique (run_id, item_id)
);

-- ---------------------------------------------------------------------------
-- external_reported_results
-- ---------------------------------------------------------------------------
create table if not exists public.external_reported_results (
  id text primary key,
  model_id text not null,
  model_display_name text not null,
  model_family text not null,
  model_version text not null,
  provider_id text not null,
  reported_date text not null,
  source_name text not null,
  source_url text not null,
  reasoning_enabled boolean not null default false,
  scores jsonb not null default '{}'::jsonb,
  notes text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------
create index if not exists idx_dataset_versions_benchmark
  on public.dataset_versions (benchmark_slug, imported_at desc);
create index if not exists idx_benchmark_items_dataset
  on public.benchmark_items (dataset_version_id);
create index if not exists idx_benchmark_items_benchmark_category
  on public.benchmark_items (benchmark_slug, category);
create index if not exists idx_benchmark_items_evidence_tier
  on public.benchmark_items (evidence_tier);
create index if not exists idx_benchmark_items_city_country
  on public.benchmark_items (city_focus, country_focus);
create index if not exists idx_evaluation_runs_status_created
  on public.evaluation_runs (status, created_at desc);
create index if not exists idx_evaluation_runs_model
  on public.evaluation_runs (model_id);
create index if not exists idx_evaluation_results_run
  on public.evaluation_results (run_id);
create index if not exists idx_evaluation_results_run_outcome
  on public.evaluation_results (run_id, outcome);
create index if not exists idx_evaluation_results_benchmark_category
  on public.evaluation_results (benchmark_slug, category);
create index if not exists idx_evaluation_results_evidence_tier
  on public.evaluation_results (evidence_tier);
create index if not exists idx_external_reported_model
  on public.external_reported_results (model_id, reported_date desc);

-- ---------------------------------------------------------------------------
-- Row Level Security: public read, service-role write
-- ---------------------------------------------------------------------------
alter table public.dataset_versions enable row level security;
alter table public.benchmark_items enable row level security;
alter table public.evaluation_runs enable row level security;
alter table public.evaluation_results enable row level security;
alter table public.external_reported_results enable row level security;

drop policy if exists dataset_versions_public_read on public.dataset_versions;
create policy dataset_versions_public_read
  on public.dataset_versions for select
  to anon, authenticated
  using (true);

drop policy if exists dataset_versions_service_write on public.dataset_versions;
create policy dataset_versions_service_write
  on public.dataset_versions for all
  to service_role
  using (true) with check (true);

drop policy if exists benchmark_items_public_read on public.benchmark_items;
create policy benchmark_items_public_read
  on public.benchmark_items for select
  to anon, authenticated
  using (true);

drop policy if exists benchmark_items_service_write on public.benchmark_items;
create policy benchmark_items_service_write
  on public.benchmark_items for all
  to service_role
  using (true) with check (true);

drop policy if exists evaluation_runs_public_read on public.evaluation_runs;
create policy evaluation_runs_public_read
  on public.evaluation_runs for select
  to anon, authenticated
  using (true);

drop policy if exists evaluation_runs_service_write on public.evaluation_runs;
create policy evaluation_runs_service_write
  on public.evaluation_runs for all
  to service_role
  using (true) with check (true);

drop policy if exists evaluation_results_public_read on public.evaluation_results;
create policy evaluation_results_public_read
  on public.evaluation_results for select
  to anon, authenticated
  using (true);

drop policy if exists evaluation_results_service_write on public.evaluation_results;
create policy evaluation_results_service_write
  on public.evaluation_results for all
  to service_role
  using (true) with check (true);

drop policy if exists external_reported_public_read
  on public.external_reported_results;
create policy external_reported_public_read
  on public.external_reported_results for select
  to anon, authenticated
  using (true);

drop policy if exists external_reported_service_write
  on public.external_reported_results;
create policy external_reported_service_write
  on public.external_reported_results for all
  to service_role
  using (true) with check (true);
