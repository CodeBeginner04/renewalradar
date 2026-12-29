import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { pool } from './db.js';
import { AppError } from './service.js';

const SECRET = process.env.SESSION_SECRET ?? '';
if (SECRET.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters.');
const WEEK = 7 * 86_400_000;

export const newToken = () => randomBytes(24).toString('base64url');
const hash = (password: string, salt = randomBytes(16).toString('hex')) => `${salt}:${scryptSync(password, salt, 32).toString('hex')}`;
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const sign = (v: string) => createHmac('sha256', SECRET).update(v).digest('base64url');

export async function createWorkspace(name: string, username: string, password: string) {
  const { rows } = await pool
    .query(
      'INSERT INTO workspaces (name, username, password_hash, mcp_token, calendar_token) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [name, username.toLowerCase(), hash(password), newToken(), newToken()],
    )
    .catch((e) => {
      if (e.code === '23505') throw new AppError('That username is taken.', 409);
      throw e;
    });
  return rows[0].id as string;
}

export async function checkLogin(username: string, password: string) {
  const { rows } = await pool.query('SELECT id, password_hash FROM workspaces WHERE username=$1', [username.toLowerCase()]);
  const stored: string = rows[0]?.password_hash ?? hash('x');
  const valid = same(hash(password, stored.split(':')[0]), stored);
  if (!rows[0] || !valid) throw new AppError('Wrong username or password.', 401);
  return rows[0].id as string;
}

export function startSession(res: Response, ws: string) {
  const value = `${ws}.${Date.now() + WEEK}`;
  res.cookie('rr_session', `${value}.${sign(value)}`, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: WEEK,
  });
}

export function requireSession(req: Request, res: Response, next: NextFunction) {
  const raw = /(?:^|;\s*)rr_session=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '';
  const [ws, expires, signature] = raw.split('.');
  if (!signature || !same(signature, sign(`${ws}.${expires}`)) || Number(expires) < Date.now())
    return void res.status(401).json({ error: 'Please sign in.' });
  res.locals.ws = ws;
  next();
}

/** Small in-memory limiter. Enough for one server instance. */
export function rateLimit(max: number, windowMs: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    if (hits.size > 10_000) hits.clear();
    let h = hits.get(req.ip ?? '');
    if (!h || h.reset < now) hits.set(req.ip ?? '', (h = { n: 0, reset: now + windowMs }));
    if (++h.n > max) return void res.status(429).json({ error: 'Too many attempts. Try again later.' });
    next();
  };
}
