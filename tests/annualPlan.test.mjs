import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planProgress, percentText, planSectionHtml, planFormHtml, planTargetsFrom, groupDigits, amountHint } from '../js/lib/annualPlan.js';

const end = { assets: 236.4e9, grossLoans: 168.2e9, customerDeposits: 205.7e9, equityParts: { charterCapital: 6.35e9 }, profit: 3.12e9 };
const targets = { assets: 245e9, grossLoans: 175e9, customerDeposits: 200e9, charterCapital: 6.5e9, profit: 3.3e9 };
const report = { year_month: '2026-11', period_end: '2026-11-30', figures: { end } };
const plan = { year: 2026, targets, visible: true };
const html = (over) => planSectionHtml({ report, plan, ready: true, superAdmin: false, ...over });
const text = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('tỷ lệ = thực hiện chia kế hoạch, lấy đúng từng chỉ tiêu trên bảng cân đối', () => {
  const items = planProgress(targets, end);
  assert.deepEqual(items.map((i) => i.actual), [236.4e9, 168.2e9, 205.7e9, 6.35e9, 3.12e9]);
  assert.deepEqual(items.map(percentText), ['96,5%', '96,1%', '102,9%', '97,7%', '94,5%']);
  assert.deepEqual(items.map((i) => i.reached), [false, false, true, false, false]);
});

test('gần đạt không được làm tròn thành 100%; thiếu số thì để trống', () => {
  const [near] = planProgress({ assets: 100e9 }, { assets: 99.96e9 });
  assert.equal(percentText(near), '99,9%');
  assert.equal(near.reached, false);
  const items = planProgress({ assets: 1e9 }, {});
  assert.equal(items[0].pct, null, 'chưa có số thực hiện');
  assert.equal(items[1].pct, null, 'chưa nhập kế hoạch');
});

test('người xem thấy 5 vòng tròn nhưng không có nút nhập; toàn quyền có nút', () => {
  const viewer = html();
  assert.equal(viewer.match(/class="bs-plan-tile[ "]/g).length, 5);
  assert.match(text(viewer), /Kế hoạch năm 2026/);
  assert.match(text(viewer), /Số liệu đến 30\/11\/2026 · đã qua 11\/12 tháng/);
  assert.match(text(viewer), /1\/5 chỉ tiêu đã đạt/);
  assert.match(text(viewer), /Đạt · vượt 5,70 tỷ/);
  assert.doesNotMatch(viewer, /data-plan-edit/);
  assert.match(html({ superAdmin: true }), /data-plan-edit/);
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

test('ô nhập: chấm hàng nghìn, đổi ra tỷ, nút tích hiện / ẩn', () => {
  assert.equal(groupDigits('0245000000000đ'), '245.000.000.000');
  assert.equal(amountHint('245.000.000.000'), '= 245,0 tỷ');
  assert.equal(amountHint(''), '');
  assert.deepEqual(planTargetsFrom([['assets', '245.000.000.000'], ['profit', ''], ['grossLoans', '0']]), { assets: 245e9 });
  assert.match(planFormHtml({ year: '2026', plan }), /data-visible checked/);
  assert.doesNotMatch(planFormHtml({ year: '2026', plan: { ...plan, visible: false } }), /data-visible checked/);
  assert.match(planFormHtml({ year: '2026' }), /data-visible checked/, 'năm mới mặc định hiện');
});

test('SQL: bảng riêng, chỉ toàn quyền được ghi, không mở cho người chưa đăng nhập', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261224_annual_plans.sql', import.meta.url), 'utf8');
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on public\.annual_plans from public, anon/);
  for (const verb of ['insert', 'update']) assert.match(sql, new RegExp(`for ${verb} to authenticated[\\s\\S]*?a\\.role = 'super'`));
  assert.match(sql, /a\.can_view_balance_sheet and annual_plans\.visible/);
  assert.doesNotMatch(sql, /using \(true\)|to anon/);
});
