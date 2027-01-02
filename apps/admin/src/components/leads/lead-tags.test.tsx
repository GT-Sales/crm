import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LeadTagSummary } from '@gt-sales/contracts';

import { LeadTagsField, RowTags, TagSummary } from './lead-tags';

const known: LeadTagSummary[] = [
  { tag: 'VIP', leads: 3, automations: [] },
  { tag: 'No answer', leads: 1, automations: ['Didn’t answer'] },
];
const onEdit = vi.fn();
const field = (tags: string[], canCreate = true) =>
  render(
    <LeadTagsField tags={tags} known={known} canCreate={canCreate} busy={false} onEdit={onEdit} />,
  );
const type = (text: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));
  fireEvent.change(screen.getByPlaceholderText(/^Find (or create )?a tag$/), {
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
    fireEvent.click(screen.getByText('Create tag “Price too high”'));
    expect(onEdit).toHaveBeenCalledWith({ addTags: ['Price too high'] });
  });

  it('does not offer a tag the lead has, whatever its capitals', () => {
    field(['VIP']);
    type('vip');
    expect(screen.queryByText(/Create tag “/)).toBeNull();
    expect(screen.getByText('This tag is already there.')).toBeTruthy();
  });

  it('lets someone who may not create tags pick only existing ones', () => {
    field([], false);
    type('Price too high');
    expect(screen.queryByText(/Create tag “/)).toBeNull();
    expect(
      screen.getByText('No tag by that name. An owner or manager can create it.'),
    ).toBeTruthy();
  });

  it('opens the list from a tag on the lead', () => {
    field(['VIP']);
    fireEvent.click(screen.getByRole('button', { name: 'VIP' }));
    fireEvent.click(screen.getByRole('option', { name: /No answer/ }));
    expect(onEdit).toHaveBeenCalledWith({ addTags: ['No answer'] });
  });

  it('removes a tag', () => {
    field(['VIP']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag VIP' }));
    expect(onEdit).toHaveBeenCalledWith({ removeTags: ['VIP'] });
  });

  it('adds a tag from a list row without opening the lead', () => {
    const openRow = vi.fn();
    const onPick = vi.fn();
    render(
      <div onClick={openRow}>
        <RowTags
          name="Priya"
          tags={['VIP']}
          known={known}
          unfinished={false}
          canCreate={false}
          busy={false}
          onPick={onPick}
        />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Tags of Priya: VIP. Add a tag' }));
    fireEvent.click(screen.getByRole('option', { name: /No answer/ }));
    expect(onPick).toHaveBeenCalledWith('No answer');
    expect(openRow).not.toHaveBeenCalled();
  });

  it('keeps a list row to two tags and a count', () => {
    render(<TagSummary tags={['A', 'B', 'C', 'D']} />);
    expect(screen.getByText('+2')).toBeTruthy();
    expect(screen.queryByText('C')).toBeNull();
  });
});
