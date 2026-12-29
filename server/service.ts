// All business logic lives here. The MCP server and the dashboard API both call these functions,
// so a record behaves the same whether Claude or a person changes it.
import type pg from 'pg';
import type { z } from 'zod';
import { pool, tx } from './db.js';
import type { contractCreate, contractPatch, listInput, statusInput, vendorInput } from './schemas.js';

export type Actor = 'claude' | 'dashboard' | 'system';
export class AppError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

const TZ = process.env.APP_TIMEZONE || 'Asia/Kolkata';
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
export const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

const PER_YEAR: Record<string, number> = { monthly: 12, quarterly: 4, half_yearly: 2, annual: 1, one_time: 0 };
const OPEN = ['active', 'under_review', 'negotiating']; // no final decision yet

export interface Row {
  id: string; workspace_id?: string; vendor_id: string; vendor_name: string; vendor_category: string;
  contract_name: string; description: string | null; contract_value: number; currency: string; billing_frequency: string;
  start_date: string | null; end_date: string | null; renewal_date: string; notice_period_days: number; notice_deadline: string;
  owner: string | null; renewal_status: string; auto_renewal: boolean; is_demo: boolean;
  archived_at: Date | null; created_at: Date; updated_at: Date;
}

/** Adds the computed fields the product is built around. */
function enrich(row: Row) {
  const now = today();
  const daysToRenewal = daysBetween(now, row.renewal_date);
  const daysToNotice = daysBetween(now, row.notice_deadline);
  let urgency: 'overdue' | 'notice_missed' | 'urgent' | 'upcoming' | 'ok' | 'closed' = 'ok';
  if (row.archived_at || row.renewal_status === 'cancelled' || row.renewal_status === 'cancellation_sent') urgency = 'closed';
  else if (daysToRenewal < 0) urgency = 'overdue';
  else if (daysToNotice < 0) urgency = 'notice_missed';
  else if (daysToNotice <= 30) urgency = 'urgent';
  else if (daysToNotice <= 90) urgency = 'upcoming';
  const { workspace_id: _hidden, ...rest } = row;
  return {
    ...rest,
    annual_value: row.contract_value * PER_YEAR[row.billing_frequency],
    cancel_by: row.notice_deadline,
    days_to_cancel_by: daysToNotice,
    days_to_renewal: daysToRenewal,
    urgency,
  };
}
export type Contract = ReturnType<typeof enrich>;

const SELECT = `SELECT c.*, v.name AS vendor_name, v.category AS vendor_category
  FROM contracts c JOIN vendors v ON v.id = c.vendor_id WHERE c.workspace_id = $1`;

function friendly(e: any): never {
  if (e?.code === '23505') throw new AppError('A record with this name already exists. List or search before creating.', 409);
  if (e?.constraint?.includes('check')) throw new AppError('Invalid values: end date cannot be before start date.');
  throw e;
}

const logEvent = (c: pg.PoolClient, contractId: string, actor: Actor, action: string, changes: object = {}, note?: string) =>
  c.query('INSERT INTO contract_events (contract_id, actor, action, changes, note) VALUES ($1,$2,$3,$4,$5)', [
    contractId, actor, action, JSON.stringify(changes), note ?? null,
  ]);

/* ---------- vendors ---------- */

export async function listVendors(ws: string) {
  const { rows } = await pool.query(
    `SELECT v.id, v.name, v.category, v.contact_name, v.contact_email, v.notes, v.is_demo, v.created_at,
            count(c.id) FILTER (WHERE c.archived_at IS NULL)::int AS contract_count
     FROM vendors v LEFT JOIN contracts c ON c.vendor_id = v.id
     WHERE v.workspace_id = $1 GROUP BY v.id ORDER BY lower(v.name)`,
    [ws],
  );
  return rows;
}

export async function createVendor(ws: string, input: z.infer<typeof vendorInput>, isDemo = false) {
  const found = await pool.query('SELECT id, name, category FROM vendors WHERE workspace_id=$1 AND lower(name)=lower($2)', [ws, input.name]);
  if (found.rows[0]) return { ...found.rows[0], already_existed: true };
  const { rows } = await pool
    .query(
      `INSERT INTO vendors (workspace_id, name, category, contact_name, contact_email, notes, is_demo)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, name, category`,
      [ws, input.name, input.category ?? 'Other', input.contact_name ?? null, input.contact_email ?? null, input.notes ?? null, isDemo],
    )
    .catch(friendly);
  return { ...rows[0], already_existed: false };
}

