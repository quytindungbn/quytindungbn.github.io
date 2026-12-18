// Canh khởi động (script thường, chạy trước app): quá 25 giây app chưa mở thì tự tải lại 1 lần, vẫn chưa được thì hiện nút "Tải lại" (docs mục 10.191).
(function () {
  var RETRY_KEY = 'qtd-boot-retry';
  var WAIT_MS = 25000;
  function session(fn) { try { return fn(window.sessionStorage); } catch (e) { return null; } }
  function reload() { session(function (s) { s.removeItem(RETRY_KEY); }); window.location.reload(); }
  function reloadButton() {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'Tải lại';
    b.style.cssText = 'margin-top:14px;padding:10px 22px;border:0;border-radius:10px;background:#0f6f61;color:#fff;font:600 15px sans-serif;cursor:pointer';
    b.addEventListener('click', reload);
    return b;
  }
  function showStuck() {
    var root = document.getElementById('root');
    if (!root || window.__qtdBooted) return;
    var box = document.createElement('div');
    box.style.cssText = 'display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;padding:0 24px;text-align:center;color:#3b4540;font:15px/1.5 sans-serif';
    var t = document.createElement('div');
    t.style.cssText = 'font-weight:700;font-size:17px;margin-bottom:6px';
    t.textContent = 'Chưa mở được ứng dụng';
    var d = document.createElement('div');
    d.textContent = 'Mạng đang chậm hoặc bị gián đoạn. Kiểm tra wifi/4G rồi bấm Tải lại.';
    box.appendChild(t); box.appendChild(d); box.appendChild(reloadButton());
    root.innerHTML = '';
    root.appendChild(box);
  }
  window.__qtdBootError = function (message) {
    if (document.getElementById('qtd-boot-error')) return;
    var bar = document.createElement('div');
    bar.id = 'qtd-boot-error';
    bar.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom, 0px));z-index:9999;display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 14px;border-radius:12px;background:#8a1f1f;color:#fff;font:14px/1.4 sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25)';
    var m = document.createElement('div');
    m.style.cssText = 'flex:1 1 200px;min-width:0';
    m.textContent = message;
    var b = reloadButton();
    b.style.marginTop = '0';
    b.style.background = '#fff';
    b.style.color = '#8a1f1f';
    bar.appendChild(m); bar.appendChild(b);
    document.body.appendChild(bar);
  };
  window.__qtdBootDone = function () {
    window.__qtdBooted = true;
    session(function (s) { s.removeItem(RETRY_KEY); });
  };
  setTimeout(function () {
    if (window.__qtdBooted) return;
    var retried = session(function (s) { return s.getItem(RETRY_KEY); });
    if (!retried && session(function (s) { s.setItem(RETRY_KEY, '1'); return true; })) { window.location.reload(); return; }
    showStuck();
  }, WAIT_MS);
})();
