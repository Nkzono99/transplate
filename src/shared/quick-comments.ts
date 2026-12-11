/** Preset review comments saved with the digit keys 1–9. An empty slot leaves its key unassigned. */
export const quickCommentSlots = 9;
export const defaultQuickComments: readonly string[] = [
  '冗長です。簡潔にしてください。',
  '意味が取りにくいです。分かりやすく書き直してください。',
  '根拠または引用が必要です。',
  '日英で意味がずれています。対訳と照合してください。',
  '用語を統一してください。',
  '', '', '', '',
];

/** Each preset becomes one `%>` line, so line breaks are folded into spaces. */
export function normalizeQuickComment(value: string) {
  return value.replace(/\s+/g, ' ').trim().slice(0, 400);
}

export function readQuickComments(raw: string | null): string[] {
  try {
    const value = JSON.parse(raw ?? 'null');
    if (!Array.isArray(value)) return [...defaultQuickComments];
    return Array.from({ length: quickCommentSlots }, (_, index) => typeof value[index] === 'string' ? normalizeQuickComment(value[index]) : '');
  } catch { return [...defaultQuickComments]; }
}

/** Maps an unmodified digit shortcut such as `Digit1` or `Numpad1` to its preset slot. */
export function quickCommentSlot(shortcut: string) {
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(shortcut)?.[1];
  return digit ? Number(digit) - 1 : undefined;
}
