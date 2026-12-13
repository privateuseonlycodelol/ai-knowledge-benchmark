/**
 * SQLite schema for the local node:sqlite benchmark repository.
 *
 * This mirrors supabase/migrations/001_initial_schema.sql. JSON-typed values
 * (options, aliases, numeric tolerance, condition, scores, ...) are stored as
 * JSON text in *_json columns. Boolean flags are stored as 0/1 integers.
 */
export const SQLITE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS dataset_versions (
  id TEXT PRIMARY KEY,
  benchmark_slug TEXT NOT NULL,
  version TEXT NOT NULL,
  source TEXT NOT NULL,
  split TEXT NOT NULL DEFAULT 'live',
  item_count INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  license TEXT NOT NULL,
  notes TEXT,
  UNIQUE (benchmark_slug, version, split)
);

CREATE TABLE IF NOT EXISTS benchmark_items (
  id TEXT PRIMARY KEY,
  dataset_version_id TEXT NOT NULL REFERENCES dataset_versions(id) ON DELETE CASCADE,
  benchmark_slug TEXT NOT NULL,
  upstream_id TEXT NOT NULL,
  question TEXT NOT NULL,
  options_json TEXT,
  gold_answer TEXT NOT NULL,
  gold_aliases_json TEXT NOT NULL DEFAULT '[]',
  category TEXT NOT NULL CHECK (category IN (
    'flight-routing','public-transportation','city-layout-quality',
    'landscape-geography','weather-climate','cost-of-living',
    'local-economy','local-politics','local-culture-food'
  )),
  evidence_tier TEXT NOT NULL CHECK (evidence_tier IN (
    'authoritative_fact','measured_index','curated_rubric'
  )),
  city_focus TEXT,
  country_focus TEXT,
  raw_subject TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN (
    'mcq','short-answer','numeric','abstention-trap'
  )),
  numeric_tolerance_json TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  UNIQUE (dataset_version_id, upstream_id)
);

CREATE TABLE IF NOT EXISTS evaluation_runs (
  id TEXT PRIMARY KEY,
  model_id TEXT NOT NULL,
  model_display_name TEXT NOT NULL,
  model_family TEXT NOT NULL,
  model_version TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  custom_endpoint TEXT,
  status TEXT NOT NULL CHECK (status IN (
    'queued','running','paused','completed','failed','cancelled'
  )),
  verification_source TEXT NOT NULL CHECK (verification_source IN (
    'independently_verified','externally_reported'
  )),
  benchmarks_json TEXT NOT NULL DEFAULT '[]',
  dataset_versions_json TEXT NOT NULL DEFAULT '{}',
  sample_size_per_benchmark INTEGER,
  condition_json TEXT NOT NULL DEFAULT '{}',
  concurrency INTEGER NOT NULL DEFAULT 1,
  total_items INTEGER NOT NULL DEFAULT 0,
  completed_items INTEGER NOT NULL DEFAULT 0,
  error_items INTEGER NOT NULL DEFAULT 0,
  total_prompt_tokens INTEGER NOT NULL DEFAULT 0,
  total_completion_tokens INTEGER NOT NULL DEFAULT 0,
  total_reasoning_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  avg_latency_ms REAL NOT NULL DEFAULT 0,
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_error TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS evaluation_results (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES evaluation_runs(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  benchmark_slug TEXT NOT NULL,
  category TEXT NOT NULL,
  evidence_tier TEXT NOT NULL CHECK (evidence_tier IN (
    'authoritative_fact','measured_index','curated_rubric'
  )),
  prompt_sent TEXT NOT NULL DEFAULT '',
  raw_response TEXT NOT NULL DEFAULT '',
  extracted_answer TEXT,
  gold_answer TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN (
    'correct','incorrect','unanswered','error'
  )),
  is_abstention INTEGER NOT NULL DEFAULT 0,
  grading_method TEXT NOT NULL DEFAULT 'deterministic',
  grading_notes TEXT NOT NULL DEFAULT '',
  latency_ms REAL NOT NULL DEFAULT 0,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  reasoning_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  error_message TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (run_id, item_id)
);

CREATE TABLE IF NOT EXISTS external_reported_results (
  id TEXT PRIMARY KEY,
  model_id TEXT NOT NULL,
  model_display_name TEXT NOT NULL,
  model_family TEXT NOT NULL,
  model_version TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  reported_date TEXT NOT NULL,
  source_name TEXT NOT NULL,
  source_url TEXT NOT NULL,
  reasoning_enabled INTEGER NOT NULL DEFAULT 0,
  scores_json TEXT NOT NULL DEFAULT '{}',
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dataset_versions_benchmark
  ON dataset_versions (benchmark_slug, imported_at DESC);
CREATE INDEX IF NOT EXISTS idx_benchmark_items_dataset
  ON benchmark_items (dataset_version_id);
CREATE INDEX IF NOT EXISTS idx_benchmark_items_benchmark_category
  ON benchmark_items (benchmark_slug, category);
CREATE INDEX IF NOT EXISTS idx_benchmark_items_evidence_tier
  ON benchmark_items (evidence_tier);
CREATE INDEX IF NOT EXISTS idx_benchmark_items_city_country
  ON benchmark_items (city_focus, country_focus);
CREATE INDEX IF NOT EXISTS idx_evaluation_runs_status_created
  ON evaluation_runs (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_evaluation_runs_model
  ON evaluation_runs (model_id);
CREATE INDEX IF NOT EXISTS idx_evaluation_results_run
  ON evaluation_results (run_id);
CREATE INDEX IF NOT EXISTS idx_evaluation_results_run_outcome
  ON evaluation_results (run_id, outcome);
CREATE INDEX IF NOT EXISTS idx_evaluation_results_benchmark_category
  ON evaluation_results (benchmark_slug, category);
CREATE INDEX IF NOT EXISTS idx_evaluation_results_evidence_tier
  ON evaluation_results (evidence_tier);
CREATE INDEX IF NOT EXISTS idx_external_reported_model
  ON external_reported_results (model_id, reported_date DESC);

CREATE TABLE IF NOT EXISTS country_quizzes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  country_code TEXT NOT NULL,
  country_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  categories_json TEXT NOT NULL DEFAULT '[]',
  item_count INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL,
  source_summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS country_quiz_items (
  id TEXT PRIMARY KEY,
  quiz_id TEXT NOT NULL REFERENCES country_quizzes(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  benchmark_slug TEXT NOT NULL,
  question TEXT NOT NULL,
  options_json TEXT,
  gold_answer TEXT NOT NULL,
  gold_aliases_json TEXT NOT NULL DEFAULT '[]',
  category TEXT NOT NULL CHECK (category IN (
    'flight-routing','public-transportation','city-layout-quality',
    'landscape-geography','weather-climate','cost-of-living',
    'local-economy','local-politics','local-culture-food'
  )),
  evidence_tier TEXT NOT NULL CHECK (evidence_tier IN (
    'authoritative_fact','measured_index','curated_rubric'
  )),
  city_focus TEXT,
  country_focus TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN (
    'mcq','short-answer','numeric','abstention-trap'
  )),
  numeric_tolerance_json TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_country_quizzes_country
  ON country_quizzes (country_code, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_country_quiz_items_quiz
  ON country_quiz_items (quiz_id, position ASC);
`;
