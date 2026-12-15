// Cột has_password là GENERATED ALWAYS: ghi lại dòng khách đọc bằng select('*') sẽ lỗi — docs mục 10.186.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAccountSim, canStrip } from './helpers/accountSim.mjs';
import { GENERATED_COLUMNS, Query } from './helpers/reminderSim.mjs';

const skip = canStrip ? false : 'Cần Node 22.13 trở lên (module.stripTypeScriptTypes)';
const fileRow = (over = {}) => ({
  cccd: '051083012006', name: 'Huỳnh Tấn Anh', address: 'Xóm 1, Thôn 1', phone: '0912345678', code: '553/26', disbursedDate: '2026-12-14', dueDate: '2028-12-14',
  interestPaidUntil: '2026-12-14', principal: 120e6, balance: 120e6, interestRate: 10.95, ...over,
});
async function newSim(t) {
  const sim = await createAccountSim();
  t.after(() => sim.teardown());
  return sim;
}

test('CSDL giả giống Postgres: ghi cột tự sinh là lỗi, đọc luôn có giá trị tính sẵn', { skip }, async () => {
  assert.deepEqual(GENERATED_COLUMNS, { customers: ['has_password'], admins: ['has_password'] });
  const sim = { tables: { customers: [{ id: 'c1', salt: 's', hash: 'h' }, { id: 'c2', salt: null, hash: null }] }, queryLog: [] };
  const read = (await new Query(sim, 'customers').select('*').order('id')).data;
  assert.deepEqual(read.map((r) => r.has_password), [true, false]);
  assert.equal('has_password' in sim.tables.customers[0], false, 'không lưu cột tự sinh vào bảng');
  for (const [op, call] of [['insert', (q) => q.insert({ id: 'c3', has_password: true })], ['upsert', (q) => q.upsert([{ id: 'c1', has_password: true }])]]) {
    const res = await call(new Query(sim, 'customers'));
    assert.match(res.error?.message || '', /cannot insert a non-DEFAULT value into column "has_password"/, op);
  }
  const upd = await new Query(sim, 'customers').update({ has_password: true }).eq('id', 'c1');
  assert.match(upd.error?.message || '', /can only be updated to DEFAULT/);
  assert.equal(sim.tables.customers.length, 2, 'lệnh lỗi không ghi gì');
});

test('nhập file: khách đã có đổi tên/địa chỉ vẫn cập nhật được (lỗi has_password)', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.addCustomer({ id: 'c1', cccd: '051083012006', name: 'Tên cũ', phone: '0912345678', address: 'Địa chỉ cũ' }); // đã có mật khẩu
  sim.addCustomer({ id: 'c2', cccd: '051083012007', name: 'Khách chưa mật khẩu', phone: '0912345679', salt: null, hash: null });
  sim.addContract({ id: 'k1', customer_id: 'c1', code: '553/26', disbursed_date: '2026-12-14', due_date: '2028-12-14', interest_rate: 10.95, interest_paid_until: '2026-12-14', principal: 120e6, balance: 120e6 });
  sim.addContract({ id: 'k2', customer_id: 'c2', code: '554/26', disbursed_date: '2026-12-14', due_date: '2028-12-14', interest_rate: 10.95, interest_paid_until: '2026-12-14', principal: 120e6, balance: 120e6 });
  const rows = [
    fileRow({ name: 'Tên mới', address: 'Xóm 2, Thôn 2' }),
    fileRow({ cccd: '051083012007', code: '554/26', name: 'Đổi tên khách chưa mật khẩu', phone: '0912345679' }),
  ];
  const done = await sim.call({ type: 'import', rows, fullSync: false, fileName: 'f.xlsx' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.existingCustomers, 2);
  const byId = (id) => sim.tables.customers.find((c) => c.id === id);
  assert.equal(byId('c1').name, 'Tên mới');
  assert.equal(byId('c1').address, 'Xóm 2, Thôn 2');
  assert.equal(byId('c2').name, 'Đổi tên khách chưa mật khẩu');
  assert.equal(byId('c1').salt, 's', 'mật khẩu của khách giữ nguyên');
  assert.ok(sim.tables.customers.every((c) => !('has_password' in c)), 'không ghi cột tự sinh vào bảng');
});

