// One set of validation rules, shared by the MCP tools and the dashboard API.
import { z } from 'zod';

export const STATUSES = ['active', 'under_review', 'negotiating', 'cancellation_sent', 'cancelled'] as const;
export const FREQUENCIES = ['monthly', 'quarterly', 'half_yearly', 'annual', 'one_time'] as const;

const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s) && s >= '2000' && s < '2100';
  }, 'Not a real calendar date');
const text = (max: number) => z.string().trim().min(1).max(max);
// null clears an optional field
const optional = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v === '' ? null : v));
const id = z.string().uuid('Not a valid id');

export const vendorInput = z.object({
  name: text(120).describe('Vendor company name, e.g. "AWS"'),
  category: text(60).optional().describe('e.g. Cloud, SaaS, Marketing, HR & Payroll, Professional Services'),
  contact_name: optional(120),
  contact_email: z.union([z.string().email().max(200), z.literal('')]).nullish().transform((v) => (v === '' ? null : v)),
  notes: optional(2000),
});

const contractFields = {
  contract_name: text(160).describe('Short name, e.g. "AWS annual commitment"'),
  description: optional(2000),
  contract_value: z.number().min(0).max(999_999_999_999).describe('Amount charged per billing period'),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Use a 3-letter code such as INR or USD'),
  billing_frequency: z.enum(FREQUENCIES).describe('How often contract_value is charged. If the user gives an annual value, use "annual".'),
  start_date: date.nullish(),
  end_date: date.nullish(),
  renewal_date: date.describe('Date the contract renews or expires (YYYY-MM-DD)'),
  notice_period_days: z.number().int().min(0).max(730).describe('Days of notice needed to cancel before the renewal date'),
  owner: optional(120).describe('Person or team responsible, e.g. "Finance team"'),
  auto_renewal: z.boolean().describe('True if it renews unless cancelled'),
};

export const contractCreate = z.object({
  ...contractFields,
  vendor_id: id.optional().describe('Id returned by create_vendor'),
  vendor_name: text(120).optional().describe('Use instead of vendor_id for an existing vendor'),
  currency: contractFields.currency.default('INR'),
  billing_frequency: contractFields.billing_frequency.default('annual'),
  notice_period_days: contractFields.notice_period_days.default(0),
  auto_renewal: contractFields.auto_renewal.default(true),
});

export const contractPatch = z.object(contractFields).partial();

export const statusInput = z.object({
  contract_id: id,
  status: z.enum([...STATUSES, 'renewed']).describe('"renewed" records a renewal and needs new_renewal_date'),
  new_renewal_date: date.optional(),
  note: z.string().trim().max(500).optional(),
});

export const listInput = z.object({
  search: z.string().trim().max(120).optional().describe('Matches vendor name, contract name or owner'),
  status: z.enum(STATUSES).optional(),
  include_archived: z.boolean().optional(),
});

export const idInput = z.object({ contract_id: id });
export const upcomingInput = z.object({
  days: z.number().int().min(1).max(730).default(90).describe('Look-ahead window in days'),
});
