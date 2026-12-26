-- Safe to run on every start.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS settings (key text PRIMARY KEY, value jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS usage_counters (day date NOT NULL, name text NOT NULL, n int NOT NULL DEFAULT 0, PRIMARY KEY (day, name));

CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY, email text NOT NULL UNIQUE, name text NOT NULL DEFAULT '',
  password_hash text NOT NULL, role text NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY, user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL);

CREATE TABLE IF NOT EXISTS products (
  id serial PRIMARY KEY, slug text NOT NULL UNIQUE, name text NOT NULL, tagline text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '', features jsonb NOT NULL DEFAULT '[]', keywords text NOT NULL DEFAULT '',
  ideal_customer text NOT NULL DEFAULT '', url text NOT NULL DEFAULT '',
  plans jsonb NOT NULL DEFAULT '[]', -- [{name, amount_cents, interval: month|once, popular}]
  active boolean NOT NULL DEFAULT true, sort int NOT NULL DEFAULT 100, created_at timestamptz NOT NULL DEFAULT now());
-- available: on sale now; soon: announced, not usable yet; research: not released. Agents and the app finder only offer available products.
ALTER TABLE products ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'available';

-- ── Search ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS sources (
  id serial PRIMARY KEY, url text NOT NULL UNIQUE, product_id int REFERENCES products(id) ON DELETE CASCADE,
  max_pages int NOT NULL DEFAULT 25, last_crawled_at timestamptz, last_status text, pages int NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS documents (
  id serial PRIMARY KEY, url text NOT NULL UNIQUE, product_id int REFERENCES products(id) ON DELETE CASCADE,
  source_id int REFERENCES sources(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'page' CHECK (kind IN ('product','page','article')),
  title text NOT NULL DEFAULT '', keywords text NOT NULL DEFAULT '', description text NOT NULL DEFAULT '', body text NOT NULL DEFAULT '',
  clicks int NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now(),
  tsv tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', title), 'A') || setweight(to_tsvector('english', keywords), 'B') ||
    setweight(to_tsvector('english', description), 'C') || setweight(to_tsvector('english', body), 'D')) STORED);
CREATE INDEX IF NOT EXISTS documents_tsv ON documents USING gin (tsv);
CREATE INDEX IF NOT EXISTS documents_title_trgm ON documents USING gin (title gin_trgm_ops);
CREATE TABLE IF NOT EXISTS search_terms (word text PRIMARY KEY, ndoc int NOT NULL);
CREATE INDEX IF NOT EXISTS search_terms_trgm ON search_terms USING gin (word gin_trgm_ops);
CREATE TABLE IF NOT EXISTS search_log (
  id bigserial PRIMARY KEY, q text NOT NULL, results int NOT NULL, clicked boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS search_log_time ON search_log (created_at);

-- ── Ads (sponsored results in NexgenAI Search) ───────────────────────
CREATE TABLE IF NOT EXISTS ads (
  id serial PRIMARY KEY, product_id int NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  headline text NOT NULL, body text NOT NULL, keywords text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paused')),
  impressions int NOT NULL DEFAULT 0, clicks int NOT NULL DEFAULT 0, note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now());

-- ── Agents ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS agents (
  id serial PRIMARY KEY, name text NOT NULL, skill text NOT NULL, product_id int REFERENCES products(id) ON DELETE SET NULL,
  instructions text NOT NULL DEFAULT '', config jsonb NOT NULL DEFAULT '{}',
  autonomy text NOT NULL DEFAULT 'approve' CHECK (autonomy IN ('approve','auto')),
  interval_minutes int NOT NULL DEFAULT 60 CHECK (interval_minutes >= 5), enabled boolean NOT NULL DEFAULT true,
  next_run_at timestamptz NOT NULL DEFAULT now(), last_run_at timestamptz, last_status text, last_summary text,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS agent_runs (
  id bigserial PRIMARY KEY, agent_id int NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
  status text NOT NULL DEFAULT 'running', summary text NOT NULL DEFAULT '', log jsonb NOT NULL DEFAULT '[]');
CREATE INDEX IF NOT EXISTS agent_runs_agent ON agent_runs (agent_id, id DESC);

-- ── Leads ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS leads (
  id serial PRIMARY KEY, name text NOT NULL DEFAULT '', email text, company text NOT NULL DEFAULT '',
  title text NOT NULL DEFAULT '', phone text NOT NULL DEFAULT '', website text NOT NULL DEFAULT '', domain text,
  source text NOT NULL, source_detail text NOT NULL DEFAULT '', ad_id int REFERENCES ads(id) ON DELETE SET NULL,
  product_id int REFERENCES products(id) ON DELETE SET NULL, message text NOT NULL DEFAULT '', notes text NOT NULL DEFAULT '',
  consent boolean NOT NULL DEFAULT false, -- true only when the person contacted us themselves
  stage text NOT NULL DEFAULT 'new' CHECK (stage IN ('new','qualified','contacted','engaged','proposal','won','lost')),
  score int, score_reasons jsonb NOT NULL DEFAULT '[]', scored_at timestamptz, fit int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS leads_email ON leads (lower(email)) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS leads_stage ON leads (stage);
-- Pipeline: deal value, expected close, a per-deal probability, and when each stage was reached
ALTER TABLE leads ADD COLUMN IF NOT EXISTS deal_cents bigint CHECK (deal_cents >= 0);
ALTER TABLE leads ADD COLUMN IF NOT EXISTS close_on date;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS probability int CHECK (probability BETWEEN 0 AND 100);
ALTER TABLE leads ADD COLUMN IF NOT EXISTS lost_reason text NOT NULL DEFAULT '';
ALTER TABLE leads ADD COLUMN IF NOT EXISTS stage_at timestamptz;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS closed_at timestamptz;
UPDATE leads SET stage_at=updated_at WHERE stage_at IS NULL;
UPDATE leads SET closed_at=updated_at WHERE closed_at IS NULL AND stage IN ('won','lost');
ALTER TABLE leads ALTER COLUMN stage_at SET DEFAULT now();
CREATE TABLE IF NOT EXISTS stage_changes (
  id bigserial PRIMARY KEY, lead_id int NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  from_stage text, to_stage text NOT NULL, at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS stage_changes_lead ON stage_changes (lead_id, id);
CREATE OR REPLACE FUNCTION leads_stage_times() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.stage IS DISTINCT FROM OLD.stage THEN
    NEW.stage_at := now();
    NEW.closed_at := CASE WHEN NEW.stage IN ('won','lost') THEN now() END;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION leads_stage_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN INSERT INTO stage_changes (lead_id, from_stage, to_stage) VALUES (NEW.id, NULL, NEW.stage);
  ELSIF NEW.stage IS DISTINCT FROM OLD.stage THEN INSERT INTO stage_changes (lead_id, from_stage, to_stage) VALUES (NEW.id, OLD.stage, NEW.stage);
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS leads_stage_times ON leads;
CREATE TRIGGER leads_stage_times BEFORE INSERT OR UPDATE OF stage ON leads FOR EACH ROW EXECUTE FUNCTION leads_stage_times();
DROP TRIGGER IF EXISTS leads_stage_history ON leads;
CREATE TRIGGER leads_stage_history AFTER INSERT OR UPDATE OF stage ON leads FOR EACH ROW EXECUTE FUNCTION leads_stage_history();
CREATE TABLE IF NOT EXISTS activities (
  id bigserial PRIMARY KEY, lead_id int REFERENCES leads(id) ON DELETE CASCADE, kind text NOT NULL, detail text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS activities_lead ON activities (lead_id, id DESC);
CREATE TABLE IF NOT EXISTS suppressions (email text PRIMARY KEY, reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());

-- ── Quotes, invoices ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS quotes (
  id serial PRIMARY KEY, token text NOT NULL UNIQUE, lead_id int NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  product_id int REFERENCES products(id) ON DELETE SET NULL, items jsonb NOT NULL, -- [{description, qty, unit_cents}]
  total_cents int NOT NULL CHECK (total_cents > 0), currency text NOT NULL DEFAULT 'usd',
  interval text NOT NULL DEFAULT 'once' CHECK (interval IN ('once','month')), note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','accepted','declined','expired')),
  valid_until date NOT NULL, sent_at timestamptz, viewed_at timestamptz, accepted_at timestamptz, accepted_by text,
  next_invoice_on date, created_at timestamptz NOT NULL DEFAULT now());
CREATE SEQUENCE IF NOT EXISTS invoice_seq START 1001;
CREATE TABLE IF NOT EXISTS invoices (
  id serial PRIMARY KEY, number text NOT NULL UNIQUE, token text NOT NULL UNIQUE,
  lead_id int REFERENCES leads(id) ON DELETE SET NULL, quote_id int REFERENCES quotes(id) ON DELETE SET NULL,
  bill_to_name text NOT NULL, bill_to_email text NOT NULL, items jsonb NOT NULL,
  total_cents int NOT NULL CHECK (total_cents > 0), currency text NOT NULL DEFAULT 'usd',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','void')),
  issued_on date NOT NULL DEFAULT CURRENT_DATE, due_on date NOT NULL, period_start date,
  paid_at timestamptz, paid_via text, stripe_session_id text, last_reminder int, reminders_paused boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS invoices_period ON invoices (quote_id, period_start) WHERE quote_id IS NOT NULL;

-- ── Messages, content, tasks ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS messages (
  id serial PRIMARY KEY, lead_id int REFERENCES leads(id) ON DELETE CASCADE, invoice_id int REFERENCES invoices(id) ON DELETE CASCADE,
  quote_id int REFERENCES quotes(id) ON DELETE CASCADE, agent_id int REFERENCES agents(id) ON DELETE SET NULL,
  direction text NOT NULL DEFAULT 'out' CHECK (direction IN ('in','out')),
  kind text NOT NULL, -- outreach, followup, reply, quote, invoice, reminder, inbound
  address text NOT NULL, subject text NOT NULL DEFAULT '', body text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','queued','sending','sent','failed','cancelled','received')),
  error text, attempts int NOT NULL DEFAULT 0, claimed_at timestamptz, sent_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS messages_status ON messages (status);
CREATE INDEX IF NOT EXISTS messages_lead ON messages (lead_id, id DESC);
CREATE TABLE IF NOT EXISTS content (
  id serial PRIMARY KEY, agent_id int REFERENCES agents(id) ON DELETE SET NULL, product_id int REFERENCES products(id) ON DELETE SET NULL,
  title text NOT NULL, body text NOT NULL, status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS tasks (
  id serial PRIMARY KEY, key text UNIQUE, title text NOT NULL, link text NOT NULL DEFAULT '', done boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now());

-- ── Studio: landing pages, ad copy and videos for our own products ──
CREATE TABLE IF NOT EXISTS creatives (
  id serial PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('page','ad','video')),
  product_id int REFERENCES products(id) ON DELETE SET NULL, agent_id int REFERENCES agents(id) ON DELETE SET NULL,
  title text NOT NULL, brief text NOT NULL DEFAULT '', slug text UNIQUE, data jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  footage_job text NOT NULL DEFAULT '', footage_status text NOT NULL DEFAULT '' CHECK (footage_status IN ('','running','done','failed')),
  footage_error text NOT NULL DEFAULT '', footage_checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS creatives_kind ON creatives (kind, id DESC);
CREATE TABLE IF NOT EXISTS creative_files (
  creative_id int PRIMARY KEY REFERENCES creatives(id) ON DELETE CASCADE, mime text NOT NULL, bytes bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now());
-- Voice-over for a video: one spoken line per scene, with the words it was made from, so a changed line shows as out of date.
CREATE TABLE IF NOT EXISTS creative_voice (
  creative_id int NOT NULL REFERENCES creatives(id) ON DELETE CASCADE, scene int NOT NULL, narration text NOT NULL, voice text NOT NULL,
  mime text NOT NULL, bytes bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (creative_id, scene));
-- Background music the team uploads for videos. Only music they own or have a licence for.
-- Videos kept in Studio: recorded from a video plan or uploaded, and shown on landing pages.
CREATE TABLE IF NOT EXISTS studio_media (
  id serial PRIMARY KEY, name text NOT NULL, mime text NOT NULL, bytes bytea NOT NULL, size int NOT NULL,
  creative_id int REFERENCES creatives(id) ON DELETE SET NULL, uploaded_by int REFERENCES users(id) ON DELETE SET NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS music_tracks (
  id serial PRIMARY KEY, name text NOT NULL, mime text NOT NULL, bytes bytea NOT NULL, size int NOT NULL,
  uploaded_by int REFERENCES users(id) ON DELETE SET NULL, created_at timestamptz NOT NULL DEFAULT now());
