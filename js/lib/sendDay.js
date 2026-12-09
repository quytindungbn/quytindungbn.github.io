export const SEND_DAY_MIN = 1;
export const SEND_DAY_MAX = 30;

export function sendDayDecision(raw, saved) {
  const text = String(raw ?? '').trim();
  const day = Number(text);
  if (!text || !Number.isInteger(day) || day < SEND_DAY_MIN || day > SEND_DAY_MAX) return { action: 'revert' };
  return String(day) === String(saved ?? '') ? { action: 'same', day } : { action: 'save', day };
}
