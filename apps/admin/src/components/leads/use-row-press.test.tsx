import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useRowPress } from './use-row-press';

function Row({ onOpen, onHover }: { onOpen(): void; onHover?(id: string): void }) {
  const press = useRowPress(onHover);
  return (
    <div
      {...press.rowProps('lead-1')}
      onClick={(event) => {
        if (!press.selectedText(event)) onOpen();
      }}
    >
      Avery Example
    </div>
  );
}

function select(text: string) {
  const selection = window.getSelection();
  if (!selection) throw new Error('no selection in this environment');
  vi.spyOn(selection, 'toString').mockReturnValue(text);
  vi.spyOn(window, 'getSelection').mockReturnValue(selection);
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('opens on a click whose pointer slipped, not on a drag that selected text', () => {
  const onOpen = vi.fn();
  render(<Row onOpen={onOpen} />);
  const row = screen.getByText('Avery Example');
  select('A');
  fireEvent.mouseDown(row, { clientX: 10, clientY: 10 });
  fireEvent.click(row, { clientX: 13, clientY: 11 });
  expect(onOpen).toHaveBeenCalledTimes(1);
  select('Avery');
  fireEvent.mouseDown(row, { clientX: 10, clientY: 10 });
  fireEvent.click(row, { clientX: 60, clientY: 11 });
  expect(onOpen).toHaveBeenCalledTimes(1);
});

it('reports a row the pointer rests on, not one it passes over', () => {
  const onHover = vi.fn();
  render(<Row onOpen={vi.fn()} onHover={onHover} />);
  const row = screen.getByText('Avery Example');
  fireEvent.mouseEnter(row);
  act(() => vi.advanceTimersByTime(50));
  fireEvent.mouseLeave(row);
  act(() => vi.advanceTimersByTime(500));
  expect(onHover).not.toHaveBeenCalled();
  fireEvent.mouseEnter(row);
  act(() => vi.advanceTimersByTime(100));
  expect(onHover).toHaveBeenCalledExactlyOnceWith('lead-1');
});
