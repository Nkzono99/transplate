export interface InteractionSettings {
  mouse: 'right-flip' | 'left-flip' | 'shift-flip';
  keyboard: boolean;
  previous: string;
  next: string;
  flip: string;
  focus: string;
  flag: string;
  nextFlag: string;
  /** Hides or shows the colour marks (unread, comments, flags, changes). */
  markers: string;
  /** Works anywhere in the window, like the focus key. */
  sync: string;
}
export const defaultInteraction: InteractionSettings = { mouse: 'right-flip', keyboard: true, previous: 'ArrowUp', next: 'ArrowDown', flip: 'Tab', focus: 'Ctrl+Shift+KeyF', flag: 'KeyF', nextFlag: 'KeyN', markers: 'KeyM', sync: 'F5' };
export function readInteraction(raw: string | null): InteractionSettings {
  try {
    const value = JSON.parse(raw ?? '{}');
    const result = { ...defaultInteraction };
    if (['right-flip', 'left-flip', 'shift-flip'].includes(value.mouse)) result.mouse = value.mouse;
    if (typeof value.keyboard === 'boolean') result.keyboard = value.keyboard;
    for (const key of ['previous', 'next', 'flip', 'focus'] as const) if (typeof value[key] === 'string' && validShortcut(value[key], key === 'focus')) result[key] = value[key];
    const assigned = new Set([result.previous, result.next, result.flip, result.focus]);
    if (assigned.size !== 4) return defaultInteraction;
    if (typeof value.flag === 'string' && (value.flag === '' || validShortcut(value.flag))) result.flag = value.flag;
    if (assigned.has(result.flag)) result.flag = '';
    if (typeof value.nextFlag === 'string' && (value.nextFlag === '' || validShortcut(value.nextFlag))) result.nextFlag = value.nextFlag;
    if (assigned.has(result.nextFlag) || result.nextFlag === result.flag) result.nextFlag = '';
    if (typeof value.markers === 'string' && (value.markers === '' || validShortcut(value.markers))) result.markers = value.markers;
    if (assigned.has(result.markers) || [result.flag, result.nextFlag].includes(result.markers)) result.markers = '';
    if (typeof value.sync === 'string' && (value.sync === '' || validShortcut(value.sync))) result.sync = value.sync;
    if (result.sync && (assigned.has(result.sync) || [result.flag, result.nextFlag, result.markers].includes(result.sync))) result.sync = '';
    return result;
  } catch { return defaultInteraction; }
}
export function shortcut(event: Pick<KeyboardEvent, 'code' | 'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>) {
  const code = event.code || event.key;
  if (/^(?:Control|Alt|Shift|Meta)(?:Left|Right)?$/.test(code)) return '';
  return [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Meta', code].filter(Boolean).join('+');
}
export function validShortcut(value: string, focus = false) {
  return /^(?:(?:Ctrl|Alt|Shift|Meta)\+)*(?:Key[A-Z]|Digit\d|Arrow(?:Up|Down|Left|Right)|Tab|Enter|Space|F(?:[1-9]|1[0-2])|Home|End|PageUp|PageDown)$/.test(value)
    && (!focus || /(?:Ctrl|Alt|Meta)\+/.test(value)) && !['Ctrl+KeyO', 'Meta+KeyO', 'Alt+F4'].includes(value)
    && !(focus && /(?:Ctrl|Meta)\+.*Enter$/.test(value));
}
export function shortcutLabel(value: string) { return value.replace(/Key|Digit/g, '').replace('ArrowUp', '↑').replace('ArrowDown', '↓').replace('ArrowLeft', '←').replace('ArrowRight', '→').replace(/\+/g, '＋'); }
export function mouseFlips(mode: InteractionSettings['mouse'], right: boolean, shift: boolean) { return shift || (mode === 'right-flip' && right) || (mode === 'left-flip' && !right); }
export function selectionContainsPoint(selection: Selection | null, x: number, y: number) {
  return !!selection?.rangeCount && !selection.isCollapsed && [...selection.getRangeAt(0).getClientRects()].some(rect => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom);
}

export function revealSentence(area: HTMLElement, top: number, bottom: number) {
  const viewportTop = area.getBoundingClientRect().top + area.clientTop;
  const height = area.clientHeight;
  const margin = Math.min(120, height * .2);
  const sentenceHeight = Math.min(bottom - top, height - 2 * margin);
  const offset = top - viewportTop;
  if (offset < margin || offset + sentenceHeight > height - margin) {
    area.scrollBy({ top: offset + (sentenceHeight - height) / 2, behavior: 'instant' });
  }
}
