// Bảng "Lãi suất" trong chi tiết hợp đồng khi mốc điều chỉnh đã qua mà khách chưa trả lãi tới mốc (docs mục 10.155, 10.156).
// Chạy THẬT hàm dựng bảng (panelHtml) của js/views/admin/contractRate.js, chỉ giả lập phần trạng thái web.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as RA from '../js/lib/rateAdjust.js';
import * as RT from '../js/lib/rateTable.js';
import { vnNow } from '../js/lib/vnTime.js';

const source = readFileSync(new URL('../js/views/admin/contractRate.js', import.meta.url), 'utf8');
const body = source.replace(/^import .*$/gm, '').replace(/^export /gm, '');
const build = new Function('S', 'icon', 'toast', 'escapeHtml', 'RA', 'RT', 'vnNow', `
  const { rateIso, rateNext, rateLast, rateAfter, rateSame, rateActive, rateFrameStart, rateTableAt, rateClassOf, rateUnpaidBefore } = RA;
  const { isoToVi, nextDayIso, parseMonthsText, ratePeriods } = RT;
  ${body}
  return { panelHtml, rateRowHtml, termSegmentsHtml, viewHtml };
`);

const day = (iso) => Date.parse(`${iso}T05:00:00Z`);
const config = (rows) => RA.rateConfigOf({ enabled: true, defaultMonths: 6, table: rows.map(([from, rate]) => ({ from, secured: rate, unsecured: rate })) });
function panel(rows, contract, draft = {}) {
  const cfg = config(rows);
  const S = { getRateConfig: () => cfg, contractRate: (c) => c.interestRate, contractRateChip: () => ({ kind: 'off' }), canEditRates: () => true };
  const { panelHtml } = build(S, (name) => `[${name}]`, () => {}, (text) => String(text), RA, RT, vnNow);
  return panelHtml(contract, { months: 6, off: false, other: false, fixed: 0, fixedOther: false, error: '', ...draft });
}
const text = (html) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
// HĐTD 525/25: vay 20/11/2025 (hạn 20/11/2026), lãi hiện tại 10,95%, trả lãi đến 02/04/2026; mốc 6 tháng 20/05/2026 đổi từ 10,83% lên 10,95%
const c525 = { id: 'k525', balance: 22e6, disbursedDate: '2025-11-20', dueDate: '2026-11-20', interestRate: 10.95, interestPaidUntil: '2026-04-02', hasCollateral: false, collateralType: null, rateInitial: null, rateOverrides: [], rateAdjustMonths: null, rateAdjustOff: false, rateFixedMonths: null };

test('Bảng lãi suất đủ lãi cũ và lãi mới: hệ thống tự tính, bảng hợp đồng hiện "Đã điều chỉnh" 10,83% → 10,95%, không bắt nhập tay', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-09') });
  t.after(() => mock.timers.reset());
  const html = panel([['2025-06-01', 10.83], ['2026-05-01', 10.95]], c525);
  const plain = text(html);
  assert.match(plain, /Đã điều chỉnh lãi suất/);
  assert.match(plain, /Lần vừa rồi\s*20\/05\/2026\s*10\.83% → 10\.95%\/năm/);
  assert.match(plain, /Các kỳ lãi suất\s*mỗi 6 tháng\s*20\/11\/2025 – 20\/05\/2026: 10\.83%\s*21\/05\/2026 – 20\/11\/2026: 10\.95%/, 'danh sách từng kỳ lãi (ngày – ngày: lãi suất)');
  assert.doesNotMatch(plain, /Lãi đến hết/, 'danh sách kỳ lãi thay dòng ghi chú cũ');
  assert.doesNotMatch(plain, /đủ \d+ tháng|đang chạy|chưa đến/, 'không ghi chú thêm sau mỗi dòng kỳ lãi');
  assert.doesNotMatch(plain, /hệ thống chưa biết lãi/);
  assert.doesNotMatch(plain, /lãi không đổi/);
});

