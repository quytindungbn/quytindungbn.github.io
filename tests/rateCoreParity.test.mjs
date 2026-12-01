import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nodeModule from 'node:module';

const canStrip = typeof nodeModule.stripTypeScriptTypes === 'function';
const skip = canStrip ? false : 'Cần Node 22.13 trở lên (module.stripTypeScriptTypes)';
const OPEN = '// <rate-core>';
const CLOSE = '// </rate-core>';
const core = (text) => {
  const a = text.indexOf(OPEN);
  const b = text.indexOf(CLOSE);
  assert.ok(a >= 0 && b > a, 'thiếu khối rate-core');
  return text.slice(a, b + CLOSE.length);
};
const flat = (text) => text.replace(/\s+/g, '');
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('khối tính lãi theo kỳ điều chỉnh trong 2 Edge Function giống hệt js/lib/rateAdjust.js (sau khi bỏ kiểu TypeScript)', { skip }, () => {
  const js = flat(core(read('../js/lib/rateAdjust.js')));
  for (const file of ['create-account', 'send-due-reminders']) {
    const ts = flat(nodeModule.stripTypeScriptTypes(core(read(`../supabase/functions/${file}/index.ts`))));
    assert.equal(ts, js, `${file}: khối rate-core đã lệch với js/lib/rateAdjust.js — sửa cả 3 nơi giống nhau`);
  }
});

test('hai Edge Function đọc cột hợp đồng đúng tên khi dựng dữ liệu tính lãi', () => {
  for (const file of ['create-account', 'send-due-reminders']) {
    const src = read(`../supabase/functions/${file}/index.ts`);
    for (const col of ['disbursed_date', 'due_date', 'interest_rate', 'interest_paid_until', 'has_collateral', 'collateral_type', 'rate_initial', 'rate_overrides', 'rate_adjust_months', 'rate_adjust_off', 'rate_fixed_months']) {
      assert.match(src.slice(src.indexOf('function rateView')), new RegExp(`row\\.${col}\\b`), `${file}: rateView thiếu ${col}`);
    }
  }
});
