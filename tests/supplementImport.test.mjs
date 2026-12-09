// File số 2 (khế ước, phân kỳ): chỉ bổ sung số khế ước khác và phân kỳ cho hợp đồng chưa có phân kỳ; phần còn lại không báo, không cập nhật (docs mục 10.163). Chạy THẬT create-account.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAccountSim, canStrip } from './helpers/accountSim.mjs';

const skip = canStrip ? false : 'Cần Node 22.13 trở lên (module.stripTypeScriptTypes)';
const PLAN_QUANG = { 2027: 30e6, 2028: 30e6, 2029: 220e6 };

async function world(t) {
  const sim = await createAccountSim();
  t.after(() => sim.teardown());
  sim.addCustomer({ id: 'c1', cccd: '051158006538', name: 'NGUYỄN THỊ BIÊN' });
  sim.addCustomer({ id: 'c2', cccd: '051074006501', name: 'Phạm Văn Quảng' });
  sim.addCustomer({ id: 'c3', cccd: '051000000003', name: 'Khách Ba' });
  const ct = {
    bien: sim.addContract({ id: 'k1', customer_id: 'c1', code: '452/26', balance: 40e6, agreement_code: 'KU-452', installment_schedule: { 2028: 45e6 } }),
    quang: sim.addContract({ id: 'k2', customer_id: 'c2', code: '500/26', balance: 280e6, agreement_code: null, installment_schedule: null }),
    doiKhe: sim.addContract({ id: 'k3', customer_id: 'c3', code: '601/26', balance: 10e6, agreement_code: 'CU-601', installment_schedule: null }),
    cungKhe: sim.addContract({ id: 'k4', customer_id: 'c3', code: '602/26', balance: 10e6, agreement_code: 'KU-602', installment_schedule: null }),
    trungMa: sim.addContract({ id: 'k5', customer_id: 'c3', code: '603/26', balance: 10e6, agreement_code: null, installment_schedule: null }),
    coPhanKyDoiKhe: sim.addContract({ id: 'k6', customer_id: 'c3', code: '604/26', balance: 90e6, agreement_code: 'CU-604', installment_schedule: { 2027: 40e6, 2028: 50e6 } }),
    phanKyRong: sim.addContract({ id: 'k7', customer_id: 'c3', code: '605/26', balance: 20e6, agreement_code: 'KU-605', installment_schedule: {} }),
    tatToan: sim.addContract({ id: 'k8', customer_id: 'c3', code: '606/26', balance: 0, agreement_code: 'KU-606', installment_schedule: null }),
  };
  const applied = [];
  // Giả lập đúng hàm SQL apply_contract_supplement: khế ước trống thì giữ cũ (hoặc lấy số HĐTD); phân kỳ chỉ ghi khi là đối tượng, {} thành null
  sim.rpc = (name, { p_rows }) => {
    assert.equal(name, 'apply_contract_supplement');
    applied.push(JSON.parse(JSON.stringify(p_rows)));
    let updated = 0;
    for (const item of p_rows) {
      const c = sim.tables.contracts.find((x) => x.code === String(item.code).trim() && x.balance > 0);
      if (!c) continue;
      c.agreement_code = String(item.agreementCode ?? '').trim() || c.agreement_code || c.code;
      if (item.installmentSchedule && typeof item.installmentSchedule === 'object' && !Array.isArray(item.installmentSchedule)) c.installment_schedule = Object.keys(item.installmentSchedule).length ? item.installmentSchedule : null;
      updated++;
    }
    return { data: { updated, unmatched: p_rows.length - updated }, error: null };
  };
  return { sim, ct, applied };
}

const FILE = [
  { code: '452/26', agreementCode: 'KU-452', installmentSchedule: { 2028: 40e6 } },
  { code: '500/26', agreementCode: null, installmentSchedule: PLAN_QUANG },
  { code: '601/26', agreementCode: 'MOI-601', installmentSchedule: {} },
  { code: '602/26', agreementCode: 'KU-602', installmentSchedule: {} },
  { code: '603/26', agreementCode: '603/26', installmentSchedule: {} },
  { code: '604/26', agreementCode: 'MOI-604', installmentSchedule: { 2027: 1, 2028: 2 } },
  { code: '605/26', agreementCode: null, installmentSchedule: { 2027: 10e6, 2028: 10e6 } },
  { code: '606/26', agreementCode: 'MOI-606', installmentSchedule: PLAN_QUANG },
  { code: '999/26', agreementCode: 'KU-999', installmentSchedule: PLAN_QUANG },
];
const labels = (m) => m.changes.map((c) => [c.label, c.from ?? null, c.to]);

