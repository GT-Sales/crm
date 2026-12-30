'use client';

import { useEffect, useRef, type MouseEvent } from 'react';

/** Further than a still hand moves while clicking. */
const DRAG_PX = 5;
/**
 * A click made while the pointer is still travelling moves further than that,
 * but it is let go at once and does not get far. Selecting text on purpose is
 * slower or longer.
 */
const SLIP_PX = 40;
const SLIP_MS = 250;
/** How long the pointer rests on a row before its lead is read ahead; passing over is shorter. */
const HOVER_MS = 100;

/**
 * The pointer on a list's rows. Tells a click from dragging over a row's text
 * to select it: a click whose pointer slips also selects a letter or two, so a
 * selection alone must not stop the row from opening. And says when the
 * pointer rests on a row, so its lead can be read before the click.
 */
export function useRowPress(onHover: ((leadId: string) => void) | undefined) {
  const origin = useRef<{ x: number; y: number; at: number } | undefined>(undefined);
  const hoverTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

  function rowProps(leadId: string) {
    return {
      onMouseDown(event: MouseEvent) {
        origin.current = { x: event.clientX, y: event.clientY, at: event.timeStamp };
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

  /** Whether the pointer only slipped since it was pressed: still a click. */
  function slipped(event: MouseEvent): boolean {
    const from = origin.current;
    if (!from) return false;
    const moved = Math.hypot(event.clientX - from.x, event.clientY - from.y);
    return moved <= DRAG_PX || (moved <= SLIP_PX && event.timeStamp - from.at <= SLIP_MS);
  }

  /** Whether this click ended a drag that selected text. */
  function selectedText(event: MouseEvent): boolean {
    const selection = window.getSelection();
    if (!origin.current || !selection?.toString()) return false;
    if (!slipped(event)) return true;
    // Left behind, the letters it caught would be what the next press drags.
    selection.removeAllRanges();
    return false;
  }

  return { rowProps, selectedText, slipped };
}
