import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/**
 * The unsubscribe link of a follow-up email: a token anyone holding the mail
 * can use without signing in, its public address, and the line that carries it.
 */

/**
 * Builds an unsubscribe token that identifies a workspace + contact + lead
 * without a login/session, and without embedding the raw email address. The
 * signature binds all three fields so a token cannot be replayed against a
 * different workspace or lead.
 */
export function buildUnsubscribeToken(
  secret: string,
  input: { workspaceId: string; contactHash: string; leadId?: string },
): string {
  const payload = `${input.workspaceId}.${input.contactHash}.${input.leadId ?? ''}`;
  const signature = createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
  return Buffer.from(`${payload}.${signature}`, 'utf8').toString('base64url');
}

export function verifyUnsubscribeToken(
  secret: string,
  token: string,
): { workspaceId: string; contactHash: string; leadId?: string } | undefined {
  let decoded: string;
  try {
    decoded = Buffer.from(token, 'base64url').toString('utf8');
  } catch {
    return undefined;
  }
  const parts = decoded.split('.');
  if (parts.length !== 4) return undefined;
  const workspaceId = parts[0];
  const contactHash = parts[1];
  const leadId = parts[2];
  const signature = parts[3];
  if (
    workspaceId === undefined ||
    contactHash === undefined ||
    leadId === undefined ||
    signature === undefined
  ) {
    return undefined;
  }
  const payload = `${workspaceId}.${contactHash}.${leadId}`;
  const expected = createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(signature, 'utf8');
  if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
    return undefined;
  }
  const parsed = z
    .object({
      workspaceId: z.uuid(),
      contactHash: z.string().regex(/^[a-f0-9]{64}$/),
      leadId: z.uuid(),
    })
    .safeParse({ workspaceId, contactHash, leadId });
  return parsed.success ? parsed.data : undefined;
}

/** Makes a customer's unsubscribe address; undefined when the deployment cannot. */
export type UnsubscribeLink = (input: {
  workspaceId: string;
  contactHash: string;
  leadId: string;
}) => string | undefined;

/**
 * The backend's own public https address: `BACKEND_PUBLIC_URL`, else the domain
 * Railway gives the service. Never read from a request, whose Host header the
 * caller writes.
 */
function publicOrigin(env: NodeJS.ProcessEnv): string | undefined {
  const domain = env['RAILWAY_PUBLIC_DOMAIN']?.trim();
  const value = env['BACKEND_PUBLIC_URL']?.trim() || (domain ? `https://${domain}` : undefined);
  if (!value || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  return url.protocol === 'https:' ? url.origin : undefined;
}

export function unsubscribeLinkFromEnv(env: NodeJS.ProcessEnv = process.env): UnsubscribeLink {
  return (input) => {
    const origin = publicOrigin(env);
    const secret = env['EMAIL_CONTACT_HASH_SECRET'];
    if (!origin || !secret || secret.length < 16) return undefined;
    return `${origin}/api/v1/email/unsubscribe?token=${buildUnsubscribeToken(secret, input)}`;
  };
}

/** The mail with its unsubscribe line, under everything the layout drew. */
export function withUnsubscribe(
  rendered: { subject: string; text: string; html: string },
  url: string,
): { subject: string; text: string; html: string } {
  const end = rendered.html.lastIndexOf('</body>');
  if (end === -1) throw new Error('a rendered mail has no body to close');
  // A base64url token and an https origin: nothing in the address needs escaping.
  const line = `<div style="padding:8px 16px 28px;text-align:center;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.6;color:#6b7280;">Don’t want these emails? <a href="${url}" style="color:#6b7280;text-decoration:underline;">Unsubscribe</a></div>`;
  return {
    subject: rendered.subject,
    text: `${rendered.text}\n\nDon't want these emails? Unsubscribe: ${url}`,
    html: `${rendered.html.slice(0, end)}${line}${rendered.html.slice(end)}`,
  };
}
