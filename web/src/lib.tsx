import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Contract } from '../../server/service';

export type { Contract };

export async function api<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: method === 'GET' ? {} : { 'content-type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/login') window.dispatchEvent(new Event('signed-out'));
  if (!res.ok) throw new Error(data.error ?? 'Request failed');
  return data;
}

/** Loads data and refreshes it every 4 seconds and on tab focus, so Claude's changes appear by themselves. */
export function useData<T>(path: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const reload = useCallback(
    () => api<T>(path).then((d) => (setData(d), setError(''))).catch((e) => setError(e.message)),
    [path],
  );
  useEffect(() => {
    setData(undefined);
    reload();
    const timer = setInterval(() => !document.hidden && reload(), 4000);
    window.addEventListener('focus', reload);
    return () => (clearInterval(timer), window.removeEventListener('focus', reload));
  }, [reload]);
  return { data, error, reload };
}

export const money = (value: number, currency = 'INR') =>
  new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(value);
export const moneyMap = (m: Record<string, number>) =>
  Object.entries(m).map(([c, v]) => money(v, c)).join(' + ') || money(0);
export const day = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const nice = (s: string) => (s[0].toUpperCase() + s.slice(1)).replaceAll('_', ' ');

const URGENCY = {
  overdue: ['bg-red-100 text-red-700', 'Overdue'],
  notice_missed: ['bg-red-100 text-red-700', 'Notice missed'],
  urgent: ['bg-amber-100 text-amber-800', 'Act now'],
  upcoming: ['bg-indigo-100 text-indigo-700', 'Upcoming'],
  ok: ['bg-emerald-100 text-emerald-700', 'On track'],
  closed: ['bg-slate-100 text-slate-600', 'Decided'],
} as const;

export const Badge = ({ className, children }: { className: string; children: ReactNode }) => (
  <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${className}`}>{children}</span>
);
export const Urgency = ({ c }: { c: Contract }) => <Badge className={URGENCY[c.urgency][0]}>{URGENCY[c.urgency][1]}</Badge>;
export const Demo = () => <Badge className="ml-2 border border-dashed border-slate-300 text-slate-500">Demo</Badge>;

export const Page = ({ title, subtitle, actions, children }: { title: ReactNode; subtitle?: string; actions?: ReactNode; children: ReactNode }) => (
  <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      <div className="flex gap-2">{actions}</div>
    </div>
    {children}
  </div>
);

export const Loading = ({ error }: { error?: string }) => (
  <p className={`p-10 text-center text-sm ${error ? 'text-red-600' : 'text-slate-500'}`}>{error || 'Loading…'}</p>
);

export const Empty = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="p-10 text-center">
    <p className="font-medium">{title}</p>
    <div className="mt-1 text-sm text-slate-500">{children}</div>
  </div>
);

export function ContractTable({ list }: { list: Contract[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px]">
        <thead className="border-b border-slate-200">
          <tr>
            {['Vendor / contract', 'Annual value', 'Cancel by', 'Renews', 'Owner', 'Status', 'Alert'].map((h) => (
              <th key={h} className="th">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {list.map((c) => (
            <tr key={c.id} className="hover:bg-slate-50">
              <td className="td">
                <Link to={`/contracts/${c.id}`} className="font-medium text-indigo-700 hover:underline">{c.vendor_name}</Link>
                {c.is_demo && <Demo />}
                <div className="text-xs text-slate-500">{c.contract_name}</div>
              </td>
              <td className="td">{money(c.annual_value || c.contract_value, c.currency)}</td>
              <td className="td">
                <div className="font-medium">{day(c.cancel_by)}</div>
                <div className="text-xs text-slate-500">{c.days_to_cancel_by < 0 ? 'passed' : `in ${c.days_to_cancel_by} days`}</div>
              </td>
              <td className="td">{day(c.renewal_date)}<div className="text-xs text-slate-500">{c.auto_renewal ? 'Automatic' : 'Manual'}</div></td>
              <td className="td">{c.owner ?? <span className="text-amber-700">Unassigned</span>}</td>
              <td className="td">{c.archived_at ? 'Archived' : nice(c.renewal_status)}</td>
              <td className="td"><Urgency c={c} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
