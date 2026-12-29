import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { STATUSES } from '../../server/schemas';
import { ContractForm } from './ContractForm';
import { api, ContractTable, day, Demo, Empty, Loading, money, moneyMap, nice, Page, Urgency, useData, type Contract } from './lib';

const tryIt = (
  <>
    Ask Claude: <em>“Create a contract for AWS. Annual value INR 240000, renews 31 March 2027, 30 days notice, owner Finance team.”</em>
    <br /><Link className="text-indigo-700 underline" to="/connect">Connect Claude first</Link>
  </>
);

export function Overview() {
  const { data, error } = useData<any>('/overview');
  if (!data) return <Loading error={error} />;
  const maxMonth = Math.max(1, ...data.months.map((m: any) => m.count));
  const total = (m: Record<string, number>) => Object.values(m).reduce((a, b) => a + b, 0);
  const maxCat = Math.max(1, ...data.by_category.map((c: any) => total(c.annual_value)));
  const stats = [
    ['Active contracts', data.active_contracts, 'not cancelled or archived'],
    ['Annual contract value', moneyMap(data.annual_value), 'recurring, yearly basis'],
    ['Money at risk', moneyMap(data.at_risk), 'auto-renewals you can still stop (90 days)'],
    ['Need attention', data.attention.length, 'overdue, missed or due in 30 days'],
  ];
  return (
    <Page title="Overview" subtitle={`As of ${day(data.today)}${data.has_demo_data ? ' · includes sample data marked Demo' : ''}`}>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map(([label, value, hint], i) => (
          <div key={label} className={`card p-5 ${i === 2 ? 'border-indigo-200 bg-indigo-50' : ''}`}>
            <p className="text-sm text-slate-500">{label}</p>
            <p className="mt-2 text-2xl font-semibold">{value}</p>
            <p className="mt-1 text-xs text-slate-500">{hint}</p>
          </div>
        ))}
      </div>
      <section className="card">
        <h2 className="border-b border-slate-200 px-4 py-3 font-semibold">Requires immediate attention</h2>
        {data.attention.length ? <ContractTable list={data.attention} /> : <Empty title="Nothing urgent">No cancel-by dates in the next 30 days.</Empty>}
      </section>
      <section className="card">
        <h2 className="border-b border-slate-200 px-4 py-3 font-semibold">Upcoming: cancel-by within 90 days</h2>
        {data.upcoming.length ? <ContractTable list={data.upcoming} /> : <Empty title="No upcoming renewals">{tryIt}</Empty>}
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="mb-4 font-semibold">Renewals in the next 12 months</h2>
          <div className="flex h-40 items-end gap-2">
            {data.months.map((m: any) => (
              <div key={m.month} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                <span className="text-xs text-slate-500">{m.count || ''}</span>
                <div className="w-full rounded-t bg-indigo-500" style={{ height: `${(m.count / maxMonth) * 70}%`, minHeight: 2 }} />
                <span className="text-[10px] text-slate-500">{new Date(`${m.month}-01`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })}</span>
              </div>
            ))}
          </div>
        </section>
        <section className="card p-5">
          <h2 className="mb-4 font-semibold">Annual value by category</h2>
          {data.by_category.map((c: any) => (
            <div key={c.category} className="mb-3">
              <div className="flex justify-between text-sm"><span>{c.category}</span><span className="text-slate-500">{moneyMap(c.annual_value)}</span></div>
              <div className="mt-1 h-2 rounded bg-slate-100"><div className="h-2 rounded bg-indigo-500" style={{ width: `${(total(c.annual_value) / maxCat) * 100}%` }} /></div>
            </div>
          ))}
          {!data.by_category.length && <p className="text-sm text-slate-500">Appears once you have contracts.</p>}
        </section>
      </div>
    </Page>
  );
}

