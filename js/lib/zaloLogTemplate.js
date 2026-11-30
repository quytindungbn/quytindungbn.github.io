const AUTO_TRIGGER_KINDS = ['lai_hang_thang_auto', 'lai_hang_thang_custom_day'];

export function logTemplateKind(log, org) {
  if (log?.kind === 'den_han' || log?.kind === 'lai_hang_thang') return log.kind;
  const used = String(log?.templateId || '').trim();
  const due = String(org?.zaloTemplateDueId || '').trim();
  const interest = String(org?.zaloTemplateInterestId || '').trim();
  if (AUTO_TRIGGER_KINDS.includes(log?.kind) && used && used === due && used !== interest) return 'den_han';
  return 'lai_hang_thang';
}