test('Bảng lãi suất chưa có dòng cho thời điểm trước mốc: ghi chú nói rõ bảng thiếu mức (không còn nhập tay từng hợp đồng)', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-09') });
  t.after(() => mock.timers.reset());
  const html = panel([['2026-05-01', 10.95]], c525);
  const plain = text(html);
  assert.match(plain, /Mốc 20\/05\/2026 đã qua, khách mới trả lãi đến 02\/04\/2026: Bảng lãi suất chưa có mức từ 20\/11\/2025 trở về trước nên đang tính cả kỳ chưa trả theo lãi trong file 10\.95%\. Thêm mức đó vào Bảng lãi suất thì hệ thống tự tính\./);
  assert.doesNotMatch(plain, /hệ thống chưa biết lãi|Nhập mức cũ|lãi không đổi/);
  assert.doesNotMatch(html, /Lãi các ngày trước mốc|data-rp-p|data-rp-prev/, 'không còn dòng nhập lãi các ngày trước mốc');
  const fixed = text(panel([['2026-05-01', 10.95]], c525, { fixed: 6 }));
  assert.doesNotMatch(fixed, /Bảng lãi suất chưa có mức|Nhập mức cũ/, 'kỳ cố định lãi ưu đãi: mức đầu không nằm trong bảng, không khuyên thêm dòng');
});

test('lãi trong file khác Bảng lãi suất tại mốc: mốc đã qua đổi theo bảng (hiện "Đã điều chỉnh"), không còn ghi chú "tính theo lãi trong file"; lãi cũ đã lưu từ lần nhập file không báo bảng thiếu', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-09') });
  t.after(() => mock.timers.reset());
  const differs = text(panel([['2025-06-01', 10.83], ['2026-05-01', 11.2]], c525));
  assert.match(differs, /Lần vừa rồi\s*20\/05\/2026\s*10\.95% → 11\.2%\/năm/, 'bảng ghi 11,2% tại mốc 20/05 nên đổi theo bảng');
  assert.doesNotMatch(differs, /đang tính theo lãi trong file|hệ thống chưa biết lãi|Nhập mức cũ/);
  const stored = text(panel([['2026-05-01', 10.95]], { ...c525, rateInitial: 10.83, rateOverrides: [{ from: '2026-05-20', rate: 10.95 }] }));
  assert.doesNotMatch(stored, /hệ thống chưa biết lãi|Bảng lãi suất chưa có mức|Nhập mức cũ/);
});

// HĐ của chủ quỹ vay 09/06/2026 (hạn 09/06/2027), 15 triệu, lãi 10,95%, trả lãi đến 10/06/2026; mốc 6 tháng 09/12/2026 đã qua.
// Bảng đã có lãi trước ngày vay thì hệ thống TỰ DÒ bảng, không được nói "chưa biết lãi các ngày trước mốc" và không có dòng nhập tay.
const c609 = { id: 'k609', balance: 15e6, disbursedDate: '2026-06-09', dueDate: '2027-06-09', interestRate: 10.95, interestPaidUntil: '2026-06-10', hasCollateral: false, collateralType: null, rateInitial: null, rateOverrides: [], rateAdjustMonths: null, rateAdjustOff: false, rateFixedMonths: null };
test('HĐ vay 09/06/2026 (mốc 09/12/2026 đã qua), bảng đã có dòng lãi trước ngày vay: hệ thống tự dò bảng, không hỏi nhập mức cũ, không báo "chưa biết lãi"', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-09') });
  t.after(() => mock.timers.reset());
  const rows = [['2024-07-16', 10.83], ['2026-02-24', 10.95], ['2026-06-10', 10.95]];
  const html = panel(rows, c609);
  const plain = text(html);
  assert.doesNotMatch(plain, /hệ thống chưa biết lãi|Nhập mức cũ|Bảng lãi suất chưa có mức/);
  assert.doesNotMatch(html, /Lãi các ngày trước mốc|data-rp-p|data-rp-prev/);
  assert.match(plain, /09\/06\/2026 – 09\/12\/2026: 10\.95%\s*10\/12\/2026 – 09\/06\/2027: 10\.95%/, 'liệt kê từng kỳ: mốc 09/12 đã tới nên kỳ sau đã biết mức (10,95%)');
  assert.doesNotMatch(plain, /Mốc 09\/12\/2026 đã qua nhưng Bảng lãi suất không đổi lãi|Hợp đồng không còn mốc điều chỉnh nào/, 'không còn ghi chú dài, thay bằng danh sách kỳ lãi');
  assert.deepEqual(RA.rateSegments(c609, config(rows), '2026-12-09'), [{ days: 183, rate: 10.95 }], 'cả kỳ chưa trả theo mức của bảng tại ngày vay (10,95%)');
  // bảng có mức KHÁC tại ngày vay: hệ thống tự áp mức đó cho các ngày trước mốc
  const older = [['2024-07-16', 10.83], ['2026-06-10', 10.95]];
  assert.deepEqual(RA.rateSegments(c609, config(older), '2026-12-09'), [{ days: 183, rate: 10.83 }], 'ngày vay 09/06 thuộc dòng 16/07/2024 (10,83%) nên các ngày trước mốc tính 10,83%');
  assert.doesNotMatch(text(panel(older, c609)), /Bảng lãi suất chưa có mức|hệ thống chưa biết lãi/);
});

