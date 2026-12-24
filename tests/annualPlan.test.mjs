import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planProgress, percentText, billion, planSectionHtml, planFormHtml, planTargetsFrom, groupDigits, amountHint } from '../js/lib/annualPlan.js';

const end = { assets: 236.4e9, grossLoans: 55e9, customerDeposits: 205.7e9, equityParts: { charterCapital: 6.35e9 }, profit: 3.12e9 };
const lastYear = { assets: 220e9, grossLoans: 50e9, customerDeposits: 180e9, equityParts: { charterCapital: 6e9 }, profit: 2.9e9 };
const targets = { assets: 245e9, grossLoans: 60e9, customerDeposits: 200e9, charterCapital: 6.5e9, profit: 3.3e9 };
const report = { year_month: '2026-11', period_end: '2026-11-30', figures: { end } };
const plan = { year: 2026, targets, visible: true };
const html = (over) => planSectionHtml({ report, sources: [lastYear], plan, ready: true, superAdmin: false, ...over });
const text = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('tỷ lệ = phần đã tăng so cuối năm trước chia phần kế hoạch tăng: 50 → 55 trên 60 là 50%', () => {
  const loans = planProgress(targets, end, [lastYear])[1];
  assert.equal(percentText(loans), '50,0%');
  assert.deepEqual([loans.done, loans.need, loans.gap], [5e9, 10e9, 5e9]);
});

test('lợi nhuận lũy kế lấy toàn bộ chia kế hoạch, không trừ số cuối năm trước', () => {
  const profit = planProgress(targets, end, [lastYear])[4];
  assert.equal(percentText(profit), '94,5%');
  assert.equal(planProgress(targets, end, [])[4].pct, profit.pct);
});

test('đủ 5 chỉ tiêu; vượt kế hoạch, sụt giảm, kế hoạch giữ nguyên, kế hoạch giảm', () => {
  assert.deepEqual(planProgress(targets, end, [lastYear]).map(percentText), ['65,6%', '50,0%', '128,5%', '70,0%', '94,5%']);
  const [down] = planProgress({ assets: 245e9 }, { assets: 215e9 }, [lastYear]);
  assert.equal(percentText(down), '-20,0%');
  assert.equal(down.reached, false);
  const [same] = planProgress({ assets: 220e9 }, { assets: 221e9 }, [lastYear]);
  assert.deepEqual([same.pct, same.reached], [100, true]);
  const [less] = planProgress({ assets: 200e9 }, { assets: 210e9 }, [lastYear]);
  assert.deepEqual([less.pct, less.reached], [50, false]);
});

test('số cuối năm lấy tháng 12, không có thì đầu kỳ tháng 01; không có cả hai thì để trống', () => {
  assert.equal(planProgress(targets, end, [{ assets: 230e9 }, lastYear])[0].base, 230e9);
  assert.equal(planProgress(targets, end, [{}, lastYear])[0].base, 220e9);
  const items = planProgress(targets, end, []);
  assert.deepEqual(items.map((i) => i.pct === null), [true, true, true, true, false]);
  assert.match(text(html({ sources: [] })), /Chưa có số cuối năm 2025/);
});

test('gần đạt không được làm tròn thành 100%; thiếu số thì để trống', () => {
  const [near] = planProgress({ assets: 100e9 }, { assets: 99.996e9 }, [{ assets: 90e9 }]);
  assert.equal(percentText(near), '99,9%');
  assert.equal(near.reached, false);
  assert.equal(planProgress({ assets: 1e9 }, {}, [lastYear])[0].pct, null, 'chưa có số thực hiện');
  assert.equal(planProgress({}, end, [lastYear])[1].pct, null, 'chưa nhập kế hoạch');
});

test('người xem thấy 5 vòng tròn nhưng không có nút nhập; toàn quyền có nút', () => {
  const viewer = html();
  assert.equal(viewer.match(/class="bs-plan-tile[ "]/g).length, 5);
  assert.match(text(viewer), /Chỉ tiêu kế hoạch năm 2026/);
  assert.match(text(viewer), /Số liệu đến 30\/11\/2026 · mức tăng so với cuối năm 2025/);
  assert.match(text(viewer), /1\/5 chỉ tiêu đã đạt/);
  assert.match(text(viewer), /Cuối 2025 50 tỷ Hiện tại ▲ 5 55 tỷ Kế hoạch \(20%: 10 tỷ\) 60 tỷ Còn thiếu 5 tỷ/, 'ba số có tên rồi tới kết quả');
  assert.match(viewer, /bs-plan-arrow up" role="img" aria-label="Tăng">▲/);
  assert.match(text(viewer), /Đạt · vượt 5,7 tỷ/);
  assert.doesNotMatch(viewer, /data-plan-edit/);
  assert.match(html({ superAdmin: true }), /data-plan-edit/);
});

const only = (key, over) => {
  const all = html(over);
  const from = all.indexOf(`data-plan="${key}"`), next = all.indexOf('data-plan="', from + 1);
  return all.slice(from, next < 0 ? all.length : next);
};

