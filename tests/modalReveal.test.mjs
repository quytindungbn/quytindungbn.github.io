import test from 'node:test';
import assert from 'node:assert/strict';

const el = () => ({ className: '', innerHTML: '', addEventListener() {}, remove() {}, querySelector: () => el() });
globalThis.window = { addEventListener() {} };
globalThis.document = { createElement: el, body: { appendChild() {}, style: {} } };
globalThis.history = { pushState() {}, back() {} };
globalThis.location = { href: '' };
const { openModal, closeAllModals } = await import('../js/components/modal.js');

test('Đóng cửa sổ mở đè thì cửa sổ ngay dưới được báo để vẽ lại; đóng tất cả thì không báo', () => {
  const seen = [];
  openModal({ onReveal: () => seen.push('nhắc việc') });
  const closeProfile = openModal({ onReveal: () => seen.push('hồ sơ') });
  const closeContract = openModal({});
  closeContract();
  assert.deepEqual(seen, ['hồ sơ']);
  closeProfile();
  assert.deepEqual(seen, ['hồ sơ', 'nhắc việc']);
  openModal({});
  closeAllModals();
  assert.deepEqual(seen, ['hồ sơ', 'nhắc việc']);
});