export async function updateVendor(ws: string, id: string, patch: Partial<z.infer<typeof vendorInput>>) {
  const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
  if (!entries.length) throw new AppError('Nothing to update');
  // column names come from the zod schema (unknown keys are stripped), never from raw input
  const set = entries.map(([k], i) => `${k} = $${i + 3}`).join(', ');
  const res = await pool
    .query(`UPDATE vendors SET ${set} WHERE workspace_id=$1 AND id=$2`, [ws, id, ...entries.map(([, v]) => v)])
    .catch(friendly);
  if (!res.rowCount) throw new AppError('Vendor not found', 404);
}

/* ---------- contracts ---------- */

export async function listContracts(ws: string, f: z.infer<typeof listInput> = {}) {
  const params: unknown[] = [ws];
  let sql = SELECT;
  if (!f.include_archived) sql += ' AND c.archived_at IS NULL';
  if (f.status) sql += ` AND c.renewal_status = $${params.push(f.status)}`;
  if (f.search) {
    const n = params.push(`%${f.search.replace(/[\\%_]/g, '\\$&')}%`);
    sql += ` AND (v.name ILIKE $${n} OR c.contract_name ILIKE $${n} OR c.owner ILIKE $${n})`;
  }
  const { rows } = await pool.query(`${sql} ORDER BY c.notice_deadline, lower(v.name)`, params);
  return rows.map(enrich);
}

async function fetchOne(db: pg.Pool | pg.PoolClient, ws: string, id: string, lock = false) {
  const { rows } = await db.query(`${SELECT} AND c.id = $2${lock ? ' FOR UPDATE OF c' : ''}`, [ws, id]);
  if (!rows[0]) throw new AppError('Contract not found. Use list_contracts to find the correct id.', 404);
  return enrich(rows[0]);
}

export async function getContract(ws: string, id: string) {
  const contract = await fetchOne(pool, ws, id);
  const { rows } = await pool.query(
    'SELECT actor, action, changes, note, created_at FROM contract_events WHERE contract_id=$1 ORDER BY id DESC LIMIT 50',
    [id],
  );
  return { ...contract, history: rows };
}

