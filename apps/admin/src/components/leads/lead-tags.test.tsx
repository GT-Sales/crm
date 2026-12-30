import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LeadTagSummary } from '@gt-sales/contracts';

import { LeadTagsField, TagSummary } from './lead-tags';

const known: LeadTagSummary[] = [
  { tag: 'VIP', leads: 3, automations: [] },
  { tag: 'No answer', leads: 1, automations: ['Didn’t answer'] },
];
const onEdit = vi.fn();
const field = (tags: string[]) =>
  render(<LeadTagsField tags={tags} known={known} busy={false} onEdit={onEdit} />);
const type = (text: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));
  fireEvent.change(screen.getByPlaceholderText('Find or type a new tag'), {
    target: { value: text },
  });
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('the tags of a lead', () => {
  it('says what a tag starts, and adds it', () => {
    field([]);
    type('no');
    expect(screen.getByText('Starts Didn’t answer')).toBeTruthy();
    fireEvent.click(screen.getByText('No answer'));
    expect(onEdit).toHaveBeenCalledWith({ addTags: ['No answer'] });
  });

  it('says that a tag starts nothing while the form is not finished', () => {
    render(<LeadTagsField tags={[]} known={known} unfinished busy={false} onEdit={onEdit} />);
    type('no');
    expect(screen.getByText('Starts nothing yet: the form is not finished')).toBeTruthy();
  });

  it('makes a new tag from what is typed', () => {
    field([]);
    type('  Price   too high ');
    fireEvent.click(screen.getByText('New tag “Price too high”'));
    expect(onEdit).toHaveBeenCalledWith({ addTags: ['Price too high'] });
  });

  it('does not offer a tag the lead has, whatever its capitals', () => {
    field(['VIP']);
    type('vip');
    expect(screen.queryByText(/New tag/)).toBeNull();
    expect(screen.getByText('This tag is already there.')).toBeTruthy();
  });

  it('removes a tag', () => {
    field(['VIP']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag VIP' }));
    expect(onEdit).toHaveBeenCalledWith({ removeTags: ['VIP'] });
  });

  it('keeps a list row to two tags and a count', () => {
    render(<TagSummary tags={['A', 'B', 'C', 'D']} />);
    expect(screen.getByText('+2')).toBeTruthy();
    expect(screen.queryByText('C')).toBeNull();
  });
});
