import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const viNumber = (n) => n.toLocaleString('vi-VN');

export function codePageHtml({ code, name, eyebrow = 'Supabase · Edge Function', hint = '' }) {
  const lineCount = code.split('\n').length - (code.endsWith('\n') ? 1 : 0);
  const kb = Math.max(1, Math.round(Buffer.byteLength(code, 'utf8') / 1024));
  const lede = hint || `Dán vào Supabase, mở đúng hàm ${name}, xóa hết code cũ rồi dán code này và bấm Deploy.`;
  const bar = (id) => `<div class="bar">
      <button type="button" class="copy" data-copy="${id}"><svg class="ic-copy" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg><svg class="ic-done" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" hidden><path d="M5 12.5l4.5 4.5L19 7.5"/></svg><span class="lbl">Sao chép toàn bộ code</span></button>
      <span class="meta">${viNumber(lineCount)} dòng · ${kb} KB</span>
      <span class="status" id="status-${id}" role="status" aria-live="polite"></span>
    </div>`;
  return `<title>Code ${escapeHtml(name)}</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap">
<style>
  /* Một cột: nút Sao chép lớn ở đầu và cuối, khung code cuộn ngang bên trong */
  :root {
    --bg: #eef3f0; --surface: #ffffff; --line: #d3dfd8; --fg: #17302c; --muted: #566a62;
    --accent: #0c4a3f; --accent-fg: #ffffff; --accent-hover: #09372f; --done: #0f7a5c; --done-fg: #ffffff;
    --code-bg: #f7faf8; --code-fg: #1b2c27; --focus: #b88a2a;
    --font-ui: 'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
    --font-code: ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace;
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --bg: #0e1613; --surface: #15211d; --line: #263a33; --fg: #e4eee9; --muted: #9bb1a8;
      --accent: #62c9a9; --accent-fg: #06241b; --accent-hover: #7bd7ba; --done: #8fe3c6; --done-fg: #06241b;
      --code-bg: #0f1a16; --code-fg: #d6e5de; --focus: #e2b64f; color-scheme: dark;
    }
  }
  :root[data-theme="dark"] {
    --bg: #0e1613; --surface: #15211d; --line: #263a33; --fg: #e4eee9; --muted: #9bb1a8;
    --accent: #62c9a9; --accent-fg: #06241b; --accent-hover: #7bd7ba; --done: #8fe3c6; --done-fg: #06241b;
    --code-bg: #0f1a16; --code-fg: #d6e5de; --focus: #e2b64f; color-scheme: dark;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.55 var(--font-ui); padding-block: 28px 40px; padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); }
  .wrap { max-width: 1080px; margin: 0 auto; display: grid; gap: 16px; }
  .wrap > * { min-width: 0; }
  .eyebrow { margin: 0; font-size: 11.5px; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: var(--muted); }
  h1 { margin: 4px 0 8px; font: 600 clamp(1.35rem, 4.4vw, 1.9rem)/1.2 var(--font-code); letter-spacing: -.01em; overflow-wrap: anywhere; text-wrap: balance; }
  .lede { margin: 0; max-width: 62ch; color: var(--muted); }
  .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 16px; }
  .copy { display: inline-flex; align-items: center; gap: 10px; min-height: 48px; padding: 0 22px; border: 0; border-radius: 12px; background: var(--accent); color: var(--accent-fg); font: 600 16px/1 var(--font-ui); cursor: pointer; }
  .copy:hover { background: var(--accent-hover); }
  .copy[data-done="true"] { background: var(--done); color: var(--done-fg); }
  .copy svg { width: 20px; height: 20px; flex: none; }
  .copy:focus-visible, .code:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
  .meta { color: var(--muted); font-size: 13px; font-variant-numeric: tabular-nums; }
  .status { flex: 1 1 260px; min-width: 0; font-size: 14px; }
  .code { max-width: 100%; overflow-x: auto; border: 1px solid var(--line); border-radius: 12px; background: var(--code-bg); }
  .code pre { margin: 0; padding: 16px 18px; width: max-content; min-width: 100%; font: 12.5px/1.6 var(--font-code); color: var(--code-fg); tab-size: 2; white-space: pre; }
  @media (prefers-reduced-motion: no-preference) { .copy { transition: background-color .15s ease; } }
</style>
<main class="wrap">
  <header>
    <p class="eyebrow">${escapeHtml(eyebrow)}</p>
    <h1>${escapeHtml(name)}</h1>
    <p class="lede">${escapeHtml(lede)}</p>
  </header>
  ${bar('top')}
  <div class="code" id="codebox" tabindex="0" role="region" aria-label="Mã nguồn ${escapeHtml(name)}"><pre><code id="code">${escapeHtml(code)}</code></pre></div>
  ${bar('bottom')}
</main>
<script>
(function () {
  var code = document.getElementById('code');
  var text = code.textContent;
  var lines = text.split('\\n').length - (text.charAt(text.length - 1) === '\\n' ? 1 : 0);
  var timer = null;

  function selectAll() {
    var range = document.createRange();
    range.selectNodeContents(code);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function setDone(on) {
    document.querySelectorAll('.copy').forEach(function (b) {
      b.dataset.done = on ? 'true' : 'false';
      b.querySelector('.ic-copy').toggleAttribute('hidden', on);
      b.querySelector('.ic-done').toggleAttribute('hidden', !on);
      b.querySelector('.lbl').textContent = on ? 'Đã sao chép' : 'Sao chép toàn bộ code';
    });
  }

  function say(id, msg) {
    document.querySelectorAll('.status').forEach(function (s) { s.textContent = s.id === 'status-' + id ? msg : ''; });
  }

  async function copyAll(id) {
    var ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) { ok = false; }
    if (!ok) {
      selectAll();
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    }
    clearTimeout(timer);
    if (ok) {
      setDone(true);
      say(id, 'Đã sao chép ' + lines.toLocaleString('vi-VN') + ' dòng. Dán vào Supabase rồi bấm Deploy.');
      timer = setTimeout(function () { setDone(false); }, 3500);
    } else {
      setDone(false);
      selectAll();
      say(id, 'Chưa tự sao chép được. Toàn bộ code đã được chọn sẵn: bấm Ctrl+C (điện thoại: giữ vào chữ rồi chọn Sao chép).');
    }
  }

  document.querySelectorAll('.copy').forEach(function (b) {
    b.addEventListener('click', function () { copyAll(b.dataset.copy); });
  });
})();
</script>
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [source, name, out, hint, eyebrow] = process.argv.slice(2);
  if (!source || !name || !out) {
    console.error('Cách dùng: node tools/code-copy-page.mjs <tệp nguồn> <tên hiển thị> <tệp .html ra> [dòng hướng dẫn] [nhãn nhỏ]');
    process.exit(1);
  }
  const code = readFileSync(source, 'utf8');
  writeFileSync(out, codePageHtml({ code, name, hint: hint || '', eyebrow: eyebrow || undefined }));
  console.log(`Đã tạo ${out} từ ${source}: ${code.split('\n').length - 1} dòng`);
}
