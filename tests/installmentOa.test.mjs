// Hợp đồng phân kỳ trả nợ ĐẾN KỲ TRẢ NỢ (hôm nay là ngày đến hạn của kỳ gốc chưa trả đủ): gửi Zalo OA tự động theo mẫu Gần đến hạn, "Gốc phải trả" là số tiền đến hạn
// của kỳ (docs mục 10.172). Chỉ với hợp đồng đã được chọn gửi tự động; mỗi ngày tối đa một tin tự động cho một hợp đồng. Nội dung chuyển khoản của một kỳ gốc (nhỏ hơn dư nợ)
// là "TRA GOC VA LAI", chỉ kỳ cuối bằng dư nợ mới là "TAT TOAN". Chạy THẬT hai Edge Function.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSim, canStrip } from './helpers/reminderSim.mjs';
import { createAccountSim } from './helpers/accountSim.mjs';
import { zaloPayVerb } from '../js/lib/zaloTemplateData.js';

const skip = canStrip ? false : 'Cần Node 22.13 trở lên (module.stripTypeScriptTypes)';
const NOW = '2026-11-04T01:00:00Z'; // 8h00 giờ Việt Nam, 04/11/2026
const ORG = { zalo_template_interest_id: 'T_LAI', zalo_template_near_due_id: 'T_GAN', zalo_template_overdue_id: 'T_QUA', zalo_template_due_id: null, zalo_near_due_days: 15 };
// Hợp đồng 100 triệu vay 04/11/2025, phân kỳ gốc 2026: 40 triệu (đến hạn hôm nay 04/11/2026), 2027: 60 triệu; trả lãi đến 04/10/2026 (31 ngày)
const INST = {
  id: 'k500', code: '500/26', customer_id: 'c1', principal: 100e6, balance: 100e6, interest_rate: 6.6, disbursed_date: '2025-11-04', due_date: '2027-11-04',
  interest_paid_until: '2026-10-04', installment_schedule: { 2026: 40e6, 2027: 60e6 },
};
const CUSTOM_DAY_20 = { kind: 'lai_hang_thang_custom_day', custom_day: 20, interval_months: 1 }; // báo lãi ngày 20: hôm nay (04) không phải ngày báo lãi

async function run(t, { contract = {}, auto = CUSTOM_DAY_20, now = NOW, org = {} } = {}) {
  const sim = await createSim({ now });
  t.after(() => sim.teardown());
  Object.assign(sim.tables.orgs[0], ORG, org);
  sim.addCustomer({ id: 'c1', name: 'Phạm Văn Quảng', phone: '0910000001' });
  sim.addContract({ ...INST, ...contract });
  if (auto) sim.addAuto({ contract_id: 'k500', customer_id: 'c1', ...auto });
  const res = await sim.invoke();
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { sim, res, calls: sim.zalo.calls, log: sim.tables.zalo_send_log };
}

test('đến kỳ trả nợ hôm nay (ngày báo lãi không phải hôm nay): gửi mẫu Gần đến hạn, Gốc phải trả = số tiền đến hạn của kỳ 40.000.000, ngày đến hạn là ngày của kỳ, còn lại 0 ngày, chuyển khoản TRA GOC VA LAI', { skip }, async (t) => {
  const { sim, res, calls, log } = await run(t);
  assert.equal(res.body.zaloBaoLai, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].templateId, 'T_GAN');
  const d = calls[0].data;
  assert.equal(d.GOC_PHAI_TRA, '40000000', 'số tiền đến hạn của kỳ, không phải toàn bộ dư nợ');
  assert.equal(d.SO_DU, '100000000', 'dư nợ vẫn là dư nợ thật');
  assert.equal(d.NGAY_DAO_HAN, '04/11/2026');
  assert.equal(d.SO_NGAY, '0 ngày');
  assert.equal(d.NOI_DUNG_CHUYEN_KHOAN, 'TRA GOC VA LAI HDTD 500 26 PHAM VAN QUANG', 'trả một kỳ gốc, không phải tất toán');
  assert.ok(Number(d.LAI_PHAI_TRA) > 0);
  assert.equal(Number(d.SO_TIEN_CHUYEN_KHOAN), 40e6 + Number(d.LAI_PHAI_TRA), 'tổng = gốc của kỳ + lãi');
  assert.deepEqual(log.map((r) => [r.status, r.kind, r.template_id]), [['success', 'gan_den_han', 'T_GAN']]);
  assert.ok(sim.tables.notification_log.some((r) => r.kind === 'zalo_ky_tra_no' && r.contract_id === 'k500'), 'ghi nhận đã gửi theo kỳ trả nợ');
  // chạy lại trong ngày: không gửi trùng
  await sim.invoke();
  assert.equal(sim.zalo.calls.length, 1);
});

