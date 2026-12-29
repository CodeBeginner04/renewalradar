// Sample data. Every row is flagged is_demo and shown with a "Demo" badge. All vendors are fictional.
import { addDays, createContract, createVendor, today } from './service.js';
import { contractCreate, vendorInput } from './schemas.js';

export async function seedDemo(ws: string) {
  const t = today();
  const rows = [
    // vendor, category, contract, value, frequency, days to renewal, notice days, owner
    ['Nimbus Cloud', 'Cloud', 'Compute commitment', 620000, 'annual', 48, 30, 'Engineering'],
    ['PixelCraft Studio', 'Marketing', 'Performance marketing retainer', 85000, 'monthly', 21, 30, 'Marketing'],
    ['PayLoop HR', 'HR & Payroll', 'Payroll platform', 54000, 'quarterly', 75, 15, 'People team'],
    ['DeskFlow', 'SaaS', 'Helpdesk licences', 180000, 'annual', 160, 45, 'Support'],
    ['Veritas Advisors', 'Professional Services', 'Compliance retainer', 120000, 'half_yearly', 260, 60, 'Finance team'],
  ] as const;
  for (const [vendor, category, name, value, freq, inDays, notice, owner] of rows) {
    const v = await createVendor(ws, vendorInput.parse({ name: vendor, category }), true);
    if (v.already_existed) continue;
    const input = contractCreate.parse({
      vendor_id: v.id, contract_name: name, contract_value: value, billing_frequency: freq,
      renewal_date: addDays(t, inDays), notice_period_days: notice, owner,
    });
    await createContract(ws, input, 'system', true);
  }
}