test('nhập file: khách mới và khách cũ trong cùng lần nhập đều ghi được', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.addCustomer({ id: 'c1', cccd: '051083012006', name: 'Tên cũ', phone: '0912345678' });
  const rows = [fileRow({ name: 'Tên mới' }), fileRow({ cccd: '051083012099', code: '600/26', name: 'Khách mới', phone: '0912345600' })];
  const done = await sim.call({ type: 'import', rows, fullSync: false, fileName: 'f.xlsx' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.newProfiles, 1);
  assert.equal(sim.tables.customers.find((c) => c.id === 'c1').name, 'Tên mới');
  assert.ok(sim.tables.customers.some((c) => c.name === 'Khách mới'));
});

test('quay lại lần nhập: khôi phục khách đã bị dọn (dòng chép từ select * có has_password)', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.addCustomer({ id: 'c1', cccd: '051083012006', name: 'Khách còn', phone: '0912345678' });
  sim.addCustomer({ id: 'c9', cccd: '051083012009', name: 'Khách bị dọn', phone: '0912345609', salt: null, hash: null });
  sim.addContract({ id: 'k1', customer_id: 'c1', code: '553/26', disbursed_date: '2026-12-14', due_date: '2028-12-14', interest_rate: 10.95, interest_paid_until: '2026-12-14', principal: 120e6, balance: 120e6 });
  sim.addContract({ id: 'k9', customer_id: 'c9', code: '559/26', disbursed_date: '2026-12-14', due_date: '2028-12-14', interest_rate: 10.95, interest_paid_until: '2026-12-14', principal: 50e6, balance: 50e6 });
  const done = await sim.call({ type: 'import', rows: [fileRow({ name: 'Khách còn' })], fullSync: true, fileName: 'f.xlsx' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.deletedCustomers, 1, 'khách hết hợp đồng, chưa có mật khẩu thì bị dọn');
  assert.equal(sim.tables.customers.some((c) => c.id === 'c9'), false);
  const snapshot = sim.tables.import_history[0].snapshot;
  assert.equal(snapshot.deletedCustomers.length, 1);
  const back = await sim.call({ type: 'import-rollback', id: done.body.historyId });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  const restored = sim.tables.customers.find((c) => c.id === 'c9');
  assert.ok(restored, 'khách bị dọn đã được tạo lại');
  assert.equal(restored.name, 'Khách bị dọn');
  assert.ok(sim.tables.contracts.some((c) => c.id === 'k9'));
  assert.ok(sim.tables.customers.every((c) => !('has_password' in c)));
});

test('quay lại lần nhập: lịch sử cũ đã lỡ lưu has_password trong bản chụp vẫn khôi phục được', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.addCustomer({ id: 'c1', cccd: '051083012006', name: 'Khách còn', phone: '0912345678' });
  sim.tables.import_history.push({
    id: 'h1', admin_id: 'a_super', admin_name: 'Chủ quỹ', kind: 'import', file_name: 'cu.xlsx', created_at: '2026-12-10T01:00:00Z', rolled_back_at: null,
    snapshot: { kind: 'import', createdContractIds: [], createdCustomerIds: [], updatedContracts: [], updatedCustomers: [], deletedContracts: [], zaloCustomers: [], zaloAutoSend: [], logLinks: { notification_log: [], zalo_send_log: [] },
      deletedCustomers: [{ id: 'c8', cccd: '051083012008', name: 'Khách cũ bị dọn', phone: '0912345608', has_password: false, salt: null, hash: null }] },
  });
  const back = await sim.call({ type: 'import-rollback', id: 'h1' });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(sim.tables.customers.find((c) => c.id === 'c8')?.name, 'Khách cũ bị dọn');
});

test('mã nguồn: mọi ghi nguyên dòng khách đều bỏ cột tự sinh; web không ghi has_password', { skip }, () => {
  const src = readFileSync(new URL('../supabase/functions/create-account/index.ts', import.meta.url), 'utf8');
  assert.match(src, /const GENERATED_COLS = \['has_password'\]/);
  for (const call of ['newCustomerUpserts', 'existingCustomerWrites']) {
    assert.match(src, new RegExp(`from\\('customers'\\)\\.upsert\\(${call}\\.map\\(withoutGenerated\\)`), call);
  }
  assert.match(src, /upsert\(part\.map\(withoutGenerated\), \{ onConflict: 'id' \}\)/, 'upsertAll dùng cho lần quay lại');
  const bare = src.split('\n').filter((l) => /\.upsert\(/.test(l) && /from\('customers'\)|from\('admins'\)|from\(table\)/.test(l) && !/withoutGenerated/.test(l));
  assert.deepEqual(bare, [], 'còn chỗ ghi nguyên dòng khách/quản trị chưa bỏ cột tự sinh');
});
