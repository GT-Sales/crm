import { z } from 'zod';

import { requestIdSchema } from './common';

/**
 * Tags: short labels staff (or an automation) put on a lead, as many as they
 * need. A site keeps a list of them: the owner and managers make and delete
 * them, everyone who works leads picks from the list. Two spellings that
 * differ only in capitals are the same tag, and the first one used stays.
 */
export const LEAD_TAG_MAX_LENGTH = 40;
export const LEAD_TAGS_MAX = 20;

/** One tag: trimmed, single spaces, no commas (they part tags where several are typed). */
export const leadTagSchema = z
  .string()
  .overwrite((value) => value.replace(/\s+/g, ' ').trim())
  .min(1)
  .max(LEAD_TAG_MAX_LENGTH)
  .regex(/^[^,\p{Cc}]+$/u, 'a tag has no commas');

/** What two spellings of one tag share. */
export const leadTagKey = (tag: string): string => tag.replace(/\s+/g, ' ').trim().toLowerCase();

export const hasLeadTag = (tags: readonly string[], tag: string): boolean =>
  tags.some((entry) => leadTagKey(entry) === leadTagKey(tag));

export const leadTagListSchema = z.array(leadTagSchema).min(1).max(LEAD_TAGS_MAX);

/** The lead's tags after an edit, with what really changed; removals go first. */
export function editLeadTags(
  current: readonly string[],
  edit: { add?: readonly string[] | undefined; remove?: readonly string[] | undefined },
): { tags: string[]; added: string[]; removed: string[] } {
  const add = edit.add ?? [];
  const leaving = (edit.remove ?? []).filter((tag) => !hasLeadTag(add, tag));
  const removed = current.filter((tag) => hasLeadTag(leaving, tag));
  const tags = current.filter((tag) => !hasLeadTag(leaving, tag));
  const added: string[] = [];
  for (const tag of add) {
    if (hasLeadTag(tags, tag)) continue;
    tags.push(tag);
    added.push(tag);
  }
  return { tags, added, removed };
}

/** `GET /workspaces/:id/lead-tags`: the site's tags, for the pickers, filters and Settings. */
export const LEAD_TAG_LIST_MAX = 500;
export const leadTagSummarySchema = z.object({
  tag: z.string().min(1).max(LEAD_TAG_MAX_LENGTH),
  /** Active leads carrying it; 0 for one only an automation names. */
  leads: z.int().nonnegative(),
  /** An automation that is on starts when this tag is added. */
  automations: z.array(z.string().max(200)).max(50),
  /** Automations that name the tag, on or off; it cannot be deleted while any does. */
  usedBy: z.array(z.string().max(200)).max(50).optional(),
});
export type LeadTagSummary = z.infer<typeof leadTagSummarySchema>;
export const leadTagsResponseSchema = z.object({
  tags: z.array(leadTagSummarySchema).max(LEAD_TAG_LIST_MAX),
  requestId: requestIdSchema,
});
export type LeadTagsResponse = z.infer<typeof leadTagsResponseSchema>;

/** `POST …/lead-tags`: add a tag to the site's list (owner and managers). */
export const createLeadTagRequestSchema = z.object({ tag: leadTagSchema }).strict();
export type CreateLeadTagRequest = z.infer<typeof createLeadTagRequestSchema>;
export const createLeadTagResponseSchema = z.object({
  tag: z.string().min(1).max(LEAD_TAG_MAX_LENGTH),
  requestId: requestIdSchema,
});
export type CreateLeadTagResponse = z.infer<typeof createLeadTagResponseSchema>;

/**
 * `POST …/lead-tags/delete`: take a tag off the list and off every lead (owner
 * and managers). The tag travels in the body: free text has no place in a URL.
 */
export const deleteLeadTagRequestSchema = z.object({ tag: leadTagSchema }).strict();
export type DeleteLeadTagRequest = z.infer<typeof deleteLeadTagRequestSchema>;
export const deleteLeadTagResponseSchema = z.object({
  /** Leads the tag was taken off. */
  leads: z.int().nonnegative(),
  requestId: requestIdSchema,
});
export type DeleteLeadTagResponse = z.infer<typeof deleteLeadTagResponseSchema>;
