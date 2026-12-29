
import express from 'express';
import { z } from 'zod';

import {
  checkLogin,
  createWorkspace,
  newToken,
  rateLimit,
  requireSession,
  startSession,
} from './auth.js';

import { pool } from './db.js';
import { seedDemo } from './demo.js';
import { toCsv } from './export.js';
import * as s from './schemas.js';
import * as svc from './service.js';

export const api = express.Router();

// --------------------------------------------------
// Request validation and CSRF protection
// --------------------------------------------------

// Cross-site HTML forms cannot submit application/json.
// This provides basic CSRF protection for write requests.
api.use((req, res, next) => {
  if (req.method !== 'GET' && !req.is('application/json')) {
    return void res.status(415).json({
      error: 'JSON only',
    });
  }

  next();
});

// --------------------------------------------------
// Authentication
// --------------------------------------------------

const signup = z.object({
  name: z.string().trim().min(2).max(80),
  username: z
    .string()
    .trim()
    .min(3)
    .max(60)
    .regex(/^[\w.@-]+$/, 'Letters, numbers, . _ - @ only'),
  password: z
    .string()
    .min(8, 'At least 8 characters')
    .max(200),
  sample_data: z.boolean().optional(),
});

// Signup
api.post(
  '/signup',
  rateLimit(10, 3_600_000),
  async (req, res) => {
    const body = signup.parse(req.body);

    const ws = await createWorkspace(
      body.name,
      body.username,
      body.password
    );

    if (body.sample_data) {
      await seedDemo(ws);
    }

    startSession(res, ws);

    res.status(201).json({
      ok: true,
    });
  }
);

// Login
api.post(
  '/login',
  rateLimit(20, 600_000),
  async (req, res) => {
    const body = z.object({
      username: z.string().max(60),
      password: z.string().max(200),
    }).parse(req.body);

    const workspaceId = await checkLogin(
      body.username,
      body.password
    );

    startSession(res, workspaceId);

    res.json({
      ok: true,
    });
  }
);

// Logout
api.post('/logout', (_req, res) => {
  res.clearCookie('rr_session', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  });

  res.json({
    ok: true,
  });
});

// All routes below require an authenticated session.
api.use(requireSession);

// Authenticated workspace ID.
const ws = (res: express.Response) =>
  res.locals.ws as string;

// UUID validation.
const uuid = (value: unknown) =>
  z.string().uuid('Not a valid id').parse(value);

// --------------------------------------------------
// Workspace endpoints
// --------------------------------------------------

// Get current workspace.
api.get('/me', async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT name, username, mcp_token, calendar_token
     FROM workspaces
     WHERE id = $1`,
    [ws(res)]
  );

  if (!rows[0]) {
    return void res.status(401).json({
      error: 'Please sign in.',
    });
  }

  res.json(rows[0]);
});

// Rotate MCP and calendar tokens.
api.post('/me/rotate-links', async (_req, res) => {
  // Protect shared demo account links.
  const demo = await pool.query(
    `SELECT 1
     FROM workspaces
     WHERE id = $1 AND username = $2`,
    [
      ws(res),
      process.env.DEMO_USERNAME?.toLowerCase() ?? '',
    ]
  );

  if (demo.rowCount) {
    throw new svc.AppError(
      'Links cannot be replaced on the shared demo account.',
      403
    );
  }

  await pool.query(
    `UPDATE workspaces
     SET mcp_token = $2, calendar_token = $3
     WHERE id = $1`,
    [
      ws(res),
      newToken(),
      newToken(),
    ]
  );

  res.json({
    ok: true,
  });
});

// --------------------------------------------------
// Dashboard overview
// --------------------------------------------------

api.get('/overview', async (_req, res) => {
  const result = await svc.overview(ws(res));
  res.json(result);
});

// --------------------------------------------------
// Vendor endpoints
// --------------------------------------------------

// List vendors.
api.get('/vendors', async (_req, res) => {
  const vendors = await svc.listVendors(ws(res));
  res.json(vendors);
});

// Create vendor.
api.post('/vendors', async (req, res) => {
  const input = s.vendorInput.parse(req.body);

  const vendor = await svc.createVendor(
    ws(res),
    input
  );

  res.status(201).json(vendor);
});

// Update vendor.
api.patch('/vendors/:id', async (req, res) => {
  const input = s.vendorInput.partial().parse(req.body);

  await svc.updateVendor(
    ws(res),
    uuid(req.params.id),
    input
  );

  res.json({
    ok: true,
  });
});

// --------------------------------------------------
// Contract endpoints
// --------------------------------------------------

// List contracts.
api.get('/contracts', async (req, res) => {
  const contracts = await svc.listContracts(
    ws(res),
    {
      include_archived: req.query.archived === '1',
    }
  );

  res.json(contracts);
});

// Create contract.
api.post('/contracts', async (req, res) => {
  const input = s.contractCreate.parse(req.body);

  const contract = await svc.createContract(
    ws(res),
    input,
    'dashboard'
  );

  res.status(201).json(contract);
});

// Export contracts as CSV.
api.get('/contracts.csv', async (_req, res) => {
  const contracts = await svc.listContracts(ws(res));

  res
    .attachment('renewalradar-contracts.csv')
    .type('text/csv')
    .send(toCsv(contracts));
});

// Get one contract.
api.get('/contracts/:id', async (req, res) => {
  const contract = await svc.getContract(
    ws(res),
    uuid(req.params.id)
  );

  res.json(contract);
});

// Update contract.
api.patch('/contracts/:id', async (req, res) => {
  const input = s.contractPatch.parse(req.body);

  const contract = await svc.updateContract(
    ws(res),
    uuid(req.params.id),
    input,
    'dashboard'
  );

  res.json(contract);
});

// Update renewal status.
api.post('/contracts/:id/status', async (req, res) => {
  const input = s.statusInput.parse({
    ...req.body,
    contract_id: req.params.id,
  });

  const result = await svc.updateStatus(
    ws(res),
    input,
    'dashboard'
  );

  res.json(result);
});

// Archive or restore contract.
api.post('/contracts/:id/archive', async (req, res) => {
  const { archived } = z.object({
    archived: z.boolean(),
  }).parse(req.body);

  const contract = await svc.setArchived(
    ws(res),
    uuid(req.params.id),
    archived,
    'dashboard'
  );

  res.json(contract);
});

// --------------------------------------------------
// 404 handler
// --------------------------------------------------

api.use((_req, res) => {
  res.status(404).json({
    error: 'Not found',
  });
});

// --------------------------------------------------
// Error handler
// --------------------------------------------------

// Express 5 automatically forwards rejected async route
// handlers to this middleware.
api.use((
  error: unknown,
  _req: express.Request,
  res: express.Response,
  _next: express.NextFunction
) => {
  if (error instanceof z.ZodError) {
    return void res.status(400).json({
      error: 'Validation failed',
      details: error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }

  if (error instanceof svc.AppError) {
    return void res.status(400).json({
      error: error.message,
    });
  }

  console.error('API error:', error);

  res.status(500).json({
    error: 'Internal server error.',
  });
});