test('bảng chỉnh lãi hợp đồng không còn nhập tay lãi các ngày trước mốc (mã nguồn không còn nút, ô nhập, lưu prevRate)', () => {
  assert.ok(!/Nhập mức cũ|data-rp-p|data-rp-prev|prevRate|prevOn|ratePlanPrev|parseRateText|Lãi các ngày trước mốc/.test(source), 'giao diện không còn dòng nhập mức cũ');
});

// HĐ 500 triệu vay 21/06/2022 (hạn 21/06/2024), lãi file 13,69% = 150% × 9,13% (đã là lãi quá hạn): bảng "Lãi suất" hiện 13,69% nhưng
// bảng chỉnh lãi so sánh theo MỨC TRONG HẠN, không được báo "sẽ đổi từ 13,69% sang …" khi người dùng chưa đổi gì.
const c500 = { id: 'k500', balance: 429e6, disbursedDate: '2022-06-21', dueDate: '2024-06-21', interestRate: 13.69, interestPaidUntil: '2022-11-08', hasCollateral: false, collateralType: null, rateInitial: null, rateOverrides: [], rateAdjustOff: false, rateAdjustMonths: null, rateFixedMonths: null };
test('hợp đồng đã áp lãi quá hạn trong file (13,69%): bảng chỉnh lãi không báo "sẽ đổi từ 13,69%" khi chưa đổi gì', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-09') });
  t.after(() => mock.timers.reset());
  const cfg = config([['2022-01-01', 9.13], ['2023-06-01', 10.34]]);
  assert.equal(RA.rateFollows(c500, cfg, '2026-12-09'), true, 'file 13,69 = 150% × 9,13 (mức bảng lúc vay) nên nhận diện đã áp lãi quá hạn');
  const html = panel([['2022-01-01', 9.13], ['2023-06-01', 10.34]], c500);
  const plain = text(html);
  assert.doesNotMatch(plain, /sẽ đổi ngay lãi suất hợp đồng này/, 'chưa đổi gì thì không có cảnh báo "Bấm Lưu sẽ đổi ngay…"');
  assert.doesNotMatch(plain, /từ 13\.69% sang/);
});

// ───────── Danh sách kỳ lãi suất (docs mục 10.169) ─────────
const c602 = { id: 'k602', balance: 40e6, disbursedDate: '2026-06-02', dueDate: '2027-06-02', interestRate: 10.95, interestPaidUntil: '2026-06-02', hasCollateral: false, collateralType: null, rateInitial: null, rateOverrides: [], rateAdjustMonths: null, rateAdjustOff: false, rateFixedMonths: null };
const periodLines = (html) => [...html.matchAll(/<li( class="cur")?><span>([^<]*)<\/span> <b( class="q")?>([^<]*)<\/b><\/li>/g)].map((m) => ({ cur: !!m[1], text: `${m[2]} ${m[4]}`, unknown: !!m[3] }));

