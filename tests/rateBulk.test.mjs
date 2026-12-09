// Điều chỉnh hàng loạt trong Bảng lãi suất: lọc hợp đồng theo lãi suất trong file / tài sản bảo đảm rồi đặt "Cố định lãi suất N tháng đầu" và
// "Mỗi N tháng kể từ ngày vay" cho tất cả (docs mục 10.168). Chạy THẬT create-account (save-rate-bulk) và state.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { createAccountSim, canStrip } from './helpers/accountSim.mjs';
import { rateConfigOf, rateBulkMatch } from '../js/lib/rateAdjust.js';
import { rateBulkListHtml } from '../js/lib/rateTable.js';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === '@supabase/supabase-js') return { url: 'data:text/javascript,export const createClient = () => ({})', shortCircuit: true };
  return next(specifier, context);
}`));

const skip = canStrip ? false : 'Cần Node 22.13 trở lên (module.stripTypeScriptTypes)';
const base = { balance: 100e6, interestRate: 6.69, hasCollateral: false, collateralType: null, rateAdjustOff: false };
const SECURED = { hasCollateral: true, collateralType: '01' };

test('rateBulkMatch: lọc theo lãi trong file (sai số 0,0001), loại tài sản; bỏ hợp đồng đã tất toán, sổ tiết kiệm, đã tắt điều chỉnh', () => {
  const f = (over, filter, includeOff) => rateBulkMatch({ ...base, ...over }, filter, includeOff);
  assert.equal(f({}, { rate: 6.69, cls: 'all' }), true);
  assert.equal(f({ interestRate: 6.690000001 }, { rate: 6.69, cls: 'all' }), true, 'lãi trong file dạng số lẻ dài vẫn khớp');
  assert.equal(f({ interestRate: 6.7 }, { rate: 6.69, cls: 'all' }), false);
  assert.equal(f({ interestRate: 10.95 }, { rate: null, cls: 'all' }), true, 'bỏ trống lãi suất = mọi mức');
  assert.equal(f({ interestRate: 10.95 }, { rate: '', cls: 'all' }), true);
  assert.equal(f({ interestRate: 10.95 }, undefined), true, 'không lọc gì = mọi hợp đồng còn nợ');
  assert.equal(f({}, { rate: '6.69', cls: 'all' }), true, 'lãi suất dạng chữ vẫn đọc được');
  // tài sản bảo đảm: loại 01, 02 = Có TSBĐ; loại khác (và không có tài sản) = Không TSBĐ
  assert.equal(f(SECURED, { cls: 'secured' }), true);
  assert.equal(f({ hasCollateral: true, collateralType: '02' }, { cls: 'secured' }), true);
  assert.equal(f({}, { cls: 'secured' }), false);
  assert.equal(f({}, { cls: 'unsecured' }), true);
  assert.equal(f(SECURED, { cls: 'unsecured' }), false);
  assert.equal(f({ hasCollateral: true, collateralType: '04' }, { cls: 'unsecured' }), true, 'loại 04 tính như không TSBĐ (đúng như lõi tính lãi)');
  assert.equal(f({ hasCollateral: true, collateralType: '06' }, { cls: 'all' }), false, 'sổ tiết kiệm không điều chỉnh lãi suất');
  assert.equal(f({ balance: 0 }, { cls: 'all' }), false, 'đã tất toán');
  assert.equal(f({ rateAdjustOff: true }, { cls: 'all' }), false, 'đã tắt điều chỉnh thì bỏ qua');
  assert.equal(f({ rateAdjustOff: true }, { cls: 'all' }, true), true, 'tính riêng số hợp đồng bị bỏ qua để báo');
  assert.equal(rateBulkMatch(null, {}), false);
});

// ───────── ứng dụng (state.js) ─────────
const TABLE = [{ from: '2025-01-01', secured: 10.34, unsecured: 10.34 }, { from: '2026-05-01', secured: 10.95, unsecured: 10.95 }];
const ct = (id, over = {}) => ({ id, customerId: 'c1', code: `${id}/26`, principal: 100e6, balance: 100e6, interestRate: 6.69, disbursedDate: '2026-02-11', dueDate: '2028-02-11', interestPaidUntil: '2026-02-11', hasCollateral: false, collateralType: null, rateInitial: null, rateOverrides: [], rateAdjustMonths: null, rateAdjustOff: false, rateFixedMonths: null, ...over });
const STORED = {
  rateConfig: rateConfigOf({ enabled: true, defaultMonths: 6, table: TABLE }),
  session: { id: 'a_super', role: 'admin', sbToken: 'tok' },
  admins: [{ id: 'a_super', role: 'super' }, { id: 'a_staff', role: 'staff' }],
  customers: [{ id: 'c1', name: 'Lê Văn B' }],
  contracts: [
    ct('k1'), ct('k2', { balance: 50e6 }), ct('k3', SECURED), ct('k4', { interestRate: 10.95 }),
    ct('k5', { rateAdjustOff: true }), ct('k6', { balance: 0 }), ct('k7', { hasCollateral: true, collateralType: '06' }),
  ],
};
globalThis.localStorage = { getItem: () => JSON.stringify(STORED), setItem() {} };
const S = await import('../js/state.js');
await S.init();

test('S.rateBulkPreview: đếm hợp đồng khớp bộ lọc và số hợp đồng khớp nhưng đã tắt điều chỉnh', () => {
  assert.deepEqual(S.rateBulkPreview({ rate: 6.69, cls: 'all' }), { count: 3, skipped: 1 }, 'k1, k2, k3; k5 đã tắt; k6 tất toán, k7 tiết kiệm, k4 lãi khác');
  assert.deepEqual(S.rateBulkPreview({ rate: 6.69, cls: 'secured' }), { count: 1, skipped: 0 });
  assert.deepEqual(S.rateBulkPreview({ rate: 6.69, cls: 'unsecured' }), { count: 2, skipped: 1 });
  assert.deepEqual(S.rateBulkPreview({ rate: null, cls: 'all' }), { count: 4, skipped: 1 }, 'mọi mức lãi: thêm k4');
  assert.deepEqual(S.rateBulkPreview({ rate: 7, cls: 'all' }), { count: 0, skipped: 0 });
});

test('S.saveRateBulk: gửi bộ lọc + số hợp đồng dự kiến; chỉ gửi mục đã chọn; cập nhật đúng các hợp đồng máy chủ trả về', async () => {
  const realFetch = globalThis.fetch;
  const sent = [];
  let answer = null;
  globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return { json: async () => answer }; };
  try {
    answer = { ok: true, count: 3, ids: ['k1', 'k2', 'k3'], months: 12, fixedMonths: 6, fixedSaved: true };
    const res = await S.saveRateBulk({ rate: '6.69', cls: 'all', months: 12, fixedMonths: 6 });
    assert.deepEqual(res, { count: 3 });
    assert.deepEqual(sent[0], { type: 'save-rate-bulk', filter: { rate: 6.69, cls: 'all' }, expectedCount: 3, months: 12, fixedMonths: 6 });
    for (const id of ['k1', 'k2', 'k3']) assert.deepEqual([S.getContract(id).rateAdjustMonths, S.getContract(id).rateFixedMonths], [12, 6], id);
    for (const id of ['k4', 'k5', 'k6', 'k7']) assert.deepEqual([S.getContract(id).rateAdjustMonths, S.getContract(id).rateFixedMonths], [null, null], `${id} không bị đổi`);

    answer = { ok: true, count: 1, ids: ['k3'], fixedMonths: null, fixedSaved: true };
    await S.saveRateBulk({ rate: 6.69, cls: 'secured', fixedMonths: null });
    assert.deepEqual(sent[1], { type: 'save-rate-bulk', filter: { rate: 6.69, cls: 'secured' }, expectedCount: 1, fixedMonths: null }, 'không có months: không gửi months');
    assert.deepEqual([S.getContract('k3').rateAdjustMonths, S.getContract('k3').rateFixedMonths], [12, null], 'bỏ cố định, giữ kỳ điều chỉnh');

    answer = { ok: true, count: 4, ids: ['k1', 'k2', 'k3', 'k4'], months: 3 };
    await S.saveRateBulk({ cls: 'all', months: 3 });
    assert.deepEqual(sent[2].filter, { rate: null, cls: 'all' }, 'bỏ trống lãi suất = mọi mức');
    assert.equal(sent[2].expectedCount, 4);
    assert.deepEqual(S.getContract('k4').rateAdjustMonths, 3);
    assert.equal(S.getContract('k1').rateFixedMonths, 6, 'không chọn cố định: giữ nguyên');

    answer = { ok: false, count: 2, reason: 'Máy chủ thấy 2 hợp đồng khớp (trên màn hình là 4) — dữ liệu vừa thay đổi. Tải lại trang rồi làm lại.' };
    await assert.rejects(() => S.saveRateBulk({ cls: 'all', months: 6 }), /Máy chủ thấy 2 hợp đồng khớp/);
    assert.equal(S.getContract('k1').rateAdjustMonths, 3, 'bị từ chối: không đổi gì trên màn hình');

    answer = { ok: false, reason: 'Thiếu hoặc sai "type".' };
    await assert.rejects(() => S.saveRateBulk({ cls: 'all', months: 6 }), /triển khai lại Edge Function create-account/, 'máy chủ cũ chưa biết hành động này: báo cần deploy, không hiện lỗi khó hiểu');
    answer = { ok: true };
    await assert.rejects(() => S.saveRateBulk({ cls: 'all', months: 6 }), /triển khai lại Edge Function create-account/);
    assert.equal(S.getContract('k1').rateAdjustMonths, 3, 'máy chủ cũ không trả danh sách: không đổi gì');
  } finally { globalThis.fetch = realFetch; }
});

// ───────── chạy THẬT create-account: save-rate-bulk ─────────
async function newSim(t) {
  const sim = await createAccountSim();
  t.after(() => sim.teardown());
  sim.addCustomer({ id: 'c1', cccd: '051174000101', name: 'Khách 1' });
  return sim;
}
function seed(sim) {
  const add = (id, over = {}) => sim.addContract({ id, customer_id: 'c1', code: `${id}/26`, interest_rate: 6.69, ...over });
  return {
    k1: add('k1'), k2: add('k2', { balance: 50e6 }), k3: add('k3', { has_collateral: true, collateral_type: '01' }),
    k4: add('k4', { interest_rate: 10.95 }), k5: add('k5', { rate_adjust_off: true }), k6: add('k6', { balance: 0 }),
    k7: add('k7', { has_collateral: true, collateral_type: '06' }),
  };
}
const save = (sim, payload, who) => sim.call({ type: 'save-rate-bulk', filter: { rate: 6.69, cls: 'all' }, expectedCount: 3, ...payload }, who);
const state = (c) => [c.rate_adjust_months, c.rate_fixed_months];

test('save-rate-bulk: chỉ toàn quyền; kiểm tra dữ liệu; số hợp đồng dự kiến phải khớp máy chủ; các lần bị từ chối không ghi gì', { skip }, async (t) => {
  const sim = await newSim(t);
  const cts = seed(sim);
  const untouched = () => Object.values(cts).every((c) => c.rate_adjust_months === null && c.rate_fixed_months === null);
  assert.equal((await save(sim, { months: 12 }, 'a_staff')).status, 403);
  for (const bad of [{ months: 0 }, { months: 121 }, { months: 3.5 }, { months: 'x' }]) assert.equal((await save(sim, bad)).status, 400, JSON.stringify(bad));
  for (const bad of [{ fixedMonths: 0 }, { fixedMonths: 121 }, { fixedMonths: 1.5 }]) assert.equal((await save(sim, bad)).status, 400, JSON.stringify(bad));
  assert.equal((await save(sim, {})).status, 400, 'chưa chọn mục nào để đổi');
  assert.equal((await save(sim, { months: 12, filter: { rate: 0, cls: 'all' } })).status, 400);
  assert.equal((await save(sim, { months: 12, filter: { rate: 100, cls: 'all' } })).status, 400);
  assert.equal((await save(sim, { months: 12, expectedCount: undefined })).status, 400, 'thiếu số dự kiến');
  assert.equal((await save(sim, { months: 12, expectedCount: -1 })).status, 400);
  const stale = await save(sim, { months: 12, expectedCount: 5 });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.count, 3, 'báo số máy chủ đếm được');
  assert.match(stale.body.reason, /Máy chủ thấy 3 hợp đồng khớp \(trên màn hình là 5\)/);
  assert.ok(untouched(), 'mọi lần bị từ chối: không đổi hợp đồng nào');
  assert.equal(sim.tables.activity_log.length, 0);
});

test('save-rate-bulk: đặt cố định + kỳ điều chỉnh cho hợp đồng lãi 6,69% còn nợ; bỏ qua tất toán / tiết kiệm / đã tắt / lãi khác; ghi nhật ký', { skip }, async (t) => {
  const sim = await newSim(t);
  const cts = seed(sim);
  const res = await save(sim, { months: 12, fixedMonths: 6 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body, { ok: true, count: 3, ids: ['k1', 'k2', 'k3'], months: 12, fixedMonths: 6, fixedSaved: true });
  for (const id of ['k1', 'k2', 'k3']) assert.deepEqual(state(cts[id]), [12, 6], id);
  for (const id of ['k4', 'k5', 'k6', 'k7']) assert.deepEqual(state(cts[id]), [null, null], `${id} không bị đổi`);
  assert.equal(cts.k5.rate_adjust_off, true, 'không đụng tới cờ tắt điều chỉnh');
  const log = sim.tables.activity_log.at(-1);
  assert.equal(log.action, 'save-rate-bulk');
  assert.match(log.description, /Điều chỉnh lãi suất hàng loạt cho \*\*3 hợp đồng\*\* \(lãi suất trong file \*\*6\.69%\*\*, mọi loại tài sản\): cố định lãi suất \*\*6 tháng\*\* đầu; điều chỉnh mỗi \*\*12 tháng\*\*/);

  // chỉ kỳ điều chỉnh: giữ nguyên cố định đã có
  const only = await save(sim, { months: 3 });
  assert.equal(only.status, 200);
  assert.deepEqual(state(cts.k1), [3, 6], 'không gửi fixedMonths: giữ nguyên');
  assert.equal('fixedMonths' in only.body, false);
  // bỏ cố định (null) nhưng giữ kỳ
  const clear = await save(sim, { fixedMonths: null });
  assert.equal(clear.status, 200);
  assert.deepEqual(state(cts.k1), [3, null]);
  assert.match(sim.tables.activity_log.at(-1).description, /bỏ cố định lãi suất/);
});

test('save-rate-bulk: lọc theo tài sản bảo đảm và theo mọi mức lãi', { skip }, async (t) => {
  const sim = await newSim(t);
  const cts = seed(sim);
  const secured = await save(sim, { filter: { rate: 6.69, cls: 'secured' }, expectedCount: 1, months: 24 });
  assert.deepEqual(secured.body.ids, ['k3']);
  assert.deepEqual([cts.k1, cts.k2, cts.k3].map((c) => c.rate_adjust_months), [null, null, 24]);
  assert.match(sim.tables.activity_log.at(-1).description, /có tài sản bảo đảm/);
  const unsecured = await save(sim, { filter: { rate: 6.69, cls: 'unsecured' }, expectedCount: 2, fixedMonths: 12 });
  assert.deepEqual(unsecured.body.ids, ['k1', 'k2']);
  assert.deepEqual([cts.k1, cts.k2, cts.k3].map((c) => c.rate_fixed_months), [12, 12, null]);
  assert.match(sim.tables.activity_log.at(-1).description, /không có tài sản bảo đảm/);
  const all = await save(sim, { filter: { cls: 'all' }, expectedCount: 4, months: 6 });
  assert.deepEqual(all.body.ids, ['k1', 'k2', 'k3', 'k4'], 'bỏ trống lãi suất: mọi mức, k4 lãi 10,95% cũng vào');
  assert.match(sim.tables.activity_log.at(-1).description, /mọi mức lãi suất, mọi loại tài sản/);
  const none = await save(sim, { filter: { rate: 7.77, cls: 'all' }, expectedCount: 0, months: 6 });
  assert.equal(none.status, 200);
  assert.deepEqual(none.body.ids, [], 'không khớp hợp đồng nào: không đổi gì');
});

test('save-rate-bulk: hơn 1.000 hợp đồng — đọc hết từng trang và lưu từng nhóm', { skip }, async (t) => {
  const sim = await newSim(t);
  for (let i = 0; i < 1250; i++) sim.addContract({ id: `m${String(i).padStart(5, '0')}`, customer_id: 'c1', code: `${i}/26`, interest_rate: i % 5 === 0 ? 10.95 : 6.69 });
  const wantIds = sim.tables.contracts.filter((c) => c.interest_rate === 6.69).map((c) => c.id);
  assert.equal(wantIds.length, 1000);
  const res = await save(sim, { expectedCount: 1000, months: 12, fixedMonths: 6 });
  assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 200));
  assert.equal(res.body.count, 1000);
  assert.equal(sim.tables.contracts.filter((c) => c.rate_adjust_months === 12 && c.rate_fixed_months === 6).length, 1000);
  assert.equal(sim.tables.contracts.filter((c) => c.rate_adjust_months === null).length, 250, 'lãi khác: không đổi');
  assert.ok(sim.queryLog.filter((q) => q === 'update contracts').length >= 5, 'lưu theo từng nhóm 200 hợp đồng');
});

test('save-rate-bulk: lỗi khi lưu dở thì báo đã đổi bao nhiêu và cho làm lại; chưa chạy SQL thì báo rõ', { skip }, async (t) => {
  const sim = await newSim(t);
  const cts = seed(sim);
  let calls = 0;
  sim.failure = (table, op) => (table === 'contracts' && op === 'update' && ++calls === 1 ? 'connection reset' : null);
  const bad = await save(sim, { months: 12 });
  assert.equal(bad.status, 500);
  assert.match(bad.body.reason, /mới đổi 0 \/ 3 hợp đồng.*làm lại/);
  sim.failure = null;
  const again = await save(sim, { months: 12 });
  assert.equal(again.status, 200, 'làm lại đúng lựa chọn: đổi nốt, không gây lệch');
  assert.deepEqual([cts.k1, cts.k2, cts.k3].map((c) => c.rate_adjust_months), [12, 12, 12]);

  // chưa chạy SQL "cố định lãi suất": đổi kỳ điều chỉnh vẫn được, đặt cố định thì báo cần chạy SQL, bỏ cố định (null) không có gì để bỏ
  const old = await newSim(t);
  const oldCts = seed(old);
  old.failure = (table, op, query) => (table === 'contracts' && /rate_fixed_months/.test(String(query.columns || '')) ? 'column contracts.rate_fixed_months does not exist' : null);
  const needSql = await save(old, { fixedMonths: 6 });
  assert.equal(needSql.status, 500);
  assert.match(needSql.body.reason, /Chưa chạy SQL kỳ cố định lãi suất/);
  assert.deepEqual(state(oldCts.k1), [null, null]);
  const monthsOnly = await save(old, { months: 12 });
  assert.equal(monthsOnly.status, 200);
  assert.deepEqual([oldCts.k1.rate_adjust_months, oldCts.k2.rate_adjust_months], [12, 12]);
  const noCol = await save(old, { fixedMonths: null });
  assert.equal(noCol.status, 200);
  assert.equal(noCol.body.fixedSaved, false, 'báo là chưa lưu được cột cố định (không có gì để bỏ)');
});

// ───────── giao diện ─────────
const rateTableSource = readFileSync(new URL('../js/views/admin/rateTable.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');

test('giao diện Bảng lãi suất có mục "Điều chỉnh hàng loạt" với đúng hai mục chủ quỹ yêu cầu, lọc theo lãi suất / tài sản bảo đảm, hỏi lại trước khi áp', () => {
  assert.match(rateTableSource, /Điều chỉnh hàng loạt/);
  assert.match(rateTableSource, /Cố định lãi suất trong bao nhiêu tháng đầu/);
  assert.match(rateTableSource, /Mỗi bao nhiêu tháng kể từ ngày vay/);
  assert.match(rateTableSource, /Lãi suất trong file/);
  assert.match(rateTableSource, /\['secured', 'Có TSBĐ'\], \['unsecured', 'Không TSBĐ'\]/);
  assert.match(rateTableSource, /Giữ nguyên/, 'mặc định không đổi mục nào');
  assert.match(rateTableSource, /Không cố định/);
  assert.match(rateTableSource, /openModal\(\{\s*title: 'Điều chỉnh hàng loạt'/, 'hỏi lại trước khi áp');
  assert.match(rateTableSource, /data-cf-toggle/, 'trong hộp xác nhận bấm để xem lại danh sách hợp đồng');
  assert.match(rateTableSource, /Xem danh sách \$\{info\.count\} hợp đồng/);
  assert.match(rateTableSource, /class="rt-cf-n" data-cf-toggle/, 'bấm vào số hợp đồng cũng mở danh sách');
  assert.match(rateTableSource, /data-bk-view>Xem danh sách ›/, 'dòng "Sẽ áp cho N hợp đồng" có nút xem danh sách');
  assert.match(rateTableSource, /S\.rateBulkList\(f\.filter\)/);
  assert.match(rateTableSource, /runBulkApply\(f, months, fixedMonths\)/);
  assert.match(rateTableSource, /S\.saveRateBulk\(\{ rate: f\.rate, cls: bulk\.cls, from: f\.from, to: f\.to, months, fixedMonths \}\)/);
  assert.match(rateTableSource, /S\.rateBulkPreview\(f\.filter\)/, 'xem trước số hợp đồng ngay khi chọn');
  assert.match(rateTableSource, /bỏ qua \$\{skipped\} hợp đồng đã tắt điều chỉnh/);
  assert.match(rateTableSource, /id="rt-bulk"/);
  for (const sel of ['.rt-bulk {', '.rt-bulk-h {', '.rt-bulk-b {', '.rt-bulk-flt {']) assert.ok(css.includes(sel), sel);
});

test('S.rateBulkList: danh sách hợp đồng khớp bộ lọc (sắp theo số HĐ) kèm tên khách, TSBĐ, kỳ đang dùng; hợp đồng đã tắt điều chỉnh liệt kê riêng', () => {
  Object.assign(S.getContract('k1'), { rateAdjustMonths: 3, rateFixedMonths: 12 });
  Object.assign(S.getContract('k2'), { rateAdjustMonths: null, rateFixedMonths: null });
  const { used, skipped } = S.rateBulkList({ rate: 6.69, cls: 'all' });
  assert.deepEqual(used.map((x) => x.id), ['k1', 'k2', 'k3']);
  assert.deepEqual(used.map((x) => x.code), ['k1/26', 'k2/26', 'k3/26']);
  assert.deepEqual(skipped.map((x) => x.id), ['k5'], 'đã tắt điều chỉnh');
  const k3 = used.find((x) => x.id === 'k3');
  assert.deepEqual([k3.customerName, k3.secured, k3.rate, k3.balance], ['Lê Văn B', true, 6.69, 100e6]);
  const k1 = used.find((x) => x.id === 'k1');
  assert.deepEqual([k1.months, k1.fixed, k1.secured], [3, 12, false], 'kỳ riêng đã đặt: cố định 12 tháng, sau đó mỗi 3');
  const k2 = used.find((x) => x.id === 'k2');
  assert.deepEqual([k2.months, k2.fixed], [6, 0], 'chưa đặt kỳ riêng: dùng mặc định của bảng, không cố định');
  assert.deepEqual(S.rateBulkList({ rate: 6.69, cls: 'secured' }).used.map((x) => x.id), ['k3']);
  assert.deepEqual(S.rateBulkList({ rate: 7, cls: 'all' }), { used: [], skipped: [] });
});

test('rateBulkListHtml: bảng số HĐ / khách / dư nợ / lãi / TSBĐ / kỳ hiện tại; tên khách được thoát ký tự; phần bỏ qua; giới hạn dòng; không khớp thì báo', () => {
  const it = (over = {}) => ({ code: '74/26', customerName: 'Lê <b>Văn</b> & Co', disbursedDate: '2026-02-11', balance: 100e6, rate: 6.69, secured: false, months: 6, fixed: 0, ...over });
  const html = rateBulkListHtml({ used: [it(), it({ code: '75/26', secured: true, fixed: 12, months: 3 })], skipped: [it({ code: '9/26' })] });
  assert.match(html, /<th>Số HĐ<\/th><th>Khách hàng<\/th><th>Ngày vay<\/th><th class="r">Dư nợ<\/th><th class="r">Lãi file<\/th><th>TSBĐ<\/th><th>Kỳ hiện tại<\/th>/);
  assert.match(html, /<td><b>74\/26<\/b><\/td><td>Lê &lt;b&gt;Văn&lt;\/b&gt; &amp; Co<\/td><td>11\/02\/2026<\/td><td class="r">100\.000\.000 ₫<\/td><td class="r">6\.69%<\/td><td>Không<\/td><td>Mỗi 6 tháng<\/td>/);
  assert.match(html, /<td>Có<\/td><td>Cố định 12 tháng, sau đó mỗi 3<\/td>/);
  assert.doesNotMatch(html, /<b>Văn<\/b>/, 'không để lọt HTML trong tên khách');
  assert.match(html, /Bỏ qua 1 hợp đồng đã tắt điều chỉnh:/);
  assert.match(rateBulkListHtml({ used: [], skipped: [] }), /Chưa có hợp đồng nào khớp bộ lọc này\./);
  const many = rateBulkListHtml({ used: Array.from({ length: 5 }, (_, i) => it({ code: `${i}/26` })), skipped: [] }, 3);
  assert.equal((many.match(/<tr><td>/g) || []).length, 3);
  assert.match(many, /… và 2 hợp đồng khác/);
});

// ───────── lọc theo ngày vay (từ ngày – đến ngày) ─────────
test('rateBulkMatch: ngày vay từ ngày – đến ngày (gồm cả hai đầu); chỉ từ hoặc chỉ đến; trống = không giới hạn; thiếu ngày vay thì loại khi có lọc ngày', () => {
  const at = (day, filter) => rateBulkMatch({ ...base, disbursedDate: day }, { cls: 'all', ...filter });
  assert.equal(at('2026-02-11', { from: '2026-02-11', to: '2026-02-11' }), true, 'cùng một ngày: gồm cả hai đầu');
  assert.equal(at('2026-02-10', { from: '2026-02-11' }), false);
  assert.equal(at('2026-02-11', { from: '2026-02-11' }), true);
  assert.equal(at('2026-12-31', { from: '2026-02-11' }), true, 'chỉ từ ngày');
  assert.equal(at('2026-02-12', { to: '2026-02-11' }), false);
  assert.equal(at('2025-01-01', { to: '2026-02-11' }), true, 'chỉ đến ngày');
  assert.equal(at('2026-03-01', { from: '2026-02-01', to: '2026-02-28' }), false);
  assert.equal(at('2026-02-15', { from: '2026-02-01', to: '2026-02-28' }), true);
  assert.equal(at('2026-02-15', { from: '', to: '' }), true, 'để trống: không giới hạn');
  assert.equal(at('2026-02-15', {}), true);
  assert.equal(at('2026-02-15T00:00:00Z', { from: '2026-02-15', to: '2026-02-15' }), true, 'ngày vay có kèm giờ vẫn so theo ngày');
  assert.equal(rateBulkMatch({ ...base, disbursedDate: null }, { from: '2026-01-01' }), false, 'không có ngày vay thì không khớp khi có lọc ngày');
  assert.equal(rateBulkMatch({ ...base, disbursedDate: null }, { cls: 'all' }), true, 'không lọc ngày thì không ảnh hưởng');
  assert.equal(rateBulkMatch({ ...base, disbursedDate: '2026-02-15' }, { rate: 6.69, cls: 'unsecured', from: '2026-02-01', to: '2026-02-28' }), true, 'kết hợp với lãi suất và TSBĐ');
  assert.equal(rateBulkMatch({ ...base, interestRate: 10.95, disbursedDate: '2026-02-15' }, { rate: 6.69, from: '2026-02-01', to: '2026-02-28' }), false);
});

test('S.rateBulkPreview / rateBulkList / saveRateBulk: lọc theo ngày vay; danh sách có ngày vay; yêu cầu gửi từ ngày – đến ngày chỉ khi có', async () => {
  const keep = ['k1', 'k2', 'k3', 'k4', 'k5'].map((id) => [id, S.getContract(id).disbursedDate]);
  Object.assign(S.getContract('k1'), { disbursedDate: '2026-01-05', rateAdjustMonths: null, rateFixedMonths: null });
  Object.assign(S.getContract('k2'), { disbursedDate: '2026-02-11' });
  Object.assign(S.getContract('k3'), { disbursedDate: '2026-03-20' });
  const realFetch = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return { json: async () => ({ ok: true, count: 1, ids: ['k2'], months: 6 }) }; };
  try {
    // k5 vay 11/02/2026 nhưng đã tắt điều chỉnh: được đếm vào số hợp đồng bị bỏ qua
    assert.deepEqual(S.rateBulkPreview({ rate: 6.69, cls: 'all', from: '2026-02-01', to: '2026-02-28' }), { count: 1, skipped: 1 });
  } finally { /* khôi phục ở khối cuối */ }
  try {
    const { used, skipped } = S.rateBulkList({ rate: 6.69, cls: 'all', from: '2026-02-01', to: '2026-02-28' });
    assert.deepEqual(used.map((x) => [x.id, x.disbursedDate]), [['k2', '2026-02-11']]);
    assert.deepEqual(skipped.map((x) => x.id), ['k5']);
    assert.deepEqual(S.rateBulkList({ rate: 6.69, cls: 'all', to: '2026-02-28' }).used.map((x) => x.id), ['k1', 'k2'], 'chỉ đến ngày');
    assert.deepEqual(S.rateBulkList({ rate: 6.69, cls: 'all', from: '2026-03-01' }).used.map((x) => x.id), ['k3'], 'chỉ từ ngày');
    await S.saveRateBulk({ rate: 6.69, cls: 'all', from: '2026-02-01', to: '2026-02-28', months: 6 });
    assert.deepEqual(sent[0], { type: 'save-rate-bulk', filter: { rate: 6.69, cls: 'all', from: '2026-02-01', to: '2026-02-28' }, expectedCount: 1, months: 6 });
    await S.saveRateBulk({ rate: 6.69, cls: 'all', from: '', to: '', months: 6 }).catch(() => {});
    assert.deepEqual(sent[1].filter, { rate: 6.69, cls: 'all' }, 'không chọn ngày: không gửi từ ngày – đến ngày');
  } finally {
    globalThis.fetch = realFetch;
    for (const [id, day] of keep) S.getContract(id).disbursedDate = day;
  }
});

test('save-rate-bulk: lọc theo ngày vay (từ – đến, gồm hai đầu); kiểm tra ngày; nhật ký ghi khoảng ngày', { skip }, async (t) => {
  const sim = await newSim(t);
  const add = (id, day, over = {}) => sim.addContract({ id, customer_id: 'c1', code: `${id}/26`, interest_rate: 6.69, disbursed_date: day, ...over });
  const cts = { a: add('a', '2026-01-31'), b: add('b', '2026-02-01'), c: add('c', '2026-02-11'), d: add('d', '2026-02-28'), e: add('e', '2026-03-01'), f: add('f', null) };
  const go = (filter, extra = {}) => sim.call({ type: 'save-rate-bulk', filter: { rate: 6.69, cls: 'all', ...filter }, expectedCount: 3, months: 9, ...extra });
  const bad1 = await go({ from: '2026-02-30' });
  assert.equal(bad1.status, 400); assert.match(bad1.body.reason, /"từ ngày" không hợp lệ/);
  const bad2 = await go({ to: 'abc' });
  assert.equal(bad2.status, 400); assert.match(bad2.body.reason, /"đến ngày" không hợp lệ/);
  const bad3 = await go({ from: '2026-03-01', to: '2026-02-01' });
  assert.equal(bad3.status, 400); assert.match(bad3.body.reason, /phải trước hoặc bằng/);
  assert.ok(Object.values(cts).every((c) => c.rate_adjust_months === null), 'các lần bị từ chối không ghi gì');
  const stale = await go({ from: '2026-02-01', to: '2026-02-28' }, { expectedCount: 2 });
  assert.equal(stale.status, 409, 'khớp b, c, d = 3 hợp đồng, dự kiến 2 thì từ chối');
  const ok = await go({ from: '2026-02-01', to: '2026-02-28' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(ok.body.ids, ['b', 'c', 'd'], 'gồm cả hai đầu 01/02 và 28/02; a (31/01), e (01/03) và f (không có ngày vay) không bị đổi');
  assert.deepEqual(Object.entries(cts).map(([k, c]) => [k, c.rate_adjust_months]), [['a', null], ['b', 9], ['c', 9], ['d', 9], ['e', null], ['f', null]]);
  assert.match(sim.tables.activity_log.at(-1).description, /\(lãi suất trong file \*\*6\.69%\*\*, mọi loại tài sản, ngày vay từ \*\*01\/02\/2026\*\* đến \*\*28\/02\/2026\*\*\)/);
  const onlyFrom = await go({ from: '2026-02-28' }, { expectedCount: 2 });
  assert.deepEqual(onlyFrom.body.ids, ['d', 'e'], 'chỉ từ ngày');
  assert.match(sim.tables.activity_log.at(-1).description, /ngày vay từ \*\*28\/02\/2026\*\*\)/);
  const onlyTo = await go({ to: '2026-02-01' }, { expectedCount: 2 });
  assert.deepEqual(onlyTo.body.ids, ['a', 'b'], 'chỉ đến ngày (f không có ngày vay bị loại)');
  assert.match(sim.tables.activity_log.at(-1).description, /ngày vay đến \*\*01\/02\/2026\*\*\)/);
  const none = await go({}, { expectedCount: 6 });
  assert.deepEqual(none.body.ids, ['a', 'b', 'c', 'd', 'e', 'f'], 'không lọc ngày: như cũ (kể cả hợp đồng chưa có ngày vay)');
});

test('giao diện: ô "Ngày vay từ ngày – đến ngày" (nhập dạng ngày/tháng/năm hoặc chọn lịch), kiểm tra ngày, xem trước / danh sách / xác nhận đều theo khoảng ngày', () => {
  assert.match(rateTableSource, /<small>Ngày vay<\/small><div class="rt-bulk-range">/);
  assert.match(rateTableSource, /data-bk-d="\$\{which\}"/);
  assert.match(rateTableSource, /data-bk-cal="\$\{which\}"/);
  assert.match(rateTableSource, /data-bk-native="\$\{which\}"/);
  assert.match(rateTableSource, /maskViDate\(e\.target\.value\)/, 'tự thêm dấu / khi gõ');
  assert.match(rateTableSource, /Ngày vay "từ ngày" phải trước hoặc bằng "đến ngày"\./);
  assert.match(rateTableSource, /Ngày vay "từ ngày" chưa đúng \(dạng ngày\/tháng\/năm\)\./);
  assert.match(rateTableSource, /ngày vay \$\{f\.from \? `từ <b>\$\{isoToVi\(f\.from\)\}<\/b>`/, 'hộp xác nhận và danh sách ghi khoảng ngày');
  for (const sel of ['.rt-bulk-range {', '.rt-bulk .rt-in.date { position: relative; width: 152px; }']) assert.ok(css.includes(sel), sel);
});