export function Contracts() {
  const [archived, setArchived] = useState(false);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const { data, error, reload } = useData<Contract[]>(`/contracts${archived ? '?archived=1' : ''}`);
  const vendors = useData<any[]>('/vendors');
  if (!data) return <Loading error={error} />;
  const list = data.filter((c) => `${c.vendor_name} ${c.contract_name} ${c.owner}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <Page title="Contracts" subtitle="Sorted by cancel-by date" actions={
      <>
        <a className="btn" href="/api/contracts.csv">Export CSV</a>
        <button className="btn btn-primary" onClick={() => setAdding(true)} disabled={!vendors.data?.length} title={vendors.data?.length ? '' : 'Add a vendor first'}>Add contract</button>
      </>
    }>
      {adding && <ContractForm vendors={vendors.data} onCancel={() => setAdding(false)} onDone={() => (setAdding(false), reload())} />}
      <div className="flex flex-wrap items-center gap-4">
        <input className="input max-w-xs" placeholder="Search vendor, contract, owner" value={query} onChange={(e) => setQuery(e.target.value)} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Show archived</label>
      </div>
      <div className="card">{list.length ? <ContractTable list={list} /> : <Empty title="No contracts found">{tryIt}</Empty>}</div>
    </Page>
  );
}

export function ContractDetail() {
  const { id } = useParams();
  const { data: c, error, reload } = useData<any>(`/contracts/${id}`);
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState('');
  const [newDate, setNewDate] = useState('');
  if (!c) return <Loading error={error} />;
  const act = (path: string, body: unknown) =>
    api(`/contracts/${id}/${path}`, 'POST', body).then(() => (setProblem(''), reload())).catch((e) => setProblem(e.message));
  const facts = [
    ['Cancel by', day(c.cancel_by)], ['Renews', day(c.renewal_date)], ['Notice period', `${c.notice_period_days} days`],
    ['Amount', `${money(c.contract_value, c.currency)} · ${nice(c.billing_frequency).toLowerCase()}`],
    ['Annual value', money(c.annual_value, c.currency)], ['Renewal type', c.auto_renewal ? 'Automatic' : 'Manual'],
    ['Owner', c.owner ?? 'Unassigned'], ['Category', c.vendor_category],
    ['Start date', c.start_date ? day(c.start_date) : '—'], ['End date', c.end_date ? day(c.end_date) : '—'],
  ];
  return (
    <Page
      title={<>{c.vendor_name}{c.is_demo && <Demo />}</>}
      subtitle={c.contract_name}
      actions={c.archived_at
        ? <button className="btn" onClick={() => act('archive', { archived: false })}>Restore</button>
        : <>
            <button className="btn btn-primary" onClick={() => setEditing(true)}>Edit</button>
            <button className="btn" onClick={() => confirm('Archive this contract? You can restore it later.') && act('archive', { archived: true })}>Archive</button>
          </>}
    >
      {editing && <ContractForm contract={c} onCancel={() => setEditing(false)} onDone={() => (setEditing(false), reload())} />}
      <div className="card p-5">
        <div className="mb-4 flex items-center gap-3"><Urgency c={c} /><span className="text-sm text-slate-500">{c.archived_at ? 'Archived' : nice(c.renewal_status)}</span></div>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {facts.map(([k, v]) => <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd className="mt-1 text-sm font-medium">{v}</dd></div>)}
        </dl>
        {c.description && <p className="mt-4 text-sm text-slate-600">{c.description}</p>}
      </div>
      {!c.archived_at && (
        <div className="card flex flex-wrap items-end gap-6 p-5">
          <label className="label">
            Renewal status
            <select className="input" value={c.renewal_status} onChange={(e) => act('status', { status: e.target.value })}>
              {STATUSES.map((s) => <option key={s} value={s}>{nice(s)}</option>)}
            </select>
          </label>
          <div className="flex items-end gap-2">
            <label className="label">Renewed? New renewal date<input type="date" className="input" value={newDate} onChange={(e) => setNewDate(e.target.value)} /></label>
            <button className="btn" disabled={!newDate} onClick={() => act('status', { status: 'renewed', new_renewal_date: newDate })}>Record renewal</button>
          </div>
        </div>
      )}
      {problem && <p className="text-sm text-red-600">{problem}</p>}
      <section className="card p-5">
        <h2 className="mb-3 font-semibold">History</h2>
        <ul className="space-y-3">
          {c.history.map((h: any, i: number) => (
            <li key={i} className="border-l-2 border-indigo-200 pl-3 text-sm">
              <span className="font-medium">{nice(h.action)}</span> by {h.actor === 'claude' ? 'Claude' : h.actor === 'dashboard' ? 'a team member' : 'the system'}
              <span className="text-slate-500"> · {new Date(h.created_at).toLocaleString('en-GB')}</span>
              {Object.entries<any>(h.changes).map(([k, v]) => (
                <div key={k} className="text-slate-600">{nice(k)}: {String(v.from ?? 'empty')} → {String(v.to ?? 'empty')}</div>
              ))}
              {h.note && <div className="text-slate-600">{h.note}</div>}
            </li>
          ))}
        </ul>
      </section>
    </Page>
  );
}

export function Vendors() {
  const { data, error, reload } = useData<any[]>('/vendors');
  const [editing, setEditing] = useState<any>();
  const [problem, setProblem] = useState('');
  if (!data) return <Loading error={error} />;
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    try {
      await api(editing.id ? `/vendors/${editing.id}` : '/vendors', editing.id ? 'PATCH' : 'POST', body);
      setEditing(undefined); setProblem(''); reload();
    } catch (err: any) { setProblem(err.message); }
  }
  return (
    <Page title="Vendors" actions={<button className="btn btn-primary" onClick={() => setEditing({})}>Add vendor</button>}>
      {editing && (
        <form key={editing.id ?? 'new'} onSubmit={save} className="card grid gap-4 p-5 sm:grid-cols-2">
          {[['name', 'Name'], ['category', 'Category'], ['contact_name', 'Contact name'], ['contact_email', 'Contact email'], ['notes', 'Notes']].map(([k, label]) => (
            <label key={k} className="label">{label}<input className="input" name={k} defaultValue={editing[k] ?? ''} required={k === 'name' || k === 'category'} /></label>
          ))}
          {problem && <p className="col-span-full text-sm text-red-600">{problem}</p>}
          <div className="col-span-full flex gap-2">
            <button className="btn btn-primary">Save</button>
            <button type="button" className="btn" onClick={() => setEditing(undefined)}>Cancel</button>
          </div>
        </form>
      )}
      <div className="card overflow-x-auto">
        {data.length ? (
          <table className="w-full min-w-[600px]">
            <thead className="border-b border-slate-200"><tr>{['Vendor', 'Category', 'Contact', 'Contracts', ''].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {data.map((v) => (
                <tr key={v.id}>
                  <td className="td font-medium">{v.name}{v.is_demo && <Demo />}</td>
                  <td className="td">{v.category}</td>
                  <td className="td text-slate-600">{[v.contact_name, v.contact_email].filter(Boolean).join(' · ') || '—'}</td>
                  <td className="td">{v.contract_count}</td>
                  <td className="td text-right"><button className="btn" onClick={() => setEditing(v)}>Edit</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty title="No vendors yet">{tryIt}</Empty>}
      </div>
    </Page>
  );
}

export function Calendar() {
  const { data, error } = useData<Contract[]>('/contracts');
  const [offset, setOffset] = useState(0);
  if (!data) return <Loading error={error} />;
  const now = new Date();
  const first = new Date(Date.UTC(now.getFullYear(), now.getMonth() + offset, 1));
  const key = first.toISOString().slice(0, 7);
  const length = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const blanks = (first.getUTCDay() + 6) % 7;
  const events = data
    .filter((c) => c.renewal_status !== 'cancelled')
    .flatMap((c) => [
      { date: c.cancel_by, label: `Cancel by · ${c.vendor_name}`, c, tone: 'bg-amber-100 text-amber-900' },
      { date: c.renewal_date, label: `Renews · ${c.vendor_name}`, c, tone: 'bg-indigo-100 text-indigo-800' },
    ])
    .filter((e) => e.date.startsWith(key));
  return (
    <Page title="Renewal calendar" subtitle={first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })} actions={
      <>
        <button className="btn" onClick={() => setOffset(offset - 1)}>Previous</button>
        <button className="btn" onClick={() => setOffset(0)}>Today</button>
        <button className="btn" onClick={() => setOffset(offset + 1)}>Next</button>
      </>
    }>
      <div className="card overflow-x-auto p-3">
        <div className="grid min-w-[640px] grid-cols-7 gap-1">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="th">{d}</div>)}
          {Array.from({ length: blanks }, (_, i) => <div key={`b${i}`} />)}
          {Array.from({ length }, (_, i) => {
            const date = `${key}-${String(i + 1).padStart(2, '0')}`;
            return (
              <div key={date} className="min-h-20 rounded-lg border border-slate-100 p-1.5">
                <div className="text-xs text-slate-400">{i + 1}</div>
                {events.filter((e) => e.date === date).map((e) => (
                  <Link key={e.label + e.c.id} to={`/contracts/${e.c.id}`} className={`mt-1 block truncate rounded px-1.5 py-0.5 text-xs ${e.tone}`} title={e.label}>{e.label}</Link>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </Page>
  );
}

function Copy({ label, value }: { label: string; value: string }) {
  const [done, setDone] = useState(false);
  return (
    <div>
      <p className="label">{label}</p>
      <div className="mt-1 flex gap-2">
        <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-lg bg-slate-100 px-3 py-2 text-sm">{value}</code>
        <button className="btn" onClick={() => navigator.clipboard.writeText(value).then(() => setDone(true))}>{done ? 'Copied' : 'Copy'}</button>
      </div>
    </div>
  );
}

export function Connect() {
  const { data, error, reload } = useData<any>('/me');
  if (!data) return <Loading error={error} />;
  const origin = window.location.origin;
  return (
    <Page title="Connect Claude" subtitle="Your private links. Anyone who has them can use them, so do not share them.">
      <div className="card space-y-5 p-5">
        <Copy label="MCP server URL" value={`${origin}/mcp/${data.mcp_token}`} />
        <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
          <li>In Claude (web or desktop), open <b>Customize → Connectors</b>.</li>
          <li>Add a custom connector, name it <b>RenewalRadar</b> and paste the URL. No login or OAuth details are needed.</li>
          <li>In a new chat, check the connector is switched on, then try the prompts below.</li>
        </ol>
        <ul className="space-y-1 text-sm text-slate-600">
          <li>“Create a contract for AWS. Annual value INR 240000, renews 31 March 2027, 30 days notice, owner Finance team.”</li>
          <li>“Which contracts need a decision in the next 90 days?”</li>
          <li>“Change the AWS contract status to under review.”</li>
        </ul>
      </div>
      <div className="card space-y-3 p-5">
        <Copy label="Calendar feed (read only)" value={`${origin}/calendar/${data.calendar_token}.ics`} />
        <p className="text-sm text-slate-600">In Google Calendar choose <b>Other calendars → From URL</b> to see every cancel-by date. Google may take several hours to refresh.</p>
      </div>
      <button className="btn" onClick={() => confirm('Create new links? The old ones stop working.') && api('/me/rotate-links', 'POST').then(reload).catch((e) => alert(e.message))}>
        Replace both links
      </button>
    </Page>
  );
}
