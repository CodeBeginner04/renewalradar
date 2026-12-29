import { useState, type FormEvent } from 'react';
import { FREQUENCIES } from '../../server/schemas';
import { api, nice, type Contract } from './lib';

/** Create (no `contract`) or edit an existing one. */
export function ContractForm({ contract, vendors, onDone, onCancel }: {
  contract?: Contract; vendors?: { id: string; name: string }[]; onDone: () => void; onCancel: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const body = {
      ...(!contract && { vendor_id: f.vendor_id }),
      contract_name: f.contract_name,
      contract_value: Number(f.contract_value),
      currency: f.currency,
      billing_frequency: f.billing_frequency,
      start_date: f.start_date || null,
      end_date: f.end_date || null,
      renewal_date: f.renewal_date,
      notice_period_days: Number(f.notice_period_days),
      owner: f.owner,
      description: f.description,
      auto_renewal: f.auto_renewal === 'on',
    };
    setBusy(true);
    try {
      await api(contract ? `/contracts/${contract.id}` : '/contracts', contract ? 'PATCH' : 'POST', body);
      onDone();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const field = (label: string, name: string, type = 'text', value: unknown = (contract as any)?.[name], required = false) => (
    <label className="label">
      {label}
      <input className="input" name={name} type={type} defaultValue={(value as string) ?? ''} required={required}
        min={type === 'number' ? 0 : undefined} step={name === 'contract_value' ? '0.01' : undefined} />
    </label>
  );

  return (
    <form onSubmit={save} className="card grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
      {!contract && (
        <label className="label">
          Vendor
          <select className="input" name="vendor_id" required>
            {vendors?.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
      )}
      {field('Contract name', 'contract_name', 'text', contract?.contract_name, true)}
      {field('Amount per billing period', 'contract_value', 'number', contract?.contract_value, true)}
      {field('Currency', 'currency', 'text', contract?.currency ?? 'INR', true)}
      <label className="label">
        Billing frequency
        <select className="input" name="billing_frequency" defaultValue={contract?.billing_frequency ?? 'annual'}>
          {FREQUENCIES.map((f) => <option key={f} value={f}>{nice(f)}</option>)}
        </select>
      </label>
      {field('Renewal date', 'renewal_date', 'date', contract?.renewal_date, true)}
      {field('Notice period (days)', 'notice_period_days', 'number', contract?.notice_period_days ?? 30, true)}
      {field('Start date', 'start_date', 'date')}
      {field('End date', 'end_date', 'date')}
      {field('Owner', 'owner')}
      {field('Notes', 'description')}
      <label className="flex items-center gap-2 self-end py-2 text-sm">
        <input type="checkbox" name="auto_renewal" defaultChecked={contract?.auto_renewal ?? true} /> Renews automatically
      </label>
      {error && <p className="col-span-full text-sm text-red-600">{error}</p>}
      <div className="col-span-full flex gap-2">
        <button className="btn btn-primary" disabled={busy}>{contract ? 'Save changes' : 'Add contract'}</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
