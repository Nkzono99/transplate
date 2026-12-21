import { useRef } from 'react';
import type React from 'react';

/**
 * iPadOS Safari sometimes drops the click after a tap on a bar with touch-action set (fingers and Apple Pencil alike),
 * so a button there could need several taps. Touch and pen taps press the button on pointerup instead, and the click
 * Safari may still send afterwards is swallowed so the button acts once. Mouse clicks are left alone.
 */
export function useImmediateTaps() {
  const tap = useRef<{ id: number; button: HTMLButtonElement; x: number; y: number }>(undefined);
  const pressing = useRef(false);
  const swallowUntil = useRef(-Infinity);
  return {
    onPointerDown(event: React.PointerEvent<HTMLElement>) {
      const button = event.pointerType === 'mouse' || !event.isPrimary ? null : (event.target as Element).closest<HTMLButtonElement>('button');
      tap.current = button && event.currentTarget.contains(button) ? { id: event.pointerId, button, x: event.clientX, y: event.clientY } : undefined;
    },
    onPointerUp(event: React.PointerEvent<HTMLElement>) {
      const current = tap.current;
      if (current?.id !== event.pointerId) return;
      tap.current = undefined;
      const { button } = current;
      if (Math.hypot(event.clientX - current.x, event.clientY - current.y) > 10 || button.disabled || !button.isConnected) return;
      swallowUntil.current = performance.now() + 800;
      pressing.current = true;
      try { button.click(); } finally { pressing.current = false; }
    },
    onPointerCancel(event: React.PointerEvent<HTMLElement>) {
      if (tap.current?.id === event.pointerId) tap.current = undefined;
    },
    onClickCapture(event: React.MouseEvent<HTMLElement>) {
      if (pressing.current || performance.now() > swallowUntil.current) return;
      event.preventDefault(); event.stopPropagation();
    },
  };
}
