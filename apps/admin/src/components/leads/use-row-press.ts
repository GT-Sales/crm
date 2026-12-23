'use client';

import { useEffect, useRef, type MouseEvent } from 'react';

/** Further than a hand moves while clicking: the pointer was dragged. */
const DRAG_PX = 5;
/** How long the pointer rests on a row before its lead is read ahead; passing over is shorter. */
const HOVER_MS = 100;

/**
 * The pointer on a list's rows. Tells a click from dragging over a row's text
 * to select it: a click whose pointer slips a pixel or two also selects a
 * letter, so a selection alone must not stop the row from opening. And says
 * when the pointer rests on a row, so its lead can be read before the click.
 */
export function useRowPress(onHover: ((leadId: string) => void) | undefined) {
  const origin = useRef<{ x: number; y: number } | undefined>(undefined);
  const hoverTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

  function rowProps(leadId: string) {
    return {
      onMouseDown(event: MouseEvent) {
        origin.current = { x: event.clientX, y: event.clientY };
      },
      onMouseEnter() {
        window.clearTimeout(hoverTimer.current);
        if (onHover) hoverTimer.current = window.setTimeout(() => onHover(leadId), HOVER_MS);
      },
      onMouseLeave() {
        window.clearTimeout(hoverTimer.current);
      },
    };
  }

  /** Whether this click ended a drag that selected text. */
  function selectedText(event: MouseEvent): boolean {
    const from = origin.current;
    if (!from || !window.getSelection()?.toString()) return false;
    return Math.hypot(event.clientX - from.x, event.clientY - from.y) > DRAG_PX;
  }

  return { rowProps, selectedText };
}