export async function createContract(ws: string, input: z.infer<typeof contractCreate>, actor: Actor, isDemo = false) {
  const { vendor_id, vendor_name, ...fields } = input;
  if (!vendor_id && !vendor_name) throw new AppError('Provide vendor_id or vendor_name.');
  const vendor = await pool.query(
    vendor_id
      ? 'SELECT id FROM vendors WHERE workspace_id=$1 AND id=$2'
      : 'SELECT id FROM vendors WHERE workspace_id=$1 AND lower(name)=lower($2)',
    [ws, vendor_id ?? vendor_name],
  );
  if (!vendor.rows[0]) throw new AppError('Vendor not found. Call create_vendor first, then create_contract.', 404);

  const data = Object.entries({ ...fields, workspace_id: ws, vendor_id: vendor.rows[0].id, is_demo: isDemo }).filter(
    ([, v]) => v !== undefined,
  );
  const id = await tx(async (c) => {
    const { rows } = await c.query(
      `INSERT INTO contracts (${data.map(([k]) => k).join(', ')}) VALUES (${data.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      data.map(([, v]) => v),
    );
    await logEvent(c, rows[0].id, actor, 'created');
    return rows[0].id as string;
  }).catch(friendly);
  return getContract(ws, id);
}

/** Writes changed columns and records old -> new in the history. */
async function applyPatch(c: pg.PoolClient, before: Contract, patch: Record<string, unknown>, actor: Actor, action: string, note?: string) {
  const changed = Object.entries(patch).filter(([k, v]) => v !== undefined && v !== (before as any)[k]);
  if (changed.length) {
    const set = changed.map(([k], i) => `${k} = $${i + 2}`).join(', ');
    await c.query(`UPDATE contracts SET ${set}, updated_at = now() WHERE id = $1`, [before.id, ...changed.map(([, v]) => v)]);
  }
  if (changed.length || note) {
    const diff = Object.fromEntries(changed.map(([k, v]) => [k, { from: (before as any)[k], to: v }]));
    await logEvent(c, before.id, actor, action, diff, note);
  }
}

export async function updateContract(ws: string, id: string, patch: z.infer<typeof contractPatch>, actor: Actor) {
  if (!Object.values(patch).some((v) => v !== undefined)) throw new AppError('Nothing to update. Provide at least one field.');
  await tx(async (c) => {
    const before = await fetchOne(c, ws, id, true);
    if (before.archived_at) throw new AppError('This contract is archived. Restore it before editing.', 409);
    await applyPatch(c, before, patch, actor, 'updated');
  }).catch(friendly);
  return getContract(ws, id);
}

export async function updateStatus(ws: string, input: z.infer<typeof statusInput>, actor: Actor) {
  const { contract_id: id, status, new_renewal_date, note } = input;
  await tx(async (c) => {
    const before = await fetchOne(c, ws, id, true);
    if (before.archived_at) throw new AppError('This contract is archived. Restore it before editing.', 409);
    if (status === 'renewed') {
      if (!new_renewal_date || new_renewal_date <= before.renewal_date)
        throw new AppError(`To mark it renewed, give new_renewal_date later than ${before.renewal_date}.`);
      await applyPatch(c, before, { renewal_date: new_renewal_date, renewal_status: 'active' }, actor, 'renewed', note);
    } else {
      await applyPatch(c, before, { renewal_status: status }, actor, 'status_changed', note);
    }
  }).catch(friendly);
  return getContract(ws, id);
}

export async function setArchived(ws: string, id: string, archived: boolean, actor: Actor) {
  await tx(async (c) => {
    const before = await fetchOne(c, ws, id, true);
    if (Boolean(before.archived_at) === archived) return;
    await c.query(`UPDATE contracts SET archived_at = ${archived ? 'now()' : 'NULL'}, updated_at = now() WHERE id=$1`, [id]);
    await logEvent(c, id, actor, archived ? 'archived' : 'restored');
  }).catch(friendly);
  return getContract(ws, id);
}

/* ---------- reporting ---------- */

/** Contracts whose renewal date OR cancel-by date falls inside the window, plus anything already slipping. */
export async function upcomingRenewals(ws: string, days: number) {
  const all = await listContracts(ws);
  return all.filter(
    (c) =>
      c.renewal_status !== 'cancelled' &&
      (c.urgency === 'overdue' || (c.days_to_renewal >= 0 && (c.days_to_renewal <= days || c.days_to_cancel_by <= days))),
  );
}

const sumByCurrency = (list: Contract[]) => {
  const out: Record<string, number> = {};
  for (const c of list) out[c.currency] = (out[c.currency] ?? 0) + c.annual_value;
  return out;
};

export async function overview(ws: string) {
  const all = await listContracts(ws);
  const live = all.filter((c) => c.renewal_status !== 'cancelled');
  const now = today();
  const soon = live.filter((c) => c.days_to_renewal >= 0 && c.days_to_cancel_by <= 90);
  const attention = live.filter((c) => ['overdue', 'notice_missed', 'urgent'].includes(c.urgency));
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(Number(now.slice(0, 4)), Number(now.slice(5, 7)) - 1 + i, 1));
    const key = d.toISOString().slice(0, 7);
    return { month: key, count: live.filter((c) => c.renewal_date.startsWith(key)).length };
  });
  return {
    today: now,
    active_contracts: live.length,
    annual_value: sumByCurrency(live),
    at_risk: sumByCurrency(soon.filter((c) => c.auto_renewal && c.days_to_cancel_by >= 0 && OPEN.includes(c.renewal_status))),
    upcoming: soon,
    attention,
    by_category: Object.entries(
      live.reduce<Record<string, Contract[]>>((m, c) => ((m[c.vendor_category] ??= []).push(c), m), {}),
    ).map(([category, list]) => ({ category, count: list.length, annual_value: sumByCurrency(list) })),
    months,
    has_demo_data: all.some((c) => c.is_demo),
  };
}
