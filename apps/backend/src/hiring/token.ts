import { createHash, createHmac, randomBytes } from 'node:crypto';

import { APPLICATION_GRANT_PATTERN } from '@gt-sales/contracts';

/**
 * An application's grant: what proves, between the apply steps, that the
 * website is still talking about the application it started. 32 random bytes
 * after a greppable prefix, given to the website once and stored only as its
 * SHA-256 (the token is high-entropy, so a fast hash is enough).
 */
const PREFIX = 'gtag_';

export function hashApplicationGrant(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function generateApplicationGrant(): { token: string; tokenHash: string } {
  const token = `${PREFIX}${randomBytes(32).toString('base64url')}`;
  return { token, tokenHash: hashApplicationGrant(token) };
}

/** Reproduce the same grant only for the same authenticated site, form attempt and answers. */
export function retryApplicationGrant(
  siteSecret: string,
  attempt: string,
  fingerprint: string,
): string {
  const digest = createHmac('sha256', siteSecret)
    .update(JSON.stringify(['hiring-start-v1', attempt, fingerprint]))
    .digest('base64url');
  return PREFIX + digest;
}

/** The grant in the `X-Application-Grant` header, or undefined when it is not one. */
export function parseApplicationGrant(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const token = header.trim();
  return APPLICATION_GRANT_PATTERN.test(token) ? token : undefined;
}