test('xem trước: chỉ hiện hợp đồng có số khế ước khác hoặc có phân kỳ mới; phân kỳ đã có (Biên 45tr → 40tr) không báo; không ghi gì', { skip }, async (t) => {
  const { sim, ct } = await world(t);
  const before = JSON.stringify(sim.tables.contracts);
  const res = await sim.call({ type: 'import-supplement-preview', rows: FILE });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const { summary, details } = res.body;
  assert.deepEqual(details.matched.map((m) => m.code), ['500/26', '601/26', '604/26', '605/26']);
  assert.deepEqual(summary, { fileRows: 9, matched: 7, changedContracts: 4, unchangedContracts: 3, unmatched: 2 });
  const quang = details.matched.find((m) => m.code === '500/26');
  assert.deepEqual([quang.name, quang.cccd], ['Phạm Văn Quảng', '051074006501']);
  assert.deepEqual(quang.changes.map((c) => [c.label, c.from ?? null, c.to]), [['Phân kỳ trả nợ', null, PLAN_QUANG]], 'như Phạm Văn Quảng: chưa có phân kỳ → có phân kỳ, khế ước không báo');
  assert.deepEqual(labels(details.matched.find((m) => m.code === '601/26')), [['Số khế ước', 'CU-601', 'MOI-601']], 'số khế ước khác thì bổ sung');
  assert.deepEqual(labels(details.matched.find((m) => m.code === '604/26')), [['Số khế ước', 'CU-604', 'MOI-604']], 'đã có phân kỳ: chỉ báo khế ước, phân kỳ giữ nguyên');
  assert.deepEqual(labels(details.matched.find((m) => m.code === '605/26')), [['Phân kỳ trả nợ', {}, { 2027: 10e6, 2028: 10e6 }]], 'phân kỳ rỗng coi như chưa có');
  assert.ok(!details.matched.some((m) => ['452/26', '602/26', '603/26'].includes(m.code)), 'Biên (giảm số dư), cùng khế ước, khế ước trùng số HĐTD: không báo');
  assert.deepEqual(details.unmatched, [{ code: '606/26', reason: 'Hợp đồng đã tất toán (dư nợ 0)' }, { code: '999/26', reason: 'Không có hợp đồng này trong hệ thống' }]);
  assert.equal(JSON.stringify(sim.tables.contracts), before, 'xem trước không ghi gì');
  assert.deepEqual(ct.bien.installment_schedule, { 2028: 45e6 });
});

