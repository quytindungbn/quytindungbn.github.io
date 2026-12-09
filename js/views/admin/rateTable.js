import * as S from '../../state.js';
import { icon } from '../../icons.js';
import { toast } from '../../components/toast.js';
import { openModal, confirmDialog } from '../../components/modal.js';
import { escapeHtml, maskViDate, toDateInputValue } from '../../utils.js';
import { rateRowStates, checkRateDraft, rowsAfterSave, rowsAfterDelete, rateDeleteNote, parseMonthsText, todayIsoOf, isoToVi, viToIso } from '../../lib/rateTable.js';

export function rateTableCardHtml() {
  return '<div class="card card-pad mb-16 rt" id="rt-card"></div>';
}

const SOON_DAYS = 30;

function readRowHtml(r) {
  const status = r.state === 'next' ? `<span class="rt-s next">Sắp tới · còn ${r.daysLeft} ngày</span>`
    : r.state === 'now' ? '<span class="rt-s now">Đang áp dụng</span>' : '<span class="rt-s past">Đã qua</span>';
  const edit = `<span class="rt-a"><button type="button" class="rt-ib" data-rt-edit="${r.from}" aria-label="Sửa hoặc xóa mức áp dụng từ ${isoToVi(r.from)}" title="Sửa / xóa">${icon('edit')}</button></span>`;
  return `<div class="rt-row is-${r.state}"><b class="rt-d">${isoToVi(r.from)}</b>
    <div class="rt-rr">
      <span class="rt-r"><small class="lb">Có TSBĐ</small><b class="rt-n">${r.secured}<em>%</em></b></span>
      <span class="rt-r"><small class="lb">Không TSBĐ</small><b class="rt-n">${r.unsecured}<em>%</em></b></span>
    </div>${status}${edit}</div>`;
}

function editRowHtml(draft, original) {
  const del = original ? `<button type="button" class="rt-del" data-rt-del>${icon('trash')}Xóa mức này</button>` : '';
  return `<div class="rt-row is-edit"><span class="rt-d"><span class="rt-in">
        <input data-rt-f="from" value="${escapeHtml(draft.from)}" inputmode="numeric" maxlength="10" autocomplete="off" placeholder="ngày/tháng/năm" aria-label="Áp dụng từ ngày"/>
        <button type="button" class="rt-cal" data-rt-cal aria-label="Chọn ngày trên lịch">${icon('calendar')}</button><input type="date" class="rt-native" data-rt-native tabindex="-1" aria-hidden="true"/>
      </span></span>
    <div class="rt-rr">
      <label class="rt-r"><small class="lb">Có TSBĐ</small><span class="rt-in"><input data-rt-f="secured" value="${escapeHtml(draft.secured)}" inputmode="decimal" autocomplete="off" aria-label="Lãi suất Có tài sản bảo đảm (%/năm)"/><em>%</em></span></label>
      <label class="rt-r"><small class="lb">Không TSBĐ</small><span class="rt-in"><input data-rt-f="unsecured" value="${escapeHtml(draft.unsecured)}" inputmode="decimal" autocomplete="off" aria-label="Lãi suất Không có tài sản bảo đảm (%/năm)"/><em>%</em></span></label>
    </div>
    <span class="rt-sx">${del}</span>
    <span class="rt-a"><button type="button" class="btn btn-primary btn-sm" data-rt-save>Lưu</button><button type="button" class="btn btn-outline btn-sm" data-rt-cancel>Hủy</button></span>
  </div>${draft.error ? `<div class="rt-err" role="alert">${escapeHtml(draft.error)}</div>` : ''}`;
}

