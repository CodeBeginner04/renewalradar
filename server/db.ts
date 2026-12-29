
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
