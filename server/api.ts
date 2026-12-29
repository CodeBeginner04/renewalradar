// REST API used only by the dashboard. Claude never uses this; it talks MCP (see mcp.ts).
import express from 'express';
import { z } from 'zod';
import { checkLogin, createWorkspace, newToken, rateLimit, requireSession, startSession } from './auth.js';
import { pool } from './db.js';
import { seedDemo } from './demo.js';
import { toCsv } from './export.js';
import * as s from './schemas.js';
import * as svc from './service.js';

export const api = express.Router();

// Cross-site forms cannot send this content type, so this blocks CSRF on writes.
api.use((req, res, next) => {
  if (req.method !== 'GET' && !req.is('application/json')) return void res.status(415).json({ error: 'JSON only' });
  next();
});

const signup = z.object({
  name: z.string().trim().min(2).max(80),
  username: z.string().trim().min(3).max(60).regex(/^[\w.@-]+$/, 'Letters, numbers, . _ - @ only'),
  password: z.string().min(8, 'At least 8 characters').max(200),
  sample_data: z.boolean().optional(),
});

api.post('/signup', rateLimit(10, 3_600_000), async (req, res) => {
  const body = signup.parse(req.body);
  const ws = await createWorkspace(body.name, body.username, body.password);
  if (body.sample_data) await seedDemo(ws);
  startSession(res, ws);
  res.status(201).json({ ok: true });
});

api.post('/login', rateLimit(20, 600_000), async (req, res) => {
  const body = z.object({ username: z.string().max(60), password: z.string().max(200) }).parse(req.body);
  startSession(res, await checkLogin(body.username, body.password));
  res.json({ ok: true });
});

api.post('/logout', (_req, res) => void res.clearCookie('rr_session').json({ ok: true }));

api.use(requireSession);
const ws = (res: express.Response) => res.locals.ws as string;
const uuid = (v: unknown) => z.string().uuid('Not a valid id').parse(v);

api.get('/me', async (_req, res) => {
  const { rows } = await pool.query('SELECT name, username, mcp_token, calendar_token FROM workspaces WHERE id=$1', [ws(res)]);
  if (!rows[0]) return void res.status(401).json({ error: 'Please sign in.' });
  res.json(rows[0]);
});
api.post('/me/rotate-links', async (_req, res) => {
  // The shared demo login must not be able to break the published demo links.
  const demo = await pool.query('SELECT 1 FROM workspaces WHERE id=$1 AND username=$2', [ws(res), process.env.DEMO_USERNAME?.toLowerCase() ?? '']);
  if (demo.rowCount) throw new svc.AppError('Links cannot be replaced on the shared demo account.', 403);
  await pool.query('UPDATE workspaces SET mcp_token=$2, calendar_token=$3 WHERE id=$1', [ws(res), newToken(), newToken()]);
  res.json({ ok: true });
});

api.get('/overview', async (_req, res) => void res.json(await svc.overview(ws(res))));

api.get('/vendors', async (_req, res) => void res.json(await svc.listVendors(ws(res))));
api.post('/vendors', async (req, res) => void res.status(201).json(await svc.createVendor(ws(res), s.vendorInput.parse(req.body))));
api.patch('/vendors/:id', async (req, res) => {
  await svc.updateVendor(ws(res), uuid(req.params.id), s.vendorInput.partial().parse(req.body));
  res.json({ ok: true });
});

api.get('/contracts', async (req, res) =>
  void res.json(await svc.listContracts(ws(res), { include_archived: req.query.archived === '1' })),
);
api.post('/contracts', async (req, res) =>
  void res.status(201).json(await svc.createContract(ws(res), s.contractCreate.parse(req.body), 'dashboard')),
);
api.get('/contracts.csv', async (_req, res) => {
  res.attachment('renewalradar-contracts.csv').type('text/csv').send(toCsv(await svc.listContracts(ws(res))));
});
api.get('/contracts/:id', async (req, res) => void res.json(await svc.getContract(ws(res), uuid(req.params.id))));
api.patch('/contracts/:id', async (req, res) =>
  void res.json(await svc.updateContract(ws(res), uuid(req.params.id), s.contractPatch.parse(req.body), 'dashboard')),
);
api.post('/contracts/:id/status', async (req, res) => {
  const input = s.statusInput.parse({ ...req.body, contract_id: req.params.id });
  res.json(await svc.updateStatus(ws(res), input, 'dashboard'));
});
api.post('/contracts/:id/archive', async (req, res) => {
  const { archived } = z.object({ archived: z.boolean() }).parse(req.body);
  res.json(await svc.setArchived(ws(res), uuid(req.params.id), archived, 'dashboard'));
});

api.use((_req, res) => void res.status(404).json({ error: 'Not found' }));
