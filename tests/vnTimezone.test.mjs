// Mọi phép tính ngày của hai Edge Function theo NGÀY VIỆT NAM (UTC+7), không theo ngày UTC của máy chủ (docs mục 10.175). Chạy THẬT hai hàm với đồng hồ giả.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSim, canStrip } from './helpers/reminderSim.mjs';
import { createAccountSim } from './helpers/accountSim.mjs';
import { vnWall, vnNow, vnTodayIso } from '../js/lib/vnTime.js';
import { formatDateTime } from '../js/utils.js';

const skip = canStrip ? false : 'Cần Node 22.13 trở lên (module.stripTypeScriptTypes)';
const ORG = { zalo_template_interest_id: 'T_LAI', zalo_template_near_due_id: 'T_GAN', zalo_template_overdue_id: 'T_QUA', zalo_template_due_id: null, zalo_near_due_days: 15 };
const CONTRACT = { id: 'k465', code: '465/26', customer_id: 'c1', principal: 36e6, balance: 36e6, interest_rate: 10.95, disbursed_date: '2026-04-09', due_date: '2027-04-09', interest_paid_until: '2026-11-09' };
const AUTO_OK = { contract_id: 'k465', customer_id: 'c1', triggered_by: 'auto', status: 'success', error_message: null, kind: 'lai_hang_thang' };

// ───────── send-due-reminders ─────────
async function autoRun(t, { now, force = false, logs = [], notifs = [] }) {
  const sim = await createSim({ now });
  t.after(() => sim.teardown());
  Object.assign(sim.tables.orgs[0], ORG);
  sim.addCustomer({ id: 'c1', name: 'Nguyễn Văn A', phone: '0910000001' });
  sim.addContract({ ...CONTRACT });
  sim.addAuto({ contract_id: CONTRACT.id, customer_id: 'c1', kind: 'lai_hang_thang_auto', interval_months: 1, custom_day: null });
  sim.tables.zalo_send_log.push(...logs);
  sim.tables.notification_log.push(...notifs);
  const res = await sim.invoke('', { force });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { sim, res, calls: sim.zalo.calls };
}

test('gửi tự động ép chạy lúc 6h43 sáng giờ Việt Nam ngày 09/12 (UTC còn 08/12): 09 là ngày báo lãi hàng tháng, mọi ngày theo ngày Việt Nam, giống hệt chạy lúc 8h sáng', { skip }, async (t) => {
  const early = await autoRun(t, { now: '2026-12-08T23:43:00Z', force: true });
  assert.equal(early.res.body.zaloBaoLai, 1);
  const morning = await autoRun(t, { now: '2026-12-09T01:00:00Z' });
  assert.deepEqual(early.calls[0].data, morning.calls[0].data);
  assert.equal(early.calls[0].data.NGAY_KE_HOACH, '09/12/2026');
  assert.equal(early.calls[0].data.KY_TINH_LAI, '09/11/2026 – 09/12/2026 (30 ngày)');
  const before = await autoRun(t, { now: '2026-12-08T16:59:00Z', force: true }); // 23h59 ngày 08/12 giờ Việt Nam: chưa phải ngày báo lãi
  assert.equal(before.calls.length, 0);
});

test('gửi tự động: "đã gửi hôm nay" tính theo ngày Việt Nam (tin lúc 3h sáng 09/12 giờ Việt Nam đã tính là hôm nay; tin lúc 23h59 ngày 08/12 thì không)', { skip }, async (t) => {
  const sameDay = await autoRun(t, { now: '2026-12-09T01:00:00Z', logs: [{ ...AUTO_OK, sent_at: '2026-12-08T20:00:00Z' }] });
  assert.equal(sameDay.calls.length, 0);
  const prevDay = await autoRun(t, { now: '2026-12-09T01:00:00Z', logs: [{ ...AUTO_OK, sent_at: '2026-12-08T16:59:00Z' }] });
  assert.equal(prevDay.calls.length, 1);
});

test('gửi tự động: nhật ký thông báo cách nhau tính theo ngày Việt Nam (đã gửi lúc 3h sáng 09/12 giờ Việt Nam thì chưa gửi lại; gửi lúc 23h59 ngày 08/12 thì gửi)', { skip }, async (t) => {
  const note = (sent_at) => ({ contract_id: 'k465', owner_id: 'c1', kind: 'zalo_lai_hang_thang', sent_at });
  const sameDay = await autoRun(t, { now: '2026-12-09T01:00:00Z', notifs: [note('2026-12-08T20:00:00Z')] });
  assert.equal(sameDay.calls.length, 0);
  const prevDay = await autoRun(t, { now: '2026-12-09T01:00:00Z', notifs: [note('2026-12-08T16:59:00Z')] });
  assert.equal(prevDay.calls.length, 1);
});

// ───────── create-account: tính sổ ─────────
async function accountSim(t, now) {
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: new Date(now) });
  const sim = await createAccountSim({ env: {} });
  t.after(() => { sim.teardown(); mock.timers.reset(); });
  return sim;
}