test('danh sách kỳ lãi: mỗi dòng "ngày – ngày: lãi", kỳ đang chạy in đậm (không thêm chữ), kỳ chưa đến và chưa biết mức ghi "?"', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-09') });
  t.after(() => mock.timers.reset());
  const rows = [['2024-07-16', 10.83], ['2026-05-01', 10.95]];
  const six = periodLines(panel(rows, c602));
  assert.deepEqual(six, [
    { cur: false, text: '02/06/2026 – 02/12/2026: 10.95%', unknown: false },
    { cur: true, text: '03/12/2026 – 02/06/2027: 10.95%', unknown: false },
  ], 'ví dụ của chủ quỹ: vay 02/06/2026, 6 tháng — kỳ 2 đã bắt đầu nên đã biết mức và in đậm');
  const three = periodLines(panel(rows, c602, { months: 3 }));
  assert.deepEqual(three.map((l) => [l.text, l.cur, l.unknown]), [
    ['02/06/2026 – 02/09/2026: 10.95%', false, false],
    ['03/09/2026 – 02/12/2026: 10.95%', false, false],
    ['03/12/2026 – 02/03/2027: 10.95%', true, false],
    ['03/03/2027 – 02/06/2027: ?', false, true],
  ], '3 tháng: 4 kỳ, kỳ chưa đến mốc và bảng chưa có mức thì để ?');
  const html = panel(rows, c602);
  assert.doesNotMatch(text(html), /đủ \d+ tháng|đang chạy|chưa đến/);
  // bảng đã có sẵn dòng mới trước mốc 02/03/2027 nhưng chưa tới ngày điều chỉnh → vẫn ghi ? (docs 10.189)
  const announced = periodLines(panel([...rows, ['2026-12-17', 11.5]], c602, { months: 3 }));
  assert.equal(announced[3].text, '03/03/2027 – 02/06/2027: ?');
  assert.equal(announced[3].unknown, true);
  // cố định N tháng đầu rồi mới mỗi M tháng
  const fixed = periodLines(panel(rows, c602, { months: 3, fixed: 6 }));
  assert.deepEqual(fixed.map((l) => l.text), ['02/06/2026 – 02/12/2026: 10.95%', '03/12/2026 – 02/03/2027: 10.95%', '03/03/2027 – 02/06/2027: ?']);
  assert.match(text(panel(rows, c602, { months: 3, fixed: 6 })), /cố định 6 tháng, sau đó mỗi 3 tháng/);
  // tắt điều chỉnh: không có danh sách
  assert.deepEqual(periodLines(panel(rows, c602, { off: true })), []);
});

test('danh sách kỳ lãi: HĐ vay 11/02/2026 lãi file 6,69%: kỳ 1 theo lãi file, từ mốc 11/08 theo Bảng lãi suất (khớp "Cách tính lãi" 181 ngày × 6,69% + 120 ngày × 10,95%)', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-09') });
  t.after(() => mock.timers.reset());
  const ct = { ...c602, id: 'k211', balance: 100e6, disbursedDate: '2026-02-11', dueDate: '2027-02-11', interestRate: 6.69, interestPaidUntil: '2026-02-12' };
  const lines = periodLines(panel([['2024-07-16', 10.83], ['2026-02-24', 10.95]], ct));
  assert.deepEqual(lines.map((l) => [l.text, l.cur]), [['11/02/2026 – 11/08/2026: 6.69%', false], ['12/08/2026 – 11/02/2027: 10.95%', true]]);
});

test('RT.ratePeriods: các kỳ không chồng nhau, phủ kín từ ngày vay đến ngày đến hạn; không tự điều chỉnh thì không có kỳ nào; đã quá hạn thì không kỳ nào đang chạy', (t) => {
  const cfg = config([['2024-07-16', 10.83], ['2026-05-01', 10.95]]);
  const ps = RT.ratePeriods({ ...c602, rateAdjustMonths: 4 }, cfg, '2026-12-09');
  assert.deepEqual(ps.map((p) => [p.from, p.to]), [['2026-06-02', '2026-10-02'], ['2026-10-03', '2027-02-02'], ['2027-02-03', '2027-06-02']]);
  assert.deepEqual(ps.map((p) => p.mark), ['', '2026-10-02', '2027-02-02']);
  assert.deepEqual(ps.map((p) => p.current), [false, true, false]);
  assert.deepEqual(ps.map((p) => p.known), [true, true, false]);
  assert.deepEqual(RT.ratePeriods({ ...c602, rateAdjustOff: true }, cfg, '2026-12-09'), []);
  assert.deepEqual(RT.ratePeriods(c602, config([]), '2026-12-09'), [], 'bảng lãi suất trống');
  assert.deepEqual(RT.ratePeriods({ ...c602, hasCollateral: true, collateralType: '06' }, cfg, '2026-12-09'), [], 'sổ tiết kiệm không điều chỉnh');
  const over = RT.ratePeriods(c602, cfg, '2027-08-01');
  assert.equal(over.some((p) => p.current), false, 'quá hạn: không còn kỳ đang chạy');
  assert.ok(over.every((p) => p.known));
});

