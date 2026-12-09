// Thông báo đẩy cho khách (lãi hàng tháng / gần đến hạn / quá hạn): số lãi gồm cả lãi quá hạn (150% từ ngày sau ngày đến hạn),
// cùng cách tính với màn hình ứng dụng và tin Zalo. Chạy THẬT file send-due-reminders/index.ts (docs mục 10.157).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim, canStrip } from './helpers/reminderSim.mjs';

const skip = canStrip ? false : 'Cần Node 22.13 trở lên (module.stripTypeScriptTypes)';
const unbold = (s) => String(s).replace(/[\u{1D7CE}-\u{1D7D7}]/gu, (c) => String(c.codePointAt(0) - 0x1d7ce));
const money = (n) => `${Math.round(n).toLocaleString('vi-VN')}đ`;
// Tính tay độc lập với lõi: lãi = dư nợ × Σ(ngày × %) / 36500, làm tròn đến nghìn
const hand = (balance, parts) => Math.round((balance * parts.reduce((sum, [days, rate]) => sum + days * rate, 0)) / 36500 / 1000) * 1000;
const RATE_TABLE = [
  { effective_from: '2025-06-01', rate_secured: 10.83, rate_unsecured: 10.83 },
  { effective_from: '2026-05-01', rate_secured: 10.95, rate_unsecured: 10.95 },
];

// HĐTD 525/25: vay 22 triệu 20/11/2025, hạn 20/11/2026, khách mới trả lãi đến 02/04/2026; lãi đổi 10,83% → 10,95% ở mốc 20/05/2026
async function world(t, { now, contract = {}, table = RATE_TABLE } = {}) {
  const sim = await createSim({ now });
  t.after(() => sim.teardown());
  Object.assign(sim.tables.orgs[0], { rate_apply_from: '2026-12-01', rate_auto_adjust: true, rate_default_months: 6 });
  sim.tables.interest_rate_table = table;
  sim.addCustomer({ id: 'c1', name: 'Lê Thị Xuân Phước', phone: '0910000001' });
  sim.addContract({
    id: 'k1', code: '525/25', customer_id: 'c1', principal: 22e6, balance: 22e6, interest_rate: 10.95,
    disbursed_date: '2025-11-20', due_date: '2026-11-20', interest_paid_until: '2026-04-02', ...contract,
  });
  sim.tables.push_subscriptions.push({ owner_type: 'customer', owner_id: 'c1', endpoint: 'https://push.test/1', p256dh: 'x', auth: 'y' });
  return sim;
}
const bodies = (sim) => sim.pushes.map((p) => ({ tag: p.payload.tag, body: unbold(p.payload.body) }));

test('thông báo đẩy quá hạn: lãi đến nay gồm lãi quá hạn 150% theo từng kỳ lãi suất (525/25 quá hạn 14 ngày: 1.528.000 + 139.000 = 1.667.000)', { skip }, async (t) => {
  const sim = await world(t, { now: '2026-12-04T01:00:00Z' });
  const res = await sim.invoke();
  assert.equal(res.status, 200);
  const inTerm = hand(22e6, [[48, 10.83], [184, 10.95]]);
  const overdue = hand(22e6, [[14, 16.425]]);
  assert.deepEqual([inTerm, overdue], [1528000, 139000]);
  const sent = bodies(sim);
  assert.deepEqual(sent.map((s) => s.tag).sort(), ['gan-den-han', 'lai-hang-thang']);
  for (const s of sent) assert.ok(s.body.includes(money(inTerm + overdue)), `${s.tag}: ${s.body}`);
  const near = sent.find((s) => s.tag === 'gan-den-han').body;
  assert.match(near, /ĐÃ TRỄ HẠN/);
  assert.ok(near.includes('Số tiền gốc là 22.000.000đ'), near);
  assert.ok(!near.includes(money(hand(22e6, [[48, 10.83], [198, 10.95]]))), 'không còn con số lãi chưa cộng phần quá hạn');
});

test('thông báo đẩy chưa quá hạn: giữ nguyên số lãi cũ (không có phần quá hạn)', { skip }, async (t) => {
  const sim = await world(t, { now: '2026-11-10T01:00:00Z' }); // còn 10 ngày đến hạn
  await sim.invoke();
  const sent = bodies(sim);
  assert.deepEqual(sent.map((s) => s.tag), ['gan-den-han']);
  assert.ok(sent[0].body.includes(money(hand(22e6, [[48, 10.83], [174, 10.95]]))), sent[0].body);
  assert.match(sent[0].body, /GẦN ĐẾN HẠN/);
});

test('thông báo đẩy trả gốc theo kỳ: lãi quá hạn chỉ trên 40 triệu của kỳ đã quá hạn 95 ngày, 60 triệu còn lại tính lãi trong hạn', { skip }, async (t) => {
  const sim = await world(t, {
    now: '2026-12-08T01:00:00Z', table: [],
    contract: {
      code: '77/25', principal: 100e6, balance: 100e6, interest_rate: 10, disbursed_date: '2025-09-04', due_date: '2027-09-04', interest_paid_until: '2026-08-04',
      installment_schedule: { 2026: 40e6, 2027: 60e6 },
    },
  });
  await sim.invoke();
  const expected = hand(100e6, [[31, 10]]) + hand(60e6, [[95, 10]]) + hand(40e6, [[95, 15]]);
  assert.equal(expected, 3973000);
  const sent = bodies(sim).find((s) => s.tag === 'gan-den-han');
  assert.ok(sent, 'có thông báo quá hạn');
  assert.ok(sent.body.includes(money(expected)), sent.body);
  assert.ok(sent.body.includes('Số tiền gốc là 40.000.000đ'), sent.body);
  assert.ok(!sent.body.includes(money(hand(100e6, [[126, 10]]))), 'không dùng số lãi cũ');
});

test('hợp đồng đã tất toán không gửi thông báo đẩy nào', { skip }, async (t) => {
  const sim = await world(t, { now: '2026-12-04T01:00:00Z', contract: { balance: 0, status: 'da_tat_toan' } });
  await sim.invoke();
  assert.equal(sim.pushes.length, 0);
});
