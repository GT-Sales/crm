import type { AppEvent, AppPermission } from '@gt-sales/contracts';

export const EVENT_LABELS: Readonly<Record<AppEvent, string>> = {
  'lead.created': 'A new lead comes in',
  'lead.status_changed': 'A status changes',
  'lead.updated': 'A detail changes',
  'lead.replied': 'A customer replies',
  'lead.unsubscribed': 'A customer unsubscribes',
};

export const PERMISSION_LABELS: Readonly<Record<AppPermission, string>> = {
  'leads:read': 'Read leads',
  'leads:write': 'Change status and details',
  'notes:write': 'Add notes',
  'tasks:write': 'Add tasks',
  'emails:send': 'Send emails',
};

/** The same events once they happened, for the message log. */
export const PAST_EVENT_LABELS: Readonly<Record<AppEvent, string>> = {
  'lead.created': 'New lead',
  'lead.status_changed': 'Status changed',
  'lead.updated': 'Details changed',
  'lead.replied': 'Customer replied',
  'lead.unsubscribed': 'Customer unsubscribed',
};
