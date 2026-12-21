// File số 2: một Số HĐ có nhiều khế ước (nhiều dòng) không còn báo "bị trùng"; gộp thành 1 hợp đồng, phân kỳ cộng theo từng năm,
// khế ước để chung số HĐ (docs mục 10.195). Chạy THẬT: đọc file (xlsxLite) → state.js → Edge Function create-account (giả lập CSDL).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createAccountSim, canStrip } from './helpers/accountSim.mjs';
import { parseSupplementReportRows, supplementMultiAgreements } from '../js/lib/xlsxLite.js';

const skip = canStrip ? false : 'Cần Node 22.13 trở lên (module.stripTypeScriptTypes)';
const chain = () => new Proxy(function () {}, {
  get(_, prop) {
    if (prop === 'then') return (resolve) => resolve({ data: [], error: null, count: 0 });
    if (prop === 'maybeSingle') return () => ({ then: (resolve) => resolve({ data: null, error: null }) });
    return () => chain();
  },
});
globalThis.__sbFake = { from: () => chain(), rpc: async () => ({ data: null, error: null }) };
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === '@supabase/supabase-js') return { url: 'data:text/javascript,export const createClient = () => globalThis.__sbFake', shortCircuit: true };
  return next(specifier, context);
}`));
globalThis.localStorage = {
  getItem: () => JSON.stringify({ org: {}, admins: [{ id: 'a_super', name: 'Chủ quỹ', role: 'super' }], customers: [], contracts: [], requests: [], session: { id: 'a_super', role: 'admin', sbToken: 'x' } }),
  setItem() {},
};
let sim = null;
const sent = [];
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init?.body || '{}');
  sent.push(body);
  const res = await sim.call(body);
  return { ok: true, json: async () => res.body };
};
const S = await import('../js/state.js');
await S.init();

// Đúng bố cục file số 2: cột E = CCCD, cột H = Số HĐ, cột I = Mã khế ước, sau đó các cột "Phân kỳ năm …".
const HEAD = ['STT', 'Mã KH', 'Tên khách hàng', 'Địa chỉ', 'Số CMND/CCCD', 'Ngày', 'Dư nợ', 'Số HĐ', 'Mã khế ước', 'Phân kỳ năm 2027', 'Phân kỳ năm 2028'];
const line = (cccd, code, agreement, y2027 = '', y2028 = '') => ['1', 'KH', 'Khách', 'Thôn 1', cccd, '21/12/2026', '', code, agreement, y2027, y2028];
const FILE = [
  ['DANH SÁCH KHẾ ƯỚC PHÂN KỲ'], HEAD,
  line('051000000578', '578/26', '578/26-01', '10.000.000'),
  line('051000000578', '578/26', '578/26-02', '10.000.000', '5.000.000'),
  line('051000000579', '579/26', '579/26-01', '30.000.000'),
  line('051000000580', '580/26', '580/26-01', '7.000.000'),
  line('051000000580', '580/26', '580/26-01', '7.000.000'),
];

async function world(t) {
  sim = await createAccountSim();
  t.after(() => sim.teardown());
  for (const n of ['578', '579', '580']) {
    sim.addCustomer({ id: `c${n}`, cccd: `051000000${n}`, name: `Khách ${n}` });
    sim.addContract({ id: `k${n}`, customer_id: `c${n}`, code: `${n}/26`, balance: 20e6, agreement_code: null, installment_schedule: null });
  }
  // Giả lập hàm SQL apply_contract_supplement (như tests/supplementImport.test.mjs): khế ước trống thì giữ cũ hoặc lấy số HĐTD.
  sim.rpc = (name, { p_rows }) => {
    assert.equal(name, 'apply_contract_supplement');
    for (const item of p_rows) {
      const c = sim.tables.contracts.find((x) => x.code === item.code && x.balance > 0);
      c.agreement_code = String(item.agreementCode ?? '').trim() || c.agreement_code || c.code;
      if (item.installmentSchedule && Object.keys(item.installmentSchedule).length) c.installment_schedule = item.installmentSchedule;
    }
    return { data: { updated: p_rows.length, unmatched: 0 }, error: null };
  };
  sent.length = 0;
}
const ct = (code) => sim.tables.contracts.find((c) => c.code === code);

test('đọc file số 2: Số HĐ có 2 khế ước không còn báo "bị trùng", giữ đủ các dòng', () => {
  const rows = parseSupplementReportRows(FILE);
  assert.equal(rows.length, 5);
  assert.deepEqual(supplementMultiAgreements(rows), [
    { code: '578/26', agreements: ['578/26-01', '578/26-02'] },
    { code: '580/26', agreements: ['580/26-01', '580/26-01'] },
  ]);
});

test('578/26 có 2 khế ước cùng ngày: gộp thành 1 hợp đồng, phân kỳ 2027 = 10tr + 10tr = 20tr, khế ước để chung 578/26', { skip }, async (t) => {
  await world(t);
  const rows = parseSupplementReportRows(FILE);
  const prev = await S.previewSupplementRows(rows);
  assert.ok(prev.summary, 'máy chủ nhận file, không báo trùng');
  const payload = sent[0].rows;
  assert.deepEqual(payload.map((r) => r.code), ['578/26', '579/26', '580/26'], 'mỗi Số HĐ gửi lên đúng 1 dòng');
  assert.deepEqual(payload[0], { code: '578/26', agreementCode: null, installmentSchedule: { 2027: 20e6, 2028: 5e6 } });
  assert.deepEqual(payload[1], { code: '579/26', agreementCode: '579/26-01', installmentSchedule: { 2027: 30e6 } }, 'hợp đồng 1 khế ước như cũ');
  assert.deepEqual(payload[2].installmentSchedule, { 2027: 7e6 }, 'cùng một khế ước lặp 2 dòng thì không cộng hai lần');

  await S.importSupplementRows(rows, { fileName: 'file2.xlsx' });
  assert.deepEqual(ct('578/26').installment_schedule, { 2027: 20e6, 2028: 5e6 });
  assert.equal(ct('578/26').agreement_code, '578/26', 'hiển thị chung là 578/26');
  assert.equal(ct('579/26').agreement_code, '579/26-01');
  assert.deepEqual(ct('580/26').installment_schedule, { 2027: 7e6 });
});