// ───────── Dòng "Lãi suất" hiện lãi trong file; thanh thời hạn máy tính (docs mục 10.169) ─────────
function views(rows, today = '2026-12-09', perm = {}) {
  const cfg = config(rows);
  const S = {
    getRateConfig: () => cfg, contractRate: (c) => RA.currentRate(c, cfg, new Date(`${today}T05:00:00Z`)), contractLateRate: () => 0,
    contractRateChip: () => ({ kind: 'done', last: { date: '2026-08-11' } }), canEditRates: () => perm.edit !== false, canViewRatePeriods: () => perm.view !== false,
  };
  return build(S, (name) => `[${name}]`, () => {}, (text) => String(text), RA, RT, vnNow);
}
const c211 = { ...c602, id: 'k211', balance: 100e6, disbursedDate: '2026-02-11', dueDate: '2027-02-11', interestRate: 6.69, interestPaidUntil: '2026-02-12' };

test('dòng "Lãi suất" luôn hiện lãi như file đã tải lên (6,69%), dù hệ thống đã tính từ mốc 11/08 theo Bảng lãi suất (10,95%)', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-09') });
  t.after(() => mock.timers.reset());
  const rows = [['2024-07-16', 10.83], ['2026-02-24', 10.95]];
  const v = views(rows);
  assert.equal(RA.currentRate(c211, config(rows), new Date(day('2026-12-09'))), 10.95, 'lãi đang tính từ mốc là mức bảng');
  const row = text(v.rateRowHtml(c211));
  assert.match(row, /Lãi suất.*6\.69%\/năm/);
  assert.doesNotMatch(row, /10\.95/);
});

test('thanh thời hạn máy tính: lãi trên từng đoạn, ngày ngay điểm đổi lãi; chưa biết mức thì ?; đủ chỗ thì mỗi đoạn một nhãn; chỉ một mức lãi thì ghi trên cả thanh', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-09') });
  t.after(() => mock.timers.reset());
  const rows = [['2024-07-16', 10.83], ['2026-05-01', 10.95]];
  const labels = (html) => [...html.matchAll(/<span class="sg([^"]*)" style="left:([\d.]+)%;width:([\d.]+)%">([^<]*)<\/span>/g)].map((m) => ({ cls: m[1].trim(), left: Number(m[2]), width: Number(m[3]), text: m[4] }));
  const dates = (html) => [...html.matchAll(/<span class="dt" style="left:([\d.]+)%">([^<]*)<\/span>/g)].map((m) => m[2]);
  const marks = (html) => [...html.matchAll(/<s class="mk" style="left:([\d.]+)%"/g)].map((m) => Number(m[1]));
  // 1 năm, 6 tháng: 2 đoạn, 1 mốc 02/12/2026
  const six = views(rows).termSegmentsHtml(c602);
  assert.deepEqual(labels(six).map((l) => [l.text, l.cls]), [['10.95%', ''], ['10.95%', 'now']], 'đoạn đang chạy tô trắng');
  assert.deepEqual(dates(six), ['02/12/2026']);
  assert.equal(marks(six).length, 1);
  assert.ok(Math.abs(marks(six)[0] - 50.14) < 0.05, 'mốc nằm giữa thanh');
  // 1 năm, 3 tháng: 4 đoạn, đoạn cuối chưa biết mức = ?
  const three = views(rows).termSegmentsHtml({ ...c602, rateAdjustMonths: 3 });
  assert.deepEqual(labels(three).map((l) => l.text), ['10.95%', '10.95%', '10.95%', '?'], 'mỗi đoạn một nhãn, kể cả khi cùng mức');
  assert.equal(labels(three)[3].cls, 'q');
  assert.deepEqual(dates(three), ['02/09/2026', '02/12/2026', '02/03/2027']);
  // lãi đổi ở mốc: 10,83% → 10,95%
  const changed = views([['2024-07-16', 10.83], ['2026-02-24', 10.95]]).termSegmentsHtml({ ...c602, interestRate: 10.83, disbursedDate: '2026-02-12', dueDate: '2027-02-12', interestPaidUntil: '2026-02-12' });
  assert.deepEqual(labels(changed).map((l) => l.text), ['10.83%', '10.95%']);
  assert.deepEqual(dates(changed), ['12/08/2026']);
  // chỉ MỘT mức lãi cho cả kỳ hạn (hạn ngắn hơn một kỳ, tắt điều chỉnh, sổ tiết kiệm): ghi mức đó chính giữa phía trên cả thanh, không dấu mốc / ngày
  const one = (html) => [...html.matchAll(/<span class="sg([^"]*)" style="left:0%;width:100%">([^<]*)<\/span>/g)].map((m) => [m[2], m[1].trim()]);
  const short = views(rows).termSegmentsHtml({ ...c602, dueDate: '2026-11-02' });
  assert.deepEqual(one(short), [['10.95%', '']], 'hạn ngắn hơn một kỳ: một nhãn; đã quá hạn nên không tô trắng');
  assert.equal(marks(short).length + dates(short).length, 0);
  const off = views(rows).termSegmentsHtml({ ...c602, rateAdjustOff: true, interestRate: 6.69 });
  assert.deepEqual(one(off), [['6.69%', 'now']], 'tắt điều chỉnh: lãi trong file, đang trong kỳ hạn nên tô trắng');
  assert.deepEqual(one(views(rows).termSegmentsHtml({ ...c602, hasCollateral: true, collateralType: '06' })), [['10.95%', 'now']], 'sổ tiết kiệm');
  // không có kỳ hạn hợp lệ hoặc không có lãi suất: không ghi gì
  assert.equal(views(rows).termSegmentsHtml({ ...c602, dueDate: '2026-06-02' }), '');
  assert.equal(views(rows).termSegmentsHtml({ ...c602, interestRate: 0, rateAdjustOff: true }), '');
  // hợp đồng dài, kỳ ngắn: đoạn quá hẹp thì gộp các đoạn liền nhau cùng mức, ngày chỉ ghi khi đủ chỗ
  const dense = views(rows).termSegmentsHtml({ ...c602, dueDate: '2031-06-02', rateAdjustMonths: 3 });
  assert.ok(labels(dense).length < 5, 'gộp nhãn');
  assert.ok(marks(dense).length >= 19, 'vẫn đủ dấu mốc');
  const dd = dates(dense);
  assert.ok(dd.length >= 1 && dd.length < marks(dense).length, 'chỉ ghi ngày ở những mốc đủ chỗ');
});

