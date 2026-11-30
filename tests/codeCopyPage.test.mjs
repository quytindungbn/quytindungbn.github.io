import test from 'node:test';
import assert from 'node:assert/strict';
import { codePageHtml } from '../tools/code-copy-page.mjs';

const sample = "import x from 'a';\nconst t = `${a} < b && c > d`;\n// </code></pre></script>\nconst s = '\\u0300';\n";
const html = codePageHtml({ code: sample, name: 'ham-thu' });
const codeOnly = html.match(/<code id="code">([\s\S]*?)<\/code><\/pre>/)[1];
const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

test('Trang sao chép: code trong trang giống hệt tệp nguồn, ký tự < > & đã được mã hóa an toàn', () => {
  assert.equal(unescape(codeOnly), sample);
  assert.ok(!codeOnly.includes('<'));
  assert.ok(!html.slice(html.indexOf('<code id="code">'), html.indexOf('</code></pre>')).includes('</script>'));
});

test('Trang sao chép: tên, số dòng, hai nút Sao chép (đầu và cuối), có cách dự phòng khi trình duyệt chặn', () => {
  assert.ok(html.includes('<title>Code ham-thu</title>'));
  assert.ok(html.includes('<meta name="claude:viewport-fit-sides" content="cover">'));
  assert.ok(html.includes('4 dòng'));
  assert.equal((html.match(/data-copy="/g) || []).length, 2);
  assert.ok(html.includes('navigator.clipboard.writeText(text)'));
  assert.ok(html.includes("document.execCommand('copy')"));
  assert.ok(html.includes('Ctrl+C'));
});

test('Trang sao chép: lề hai bên theo vùng an toàn, màu theo biến cho cả giao diện sáng và tối', () => {
  assert.ok(html.includes('padding-left: max(16px, env(safe-area-inset-left, 0px))'));
  assert.ok(html.includes('padding-right: max(16px, env(safe-area-inset-right, 0px))'));
  assert.ok(html.includes('@media (prefers-color-scheme: dark)'));
  assert.ok(html.includes(':root[data-theme="dark"]'));
  assert.ok(html.includes('background: var(--bg)'));
});
