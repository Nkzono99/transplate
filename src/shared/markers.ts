/** Which colour marks the manuscript shows. `hidden` hides them all at once and keeps the choice of kinds for later. */
export type MarkerKind = 'unread' | 'comments' | 'flags' | 'pulled' | 'revision';
export type MarkerVisibility = Record<MarkerKind, boolean> & { hidden: boolean };
export const markerKinds: MarkerKind[] = ['unread', 'comments', 'flags', 'pulled', 'revision'];
export const defaultMarkers: MarkerVisibility = { hidden: false, unread: true, comments: true, flags: true, pulled: true, revision: true };

export function readMarkers(raw: string | null): MarkerVisibility {
  try {
    const value = JSON.parse(raw ?? '{}');
    const result = { ...defaultMarkers };
    for (const key of ['hidden', ...markerKinds] as const) if (typeof value?.[key] === 'boolean') result[key] = value[key];
    return result;
  } catch { return defaultMarkers; }
}

export const showsMarker = (markers: MarkerVisibility, kind: MarkerKind) => !markers.hidden && markers[kind];

/** Review masks hold a flag in bit 1 and a change brought in by Pull in bit 2; keep only the bits shown. */
export function filterReviewMasks(masks: ReadonlyMap<string, string> | undefined, flags: boolean, pulled: boolean) {
  const keep = (flags ? 1 : 0) | (pulled ? 2 : 0);
  if (!masks || keep === 3) return masks;
  if (!keep) return;
  const result = new Map<string, string>();
  for (const [id, mask] of masks) {
    const shown = [...mask].map(bit => String(Number(bit) & keep)).join('');
    if (/[^0]/.test(shown)) result.set(id, shown);
  }
  return result.size ? result : undefined;
}
