// End-to-end test: a real MCP client talks to the running server, then we read the same data
// through the dashboard API. Start the server first, then: npm test
// Set BASE_URL to run it against your deployed app.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
let cookie = '';
let mcpUrl = '';
let client: Client;
let contractId = '';

async function api(path: string, method = 'GET', body?: unknown, jar = cookie) {
  const res = await fetch(BASE + path, {
    method,
    headers: { cookie: jar, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res;
}
const signup = async (name: string) => {
  const res = await api('/api/signup', 'POST', { name, username: `${name}${Date.now()}`, password: 'test-pass-123' }, '');
  assert.equal(res.status, 201);
  return res.headers.get('set-cookie')!.split(';')[0];
};
const call = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as any;
const plus = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

before(async () => {
  cookie = await signup('e2e');
  const me: any = await (await api('/api/me')).json();
  mcpUrl = `${BASE}/mcp/${me.mcp_token}`;
  client = new Client({ name: 'e2e', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl)));
});
after(() => client.close());

test('tool discovery lists all 8 tools', async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'archive_contract', 'create_contract', 'create_vendor', 'get_contract',
    'get_upcoming_renewals', 'list_contracts', 'update_contract', 'update_renewal_status',
  ]);
});

test('create vendor (no duplicates) and contract', async () => {
  const v = (await call('create_vendor', { name: 'AWS', category: 'Cloud' })).structuredContent.vendor;
  const again = (await call('create_vendor', { name: 'aws' })).structuredContent.vendor;
  assert.equal(again.id, v.id);
  const r = await call('create_contract', {
    vendor_id: v.id, contract_name: 'AWS annual', contract_value: 240000, renewal_date: '2027-03-31',
    notice_period_days: 30, owner: 'Finance team',
  });
  assert.ok(!r.isError, r.content[0].text);
  const c = r.structuredContent.contract;
  contractId = c.id;
  assert.equal(c.cancel_by, '2027-03-01');
  assert.equal(c.annual_value, 240000);
  assert.equal(c.currency, 'INR');
});

test('dashboard sees what Claude created, and MCP sees dashboard edits', async () => {
  const list: any = await (await api('/api/contracts')).json();
  assert.equal(list[0].id, contractId);
  const res = await api(`/api/contracts/${contractId}`, 'PATCH', { renewal_date: plus(60), notice_period_days: 15 });
  assert.equal(res.status, 200);
  const c = (await call('get_contract', { contract_id: contractId })).structuredContent.contract;
  assert.equal(c.renewal_date, plus(60));
  assert.equal(c.history[0].actor, 'dashboard');
});

test('upcoming renewals respects the window', async () => {
  const far = (await call('get_upcoming_renewals', { days: 10 })).structuredContent;
  assert.equal(far.count, 0);
  const near = (await call('get_upcoming_renewals', { days: 61 })).structuredContent;
  assert.equal(near.count, 1);
});

test('status change and renewal are recorded', async () => {
  const r = await call('update_renewal_status', { contract_id: contractId, status: 'under_review' });
  assert.equal(r.structuredContent.contract.renewal_status, 'under_review');
  const bad = await call('update_renewal_status', { contract_id: contractId, status: 'renewed' });
  assert.ok(bad.isError);
  const ok = await call('update_renewal_status', { contract_id: contractId, status: 'renewed', new_renewal_date: plus(425) });
  assert.equal(ok.structuredContent.contract.renewal_date, plus(425));
});

test('invalid input is rejected and nothing is saved', async () => {
  for (const args of [
    { vendor_name: 'AWS', contract_name: 'x', contract_value: -5, renewal_date: '2027-01-01' },
    { vendor_name: 'AWS', contract_name: 'x', contract_value: 5, renewal_date: '2027-02-30' },
    { vendor_name: 'Nobody', contract_name: 'x', contract_value: 5, renewal_date: '2027-01-01' },
    { vendor_name: 'AWS', contract_name: 'aws annual', contract_value: 5, renewal_date: '2027-01-01' },
  ]) {
    const r = await call('create_contract', args);
    assert.ok(r.isError, JSON.stringify(args));
  }
  assert.equal((await call('list_contracts', {})).structuredContent.count, 1);
});

test('one workspace cannot read or change another', async () => {
  const other = await signup('other');
  assert.equal((await api(`/api/contracts/${contractId}`, 'GET', undefined, other)).status, 404);
  assert.equal((await api(`/api/contracts/${contractId}`, 'PATCH', { owner: 'x' }, other)).status, 404);
  assert.equal((await api('/api/contracts', 'GET', undefined, '')).status, 401);
  assert.equal((await fetch(`${BASE}/mcp/wrong`, { method: 'POST' })).status, 404);
});

test('CSV export and calendar feed contain the contract', async () => {
  assert.match(await (await api('/api/contracts.csv')).text(), /AWS annual/);
  const me: any = await (await api('/api/me')).json();
  const ics = await (await fetch(`${BASE}/calendar/${me.calendar_token}.ics`)).text();
  assert.match(ics, /Last day to cancel: AWS/);
});

test('archive needs confirmation and keeps the record', async () => {
  assert.ok((await call('archive_contract', { contract_id: contractId })).isError);
  await call('archive_contract', { contract_id: contractId, confirm: true });
  assert.equal((await call('list_contracts', {})).structuredContent.count, 0);
  assert.equal((await call('list_contracts', { include_archived: true })).structuredContent.count, 1);
});
