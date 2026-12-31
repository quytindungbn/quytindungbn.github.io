// Ghi chú của hợp đồng đã tất toán không hiển thị nữa (docs mục 10.236).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';

const rows = { customer_notes: [], customer_note_log: [] };
const chain = (table) => new Proxy(function () {}, {
  get(_, prop) {
    if (prop === 'then') return (resolve) => resolve({ data: rows[table] || [], error: null });
    return () => chain(table);
  },
});
globalThis.__sbFake = { from: (table) => chain(table) };
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === '@supabase/supabase-js') return { url: 'data:text/javascript,export const createClient = () => globalThis.__sbFake', shortCircuit: true };
  return next(specifier, context);
}`));
globalThis.fetch = async () => ({ ok: true, json: async () => ({}) });
globalThis.localStorage = {
  getItem: () => JSON.stringify({
    org: {}, admins: [{ id: 'a1', name: 'Quản trị viên', role: 'super', allowedThon: [], allowedXom: [] }],
    customers: [{ id: 'c1', name: 'Nguyễn Văn A', thon: 'Thôn 1', xom: 'Xóm 1' }],
    contracts: [
      { id: 'open', customerId: 'c1', code: '500/26', balance: 36e6, dueDate: '2099-01-01' },
      { id: 'paid', customerId: 'c1', code: '465/26', balance: 0, dueDate: '2099-01-01' },
    ],
    session: { id: 'a1', role: 'admin', sbToken: 'tok' },
  }),
  setItem() {},
};
const S = await import('../js/state.js');
await S.init();

const row = (id, contract_id, extra = {}) => ({ id, customer_id: 'c1', contract_id, body: id, kind: 'monthly', monthly_day: 10, remind_on: '2026-01-10', visibility: 'all', status: 'open', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', ...extra });
rows.customer_notes = [
  row('cua-hd-con-du-no', 'open'),
  row('cua-hd-du-no-0', 'paid'),
  row('cua-hd-da-xoa', null, { closed_contract_code: '100/24' }),
  row('chung-ca-khach', null),
];
rows.customer_note_log = rows.customer_notes.map((n) => ({ id: `l-${n.id}`, note_id: n.id, customer_id: 'c1', contract_id: n.contract_id, action: 'done', body: n.body, created_at: '2026-01-02T00:00:00Z' }));
await S.loadNotesForCustomer('c1');

const SHOWN = ['chung-ca-khach', 'cua-hd-con-du-no'];

test('thẻ ghi chú của khách: ẩn ghi chú của hợp đồng đã tất toán (dư nợ 0 hoặc đã bị xóa)', () => {
  assert.deepEqual(S.listNotesByCustomer('c1').map((n) => n.id).sort(), SHOWN);
});

test('thẻ "Đã xong" cũng không còn ghi chú của hợp đồng đã tất toán', () => {
  assert.deepEqual(S.listNoteLogByCustomer('c1').map((l) => l.noteId).sort(), SHOWN);
});

test('Nhắc việc đến hạn không còn tính ghi chú của hợp đồng đã tất toán', () => {
  assert.deepEqual(S.listDueNotes('2026-12-31').map((n) => n.id).sort(), SHOWN);
});

test('SQL: hợp đồng bị xóa thì đánh dấu ghi chú, có lại thì gắn trở lại', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261231_note_hide_settled.sql', import.meta.url), 'utf8');
  assert.match(sql, /add column if not exists closed_contract_code text/);
  assert.match(sql, /before delete on public\.contracts/);
  assert.match(sql, /after insert on public\.contracts/);
});
