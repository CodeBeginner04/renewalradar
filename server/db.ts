import pg from 'pg';

// Return DATE as YYYY-MM-DD and NUMERIC as a number.
pg.types.setTypeParser(1082, (value) => value);
pg.types.setTypeParser(1700, (value) => Number(value));

// Database connection
const url = process.env.DATABASE_URL;

if (!url) {
  throw new Error(
    'DATABASE_URL is missing. Configure it in your environment variables.'
  );
}

const local = /@(localhost|127\.0\.0\.1)/.test(url);

// PostgreSQL connection pool
export const pool = new pg.Pool({
  connectionString: url,

  ssl: local
    ? false
    : process.env.DATABASE_CA
      ? {
          ca: process.env.DATABASE_CA.replace(/\\n/g, '\n'),
          rejectUnauthorized: true,
        }
      : { rejectUnauthorized: false },

  // Serverless functions should use fewer connections.
  max: process.env.VERCEL ? 1 : 5,

  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 10000,
});

pool.on('error', (error) => {
  console.error('Database pool error:', error.message);
});

// Database schema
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

CREATE UNIQUE INDEX IF NOT EXISTS vendors_name_unique
  ON vendors (workspace_id, lower(name));

CREATE TABLE IF NOT EXISTS contracts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id       uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  vendor_id          uuid NOT NULL,
  contract_name      text NOT NULL,
  description        text,
  contract_value     numeric(14,2) NOT NULL CHECK (contract_value >= 0),
  currency           char(3) NOT NULL DEFAULT 'INR',
  billing_frequency  text NOT NULL DEFAULT 'annual'
                     CHECK (billing_frequency IN (
                       'monthly',
                       'quarterly',
                       'half_yearly',
                       'annual',
                       'one_time'
                     )),
  start_date         date,
  end_date           date,
  renewal_date       date NOT NULL,
  notice_period_days integer NOT NULL DEFAULT 0
                     CHECK (notice_period_days BETWEEN 0 AND 730),
  notice_deadline    date GENERATED ALWAYS AS (
                       renewal_date - notice_period_days
                     ) STORED,
  owner              text,
  renewal_status     text NOT NULL DEFAULT 'active'
                     CHECK (renewal_status IN (
                       'active',
                       'under_review',
                       'negotiating',
                       'cancellation_sent',
                       'cancelled'
                     )),
  auto_renewal       boolean NOT NULL DEFAULT true,
  is_demo            boolean NOT NULL DEFAULT false,
  archived_at        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),

  CHECK (
    end_date IS NULL
    OR start_date IS NULL
    OR end_date >= start_date
  ),

  FOREIGN KEY (vendor_id, workspace_id)
    REFERENCES vendors (id, workspace_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS contracts_active_unique
  ON contracts (vendor_id, lower(contract_name))
  WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS contracts_by_date
  ON contracts (workspace_id, renewal_date);

-- Audit and renewal history
CREATE TABLE IF NOT EXISTS contract_events (
  id          bigserial PRIMARY KEY,
  contract_id uuid NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  actor       text NOT NULL
              CHECK (actor IN ('claude', 'dashboard', 'system')),
  action      text NOT NULL,
  changes     jsonb NOT NULL DEFAULT '{}',
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Enable Row Level Security
ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendors ENABLE ROW LEVEL SECURITY;
ALTER TABLE contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE contract_events ENABLE ROW LEVEL SECURITY;
`;

// Run database migrations separately during deployment.
export const migrate = async (): Promise<void> => {
  await pool.query(SCHEMA);
};

// Transaction helper
export async function tx<T>(
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const result = await fn(client);

    await client.query('COMMIT');

    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