function upcomingModal() {
  const list = S.listUpcomingRateChanges(SOON_DAYS);
  const rows = list.map(({ contract, customer, next, rate }) => `<tr>
      <td><b>${escapeHtml(contract.code || '')}</b></td>
      <td>${escapeHtml(customer ? customer.name : '')}</td>
      <td class="rt-m-d">${isoToVi(next.date)}<small>còn ${next.daysLeft} ngày</small></td>
      <td class="rt-m-r">${rate}% → <b>${next.newRate}%</b></td></tr>`).join('');
  openModal({
    title: 'Hợp đồng sắp điều chỉnh lãi suất',
    bodyHtml: list.length
      ? `<p class="text-sm text-muted mb-8">Các hợp đồng có lãi suất thay đổi trong ${SOON_DAYS} ngày tới (không gồm sổ tiết kiệm); hợp đồng giữ nguyên lãi suất không hiện. Mức mới lấy theo Bảng lãi suất tại ngày điều chỉnh.</p>
         <div class="rt-m-wrap"><table class="rt-m"><thead><tr><th>Số HĐ</th><th>Khách hàng</th><th>Ngày điều chỉnh</th><th>Lãi suất</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : '<p class="text-sm text-muted">Không có hợp đồng nào đổi lãi suất trong thời gian này.</p>',
  });
}

export function mountRateTable(root) {
  const card = root.querySelector('#rt-card');
  if (!card) return;
  let editFrom = null;
  let draft = null;
  let busy = false;

  const settings = () => {
    const cfg = S.getRateConfig();
    return { enabled: !cfg || cfg.enabled !== false, defaultMonths: cfg ? cfg.defaultMonths : 6 };
  };

  function draw() {
    const { enabled, defaultMonths } = settings();
    const states = rateRowStates(S.listRateRows(), todayIsoOf());
    const body = [];
    if (editFrom === '') body.push(editRowHtml(draft, null));
    for (const r of states) body.push(editFrom === r.from ? editRowHtml(draft, r) : readRowHtml(r));
    if (!states.length && editFrom !== '') body.push('<div class="rt-empty">Chưa có mức lãi suất nào. Bấm "Thêm mức lãi suất" để nhập mức đang áp dụng.</div>');
    const soon = S.listUpcomingRateChanges(SOON_DAYS).length;
    const soonHtml = enabled && states.length
      ? `<div class="rt-soon">${icon('clock')}<span>${soon ? `<b>${soon} hợp đồng</b> sẽ điều chỉnh lãi suất trong ${SOON_DAYS} ngày tới` : `Chưa có hợp đồng nào đổi lãi suất trong ${SOON_DAYS} ngày tới`}</span>${soon ? '<button type="button" class="rt-link" id="rt-soon-open"><span class="lg">Xem danh sách </span>›</button>' : ''}</div>` : '';
    card.innerHTML = `
      <div class="section-head rt-head">
        <h2><span class="rt-ico">${icon('percent')}</span>Bảng lãi suất</h2>
        <span class="rt-badge">${icon('lock')}Chỉ admin</span>
        <label class="rt-sw" title="Bật: đến ngày điều chỉnh hệ thống tự áp dụng lãi suất mới cho hợp đồng"><input type="checkbox" id="rt-enabled" ${enabled ? 'checked' : ''}/><i></i><span>Tự động điều chỉnh</span></label>
      </div>
      <p class="rt-lead">Đến kỳ, hợp đồng tự áp dụng mức mới và tính lãi theo từng giai đoạn — không cần chờ file cập nhật.</p>
      <div class="rt-tbl">
        <div class="rt-th"><span>Áp dụng từ</span><span>Có tài sản bảo đảm</span><span>Không có tài sản bảo đảm</span><span>Trạng thái</span><span></span></div>
        ${body.join('')}
      </div>
      <div class="rt-bar">
        <button type="button" class="rt-add" id="rt-add"><i>${icon('plus')}</i>Thêm mức lãi suất</button>
        <div class="rt-def"><span>Mặc định điều chỉnh mỗi</span><span class="rt-in sm"><input id="rt-months" value="${defaultMonths}" inputmode="numeric" maxlength="3" autocomplete="off" aria-label="Số tháng điều chỉnh mặc định"/><em>tháng</em></span></div>
      </div>
      <p class="rt-defnote">Mặc định chỉ áp dụng cho hợp đồng nhập mới sau này. Hợp đồng đã có trong hệ thống giữ nguyên kỳ đang dùng, đổi số này không làm đổi chúng.</p>
      <div class="rt-from"><span>Chỉ điều chỉnh các mốc từ ngày</span><span class="rt-in date"><input id="rt-apply" value="${isoToVi(S.getRateApplyFrom())}" inputmode="numeric" maxlength="10" placeholder="ngày/tháng/năm" autocomplete="off" aria-label="Ngày bắt đầu áp dụng các mốc điều chỉnh"/></span><small>Mốc điều chỉnh trước ngày này coi như đã nằm trong file (lãi hiện tại lấy đúng như file). Các ngày khách chưa trả lãi nằm trước những mốc đó vẫn tính theo từng dòng trong bảng, nếu lãi trong file khớp bảng.</small></div>
      ${soonHtml}`;
    card.classList.toggle('is-busy', busy);
  }

  async function persist(next, okMessage) {
    if (busy) return false;
    busy = true; card.classList.add('is-busy');
    try {
      await S.saveRateTable(next);
      toast(okMessage, 'success');
      return true;
    } catch (err) {
      toast(err.message || 'Không lưu được, thử lại sau.', 'error');
      return false;
    } finally {
      busy = false;
    }
  }

  function startEdit(from) {
    const rows = S.listRateRows();
    const base = rows.find((r) => r.from === from) || rows[rows.length - 1] || null;
    editFrom = from;
    draft = { from: from ? isoToVi(from) : '', secured: base ? String(base.secured) : '', unsecured: base ? String(base.unsecured) : '', error: '' };
    draw();
    const target = card.querySelector(from ? '[data-rt-f="secured"]' : '[data-rt-f="from"]');
    if (target) target.focus();
  }

  async function saveRow() {
    const rows = S.listRateRows();
    const check = checkRateDraft(draft, rows, { originalFrom: editFrom || '' });
    if (!check.ok) { draft.error = check.error; draw(); card.querySelector(`[data-rt-f="${check.field}"]`)?.focus(); return; }
    const { enabled, defaultMonths } = settings();
    const ok = await persist({ enabled, defaultMonths, rows: rowsAfterSave(rows, editFrom || '', check.row) }, 'Đã lưu mức lãi suất');
    if (ok) { editFrom = null; draft = null; }
    else if (draft) draft.error = 'Chưa lưu được — xem thông báo phía trên rồi thử lại.';
    draw();
  }

  card.addEventListener('click', (e) => {
    const t = e.target;
    const edit = t.closest('[data-rt-edit]');
    if (edit) { startEdit(edit.dataset.rtEdit); return; }
    if (t.closest('#rt-add')) { if (editFrom !== '') startEdit(''); return; }
    if (t.closest('[data-rt-cancel]')) { editFrom = null; draft = null; draw(); return; }
    if (t.closest('[data-rt-save]')) { saveRow(); return; }
    if (t.closest('[data-rt-del]')) {
      const from = editFrom;
      const state = rateRowStates(S.listRateRows(), todayIsoOf()).find((r) => r.from === from)?.state || 'next';
      confirmDialog({
        title: 'Xóa mức lãi suất', message: `Xóa mức áp dụng từ <b>${isoToVi(from)}</b>? ${rateDeleteNote(state)}`, confirmLabel: 'Xóa', danger: true,
        async onConfirm() {
          const { enabled, defaultMonths } = settings();
          const ok = await persist({ enabled, defaultMonths, rows: rowsAfterDelete(S.listRateRows(), from) }, 'Đã xóa mức lãi suất');
          if (ok) { editFrom = null; draft = null; }
          draw();
        },
      });
      return;
    }
    if (t.closest('[data-rt-cal]')) {
      const native = card.querySelector('[data-rt-native]');
      if (!native) return;
      native.value = viToIso(draft?.from) || toDateInputValue(new Date());
      try { if (native.showPicker) native.showPicker(); else { native.focus(); native.click(); } } catch { native.focus(); }
      return;
    }
    if (t.closest('#rt-soon-open')) upcomingModal();
  });

  card.addEventListener('input', (e) => {
    if (e.target.id === 'rt-apply') { const masked = maskViDate(e.target.value); if (masked !== e.target.value) e.target.value = masked; return; }
    const f = e.target.closest('[data-rt-f]');
    if (!f || !draft) return;
    if (f.dataset.rtF === 'from') { const masked = maskViDate(f.value); if (masked !== f.value) f.value = masked; }
    draft[f.dataset.rtF] = f.value;
    if (draft.error) { draft.error = ''; card.querySelector('.rt-err')?.remove(); }
  });

  card.addEventListener('change', async (e) => {
    const native = e.target.closest('[data-rt-native]');
    if (native && draft) {
      const [y, m, d] = native.value.split('-');
      if (y) { draft.from = `${d}/${m}/${y}`; const input = card.querySelector('[data-rt-f="from"]'); if (input) input.value = draft.from; }
      return;
    }
    if (e.target.id === 'rt-enabled') {
      const { defaultMonths } = settings();
      const enabled = e.target.checked;
      const ok = await persist({ enabled, defaultMonths, rows: S.listRateRows() }, enabled ? 'Đã bật tự động điều chỉnh lãi suất' : 'Đã tắt tự động điều chỉnh lãi suất');
      if (!ok) e.target.checked = !enabled;
      draw();
      return;
    }
    if (e.target.id === 'rt-apply') {
      const raw = e.target.value.trim();
      const iso = raw ? viToIso(raw) : '';
      if (raw && !iso) { toast('Nhập ngày đúng dạng ngày/tháng/năm.', 'error'); e.target.value = isoToVi(S.getRateApplyFrom()); return; }
      if (iso === S.getRateApplyFrom()) return;
      const { enabled, defaultMonths } = settings();
      await persist({ enabled, defaultMonths, applyFrom: iso, rows: S.listRateRows() }, iso ? `Đã đặt: chỉ điều chỉnh các mốc từ ${isoToVi(iso)}` : 'Đã bỏ giới hạn ngày: điều chỉnh mọi mốc kể cả mốc đã qua');
      draw();
      return;
    }
    if (e.target.id === 'rt-months') {
      const months = parseMonthsText(e.target.value);
      const { enabled, defaultMonths } = settings();
      if (months == null) { toast('Số tháng phải từ 1 đến 120.', 'error'); e.target.value = String(defaultMonths); return; }
      if (months === defaultMonths) return;
      await persist({ enabled, defaultMonths: months, rows: S.listRateRows() }, `Đã đặt mặc định ${months} tháng cho hợp đồng nhập mới; hợp đồng đã có giữ nguyên ${defaultMonths} tháng`);
      draw();
    }
  });

  card.addEventListener('keydown', (e) => {
    if (e.target.closest('[data-rt-f]')) {
      if (e.key === 'Enter') { e.preventDefault(); saveRow(); }
      else if (e.key === 'Escape') { editFrom = null; draft = null; draw(); }
    } else if (e.target.id === 'rt-months' && e.key === 'Enter') e.target.blur();
  });

  draw();
}
