// Số tiền vay ban đầu không nhỏ hơn dư nợ và được giữ cố định qua các lần nhập file (docs mục 10.194).
// Ví dụ thật: hợp đồng vay 21/12/2026, file ghi số tiền vay 167.971.000 ₫ nhưng dư nợ 400.000.000 ₫.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAccountSim, canStrip } from './helpers/accountSim.mjs';

const skip = canStrip ? false : 'Cần Node 22.13 trở lên (module.stripTypeScriptTypes)';
const fileRow = (over = {}) => ({
  cccd: '051083012010', name: 'Khách vay mới', address: 'Xóm 1, Thôn 1', phone: '0344123774', code: '700/26', disbursedDate: '2026-12-21', dueDate: '2029-12-21',
  interestPaidUntil: '2026-12-22', principal: 167971000, balance: 400e6, interestRate: 10.59, ...over,
});
async function newSim(t) {
  const sim = await createAccountSim();
  t.after(() => sim.teardown());
  return sim;
}
const contractOf = (sim, code) => sim.tables.contracts.find((c) => c.code === code);
const importRows = async (sim, rows) => {
  const res = await sim.call({ type: 'import', rows, fullSync: false, fileName: 'f.xlsx' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res;
};

test('hợp đồng mới: dư nợ 400.000.000 ₫ lớn hơn số tiền vay 167.971.000 ₫ trong file → số tiền vay lấy bằng dư nợ', { skip }, async (t) => {
  const sim = await newSim(t);
  await importRows(sim, [fileRow()]);
  assert.equal(Number(contractOf(sim, '700/26').principal), 400e6);
});

test('các lần nhập sau: số tiền vay giữ 400.000.000 ₫, khách trả gốc 10 triệu thì gốc đã trả = 10.000.000 ₫', { skip }, async (t) => {
  const sim = await newSim(t);
  await importRows(sim, [fileRow()]);
  await importRows(sim, [fileRow({ balance: 390e6 })]);
  const ct = contractOf(sim, '700/26');
  assert.equal(Number(ct.principal), 400e6, 'file vẫn ghi 167.971.000 ₫ nhưng không kéo số tiền vay xuống');
  assert.equal(Number(ct.principal) - Number(ct.balance), 10e6);
});

test('hợp đồng đã có trong hệ thống với số tiền vay nhỏ hơn dư nợ: lần nhập kế tiếp tự sửa bằng dư nợ', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.addCustomer({ id: 'c1', cccd: '051083012010', name: 'Khách vay mới', phone: '0344123774' });
  sim.addContract({ id: 'k1', customer_id: 'c1', code: '700/26', disbursed_date: '2026-12-21', due_date: '2029-12-21', interest_rate: 10.59, interest_paid_until: '2026-12-22', principal: 167971000, balance: 400e6 });
  await importRows(sim, [fileRow()]);
  assert.equal(Number(contractOf(sim, '700/26').principal), 400e6);
});

test('hợp đồng bình thường (số tiền vay ≥ dư nợ) giữ đúng số trong file; file ghi số lớn hơn số đã lưu thì lấy số lớn hơn', { skip }, async (t) => {
  const sim = await newSim(t);
  await importRows(sim, [fileRow({ code: '701/26', principal: 120e6, balance: 80e6 })]);
  assert.equal(Number(contractOf(sim, '701/26').principal), 120e6);
  await importRows(sim, [fileRow({ code: '701/26', principal: 150e6, balance: 80e6 })]);
  assert.equal(Number(contractOf(sim, '701/26').principal), 150e6);
});

test('bản lưu trong máy (state.js) dùng cùng quy tắc', () => {
  const src = readFileSync(new URL('../js/state.js', import.meta.url), 'utf8');
  assert.match(src, /principal: Math\.max\(principal != null && principal !== '' \? Number\(principal\) \|\| 0 : bal, Number\(ct\?\.principal\) \|\| 0, bal\)/);
});
