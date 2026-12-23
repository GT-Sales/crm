import { AUTOMATION_MAX_FLOWS } from '@gt-sales/contracts';

import { BackendError } from '../../lib/api';
import { describeError } from '../../lib/error-text';

export const NEEDS_INTEGRATIONS =
  'You can look, but not change these. Changing them needs the Integrations permission (the owner has it).';
export const SIGNED_OUT = 'You are signed out. Sign in again to continue.';
const FINISH_FIRST = 'Finish setting it up first.';
const LIMIT_REACHED = `This website already has ${AUTOMATION_MAX_FLOWS} automations. Archive one first.`;

/**
 * Why a change did not take, in words staff can act on. `action` is what was
 * being done, as `describeError` takes it ("archive the automation").
 */
export function changeError(error: unknown, action = 'save the change'): string {
  if (error instanceof BackendError) {
    if (error.code === 'permission_denied') return NEEDS_INTEGRATIONS;
    if (error.code === 'automation_limit_reached') return LIMIT_REACHED;
    if (error.code === 'no_active_version') return FINISH_FIRST;
  }
  return describeError(error, action);
}