test('chốt số liệu Tổng quan: tháng và ngày chốt theo ngày Việt Nam (3h sáng 01/12 giờ Việt Nam = 20:00 UTC ngày 30/11)', { skip }, async (t) => {
  for (const [now, month, day] of [['2026-11-30T20:00:00Z', '2026-12', '2026-12-01'], ['2026-11-30T17:00:00Z', '2026-12', '2026-12-01'], ['2026-11-30T16:59:59Z', '2026-11', '2026-11-30']]) {
    const sim = await accountSim(t, now);
    const res = await sim.call({ type: 'capture-monthly-snapshot' });
    assert.equal(res.body.ok, true, JSON.stringify(res.body));
    assert.deepEqual([sim.tables.monthly_snapshots[0].year_month, sim.tables.monthly_snapshots[0].snapshot_date], [month, day], now);
  }
});

test('dự phòng quản lý: số ngày quá hạn đếm theo ngày Việt Nam (đến hạn 30/11: sáng 10/12 giờ Việt Nam quá hạn đủ 10 ngày = nhóm 2, dự phòng cụ thể 5%)', { skip }, async (t) => {
  const provision = async (now) => {
    const sim = await accountSim(t, now);
    sim.addCustomer({ id: 'c1', name: 'Nguyễn Văn A', phone: '0910000001' });
    sim.addContract({ id: 'k1', code: '1/26', customer_id: 'c1', balance: 100e6, principal: 100e6, disbursed_date: '2026-02-11', due_date: '2026-11-30' });
    const res = await sim.call({ type: 'get-management-provision', yearMonth: '2026-12' });
    assert.equal(res.body.ok, true, JSON.stringify(res.body));
    return res.body;
  };
  assert.equal((await provision('2026-12-09T23:43:00Z')).specificProvision, 5e6);
  assert.equal((await provision('2026-12-09T16:59:59Z')).specificProvision, 0, '23h59 ngày 09/12 giờ Việt Nam: mới quá hạn 9 ngày (nhóm 1)');
});

// ───────── mã nguồn ─────────
const src = (name) => readFileSync(new URL(`../supabase/functions/${name}/index.ts`, import.meta.url), 'utf8');

test('mã nguồn: hai hàm không còn lấy ngày từ đồng hồ máy chủ (UTC) ở chỗ tính ngày; mốc đầu ngày của gửi tự động là 0h ngày Việt Nam', () => {
  const account = src('create-account');
  const reminders = src('send-due-reminders');
  for (const [name, code] of [['create-account', account], ['send-due-reminders', reminders]]) {
    assert.match(code, /function vnToday\(at: Date\): Date \{\s*const v = new Date\(at\.getTime\(\) \+ VN_OFFSET_MS\);\s*return new Date\(v\.getUTCFullYear\(\), v\.getUTCMonth\(\), v\.getUTCDate\(\)\);\s*\}/, name);
    assert.ok(!code.includes('rateIso(new Date())'), `${name}: rateIso(new Date())`);
    assert.ok(!code.includes('new Date().toISOString().slice(0, 10)'), `${name}: ngày UTC`);
  }
  assert.ok(!/dayStart\.setHours\(0, 0, 0, 0\)/.test(reminders), 'mốc đầu ngày không còn theo UTC');
  assert.equal((reminders.match(/const dayStart = vnDayStart\(now\);/g) || []).length, 3);
  assert.match(reminders, /function vnDayStart\(at: Date\): Date \{\s*const v = new Date\(at\.getTime\(\) \+ VN_OFFSET_MS\);\s*return new Date\(Date\.UTC\(v\.getUTCFullYear\(\), v\.getUTCMonth\(\), v\.getUTCDate\(\)\) - VN_OFFSET_MS\);\s*\}/);
  assert.ok(reminders.includes('const today = vnToday(now);'));
  assert.ok(account.includes('const now = vnToday(new Date());'));
});

// ───────── web ─────────
test('web: vnWall / vnNow / formatDateTime ra giờ Việt Nam ở mọi múi giờ của máy (06:43 ngày 10/12 giờ Việt Nam = 23:43 ngày 09/12 UTC)', () => {
  const tz0 = process.env.TZ;
  try {
    for (const tz of ['Asia/Ho_Chi_Minh', 'America/New_York', 'Asia/Tokyo', 'UTC', 'Pacific/Auckland']) {
      process.env.TZ = tz;
      const w = vnWall('2026-12-09T23:43:00Z');
      assert.deepEqual([w.getFullYear(), w.getMonth() + 1, w.getDate(), w.getHours(), w.getMinutes()], [2026, 12, 10, 6, 43], tz);
      assert.equal(formatDateTime('2026-12-09T23:43:00Z'), '06:43 10/12/2026', tz);
      mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-09T23:43:00Z') });
      try {
        const n = vnNow();
        assert.deepEqual([vnTodayIso(), n.getDate(), n.getHours()], ['2026-12-10', 10, 6], tz);
      } finally { mock.timers.reset(); }
    }
  } finally { process.env.TZ = tz0; }
});

test('mã nguồn web: ngày "tạo" của ghi chú và "Đã gửi Zalo … gần nhất ngày" đổi thời điểm sang ngày Việt Nam (không cắt chuỗi UTC)', () => {
  const notes = readFileSync(new URL('../js/views/admin/customerNotes.js', import.meta.url), 'utf8');
  const customers = readFileSync(new URL('../js/views/admin/customers.js', import.meta.url), 'utf8');
  assert.equal((notes.match(/formatVnDate\(isoOf\(vnWall\(note\.createdAt\)\)\)/g) || []).length, 2);
  assert.ok(!/createdAt \|\| ''\)\.slice\(0, 10\)/.test(notes));
  assert.ok(customers.includes('gần nhất ngày <strong>${formatDate(vnWall(lastZaloSend.sentAt))}</strong>'));
});
