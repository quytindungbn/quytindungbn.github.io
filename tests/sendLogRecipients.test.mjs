import test from 'node:test';
import assert from 'node:assert/strict';
import { countReached, groupSendLogs } from '../js/lib/sendLogGroups.js';

const log = (phone, status = 'success', extra = {}) => ({ customerId: 'c1', contractId: 'k1', kind: 'gan_den_han', triggeredBy: 'manual', sentAt: '2026-12-23T02:40:00Z', phone, status, ...extra });

test('một lần gửi cho hai người: 1 lần gửi, 2 người nhận', () => {
  const logs = [log('0865000001'), log('0866000002')];
  assert.equal(groupSendLogs(logs).length, 1);
  assert.equal(countReached(logs), 2);
});

test('chỉ đếm tin thành công, một số không đếm hai lần', () => {
  assert.equal(countReached([log('0865000001'), log('84865000001', 'success', { contractId: 'k2' }), log('0866000002', 'error'), log('', 'success')]), 1);
  assert.equal(countReached([]), 0);
});