test('ba thanh: số lớn nhất dài 100%, chưa đạt thanh đỏ, đạt thanh xanh, giảm có tam giác đỏ', () => {
  const loans = only('grossLoans');
  assert.deepEqual([...loans.matchAll(/<em class="(\w+)" style="width:([\d.]+)%">/g)].map((m) => [m[1], m[2]]), [['base', '83.3'], ['miss', '91.7'], ['plan', '100.0']]);
  assert.match(only('customerDeposits'), /<em class="ok" style="width:100\.0%">/);
  const down = only('assets', { report: { ...report, figures: { end: { ...end, assets: 215e9 } } } });
  assert.match(down, /bs-plan-arrow down" role="img" aria-label="Giảm">▼/);
  assert.match(text(down), /Hiện tại ▼ 5 215 tỷ/);
  assert.match(down, /<em class="miss"/);
  assert.doesNotMatch(text(loans), /%\)/, 'mẫu ba thanh không ghi % trong ngoặc');
});

test('sau chữ Kế hoạch là (% tăng: số tiền tăng): 40,16 → 45 tỷ là (12,1%: 4,84 tỷ)', () => {
  const out = text(planSectionHtml({ report: { ...report, figures: { end: { grossLoans: 45.77e9 } } }, sources: [{ grossLoans: 40.16e9 }], plan: { ...plan, targets: { grossLoans: 45e9 } }, ready: true, superAdmin: false }));
  assert.match(out, /Cuối 2025 40,2 tỷ Hiện tại ▲ 5,61 45,8 tỷ Kế hoạch \(12,1%: 4,84 tỷ\) 45 tỷ Đạt · vượt 0,77 tỷ/);
  assert.match(text(html({ plan: { ...plan, targets: { assets: 209e9 } } })), /Kế hoạch \(-5%: -11 tỷ\) 209 tỷ/, 'kế hoạch giảm thì ghi dấu trừ');
});

test('lợi nhuận lũy kế chỉ có hiện tại và kế hoạch; chưa nhập kế hoạch thì không có thanh kế hoạch', () => {
  const profit = only('profit');
  assert.equal(profit.match(/<em /g).length, 2);
  assert.match(text(profit), /Hiện tại 3,12 tỷ Kế hoạch 3,3 tỷ Còn thiếu 0,18 tỷ/);
  const none = only('grossLoans', { plan: { ...plan, targets: { assets: 245e9 } } });
  assert.match(text(none), /Chưa nhập kế hoạch/);
  assert.doesNotMatch(none, /class="plan"/);
});

test('số tròn bỏ ",0", số lẻ giữ nguyên', () => {
  assert.deepEqual([45e9, 40.2e9, 6e9, 6.5e9, 100e9, 205.7e9].map(billion), ['45', '40,2', '6', '6,5', '100', '205,7']);
});

test('ẩn, chưa nhập hoặc chưa chạy SQL: người xem không thấy gì, toàn quyền thấy dòng nhắc', () => {
  for (const over of [{ plan: { ...plan, visible: false } }, { plan: undefined }, { plan: undefined, error: 'Chưa chạy SQL' }]) {
    assert.equal(html(over), '');
    assert.match(html({ ...over, superAdmin: true }), /bs-plan is-empty/);
  }
  assert.doesNotMatch(html({ plan: { ...plan, visible: false }, superAdmin: true }), /bs-plan-tile/);
  assert.equal(html({ ready: false, superAdmin: true }), '', 'chưa tải xong thì chưa vẽ');
  assert.equal(html({ report: undefined, superAdmin: true }), '');
});

test('ô nhập: chấm hàng nghìn, đổi ra tỷ kèm mức tăng, nút tích hiện / ẩn', () => {
  assert.equal(groupDigits('0245000000000đ'), '245.000.000.000');
  assert.equal(amountHint('60.000.000.000', 50e9, 2026), '= 60 tỷ · tăng 10 tỷ (20,0%) so với 50 tỷ cuối 2025');
  assert.equal(amountHint('3.300.000.000'), '= 3,3 tỷ');
  assert.equal(amountHint('', 50e9, 2026), 'Cuối năm 2025: 50 tỷ');
  assert.equal(amountHint(''), '');
  assert.deepEqual(planTargetsFrom([['assets', '245.000.000.000'], ['profit', ''], ['grossLoans', '0']]), { assets: 245e9 });
  assert.match(planFormHtml({ year: '2026', plan }), /data-visible checked/);
  assert.doesNotMatch(planFormHtml({ year: '2026', plan: { ...plan, visible: false } }), /data-visible checked/);
  assert.match(planFormHtml({ year: '2026' }), /data-visible checked/, 'năm mới mặc định hiện');
});

test('trang Quản trị đặt mục chỉ tiêu kế hoạch ở cuối cùng', () => {
  const view = readFileSync(new URL('../js/views/admin/balanceSheet.js', import.meta.url), 'utf8');
  assert.match(view, /\$\{ratiosHtml\}\s+\$\{planSectionHtml\([^\n]+\}`\}<\/div><\/div>`;/);
});

test('SQL: bảng riêng, chỉ toàn quyền được ghi, không mở cho người chưa đăng nhập', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261224_annual_plans.sql', import.meta.url), 'utf8');
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on public\.annual_plans from public, anon/);
  for (const verb of ['insert', 'update']) assert.match(sql, new RegExp(`for ${verb} to authenticated[\\s\\S]*?a\\.role = 'super'`));
  assert.match(sql, /a\.can_view_balance_sheet and annual_plans\.visible/);
  assert.doesNotMatch(sql, /using \(true\)|to anon/);
});
