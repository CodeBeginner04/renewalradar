import pg from 'pg';

// Return DATE as 'YYYY-MM-DD' (no timezone surprises) and NUMERIC as a number.
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(1700, (v) => Number(v));

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is missing. Copy .env.example to .env and fill it in.');
const local = /@(localhost|127\.0\.0\.1)/.test(url);

export const pool = new pg.Pool({
  connectionString: url,
  // Hosted databases need TLS. Set DATABASE_CA to your provider's CA certificate to also verify it.
  ssl: local ? false : process.env.DATABASE_CA ? { ca: process.env.DATABASE_CA } : { rejectUnauthorized: false },
  max: 5,
});
pool.on('error', (e) => console.error('Database pool error:', e.message));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS workspaces (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL,
  username       text NOT NULL UNIQUE,
  password_hash  text NOT NULL,
  mcp_token      text NOT NULL UNIQUE,
  calendar_token text NOT NULL UNIQUE,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS vendors (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name          text NOT NULL,
  category      text NOT NULL DEFAULT 'Other',
  contact_name  text,
  contact_email text,
  notes         text,
  is_demo       boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, workspace_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS vendors_name_unique ON vendors (workspace_id, lower(name));

CREATE TABLE IF NOT EXISTS contracts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id       uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  vendor_id          uuid NOT NULL,
  contract_name      text NOT NULL,
  description        text,
  contract_value     numeric(14,2) NOT NULL CHECK (contract_value >= 0),
  currency           char(3) NOT NULL DEFAULT 'INR',
  billing_frequency  text NOT NULL DEFAULT 'annual'
                     CHECK (billing_frequency IN ('monthly','quarterly','half_yearly','annual','one_time')),
  start_date         date,
  end_date           date,
  renewal_date       date NOT NULL,
  notice_period_days integer NOT NULL DEFAULT 0 CHECK (notice_period_days BETWEEN 0 AND 730),
  notice_deadline    date GENERATED ALWAYS AS (renewal_date - notice_period_days) STORED,
  owner              text,
  renewal_status     text NOT NULL DEFAULT 'active'
                     CHECK (renewal_status IN ('active','under_review','negotiating','cancellation_sent','cancelled')),
  auto_renewal       boolean NOT NULL DEFAULT true,
  is_demo            boolean NOT NULL DEFAULT false,
  archived_at        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date),
  -- a contract can only point to a vendor in the same workspace
  FOREIGN KEY (vendor_id, workspace_id) REFERENCES vendors (id, workspace_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS contracts_active_unique
  ON contracts (vendor_id, lower(contract_name)) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS contracts_by_date ON contracts (workspace_id, renewal_date);

-- Audit and renewal history
CREATE TABLE IF NOT EXISTS contract_events (
  id          bigserial PRIMARY KEY,
  contract_id uuid NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  actor       text NOT NULL CHECK (actor IN ('claude','dashboard','system')),
  action      text NOT NULL,
  changes     jsonb NOT NULL DEFAULT '{}',
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Supabase exposes the public schema through its own REST API. RLS with no policies blocks that;
-- this server connects as the table owner, so it is unaffected.
ALTER TABLE workspaces      ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendors         ENABLE ROW LEVEL SECURITY;
ALTER TABLE contracts       ENABLE ROW LEVEL SECURITY;
ALTER TABLE contract_events ENABLE ROW LEVEL SECURITY;
`;

export const migrate = () => pool.query(SCHEMA);

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}
