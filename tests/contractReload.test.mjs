// Dữ liệu tự tải lại khi cửa sổ hợp đồng đang mở: ô "Không tính quá hạn" vẫn bấm được (docs mục 10.232).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const ROW = { id: 'k1', customer_id: 'c1', code: '553/26', principal: 100e6, balance: 80e6, interest_rate: 10.34, disbursed_date: '2025-01-10', due_date: '2026-01-10', interest_paid_until: '2025-11-23' };
const DB = { admins: [{ id: 'boss', username: 'boss', name: 'Quản', role: 'super' }], customers: [{ id: 'c1', name: 'Lê Văn B' }], contracts: [ROW] };
const chain = (table) => new Proxy({}, {
  get: (_, prop) => {
    if (prop === 'then') return (ok, no) => Promise.resolve({ data: structuredClone(DB[table] || []), error: null, count: 0 }).then(ok, no);
    if (prop === 'maybeSingle') return () => ({ then: (ok) => ok({ data: (DB[table] || [])[0] || null, error: null }) });
    return () => chain(table);
  },
});
globalThis.__sbFake = { from: chain };
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === '@supabase/supabase-js') return { url: 'data:text/javascript,export const createClient = () => globalThis.__sbFake', shortCircuit: true };
  return next(specifier, context);
}`));
globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: false }) });
globalThis.document = { activeElement: null, addEventListener() {} };
globalThis.window = { dispatchEvent() {}, addEventListener() {} };
const stored = {
  org: {}, session: { id: 'boss', role: 'admin', sbToken: 'h.eyJleHAiOjk5OTk5OTk5OTl9.s' }, admins: [{ id: 'boss', role: 'super' }],
  customers: [{ id: 'c1', name: 'Lê Văn B' }], requests: [],
  contracts: [{ id: 'k1', customerId: 'c1', code: '553/26', balance: 80e6, interestRate: 10.34 }],
};
globalThis.localStorage = { getItem: () => JSON.stringify(stored), setItem() {} };
const S = await import('../js/state.js');
await S.init();

test('tải lại dữ liệu vẫn là đúng đối tượng hợp đồng cũ: tích / bỏ tích có tác dụng, số mới được cập nhật', async () => {
  const open = S.getContract('k1'); // bản mà cửa sổ đang mở giữ
  DB.contracts = [{ ...ROW, balance: 70e6 }];
  await S.refreshSessionData();
  assert.equal(S.getContract('k1'), open);
  assert.equal(open.balance, 70e6);
  S.setContractNoOverdue('k1', true);
  assert.equal(open.noOverdueInterest, true);
  await S.refreshSessionData();
  assert.equal(S.getContract('k1'), open);
  assert.equal(open.noOverdueInterest, true, 'đang tích thì tải lại không tự bỏ');
  S.setContractNoOverdue('k1', false);
  assert.equal(open.noOverdueInterest, false);
});

test('hợp đồng đã xóa trên máy chủ thì mất, hợp đồng mới thì được thêm', async () => {
  DB.contracts = [{ ...ROW, id: 'k2', code: '601/26' }];
  await S.refreshSessionData();
  assert.equal(S.getContract('k1'), undefined);
  assert.equal(S.getContract('k2').noOverdueInterest, false);
});
