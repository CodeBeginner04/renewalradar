
import 'dotenv/config';

const express = (await import('express')).default;
const { z } = await import('zod');
const { api } = await import('./api.js');
const { pool } = await import('./db.js');
const { createWorkspace } = await import('./auth.js');
const { seedDemo } = await import('./demo.js');
const { toIcs } = await import('./export.js');
const { handleMcp } = await import('./mcp.js');
const svc = await import('./service.js');

const app = express();

app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((_req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer'
  });
  next();
});

app.use(express.json({ limit: '100kb' }));

let initialization: Promise<void> | undefined;

async function initialize() {
  if (!initialization) {
    initialization = (async () => {
      const { DEMO_USERNAME, DEMO_PASSWORD } = process.env;

      if (DEMO_USERNAME && DEMO_PASSWORD) {
        const found = await pool.query(
          'SELECT 1 FROM workspaces WHERE username=$1',
          [DEMO_USERNAME.toLowerCase()]
        );

        if (!found.rowCount) {
          await seedDemo(
            await createWorkspace(
              'Demo Company',
              DEMO_USERNAME,
              DEMO_PASSWORD
            )
          );
        }
      }
    })().catch((error) => {
      initialization = undefined;
      throw error;
    });
  }

  await initialization;
}

app.get('/health', async (_req, res) => {
  await initialize();
  await pool.query('SELECT 1');
  res.json({ ok: true });
});

app.all('/mcp/:token', async (req, res) => {
  await initialize();

  const { rows } = await pool.query(
    'SELECT id FROM workspaces WHERE mcp_token=$1',
    [req.params.token]
  );

  if (!rows[0]) {
    return void res.status(404).json({ error: 'Unknown MCP URL' });
  }

  await handleMcp(rows[0].id)(req, res, req.body);
});

app.get('/calendar/:token.ics', async (req, res) => {
  await initialize();

  const { rows } = await pool.query(
    'SELECT id, name FROM workspaces WHERE calendar_token=$1',
    [req.params.token]
  );

  if (!rows[0]) return void res.status(404).end();

  res.type('text/calendar').send(
    toIcs(rows[0].name, await svc.listContracts(rows[0].id))
  );
});

app.use('/api', async (req, res, next) => {
  try {
    await initialize();
    api(req, res, next);
  } catch (error) {
    next(error);
  }
});

app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use((err: any, _req: any, res: any, _next: any) => {
  if (err instanceof z.ZodError) {
    return res.status(400).json({
      error: err.issues
        .map((i: any) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')
    });
  }

  if (err instanceof svc.AppError) {
    return res.status(err.status).json({ error: err.message });
  }

  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON' });
  }

  console.error(err);
  res.status(500).json({ error: 'Something went wrong.' });
});

export default app;
