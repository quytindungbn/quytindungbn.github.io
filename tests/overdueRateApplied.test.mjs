// Lãi trong file đã là lãi quá hạn (150% mức bảng thời điểm đó) thì không nhân 150% lần hai; ô "Không tính quá hạn" chỉ đổi cách tính trên ứng dụng (docs mục 10.161, 10.162).
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { createSim, canStrip } from './helpers/reminderSim.mjs';
import { createAccountSim } from './helpers/accountSim.mjs';
import { rateConfigOf, rateIso, rateLateFileRate, rateFollows, interestSegments, rateInterest } from '../js/lib/rateAdjust.js';
import { zaloInterestParts } from '../js/lib/zaloTemplateData.js';
import { interestBreakdown, breakdownLines, hasOverdueLine, hasWaivedLine, breakdownTermText, isoAddDays } from '../js/lib/interestBreakdown.js';
import { buildNoticeHtml } from '../js/lib/printNotices.js';
import { formatVND, formatDate, toDateInputValue } from '../js/utils.js';
import { icon } from '../js/icons.js';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === '@supabase/supabase-js') return { url: 'data:text/javascript,export const createClient = () => ({})', shortCircuit: true };
  return next(specifier, context);
}`));
const TABLE = [['2021-01-01', 8.5], ['2022-01-01', 8.8], ['2023-01-01', 9.13], ['2025-06-01', 10.83], ['2026-05-01', 10.95]];
const cfgRaw = { enabled: true, defaultMonths: 6, applyFrom: '2026-12-01', table: TABLE.map(([from, rate]) => ({ from, secured: rate, unsecured: rate })) };
const cfg = rateConfigOf(cfgRaw);
// Hợp đồng 429/21: vay 429 triệu 21/06/2021, hạn 21/06/2024, trả lãi đến 08/11/2022, lãi file 13,69% = 150% × 9,13% (mức bảng ở mốc cuối trước hạn)
const BIG = { id: 'k429', customerId: 'c1', code: '429/21', balance: 429e6, principal: 429e6, interestRate: 13.69, disbursedDate: '2021-06-21', dueDate: '2024-06-21', interestPaidUntil: '2022-11-08', hasCollateral: false, collateralType: null, rateInitial: null, rateOverrides: [], rateAdjustMonths: null, rateAdjustOff: false, rateFixedMonths: null, installmentSchedule: null };
const STORED = { rateConfig: cfg, session: { id: 'a_super', role: 'admin', sbToken: 'tok' }, admins: [{ id: 'a_super', role: 'super' }, { id: 'a_staff', role: 'staff' }], customers: [{ id: 'c1', name: 'Lê Văn B' }], contracts: [{ ...BIG, id: 'k1', code: '1/21', noOverdueInterest: false }] };
globalThis.localStorage = { getItem: () => JSON.stringify(STORED), setItem() {} };
const S = await import('../js/state.js');
await S.init();

const skip = canStrip ? false : 'Cần Node 22.13 trở lên (module.stripTypeScriptTypes)';
const NOW = '2026-12-09T01:00:00Z';
const DEC9 = new Date(2026, 11, 9);
const hand = (balance, parts) => Math.round((balance * parts.reduce((sum, [days, rate]) => sum + days * rate, 0)) / 36500 / 1000) * 1000;
const IN_TERM = hand(429e6, [[225, 8.8], [366, 9.13]]);
const LATE = hand(429e6, [[901, 13.69]]);
const plainOf = (html) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const txt = (html) => html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('hợp đồng đã áp lãi suất quá hạn: tự nhận diện bằng Bảng lãi suất, các kỳ trong hạn theo bảng, 901 ngày quá hạn theo lãi trong file (không nhân thêm 150%)', () => {
  assert.equal(rateLateFileRate(BIG, cfg, rateIso(DEC9)), 13.69);
  assert.equal(rateFollows(BIG, cfg, rateIso(DEC9)), true);
  const segs = interestSegments(BIG, cfg, DEC9);
  assert.deepEqual(segs, [{ days: 225, rate: 8.8 }, { days: 1267, rate: 9.13 }]);
  const bd = interestBreakdown({ balance: BIG.balance, goc: BIG.balance, segments: segs, overdueDays: 901, lateRate: rateLateFileRate(BIG, cfg, rateIso(DEC9)) });
  assert.deepEqual([bd.inTermInterest, bd.overdueInterest, bd.interest], [IN_TERM, LATE, IN_TERM + LATE]);
  assert.deepEqual([IN_TERM, LATE, IN_TERM + LATE], [62547000, 144975000, 207522000]);
  assert.deepEqual(bd.inTerm, [{ days: 225, rate: 8.8 }, { days: 366, rate: 9.13 }]);
  assert.deepEqual(bd.lateHigh, [{ days: 901, rate: 13.69 }]);
  assert.equal(bd.lateApplied, true);
  const wrong = interestBreakdown({ balance: BIG.balance, goc: BIG.balance, segments: [{ days: 1492, rate: 13.69 }], overdueDays: 901 });
  assert.deepEqual([wrong.inTermInterest, wrong.overdueInterest, wrong.interest], [95094000, 217462000, 312556000], 'tái hiện số sai trên màn hình của chủ quỹ (13,69% × 150% = 20,535%)');
});

test('ứng dụng và hàm tính của tin Zalo ra cùng số: S.accruedInterest, contractInterestBreakdown và zaloInterestParts', () => {
  assert.equal(S.accruedInterest(BIG, DEC9), IN_TERM + LATE);
  const bd = S.contractInterestBreakdown(BIG, DEC9);
  assert.deepEqual([bd.inTermInterest, bd.overdueInterest, bd.lateApplied, bd.overdueDays], [IN_TERM, LATE, true, 901]);
  const parts = zaloInterestParts({ balance: BIG.balance, goc: BIG.balance, segments: S.contractInterestSegments(BIG, DEC9), overdueDays: 901, lateRate: 13.69 });
  assert.deepEqual([parts.inTermInterest, parts.overdueInterest, parts.interest], [IN_TERM, LATE, IN_TERM + LATE]);
  assert.deepEqual(parts.segments, [{ days: 225, rate: 8.8 }, { days: 366, rate: 9.13 }, { days: 901, rate: 13.69 }]);
  const lines = breakdownLines(bd);
  assert.deepEqual(lines.map((l) => [l.kind, l.amount]), [['inTerm', IN_TERM], ['overdue', LATE]]);
  assert.equal(breakdownTermText(lines[1].terms[0], { money: formatVND }), '429.000.000 ₫ × 901 ngày × 13.69% ÷ 365 ngày');
});

test('không nhận diện (giữ nguyên cách tính cũ): lãi file = lãi bảng, chưa quá hạn, lãi file không bằng 150% lãi bảng, tắt tự điều chỉnh, thiếu mức trong bảng', () => {
  const iso = rateIso(DEC9);
  assert.equal(rateLateFileRate({ ...BIG, interestRate: 9.13 }, cfg, iso), 0, 'lãi file là lãi trong hạn thường');
  assert.equal(rateLateFileRate(BIG, cfg, '2024-06-21'), 0, 'đúng ngày đến hạn chưa quá hạn');
  assert.equal(rateLateFileRate(BIG, cfg, '2024-06-22'), 13.69, 'ngày đầu tiên quá hạn');
  assert.equal(rateLateFileRate({ ...BIG, interestRate: 12 }, cfg, iso), 0, '12% không phải 150% của mức nào trong bảng');
  assert.equal(rateLateFileRate({ ...BIG, rateAdjustOff: true }, cfg, iso), 0, 'tắt tự điều chỉnh: tin đúng lãi trong file');
  assert.equal(rateLateFileRate({ ...BIG, hasCollateral: true, collateralType: '06' }, cfg, iso), 0, 'lãi cố định');
  assert.equal(rateLateFileRate(BIG, rateConfigOf({ ...cfgRaw, table: [] }), iso), 0, 'chưa có Bảng lãi suất');
  assert.equal(rateLateFileRate(BIG, rateConfigOf({ ...cfgRaw, table: cfgRaw.table.slice(3) }), iso), 0, 'bảng chưa có mức thời điểm đó thì không đoán');
  assert.equal(rateLateFileRate(BIG, rateConfigOf({ ...cfgRaw, enabled: false }), iso), 0, 'tắt Bảng lãi suất');
  assert.deepEqual(interestSegments({ ...BIG, interestRate: 12 }, cfg, DEC9), [{ days: 1492, rate: 12 }], 'lãi file không khớp bảng: tin file cả kỳ như trước');
});

test('dung sai làm tròn: 150% × 9,13 = 13,695 nên 13,69 và 13,70 đều nhận, 13,68 và 13,72 thì không', () => {
  const iso = rateIso(DEC9);
  for (const rate of [13.69, 13.7, 13.695]) assert.equal(rateLateFileRate({ ...BIG, interestRate: rate }, cfg, iso), rate, String(rate));
  for (const rate of [13.68, 13.72, 13.5]) assert.equal(rateLateFileRate({ ...BIG, interestRate: rate }, cfg, iso), 0, String(rate));
});

test('hợp đồng ngắn (không có mốc điều chỉnh trước hạn) cũng nhận diện bằng mức bảng lúc vay', () => {
  const short = { ...BIG, disbursedDate: '2023-12-21', dueDate: '2024-04-21', interestPaidUntil: '2023-12-21' };
  assert.equal(rateLateFileRate(short, cfg, '2026-12-09'), 13.69);
  assert.equal(interestSegments(short, cfg, DEC9)[0].rate, 9.13, 'các ngày trong hạn theo mức bảng lúc vay');
  assert.equal(rateLateFileRate({ ...short, interestRate: 9.13 }, cfg, '2026-12-09'), 0);
});

test('trả gốc theo kỳ: lãi quá hạn theo lãi file chỉ trên gốc quá hạn, phần gốc còn lại vẫn tính lãi thường; không có lateRate thì vẫn nhân 150%', () => {
  const segments = [{ days: 31, rate: 9.13 }, { days: 96, rate: 9.13 }];
  const parts = zaloInterestParts({ balance: 100e6, goc: 40e6, segments, overdueDays: 96, lateRate: 13.69 });
  assert.equal(parts.overdueInterest, hand(40e6, [[96, 13.69]]));
  assert.equal(parts.inTermInterest, rateInterest(100e6, [{ days: 31, rate: 9.13 }]) + rateInterest(60e6, [{ days: 96, rate: 9.13 }]));
  assert.equal(zaloInterestParts({ balance: 100e6, goc: 40e6, segments, overdueDays: 96 }).overdueInterest, hand(40e6, [[96, 9.13 * 1.5]]));
  const one = [{ days: 10, rate: 10 }];
  for (const lateRate of [0, NaN, undefined, -5]) assert.equal(zaloInterestParts({ balance: 1e6, goc: 1e6, segments: one, overdueDays: 4, lateRate }).segments[1].rate, 15, String(lateRate));
  assert.equal(zaloInterestParts({ balance: 1e6, goc: 1e6, segments: one, overdueDays: 0, lateRate: 13 }).segments.length, 1, 'chưa quá hạn: lateRate không có tác dụng');
});

// ───────── ô tích "Không tính quá hạn": chỉ ứng dụng, lõi dùng chung giữ nguyên ─────────
test('interestBreakdown với noOverdue: bỏ lãi quá hạn khỏi tổng, giữ số tiền bị miễn để gạch ngang; không có cờ hoặc chưa quá hạn thì không đổi', () => {
  const segs = S.contractInterestSegments(BIG, DEC9);
  const on = interestBreakdown({ balance: BIG.balance, goc: BIG.balance, segments: segs, overdueDays: 901, lateRate: 13.69, noOverdue: true });
  assert.deepEqual([on.interest, on.inTermInterest, on.overdueInterest, on.waivedInterest, on.waived], [IN_TERM, IN_TERM, 0, LATE, true]);
  assert.deepEqual([on.lateHigh, on.waivedHigh], [[], [{ days: 901, rate: 13.69 }]]);
  assert.equal(hasWaivedLine(on), true);
  assert.equal(hasOverdueLine(on), false, 'giấy báo in, cổng khách không in dòng lãi quá hạn khi đã miễn');
  assert.deepEqual(breakdownLines(on).map((l) => [l.kind, !!l.waived, l.amount]), [['inTerm', false, IN_TERM], ['overdue', true, LATE]]);
  const off = interestBreakdown({ balance: BIG.balance, goc: BIG.balance, segments: segs, overdueDays: 901, lateRate: 13.69 });
  assert.deepEqual([off.interest, off.waived, off.waivedInterest, off.waivedHigh.length], [IN_TERM + LATE, false, 0, 0]);
  const notLate = interestBreakdown({ balance: 1e6, goc: 1e6, segments: [{ days: 10, rate: 10 }], overdueDays: 0, noOverdue: true });
  assert.deepEqual([notLate.waived, notLate.interest, hasWaivedLine(notLate)], [false, rateInterest(1e6, [{ days: 10, rate: 10 }]), false]);
  assert.equal(interestBreakdown({ balance: BIG.balance, goc: BIG.balance, segments: segs, overdueDays: 901, noOverdue: 'true' }).waived, false, 'chỉ đúng giá trị true mới tính là đã tích');
});

test('S.accruedInterest: hợp đồng đã tích không tính lãi quá hạn (525/25: 1.528.000 thay vì 1.716.000); báo cáo dự thu (overdue: false) giữ nguyên', () => {
  const ct = { ...BIG, id: 'k', code: '525/25', balance: 22e6, principal: 22e6, interestRate: 10.95, disbursedDate: '2025-11-20', dueDate: '2026-11-20', interestPaidUntil: '2026-04-02' };
  assert.equal(S.accruedInterest(ct, DEC9), 1716000);
  assert.equal(S.accruedInterest({ ...ct, noOverdueInterest: true }, DEC9), 1528000);
  assert.equal(S.accruedInterest({ ...ct, noOverdueInterest: false }, DEC9), 1716000);
  assert.equal(S.accruedInterest({ ...ct, noOverdueInterest: true }, DEC9, { overdue: false }), S.accruedInterest(ct, DEC9, { overdue: false }), 'số kế toán không đổi theo ô tích');
  assert.equal(S.accruedInterest({ ...ct, noOverdueInterest: true }, new Date(2026, 9, 1)), S.accruedInterest(ct, new Date(2026, 9, 1)), 'chưa quá hạn: không đổi');
  assert.equal(S.accruedInterest({ ...BIG, noOverdueInterest: true }, DEC9), IN_TERM, 'kết hợp với nhận diện: chỉ còn lãi trong hạn theo bảng');
});

test('giấy báo in và cổng khách: lãi quá hạn đã áp ghi "lãi suất quá hạn" thay vì 150%; tích thì giấy báo chỉ còn lãi trong hạn', () => {
  const base = { contract: BIG, customer: { name: 'Lê Văn B', address: 'Xóm 1' }, org: { name: 'Quỹ A' }, rate: 9.13, asOf: DEC9, type: 'due' };
  const bd = S.contractInterestBreakdown(BIG, DEC9);
  const shown = txt(buildNoticeHtml({ ...base, interest: bd.interest, breakdown: bd }));
  assert.match(shown, /Lãi trong hạn 62\.547\.000 ₫/);
  assert.match(shown, /Lãi quá hạn \(901 ngày, lãi suất quá hạn\) 144\.975\.000 ₫/);
  assert.doesNotMatch(shown, /150% lãi suất trong hạn/);
  const ticked = { ...BIG, noOverdueInterest: true };
  const bdOn = S.contractInterestBreakdown(ticked, DEC9);
  const hidden = txt(buildNoticeHtml({ ...base, contract: ticked, interest: bdOn.interest, breakdown: bdOn }));
  assert.doesNotMatch(hidden, /Lãi quá hạn \(/);
  assert.match(hidden, /Lãi tạm tính đến ngày 09\/12\/2026 62\.547\.000 ₫/);
  const portal = readFileSync(new URL('../js/views/contractDetail.js', import.meta.url), 'utf8');
  assert.match(portal, /breakdown\.lateApplied \? 'đã áp lãi suất quá hạn' : '150% lãi suất'/);
  assert.match(portal, /hasOverdueLine\(breakdown\) \|\| hasWaivedLine\(breakdown\)/);
});

// ───────── màn hình hợp đồng: khung nhỏ gọn ngay sau số tiền ─────────
const customersSource = readFileSync(new URL('../js/views/admin/customers.js', import.meta.url), 'utf8');
const block = customersSource.slice(customersSource.indexOf('function contractFormulaMulti'), customersSource.indexOf('export function openContractView'));
const formulaFns = (canEdit) => new Function('S', 'formatVND', 'formatDate', 'toDateInputValue', 'hasOverdueLine', 'hasWaivedLine', 'isoAddDays', 'breakdownLines', 'breakdownTermText', 'icon', `${block}\nreturn { contractFormulaMulti, contractFormulaHtml, noOverdueHtml };`)(
  { ...S, canEditRates: () => canEdit }, formatVND, formatDate, toDateInputValue, hasOverdueLine, hasWaivedLine, isoAddDays, breakdownLines, breakdownTermText, icon,
);

test('màn hình hợp đồng: ô tích nằm ngay sau số tiền của dòng Lãi quá hạn; hợp đồng không có lãi quá hạn thì không có ô', () => {
  const fns = formulaFns(true);
  const over = fns.contractFormulaHtml(BIG, DEC9, S.accruedInterest(BIG, DEC9));
  assert.match(txt(over), /Lãi quá hạn \(901 ngày từ 22\/06\/2024, đã áp lãi suất quá hạn\) 429\.000\.000 ₫ × 901 ngày × 13\.69% ÷ 365 ngày = 144\.975\.000 ₫ Không tính quá hạn Tổng lãi = 207\.522\.000 ₫/);
  assert.match(over, /<strong>144\.975\.000 ₫<\/strong><label class="cv-nood"/, 'khung nằm liền sau số tiền');
  assert.equal((over.match(/id="ct-nood"/g) || []).length, 1);
  const calm = { ...BIG, dueDate: '2030-01-01', interestRate: 9.13 };
  const flat = { ...calm, interestPaidUntil: '2026-11-20' };
  for (const ct of [calm, flat, { ...BIG, balance: 0 }, { ...BIG, noOverdueInterest: true, dueDate: '2030-01-01', interestRate: 9.13 }]) {
    assert.ok(!fns.contractFormulaHtml(ct, DEC9, S.accruedInterest(ct, DEC9)).includes('cv-nood'), 'chưa quá hạn, đã tất toán: không có ô tích');
  }
  assert.equal(fns.contractFormulaMulti(flat, DEC9), false, 'một dòng, một giai đoạn: vẫn thu nhỏ chữ cho vừa như cũ');
  assert.equal(plainOf(fns.contractFormulaHtml(flat, DEC9, S.accruedInterest(flat, DEC9))), `429.000.000 ₫ × 19 ngày × 9.13% ÷ 365 ngày = ${formatVND(hand(429e6, [[19, 9.13]]))}`);
});

test('ô tích đã tích: số tiền lãi quá hạn gạch ngang, tổng lãi chỉ còn lãi trong hạn, khung xanh có dấu tích', () => {
  const ticked = { ...BIG, noOverdueInterest: true };
  const html = formulaFns(true).contractFormulaHtml(ticked, DEC9, S.accruedInterest(ticked, DEC9));
  const off = /<s class="fx-off">([\s\S]*?)<\/s><label class="cv-nood is-on"/.exec(html);
  assert.ok(off, 'số tiền bị miễn gạch ngang, khung xanh liền sau');
  assert.equal(txt(off[1]), '429.000.000 ₫ × 901 ngày × 13.69% ÷ 365 ngày = 144.975.000 ₫');
  assert.match(txt(html), /Tổng lãi = 62\.547\.000 ₫$/);
  assert.match(html, /<input type="checkbox" id="ct-nood" checked >/);
});

test('quyền: chỉ quản trị toàn quyền bấm được; nhân viên chỉ xem thấy ô khi đã tích (không bấm được), chưa tích thì không có ô', () => {
  assert.equal(formulaFns(false).noOverdueHtml(BIG), '');
  const ro = formulaFns(false).noOverdueHtml({ ...BIG, noOverdueInterest: true });
  assert.match(ro, /class="cv-nood is-on is-ro"/);
  assert.match(ro, /id="ct-nood" checked disabled/);
  const edit = formulaFns(true).noOverdueHtml(BIG);
  assert.match(edit, /class="cv-nood"/);
  assert.doesNotMatch(edit, /disabled|checked/);
  assert.match(edit, /Không tính quá hạn<\/label>$/);
  assert.match(edit, /tin Zalo OA vẫn tính như thường/);
});

test('nối dây ô tích: lưu qua S.saveContractNoOverdue, ủy quyền trên khung Cách tính lãi, tính lại bằng ct:recalc; kiểu nhỏ gọn cách số tiền một khoảng', () => {
  assert.match(customersSource, /formulaBox\.addEventListener\('change', async \(e\) => \{/);
  assert.match(customersSource, /await S\.saveContractNoOverdue\(contract\.id, want\);/);
  assert.match(customersSource, /sheet\.dispatchEvent\(new CustomEvent\('ct:recalc'\)\)/);
  assert.match(customersSource, /noodEl\.checked = !want;/, 'lỗi thì trả ô về như cũ');
  const css = readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.cv-nood \{[^}]*margin-left: 10px[^}]*min-height: 24px/);
  assert.match(css, /\.cv-nood\.is-on \{[^}]*border-color: #2f7d62/);
  assert.match(css, /\.cv-fx \.fx-off \{[^}]*text-decoration: line-through/);
  assert.match(readFileSync(new URL('../js/state.js', import.meta.url), 'utf8'), /noOverdueInterest: row\.no_overdue_interest === true/);
});

test('S.saveContractNoOverdue: gọi hàm máy chủ đúng nội dung và cập nhật hợp đồng; lỗi máy chủ, máy chủ cũ, không thấy hợp đồng thì không đổi gì', async () => {
  const realFetch = globalThis.fetch;
  const sent = [];
  let reply = { ok: true, contract: { id: 'k1', noOverdueInterest: true } };
  globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return { json: async () => reply }; };
  try {
    const ct = S.getContract('k1');
    assert.equal(ct.noOverdueInterest, false);
    await S.saveContractNoOverdue('k1', true);
    assert.deepEqual(sent[0], { type: 'save-contract-no-overdue', contractId: 'k1', noOverdue: true });
    assert.equal(ct.noOverdueInterest, true);
    reply = { ok: true, contract: { id: 'k1', noOverdueInterest: false } };
    await S.saveContractNoOverdue('k1', false);
    assert.deepEqual([sent[1].noOverdue, ct.noOverdueInterest], [false, false]);
    reply = { ok: false, reason: 'Chỉ quản trị viên toàn quyền mới đổi được "Không tính quá hạn".' };
    await assert.rejects(() => S.saveContractNoOverdue('k1', true), /Chỉ quản trị viên toàn quyền/);
    assert.equal(ct.noOverdueInterest, false, 'bị từ chối thì giữ nguyên');
    reply = { ok: true };
    await assert.rejects(() => S.saveContractNoOverdue('k1', true), /deploy lại Edge Function create-account/);
    assert.equal(ct.noOverdueInterest, false, 'máy chủ cũ không trả về cờ thì không đổi');
    const before = sent.length;
    await assert.rejects(() => S.saveContractNoOverdue('khong-co', true), /Không tìm thấy hợp đồng/);
    assert.equal(sent.length, before, 'không gọi máy chủ khi không có hợp đồng');
  } finally { globalThis.fetch = realFetch; }
});

// ───────── chạy THẬT 2 Edge Function: tin Zalo dùng nhận diện, bỏ qua ô tích ─────────
const ORG = { zalo_template_interest_id: 'T_LAI', zalo_template_near_due_id: 'T_GAN', zalo_template_overdue_id: 'T_QUA', zalo_template_due_id: null, zalo_near_due_days: 15, rate_apply_from: '2026-12-01', rate_auto_adjust: true, rate_default_months: 6 };
const DB_TABLE = TABLE.map(([from, rate]) => ({ effective_from: from, rate_secured: rate, rate_unsecured: rate }));
const BIG_ROW = { id: 'k429', code: '429/21', customer_id: 'c1', principal: 429e6, balance: 429e6, interest_rate: 13.69, disbursed_date: '2021-06-21', due_date: '2024-06-21', interest_paid_until: '2022-11-08' };

async function autoRun(t, { contract = {}, org = {} } = {}) {
  const sim = await createSim({ now: NOW });
  t.after(() => sim.teardown());
  Object.assign(sim.tables.orgs[0], ORG, org);
  sim.tables.interest_rate_table = DB_TABLE;
  sim.addCustomer({ id: 'c1', name: 'Lê Văn B', phone: '0910000001' });
  sim.addContract({ ...BIG_ROW, ...contract });
  sim.addAuto({ contract_id: 'k429', customer_id: 'c1', kind: 'lai_hang_thang_custom_day', interval_months: 1, custom_day: 9 });
  const res = await sim.invoke();
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { sim, calls: sim.zalo.calls };
}

test('gửi tự động: hợp đồng quá hạn đã áp lãi suất quá hạn → mẫu Quá hạn ghi 62.547.000 + 144.975.000, lãi suất 8.8% → 9.13% → 13.69%, kỳ tính lãi đủ các giai đoạn', { skip }, async (t) => {
  const { calls } = await autoRun(t);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].templateId, 'T_QUA');
  assert.deepEqual([calls[0].data.LAI_TRONG_HAN, calls[0].data.LAI_QUA_HAN, calls[0].data.LAI_PHAI_TRA, calls[0].data.SO_TIEN_CHUYEN_KHOAN], [String(IN_TERM), String(LATE), String(IN_TERM + LATE), String(429e6 + IN_TERM + LATE)]);
  assert.equal(calls[0].data.LAI_SUAT, '8.8% → 9.13% → 13.69%/năm');
  assert.equal(calls[0].data.KY_TINH_LAI, '08/11/2022 – 09/12/2026 (1492 ngày): 225 ngày × 8.8% + 366 ngày × 9.13% + 901 ngày × 13.69%');
  assert.equal(S.accruedInterest(BIG, DEC9), IN_TERM + LATE, 'ứng dụng và tin Zalo cùng số');
});

test('gửi tự động: tin Zalo bỏ qua ô tích "Không tính quá hạn" (vẫn tính lãi quá hạn như thường)', { skip }, async (t) => {
  const plainRun = await autoRun(t);
  const flagged = await autoRun(t, { contract: { no_overdue_interest: true } });
  assert.deepEqual(flagged.calls[0].data, plainRun.calls[0].data);
  assert.equal(flagged.calls[0].data.LAI_QUA_HAN, String(LATE));
});

test('gửi tự động: chưa dán ID mẫu Quá hạn mới (mẫu cũ) vẫn dùng lãi file cho các ngày quá hạn và lãi bảng cho các ngày trong hạn', { skip }, async (t) => {
  const { calls } = await autoRun(t, { org: { zalo_template_overdue_id: null, zalo_template_due_id: 'T_HAN' } });
  assert.equal(calls[0].templateId, 'T_HAN');
  assert.equal(calls[0].data.LAI_PHAI_TRA, String(IN_TERM + LATE));
});

test('gửi tự động: hợp đồng quá hạn thường (lãi file là lãi trong hạn) giữ nguyên 150% như trước (525/25: 1.528.000 + 188.000)', { skip }, async (t) => {
  const { calls } = await autoRun(t, { contract: { interest_rate: 10.95, balance: 22e6, principal: 22e6, interest_paid_until: '2026-04-02', disbursed_date: '2025-11-20', due_date: '2026-11-20' } });
  assert.deepEqual([calls[0].data.LAI_TRONG_HAN, calls[0].data.LAI_QUA_HAN, calls[0].data.LAI_PHAI_TRA], ['1528000', '188000', '1716000']);
  assert.equal(calls[0].data.LAI_SUAT, '10.83% → 10.95% → 16.425%/năm');
  assert.equal(calls[0].data.KY_TINH_LAI, '02/04/2026 – 09/12/2026 (251 ngày): 48 ngày × 10.83% + 184 ngày × 10.95% + 19 ngày × 16.425%');
});

async function manualRun(t, { contract = {} } = {}) {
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
  sim.tables.interest_rate_table = DB_TABLE;
  sim.tables.zalo_oa_tokens = [{ id: 'default', access_token: 'AT', refresh_token: 'RT', updated_at: new Date().toISOString() }];
  sim.addCustomer({ id: 'c1', name: 'Lê Văn B', phone: '0910000001' });
  sim.tables.zalo_customers.push({ customer_id: 'c1' });
  sim.addContract({ ...BIG_ROW, ...contract });
  const res = await sim.call({ type: 'send-zalo-manual', contractId: 'k429' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { calls };
}

test('gửi tay: cùng số với gửi tự động (nhận diện lãi quá hạn đã áp), tin Zalo bỏ qua ô tích', { skip }, async (t) => {
  const plainRun = await manualRun(t);
  assert.equal(plainRun.calls.length, 1);
  assert.deepEqual([plainRun.calls[0].data.LAI_TRONG_HAN, plainRun.calls[0].data.LAI_QUA_HAN, plainRun.calls[0].data.LAI_PHAI_TRA], [String(IN_TERM), String(LATE), String(IN_TERM + LATE)]);
  assert.equal(plainRun.calls[0].data.LAI_SUAT, '8.8% → 9.13% → 13.69%/năm');
  const flagged = await manualRun(t, { contract: { no_overdue_interest: true } });
  assert.deepEqual(flagged.calls[0].data, plainRun.calls[0].data);
});

// ───────── máy chủ lưu ô tích ─────────
const fileRow = (over = {}) => ({
  cccd: '051174000101', name: 'Lê Văn B', address: 'Xóm 1, Thôn 1', phone: '0912345678', code: '455/26', disbursedDate: '2026-05-22', dueDate: '2028-05-22',
  interestPaidUntil: '2026-10-22', principal: 100e6, balance: 100e6, interestRate: 6.6, ...over,
});

test('save-contract-no-overdue: chỉ toàn quyền; kiểm tra dữ liệu; chưa chạy SQL thì báo rõ; ghi nhật ký; tích rồi bỏ tích', { skip }, async (t) => {
  const sim = await createAccountSim();
  t.after(() => sim.teardown());
  sim.addCustomer({ id: 'c1', cccd: '051174000101', name: 'Lê Văn B' });
  const ct = sim.addContract({ id: 'k1', customer_id: 'c1', code: '429/21', no_overdue_interest: false });
  const save = (payload, who) => sim.call({ type: 'save-contract-no-overdue', contractId: 'k1', noOverdue: true, ...payload }, who);
  const lastLog = () => sim.tables.activity_log[sim.tables.activity_log.length - 1].description;
  assert.equal((await save({}, 'a_staff')).status, 403);
  assert.equal((await save({ contractId: '' })).status, 400);
  assert.equal((await save({ noOverdue: 'true' })).status, 400);
  assert.equal((await save({ noOverdue: 1 })).status, 400);
  assert.equal((await save({ noOverdue: undefined })).status, 400);
  assert.equal((await save({ contractId: 'khong-co' })).status, 404);
  assert.equal(ct.no_overdue_interest, false, 'các lần bị từ chối không ghi gì');
  const on = await save({});
  assert.deepEqual(on.body, { ok: true, contract: { id: 'k1', noOverdueInterest: true } });
  assert.equal(ct.no_overdue_interest, true);
  assert.match(lastLog(), /Hợp đồng \*\*429\/21\*\* của khách hàng "\*\*Lê Văn B\*\*": tích \*\*Không tính quá hạn\*\*.*tin Zalo OA vẫn tính như thường/);
  const off = await save({ noOverdue: false });
  assert.deepEqual(off.body, { ok: true, contract: { id: 'k1', noOverdueInterest: false } });
  assert.equal(ct.no_overdue_interest, false);
  assert.match(lastLog(), /bỏ tích Không tính quá hạn/);
  delete ct.no_overdue_interest;
  const old = await save({});
  assert.equal(old.status, 500);
  assert.match(old.body.reason, /Chưa chạy SQL "Không tính quá hạn" trên Supabase/);
});

test('nhập file không đụng tới ô tích: hợp đồng đã tích vẫn giữ cờ sau khi nhập lại file', { skip }, async (t) => {
  const sim = await createAccountSim();
  t.after(() => sim.teardown());
  sim.tables.interest_rate_table = [{ effective_from: '2026-01-01', rate_secured: 6.6, rate_unsecured: 6.6 }];
  sim.addCustomer({ id: 'c1', cccd: '051174000101', name: 'Lê Văn B', phone: '0912345678' });
  const ct = sim.addContract({ id: 'k1', customer_id: 'c1', code: '455/26', disbursed_date: '2026-05-22', due_date: '2028-05-22', interest_rate: 6.6, interest_paid_until: '2026-10-22', balance: 100e6, no_overdue_interest: true });
  const done = await sim.call({ type: 'import', rows: [fileRow({ interestPaidUntil: '2026-11-28', balance: 90e6 })], fullSync: false, fileName: 'file.xlsx' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual([ct.interest_paid_until, ct.balance], ['2026-11-28', 90e6], 'nhập file đã cập nhật hợp đồng');
  assert.equal(ct.no_overdue_interest, true, 'cờ vẫn còn');
});
