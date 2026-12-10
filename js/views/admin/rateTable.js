import * as S from '../../state.js';
import { vnNow } from '../../lib/vnTime.js';
import { icon } from '../../icons.js';
import { toast } from '../../components/toast.js';
import { openModal, confirmDialog } from '../../components/modal.js';
import { escapeHtml, maskViDate, toDateInputValue } from '../../utils.js';
import { rateRowStates, checkRateDraft, rowsAfterSave, rowsAfterDelete, rateDeleteNote, parseMonthsText, todayIsoOf, isoToVi, viToIso, rateBulkListHtml } from '../../lib/rateTable.js';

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

const BULK_FIXED = [6, 12, 24];
const BULK_MONTHS = [3, 6, 12, 24];
const bulkChip = (on, attrs, label) => `<button type="button" class="${on ? 'on' : ''}" ${attrs}>${label}</button>`;

export function mountRateTable(root) {
  const card = root.querySelector('#rt-card');
  if (!card) return;
  let editFrom = null;
  let draft = null;
  let busy = false;
  // Điều chỉnh hàng loạt: fixed = 'keep' | 'none' | số tháng; months = 'keep' | số tháng
  const bulk = { open: false, rate: '', cls: 'all', from: '', to: '', fixed: 'keep', fixedOther: false, months: 'keep', monthsOther: false, error: '' };

  function bulkRate() {
    const t = String(bulk.rate || '').trim().replace(',', '.');
    if (t === '') return { ok: true, rate: null };
    const n = Number(t);
    return n > 0 && n < 100 ? { ok: true, rate: Math.round(n * 10000) / 10000 } : { ok: false, rate: null };
  }
  // Khoảng ngày vay (ô nhập dạng ngày/tháng/năm; để trống = không giới hạn)
  function bulkDates() {
    const parse = (text) => { const t = String(text || '').trim(); if (!t) return { iso: '' }; const iso = viToIso(t); return iso ? { iso } : { bad: true }; };
    const a = parse(bulk.from);
    const b = parse(bulk.to);
    if (a.bad) return { ok: false, message: 'Ngày vay "từ ngày" chưa đúng (dạng ngày/tháng/năm).' };
    if (b.bad) return { ok: false, message: 'Ngày vay "đến ngày" chưa đúng (dạng ngày/tháng/năm).' };
    if (a.iso && b.iso && a.iso > b.iso) return { ok: false, message: 'Ngày vay "từ ngày" phải trước hoặc bằng "đến ngày".' };
    return { ok: true, from: a.iso, to: b.iso };
  }
  function bulkFilter() {
    const r = bulkRate();
    if (!r.ok) return { ok: false, message: 'Lãi suất cần lọc phải lớn hơn 0 và nhỏ hơn 100.' };
    const d = bulkDates();
    if (!d.ok) return { ok: false, message: d.message };
    return { ok: true, rate: r.rate, from: d.from, to: d.to, filter: { rate: r.rate, cls: bulk.cls, from: d.from, to: d.to } };
  }
  const bulkFixedMonths = () => (bulk.fixed === 'keep' ? undefined : bulk.fixed === 'none' ? null : bulk.fixed);
  const bulkMonths = () => (bulk.months === 'keep' ? undefined : bulk.months);

  function bulkInfo() {
    const f = bulkFilter();
    const nothing = bulk.fixed === 'keep' && bulk.months === 'keep';
    if (!f.ok) return { canApply: false, label: 'Áp dụng', html: f.message };
    const { count, skipped } = S.rateBulkPreview(f.filter);
    const skip = skipped ? ` (bỏ qua ${skipped} hợp đồng đã tắt điều chỉnh)` : '';
    const html = count
      ? `Sẽ áp cho <b>${count} hợp đồng</b>${skip}.${nothing ? ' Chọn ít nhất một mục cần đổi.' : ''} <button type="button" class="rt-link rt-bk-view" data-bk-view>Xem danh sách ›</button>`
      : `Chưa có hợp đồng nào khớp bộ lọc này${skip}.`;
    return { canApply: count > 0 && !nothing, count, label: count ? `Áp dụng cho ${count} hợp đồng` : 'Áp dụng', html };
  }

  function bulkHtml() {
    const head = `<button type="button" class="rt-bulk-h" id="rt-bulk-toggle" aria-expanded="${bulk.open}" aria-controls="rt-bulk-b"><span class="rt-bulk-ic">${icon('users')}</span><span class="rt-bulk-t"><b>Điều chỉnh hàng loạt</b><small>Đổi kỳ cố định và kỳ điều chỉnh cho nhiều hợp đồng cùng lúc<span class="lg">, theo lãi suất hoặc tài sản bảo đảm</span></small></span><span class="rt-bulk-chev">${icon('chevronDown')}</span></button>`;
    if (!bulk.open) return head;
    const info = bulkInfo();
    const fixedOn = (v) => !bulk.fixedOther && bulk.fixed === v;
    const fixedChips = bulkChip(fixedOn('keep'), 'data-bk-f="keep"', 'Giữ nguyên') + bulkChip(fixedOn('none'), 'data-bk-f="none"', 'Không cố định')
      + BULK_FIXED.map((n) => bulkChip(fixedOn(n), `data-bk-f="${n}"`, n)).join('') + bulkChip(bulk.fixedOther, 'data-bk-f-other', 'Khác')
      + (bulk.fixedOther ? `<span class="rp-oth"><input data-bk-f-custom inputmode="numeric" maxlength="3" value="${bulk.fixed}" aria-label="Số tháng cố định lãi suất"/><em>tháng</em></span>` : '');
    const monthsOn = (v) => !bulk.monthsOther && bulk.months === v;
    const monthChips = bulkChip(monthsOn('keep'), 'data-bk-m="keep"', 'Giữ nguyên')
      + BULK_MONTHS.map((n) => bulkChip(monthsOn(n), `data-bk-m="${n}"`, n)).join('') + bulkChip(bulk.monthsOther, 'data-bk-m-other', 'Khác')
      + (bulk.monthsOther ? `<span class="rp-oth"><input data-bk-m-custom inputmode="numeric" maxlength="3" value="${bulk.months}" aria-label="Số tháng điều chỉnh"/><em>tháng</em></span>` : '');
    const dateInput = (which, ph) => `<span class="rt-in date"><input data-bk-d="${which}" value="${escapeHtml(bulk[which])}" inputmode="numeric" maxlength="10" autocomplete="off" placeholder="${ph}" aria-label="Ngày vay ${ph}"/><button type="button" class="rt-cal" data-bk-cal="${which}" aria-label="Chọn ngày trên lịch">${icon('calendar')}</button><input type="date" class="rt-native" data-bk-native="${which}" tabindex="-1" aria-hidden="true"/></span>`;
    const clsChips = [['all', 'Tất cả'], ['secured', 'Có TSBĐ'], ['unsecured', 'Không TSBĐ']].map(([v, l]) => bulkChip(bulk.cls === v, `data-bk-cls="${v}"`, l)).join('');
    return `${head}<div class="rt-bulk-b" id="rt-bulk-b">
      <div class="rt-bulk-sec"><div class="rt-bulk-hd">Áp cho hợp đồng có</div>
        <div class="rt-bulk-flt">
          <label class="rt-bulk-f"><small>Lãi suất trong file</small><span class="rt-in sm"><input data-bk-rate value="${escapeHtml(bulk.rate)}" inputmode="decimal" autocomplete="off" placeholder="mọi mức" aria-label="Lãi suất trong file cần lọc, để trống là mọi mức"/><em>%</em></span></label>
          <div class="rt-bulk-f"><small>Tài sản bảo đảm</small><div class="rp-chips">${clsChips}</div></div>
          <div class="rt-bulk-f"><small>Ngày vay</small><div class="rt-bulk-range">${dateInput('from', 'từ ngày')}<em>đến</em>${dateInput('to', 'đến ngày')}</div></div>
        </div></div>
      <div class="rt-bulk-sec"><div class="rt-bulk-hd">Đổi thành</div>
        <div><div class="rp-lb"><span>Cố định lãi suất trong bao nhiêu tháng đầu</span></div><div class="rp-chips">${fixedChips}</div></div>
        <div><div class="rp-lb"><span>Mỗi bao nhiêu tháng kể từ ngày vay</span></div><div class="rp-chips">${monthChips}</div></div>
      </div>
      <p class="rp-note" id="rt-bulk-note">${icon('info')}<span>${info.html}</span></p>
      <p class="rp-err" id="rt-bulk-err" role="alert"${bulk.error ? '' : ' hidden'}>${escapeHtml(bulk.error)}</p>
      <div class="rp-ft"><button type="button" class="btn btn-primary btn-sm" data-bk-apply${info.canApply ? '' : ' disabled'}>${info.label}</button></div>
    </div>`;
  }

  function drawBulk() {
    const box = card.querySelector('#rt-bulk');
    if (!box) return;
    box.classList.toggle('open', bulk.open);
    box.innerHTML = bulkHtml();
  }

  function refreshBulkPreview() {
    const info = bulkInfo();
    const note = card.querySelector('#rt-bulk-note span'); if (note) note.innerHTML = info.html;
    const btn = card.querySelector('[data-bk-apply]'); if (btn) { btn.disabled = !info.canApply; btn.textContent = info.label; }
  }

  function bulkFilterText(f) {
    const range = f.from || f.to ? `, ngày vay ${f.from ? `từ <b>${isoToVi(f.from)}</b>` : ''}${f.from && f.to ? ' ' : ''}${f.to ? `đến <b>${isoToVi(f.to)}</b>` : ''}` : '';
    return `${f.rate !== null ? `lãi suất trong file <b>${f.rate}%</b>` : 'mọi mức lãi suất'}, ${bulk.cls === 'secured' ? 'có tài sản bảo đảm' : bulk.cls === 'unsecured' ? 'không có tài sản bảo đảm' : 'mọi loại tài sản'}${range}`;
  }

  async function runBulkApply(f, months, fixedMonths) {
    busy = true; card.classList.add('is-busy');
    try {
      const res = await S.saveRateBulk({ rate: f.rate, cls: bulk.cls, from: f.from, to: f.to, months, fixedMonths });
      toast(`Đã điều chỉnh ${res.count} hợp đồng`, 'success');
      Object.assign(bulk, { fixed: 'keep', fixedOther: false, months: 'keep', monthsOther: false, error: '' });
    } catch (err) {
      bulk.error = err.message || 'Không điều chỉnh được, thử lại sau.';
      toast(bulk.error, 'error');
    } finally {
      busy = false;
      draw();
    }
  }

  // Xem lại danh sách hợp đồng sẽ được điều chỉnh (từ dòng "Sẽ áp cho N hợp đồng")
  function openBulkList() {
    const f = bulkFilter();
    if (!f.ok) return;
    const list = S.rateBulkList(f.filter);
    openModal({
      title: `Hợp đồng sẽ được điều chỉnh (${list.used.length})`,
      sheetClass: 'rt-bl-sheet',
      bodyHtml: `<p class="text-sm text-muted mb-8">Bộ lọc: ${bulkFilterText(f)}</p>${rateBulkListHtml(list)}`,
    });
  }

  function bulkApply() {
    const f = bulkFilter();
    const info = bulkInfo();
    if (!f.ok || !info.canApply || busy) return;
    const fixedMonths = bulkFixedMonths();
    const months = bulkMonths();
    const lines = [];
    if (fixedMonths !== undefined) lines.push(fixedMonths ? `Cố định lãi suất <b>${fixedMonths} tháng</b> đầu` : 'Bỏ cố định lãi suất (không cố định)');
    if (months !== undefined) lines.push(`Điều chỉnh mỗi <b>${months} tháng</b> kể từ ngày vay`);
    const list = S.rateBulkList(f.filter);
    openModal({
      title: 'Điều chỉnh hàng loạt',
      sheetClass: 'rt-bl-sheet',
      bodyHtml: `<div class="rt-cf">
        <p>Áp dụng cho <button type="button" class="rt-cf-n" data-cf-toggle title="Bấm để xem danh sách">${info.count} hợp đồng</button> (${bulkFilterText(f)}):</p>
        <ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul>
        <p>Cách tính lãi của các hợp đồng này đổi ngay. Hợp đồng đã tắt điều chỉnh, sổ tiết kiệm và hợp đồng đã tất toán không bị đổi.</p>
        <button type="button" class="rt-link rt-cf-view" data-cf-toggle aria-expanded="false">Xem danh sách ${info.count} hợp đồng<span class="chev">${icon('chevronDown')}</span></button>
        <div class="rt-cf-list">${rateBulkListHtml(list)}</div>
      </div>`,
      footHtml: `<button class="btn btn-outline btn-block" data-cancel>Hủy</button><button class="btn btn-primary btn-block" data-ok>Áp dụng cho ${info.count} hợp đồng</button>`,
      onMount(root, closeFn) {
        const view = root.querySelector('.rt-cf-view');
        const box = root.querySelector('.rt-cf-list');
        root.querySelectorAll('[data-cf-toggle]').forEach((btn) => btn.addEventListener('click', () => {
          const open = !box.classList.contains('open');
          box.classList.toggle('open', open);
          view.classList.toggle('open', open);
          view.setAttribute('aria-expanded', String(open));
        }));
        root.querySelector('[data-cancel]').addEventListener('click', closeFn);
        root.querySelector('[data-ok]').addEventListener('click', () => { closeFn(); runBulkApply(f, months, fixedMonths); });
      },
    });
  }

  function bulkClick(t) {
    if (t.closest('#rt-bulk-toggle')) { bulk.open = !bulk.open; drawBulk(); return; }
    if (t.closest('[data-bk-view]')) { openBulkList(); return; }
    const cal = t.closest('[data-bk-cal]');
    if (cal) {
      const native = card.querySelector(`[data-bk-native="${cal.dataset.bkCal}"]`);
      if (!native) return;
      native.value = viToIso(bulk[cal.dataset.bkCal]) || toDateInputValue(vnNow());
      try { if (native.showPicker) native.showPicker(); else { native.focus(); native.click(); } } catch { native.focus(); }
      return;
    }
    const cls = t.closest('[data-bk-cls]');
    if (cls) { bulk.cls = cls.dataset.bkCls; bulk.error = ''; drawBulk(); return; }
    const f = t.closest('[data-bk-f]');
    if (f) { const v = f.dataset.bkF; bulk.fixed = v === 'keep' || v === 'none' ? v : Number(v); bulk.fixedOther = false; bulk.error = ''; drawBulk(); return; }
    if (t.closest('[data-bk-f-other]')) { bulk.fixedOther = true; if (typeof bulk.fixed !== 'number') bulk.fixed = 12; bulk.error = ''; drawBulk(); card.querySelector('[data-bk-f-custom]')?.focus(); return; }
    const m = t.closest('[data-bk-m]');
    if (m) { const v = m.dataset.bkM; bulk.months = v === 'keep' ? v : Number(v); bulk.monthsOther = false; bulk.error = ''; drawBulk(); return; }
    if (t.closest('[data-bk-m-other]')) { bulk.monthsOther = true; if (typeof bulk.months !== 'number') bulk.months = 12; bulk.error = ''; drawBulk(); card.querySelector('[data-bk-m-custom]')?.focus(); return; }
    if (t.closest('[data-bk-apply]')) bulkApply();
  }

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
      <div class="rt-bulk${bulk.open ? ' open' : ''}" id="rt-bulk">${bulkHtml()}</div>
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
    if (t.closest('#rt-bulk')) { bulkClick(t); return; }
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
      native.value = viToIso(draft?.from) || toDateInputValue(vnNow());
      try { if (native.showPicker) native.showPicker(); else { native.focus(); native.click(); } } catch { native.focus(); }
      return;
    }
    if (t.closest('#rt-soon-open')) upcomingModal();
  });

  card.addEventListener('input', (e) => {
    if (e.target.matches('[data-bk-rate]')) { bulk.rate = e.target.value; bulk.error = ''; refreshBulkPreview(); return; }
    if (e.target.matches('[data-bk-d]')) {
      const masked = maskViDate(e.target.value);
      if (masked !== e.target.value) e.target.value = masked;
      bulk[e.target.dataset.bkD] = masked; bulk.error = ''; refreshBulkPreview();
      return;
    }
    const f = e.target.closest('[data-rt-f]');
    if (!f || !draft) return;
    if (f.dataset.rtF === 'from') { const masked = maskViDate(f.value); if (masked !== f.value) f.value = masked; }
    draft[f.dataset.rtF] = f.value;
    if (draft.error) { draft.error = ''; card.querySelector('.rt-err')?.remove(); }
  });

  card.addEventListener('change', async (e) => {
    const bkNative = e.target.closest('[data-bk-native]');
    if (bkNative) {
      const [y, m, d] = bkNative.value.split('-');
      if (y) {
        const which = bkNative.dataset.bkNative;
        bulk[which] = `${d}/${m}/${y}`;
        const input = card.querySelector(`[data-bk-d="${which}"]`);
        if (input) input.value = bulk[which];
        bulk.error = ''; refreshBulkPreview();
      }
      return;
    }
    if (e.target.matches('[data-bk-f-custom], [data-bk-m-custom]')) {
      const isFixed = e.target.matches('[data-bk-f-custom]');
      const m = parseMonthsText(e.target.value);
      if (m == null) { bulk.error = 'Số tháng phải từ 1 đến 120.'; drawBulk(); return; }
      if (isFixed) bulk.fixed = m; else bulk.months = m;
      bulk.error = ''; drawBulk();
      return;
    }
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
    if (e.target.matches('[data-bk-rate], [data-bk-d], [data-bk-f-custom], [data-bk-m-custom]')) { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } return; }
    if (e.target.closest('[data-rt-f]')) {
      if (e.key === 'Enter') { e.preventDefault(); saveRow(); }
      else if (e.key === 'Escape') { editFrom = null; draft = null; draw(); }
    } else if (e.target.id === 'rt-months' && e.key === 'Enter') e.target.blur();
  });

  draw();
}