test('hôm nay không phải ngày đến kỳ: không gửi thêm (trước kỳ 1 ngày, sau kỳ 1 ngày); hợp đồng chưa chọn gửi tự động thì không gửi', { skip }, async (t) => {
  const tomorrow = await run(t, { contract: { disbursed_date: '2025-11-05', interest_paid_until: '2026-10-05' } });
  assert.equal(tomorrow.calls.length, 0, 'còn 1 ngày: chưa đến kỳ');
  const yesterday = await run(t, { contract: { disbursed_date: '2025-11-03', interest_paid_until: '2026-10-03' } });
  assert.equal(yesterday.calls.length, 0, 'đã qua 1 ngày: không còn là ngày đến kỳ (tin quá hạn do đợt báo lãi lo)');
  const notChosen = await run(t, { auto: null });
  assert.equal(notChosen.calls.length, 0, 'chưa được chọn gửi tự động: không gửi');
});

test('ngày báo lãi trùng ngày đến kỳ: chỉ MỘT tin (mẫu Gần đến hạn từ đợt báo lãi), không gửi thêm tin kỳ trả nợ', { skip }, async (t) => {
  const { sim, calls } = await run(t, { auto: { kind: 'lai_hang_thang_auto', interval_months: 1 } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].templateId, 'T_GAN');
  assert.equal(calls[0].data.GOC_PHAI_TRA, '40000000');
  assert.equal(calls[0].data.NOI_DUNG_CHUYEN_KHOAN, 'TRA GOC VA LAI HDTD 500 26 PHAM VAN QUANG', 'đợt báo lãi cũng ghi đúng chuyển khoản của một kỳ gốc');
  assert.equal(sim.tables.notification_log.filter((r) => r.contract_id === 'k500' && String(r.kind).startsWith('zalo_') && r.kind !== 'zalo_run_done' && r.kind !== 'zalo_run_lock').length, 1);
});

test('kỳ đã trả đủ thì không gửi; kỳ trả thiếu thì gốc phải trả là phần còn thiếu của kỳ', { skip }, async (t) => {
  const paid = await run(t, { contract: { balance: 60e6 } }); // đã trả 40 triệu: kỳ 2026 hết, kỳ kế (2027) chưa đến
  assert.equal(paid.calls.length, 0, 'kỳ hôm nay đã trả đủ');
  const short = await run(t, { contract: { balance: 85e6 } }); // đã trả 15 triệu: kỳ 2026 còn thiếu 25 triệu
  assert.equal(short.calls.length, 1);
  assert.equal(short.calls[0].data.GOC_PHAI_TRA, '25000000');
  assert.equal(short.calls[0].data.SO_DU, '85000000');
  assert.equal(short.calls[0].data.NOI_DUNG_CHUYEN_KHOAN, 'TRA GOC VA LAI HDTD 500 26 PHAM VAN QUANG');
});

