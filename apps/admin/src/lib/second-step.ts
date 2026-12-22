/** Where a signed-in person enters, or first sets up, their authenticator code. */
export const secondStepPath = '/login/verify';

/** The CRM refused the session only because the authenticator code is still missing. */
export function secondStepRequired(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && 'code' in error && error.code === 'mfa_required'
  );
}
