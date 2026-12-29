import {
  createHmac,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';

import { promisify } from 'node:util';
import type { Request, Response, NextFunction } from 'express';

import { pool } from './db.js';
import { AppError } from './service.js';

const scryptAsync = promisify(scrypt);

const SECRET = process.env.SESSION_SECRET ?? '';

if (SECRET.length < 32) {
  throw new Error('SESSION_SECRET must be at least 32 characters.');
}

const WEEK = 7 * 86_400_000;

// Generate secure random tokens.
export const newToken = () => randomBytes(24).toString('base64url');

// Asynchronous password hashing using scrypt.
// Maintains compatibility with existing salt:hash database values.
const hash = async (
  password: string,
  salt = randomBytes(16).toString('hex')
): Promise<string> => {
  const derivedKey = (await scryptAsync(password, salt, 32)) as Buffer;

  return `${salt}:${derivedKey.toString('hex')}`;
};

// Timing-safe string comparison.
const same = (a: string, b: string) =>
  a.length === b.length &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Sign session values using HMAC-SHA256.
const sign = (value: string) =>
  createHmac('sha256', SECRET)
    .update(value)
    .digest('base64url');

// Create a new workspace.
export async function createWorkspace(
  name: string,
  username: string,
  password: string
) {
  const passwordHash = await hash(password);

  const { rows } = await pool
    .query(
      `INSERT INTO workspaces
       (name, username, password_hash, mcp_token, calendar_token)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [
        name,
        username.toLowerCase(),
        passwordHash,
        newToken(),
        newToken(),
      ]
    )
    .catch((e) => {
      if (e.code === '23505') {
        throw new AppError('That username is taken.', 409);
      }

      throw e;
    });

  return rows[0].id as string;
}

// Verify login credentials.
export async function checkLogin(
  username: string,
  password: string
) {
  const { rows } = await pool.query(
    'SELECT id, password_hash FROM workspaces WHERE username=$1',
    [username.toLowerCase()]
  );

  const stored: string =
    rows[0]?.password_hash ?? await hash('dummy-password');

  const [salt, originalHash] = stored.split(':');

  if (!salt || !originalHash) {
    throw new AppError('Wrong username or password.', 401);
  }

  const attemptedHash = await hash(password, salt);

  const valid = same(
    attemptedHash.split(':')[1],
    originalHash
  );

  if (!rows[0] || !valid) {
    throw new AppError('Wrong username or password.', 401);
  }

  return rows[0].id as string;
}

// Start a seven-day signed session.
export function startSession(res: Response, ws: string) {
  const value = `${ws}.${Date.now() + WEEK}`;

  res.cookie(
    'rr_session',
    `${value}.${sign(value)}`,
    {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: WEEK,
      path: '/',
    }
  );
}

// Validate signed session.
export function requireSession(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const raw =
    /(?:^|;\s*)rr_session=([^;]+)/.exec(
      req.headers.cookie ?? ''
    )?.[1] ?? '';

  const [ws, expires, signature] = raw.split('.');

  const expiry = Number(expires);

  if (
    !ws ||
    !expires ||
    !signature ||
    !Number.isFinite(expiry) ||
    expiry <= Date.now() ||
    !same(signature, sign(`${ws}.${expires}`))
  ) {
    return void res.status(401).json({
      error: 'Please sign in.',
    });
  }

  res.locals.ws = ws;

  next();
}

// Temporary in-memory rate limiter.
// Replace with Redis/Upstash for production on Vercel.
export function rateLimit(max: number, windowMs: number) {
  const hits = new Map<
    string,
    { n: number; reset: number }
  >();

  return (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    const now = Date.now();
    const ip = req.ip ?? '';

    if (hits.size > 10_000) {
      hits.clear();
    }

    let h = hits.get(ip);

    if (!h || h.reset < now) {
      h = {
        n: 0,
        reset: now + windowMs,
      };

      hits.set(ip, h);
    }

    if (++h.n > max) {
      return void res.status(429).json({
        error: 'Too many attempts. Try again later.',
      });
    }

    next();
  };
}