test('kỳ cuối bằng toàn bộ dư nợ: vẫn "TAT TOAN"; hợp đồng thường (không phân kỳ) đến hạn hôm nay không có tin kỳ trả nợ mới', { skip }, async (t) => {
  // kỳ 2025: 40 triệu đã trả đủ, kỳ cuối 2026: 60 triệu = dư nợ, đến hạn hôm nay
  const last = await run(t, { contract: { disbursed_date: '2024-11-04', due_date: '2026-11-04', balance: 60e6, installment_schedule: { 2025: 40e6, 2026: 60e6 }, interest_paid_until: '2026-10-04' } });
  assert.equal(last.calls.length, 1);
  assert.equal(last.calls[0].data.GOC_PHAI_TRA, '60000000');
  assert.equal(last.calls[0].data.NOI_DUNG_CHUYEN_KHOAN, 'TAT TOAN HDTD 500 26 PHAM VAN QUANG', 'trả hết dư nợ: tất toán');
  const plain = await run(t, { contract: { installment_schedule: null, disbursed_date: '2025-11-04', due_date: '2026-11-04' } });
  assert.equal(plain.calls.length, 0, 'hợp đồng thường: chỉ gửi theo đợt báo lãi như trước');
});

test('gửi tay (create-account): hợp đồng phân kỳ đến kỳ trả nợ cũng ghi TRA GOC VA LAI và gốc phải trả là số tiền đến hạn của kỳ', { skip }, async (t) => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: new Date(NOW) });
  const sim = await createAccountSim({ env: { ZALO_APP_ID: 'app', ZALO_SECRET_KEY: 'sec' } });
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith('https://business.openapi.zalo.me/message/template')) {
      const body = JSON.parse(init.body);
      calls.push({ templateId: body.template_id, data: body.template_data });
      return { ok: true, json: async () => ({ error: 0, message: 'Success' }) };
    }
    throw new Error(`fetch chưa được giả lập: ${url}`);
  };
  t.after(() => { globalThis.fetch = realFetch; sim.teardown(); mock.timers.reset(); });
  Object.assign(sim.tables.orgs[0], ORG);
  sim.tables.zalo_oa_tokens = [{ id: 'default', access_token: 'AT', refresh_token: 'RT', updated_at: new Date().toISOString() }];
  sim.addCustomer({ id: 'c1', name: 'Phạm Văn Quảng', phone: '0910000001' });
  sim.tables.zalo_customers.push({ customer_id: 'c1' });
  sim.addContract({ ...INST });
  const res = await sim.call({ type: 'send-zalo-manual', contractId: 'k500' });
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].templateId, 'T_GAN');
  assert.equal(calls[0].data.GOC_PHAI_TRA, '40000000');
  assert.equal(calls[0].data.NOI_DUNG_CHUYEN_KHOAN, 'TRA GOC VA LAI HDTD 500 26 PHAM VAN QUANG');
});

test('zaloPayVerb: một kỳ gốc (partial) là trả gốc và lãi; không có partial thì như cũ; mã nguồn hai hàm dùng cùng hàm và cờ partial', () => {
  assert.equal(zaloPayVerb({ due: true, partial: true }), 'TRA GOC VA LAI');
  assert.equal(zaloPayVerb({ due: true, partial: false }), 'TAT TOAN');
  assert.equal(zaloPayVerb({ due: true }), 'TAT TOAN');
  assert.equal(zaloPayVerb({ due: false }), 'TRA LAI');
  assert.equal(zaloPayVerb({ due: true, note: { amount: 1 } }), 'TRA GOC VA LAI');
  for (const [file, inst, bal] of [['create-account', 'instForGoc', 'contract'], ['send-due-reminders', 'inst', 'ct']]) {
    const src = readFileSync(new URL(`../supabase/functions/${file}/index.ts`, import.meta.url), 'utf8');
    assert.ok(src.includes(`\${zaloPayVerb({ ...picked, partial: !!${inst} && goc < Number(${bal}.balance) })} HDTD`), file);
  }
  const auto = readFileSync(new URL('../supabase/functions/send-due-reminders/index.ts', import.meta.url), 'utf8');
  assert.match(auto, /if \(autoEntry && inst && inst\.next\.daysLeft === 0 && inst\.next\.dueAmount > 0\) \{\s*await autoZalo\(ct, 'zalo_ky_tra_no'\);\s*\}/);
});
