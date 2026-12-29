
import 'dotenv/config';
import path from 'node:path';
import { existsSync } from 'node:fs';

const express = (await import('express')).default;
const { z } = await import('zod');
const { api } = await import('./api.js');
const { migrate, pool } = await import('./db.js');
const { createWorkspace } = await import('./auth.js');
const { seedDemo } = await import('./demo.js');
const { toIcs } = await import('./export.js');
const { handleMcp } = await import('./mcp.js');
const svc = await import('./service.js');

// Run database migrations for local development.
await migrate();

// Create demo workspace if credentials are configured.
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

app.get('/health', async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true });
});

app.all('/mcp/:token', async (req, res) => {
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
  const { rows } = await pool.query(
    'SELECT id, name FROM workspaces WHERE calendar_token=$1',
    [req.params.token]
  );

  if (!rows[0]) return void res.status(404).end();

  res.type('text/calendar').send(
    toIcs(rows[0].name, await svc.listContracts(rows[0].id))
  );
});

app.use('/api', api);

// Serve frontend during local development.
const web = path.resolve(import.meta.dirname, '../dist/web');

if (existsSync(web)) {
  app.use(express.static(web));
}

app.use((req, res) => {
  if (
    req.method !== 'GET' ||
    req.path.startsWith('/.well-known') ||
    req.path === '/register' ||
    !existsSync(web)
  ) {
    return void res.status(404).json({ error: 'Not found' });
  }

  res.sendFile(path.join(web, 'index.html'));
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

const port = Number(process.env.PORT) || 3000;

app.listen(port, () => {
  console.log(`RenewalRadar running on http://localhost:${port}`);
});
