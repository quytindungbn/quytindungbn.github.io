// Gắn nút In và ảnh logo cho cửa sổ in từ cửa sổ gốc (CSP không cho onclick/onerror trong HTML).
export function bindPrintPage(page) {
  try {
    const doc = page.document;
    const btn = doc.querySelector('.toolbar button');
    if (btn) btn.addEventListener('click', () => page.print());
    doc.querySelectorAll('img.logo').forEach((img) => {
      const hide = () => { img.hidden = true; };
      img.addEventListener('error', hide);
      if (img.complete && img.naturalWidth === 0) hide();
    });
  } catch { /* cửa sổ in đã đóng */ }
}