test('mã nguồn: giấy báo in, bản sao thông tin khoản vay và màn hình khách đều ghi lãi suất trong file; thanh thời hạn chỉ chia đoạn từ 900px', () => {
  const customers = readFileSync(new URL('../js/views/admin/customers.js', import.meta.url), 'utf8');
  const detail = readFileSync(new URL('../js/views/contractDetail.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');
  assert.match(customers, /interest: S\.accruedInterest\(contract\), rate: contract\.interestRate, breakdown:/);
  assert.match(customers, /customerName: customer \? customer\.name : '', contract, rate: contract\.interestRate,/);
  assert.match(detail, /row\('Lãi suất', `\$\{contract\.interestRate\}%\/năm`\)/);
  assert.match(customers, /class="cv-term\$\{termSeg \? ' has-seg' : ''\}"/);
  assert.match(customers, /querySelectorAll\('\.rcm, \.sg, \.mk, \.dt'\)/, 'bấm Lưu: vẽ lại cả dấu mốc cũ và các đoạn');
  assert.match(css, /\.cv-prog \.sg, \.cv-prog \.mk, \.cv-prog \.dt \{ display: none; \}/, 'điện thoại / máy tính bảng: ẩn');
  assert.match(css, /@media \(min-width: 900px\) \{\s*\.cv-term\.has-seg \{[^}]*padding: 20px 0 22px/, 'chỉ máy tính');
  assert.match(css, /\.rp-pl li\.cur \{ font-weight: 800/, 'kỳ đang chạy in đậm');
});

// ───────── Tài khoản không toàn quyền xem được danh sách các kỳ lãi suất, chỉ xem (docs mục 10.180) ─────────
// HĐ vay 22/12/2025, kỳ hạn 2 năm, lãi 6,69%: cố định 12 tháng đầu, sau đó mỗi 6 tháng.
const cFixed = { ...c211, id: 'k2212', disbursedDate: '2025-12-22', dueDate: '2027-12-22', interestRate: 6.69, interestPaidUntil: '2025-12-23', rateFixedMonths: 12, rateAdjustMonths: 6 };

test('nhân viên: bảng chỉ xem ghi "cố định 12 tháng, sau đó mỗi 6 tháng" và từng kỳ (kỳ chưa tới là ?), không có công tắc, nút chọn tháng hay Lưu', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-11') });
  t.after(() => mock.timers.reset());
  const html = views([['2025-06-01', 6.69]], '2026-12-11', { edit: false }).viewHtml(cFixed);
  const plain = text(html);
  assert.match(plain, /Các kỳ lãi suất\s*cố định 12 tháng, sau đó mỗi 6 tháng\s*22\/12\/2025 – 22\/12\/2026: 6\.69%\s*23\/12\/2026 – 22\/06\/2027: \?\s*23\/06\/2027 – 22\/12\/2027: \?/);
  assert.match(plain, /Chỉ xem/);
  assert.match(plain, /Dấu \? là kỳ chưa tới mốc điều chỉnh/);
  assert.match(html, /<li class="cur"><span>22\/12\/2025 – 22\/12\/2026:/, 'kỳ đang chạy in đậm');
  assert.doesNotMatch(html, /<input|<button|data-rp-|rt-sw|Lưu|Hủy|Mỗi bao nhiêu tháng|Cố định lãi suất trong/);
});

test('nhân viên: hợp đồng không cố định chỉ ghi "mỗi N tháng"; đã biết hết mức thì không có dòng giải thích dấu ?; hợp đồng tắt điều chỉnh có ghi chú thay danh sách', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-11') });
  t.after(() => mock.timers.reset());
  const known = text(views([['2024-07-16', 10.83], ['2026-05-01', 10.95]], '2026-12-11', { edit: false }).viewHtml({ ...c211, rateFixedMonths: null, rateAdjustMonths: 6 }));
  assert.match(known, /Các kỳ lãi suất\s*mỗi 6 tháng\s*\d{2}\/\d{2}\/\d{4} – /);
  assert.doesNotMatch(known, /cố định|Dấu \?/);
  const off = text(views([['2024-07-16', 10.83]], '2026-12-11', { edit: false }).viewHtml({ ...c211, rateAdjustOff: true }));
  assert.match(off, /Hợp đồng này giữ lãi suất trong file, không tự điều chỉnh/);
  assert.doesNotMatch(off, /Các kỳ lãi suất/);
});

test('dòng Lãi suất: toàn quyền bấm để xem hoặc đổi; nhân viên bấm để xem các kỳ lãi suất; tài khoản khác không bấm được', (t) => {
  mock.timers.enable({ apis: ['Date'], now: day('2026-12-11') });
  t.after(() => mock.timers.reset());
  const rows = [['2025-06-01', 6.69]];
  const row = (perm) => views(rows, '2026-12-11', perm).rateRowHtml(cFixed);
  const full = row({});
  assert.ok(full.includes('is-btn') && full.includes('Bấm để xem hoặc đổi kỳ điều chỉnh lãi suất'));
  const staff = row({ edit: false });
  assert.ok(staff.includes('is-btn') && staff.includes('role="button"') && staff.includes('Bấm để xem các kỳ lãi suất'));
  assert.ok(!staff.includes('đổi'), 'nhân viên không được mời đổi');
  const guest = row({ edit: false, view: false });
  assert.ok(!guest.includes('is-btn') && !guest.includes('role="button"'));
});

test('web: nhân viên mở bảng chỉ xem (readOnly) và không lưu được; state cho mọi tài khoản quản trị xem; máy chủ vẫn chỉ cho toàn quyền lưu', () => {
  assert.ok(source.includes('readOnly: !S.canEditRates()'));
  assert.ok(source.includes('if (busy || !draft || draft.readOnly) return;'));
  assert.ok(source.includes("if (!draft || draft.readOnly) return;"), 'bấm / đổi trong bảng chỉ xem không làm gì');
  const state = readFileSync(new URL('../js/state.js', import.meta.url), 'utf8');
  assert.match(state, /export function canViewRatePeriods\(\) \{\s*const session = state && state\.session;\s*return !!session && session\.role === 'admin';/);
  const fn = readFileSync(new URL('../supabase/functions/create-account/index.ts', import.meta.url), 'utf8');
  assert.match(fn, /body\.type === 'save-contract-rate'\) \{\s*if \(!isSuper\) return json/);
  assert.match(readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8'), /\.rp-tag \{/);
});
