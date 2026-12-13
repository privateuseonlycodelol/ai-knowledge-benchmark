-- Country-specific knowledge quizzes schema (mirrors SQLite schema)

CREATE TABLE IF NOT EXISTS country_quizzes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  country_code TEXT NOT NULL,
  country_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  categories_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  item_count INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL,
  source_summary TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS country_quiz_items (
  id TEXT PRIMARY KEY,
  quiz_id TEXT NOT NULL REFERENCES country_quizzes(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  benchmark_slug TEXT NOT NULL,
  question TEXT NOT NULL,
  options_json JSONB,
  gold_answer TEXT NOT NULL,
  gold_aliases_json JSONB NOT NULL DEFAULT '[]'::jsonb,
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
  numeric_tolerance_json JSONB,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_country_quizzes_country
  ON country_quizzes (country_code, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_country_quiz_items_quiz
  ON country_quiz_items (quiz_id, position ASC);

ALTER TABLE country_quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE country_quiz_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public read country_quizzes"
  ON country_quizzes FOR SELECT USING (true);
CREATE POLICY "Public read country_quiz_items"
  ON country_quiz_items FOR SELECT USING (true);