test('bổ sung thật: chỉ ghi các hợp đồng đã báo, phân kỳ đã có không bị ghi đè hay xóa, hợp đồng không báo không bị đụng', { skip }, async (t) => {
  const { sim, ct, applied } = await world(t);
  const res = await sim.call({ type: 'import-supplement', rows: FILE, fileName: 'file2.xlsx' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.updated, res.body.unmatched], [4, 2]);
  assert.deepEqual(applied[0].map((r) => r.code), ['500/26', '601/26', '604/26', '605/26'], 'chỉ gửi đúng các dòng cần bổ sung');
  assert.deepEqual(applied[0][0], { code: '500/26', agreementCode: null, installmentSchedule: PLAN_QUANG });
  assert.deepEqual(applied[0][1], { code: '601/26', agreementCode: 'MOI-601', installmentSchedule: null });
  assert.deepEqual(ct.quang.installment_schedule, PLAN_QUANG);
  assert.equal(ct.quang.agreement_code, '500/26', 'khế ước trống thì lấy số HĐTD như trước');
  assert.equal(ct.doiKhe.agreement_code, 'MOI-601');
  assert.equal(ct.coPhanKyDoiKhe.agreement_code, 'MOI-604');
  assert.deepEqual(ct.coPhanKyDoiKhe.installment_schedule, { 2027: 40e6, 2028: 50e6 }, 'có phân kỳ rồi: giữ nguyên dù file ghi khác');
  assert.deepEqual(ct.phanKyRong.installment_schedule, { 2027: 10e6, 2028: 10e6 });
  assert.deepEqual(ct.bien.installment_schedule, { 2028: 45e6 }, 'Biên: không cập nhật');
  assert.equal(ct.cungKhe.agreement_code, 'KU-602');
  assert.equal(ct.trungMa.agreement_code, null, 'khế ước trùng số HĐTD: không ghi');
  assert.deepEqual([ct.tatToan.agreement_code, ct.tatToan.installment_schedule], ['KU-606', null], 'hợp đồng đã tất toán không đổi');
  const history = sim.tables.import_history[0];
  assert.equal(history.kind, 'supplement');
  assert.deepEqual(history.snapshot.updatedContracts.map((c) => c.code), ['500/26', '601/26', '604/26', '605/26'], 'lịch sử nhập chỉ lưu bản cũ của hợp đồng thật sự đổi');
  assert.match(sim.tables.activity_log[sim.tables.activity_log.length - 1].description, /Bổ sung khế ước và phân kỳ: \*\*4 hợp đồng\*\*, \*\*2 dòng\*\* không khớp hoặc đã tất toán/);
});

test('dòng của file không có phân kỳ không còn xóa phân kỳ đang có; không có gì cần bổ sung thì không gọi hàm SQL', { skip }, async (t) => {
  const { sim, ct, applied } = await world(t);
  const rows = [{ code: '452/26', agreementCode: 'KU-452', installmentSchedule: {} }, { code: '604/26', agreementCode: null, installmentSchedule: {} }, { code: '602/26', agreementCode: 'KU-602', installmentSchedule: {} }];
  const res = await sim.call({ type: 'import-supplement', rows, fileName: 'file2.xlsx' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.updated, res.body.unmatched, res.body.summary.unchangedContracts, res.body.summary.changedContracts], [0, 0, 3, 0]);
  assert.equal(applied.length, 0, 'không gọi apply_contract_supplement');
  assert.deepEqual(ct.bien.installment_schedule, { 2028: 45e6 });
  assert.deepEqual(ct.coPhanKyDoiKhe.installment_schedule, { 2027: 40e6, 2028: 50e6 });
});

test('lỗi hàm SQL thì báo lỗi, không ghi lịch sử; kiểm tra dữ liệu file như cũ', { skip }, async (t) => {
  const { sim } = await world(t);
  sim.rpc = () => ({ data: null, error: { message: 'boom' } });
  const res = await sim.call({ type: 'import-supplement', rows: [FILE[1]], fileName: 'file2.xlsx' });
  assert.equal(res.status, 500);
  assert.match(res.body.reason, /Không lưu được file bổ sung: boom/);
  assert.equal(sim.tables.import_history.length, 0);
  assert.equal((await sim.call({ type: 'import-supplement-preview', rows: [] })).status, 400);
  assert.equal((await sim.call({ type: 'import-supplement-preview', rows: [FILE[0], FILE[0]] })).status, 400, 'số HĐTD trùng trong file');
  assert.equal((await sim.call({ type: 'import-supplement-preview', rows: [{ code: '452/26', installmentSchedule: { abc: 1 } }] })).status, 400, 'năm phân kỳ không hợp lệ');
});

test('giao diện nhập file số 2: ghi rõ quy tắc mới, không còn thông báo "lịch cũ đã được xóa"', () => {
  const view = readFileSync(new URL('../js/views/admin/customers.js', import.meta.url), 'utf8');
  const state = readFileSync(new URL('../js/state.js', import.meta.url), 'utf8');
  assert.match(view, /số khế ước khác và phân kỳ cho hợp đồng chưa có phân kỳ\. Hợp đồng đã có phân kỳ giữ nguyên, không báo/);
  assert.ok(!view.includes('emptySchedules') && !state.includes('emptySchedules') && !view.includes('lịch cũ của những hợp đồng khớp mã đã được xóa'));
});
