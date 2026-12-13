# Staff invitation and join flow

Date: 2026-12-13. Approved by the owner in conversation.

## Why

Adding staff is confusing today. An invitation only creates a pending
membership: nobody is told, the person must find "I have a staff
invitation" on the sign-in page, choose a password up front, click a
Supabase confirmation link, and set their name later in Settings. The goal
is one clear path a new staff member can follow alone, without the owner
explaining it.

## What the owner sees (Settings → Team)

- The invite form stays as it is: one or more rows of email plus role(s).
- Sending an invitation now also emails it to the person.
- Each pending invitation gets a **Resend invitation** action (and keeps
  revoke).

## The invitation email

- Subject along the lines of "You're invited to GT Sales CRM".
- Body: the site name, the role(s), who invited them, a **Create your
  account** button linking to `<ADMIN_ORIGIN>/join`, and that the
  invitation expires in 14 days.
- Sent through the existing outbox and Resend path used for staff
  notifications (`RESEND_FROM_NAME` / `RESEND_FROM_EMAIL`, `ADMIN_ORIGIN`),
  never straight from the request handler (AGENTS.md rule 6).
- If the invited email already belongs to an existing CRM account, the
  email instead says to sign in to accept, linking to `/login`; their next
  sign-in accepts it as today.

## The join page `/join`

One page, three steps:

1. **Email** → Send code.
2. **6-digit code** from email → Verify (with Resend code).
3. **Name** and **password** (entered twice) → Finish, which lands on the
   invited site's dashboard.

Rules:

- A code is sent only to an email with a pending, unexpired invitation.
  Otherwise the page says "No invitation found for this email. Ask your
  admin to invite you." (Owner accepted that this reveals whether an
  address is invited.)
- The code comes from Supabase Auth email OTP; it expires after 1 hour.
- The name entered becomes the member's display name on every site the
  invitation covers.
- After Finish, pending invitations for that verified email are accepted
  (existing `accept_staff_invitations`).
- The sign-in page's "I have a staff invitation" switch is replaced by a
  link to `/join`.

## Owner/ops step outside the code

Supabase → Authentication → Emails: the template used for email OTP must
include `{{ .Token }}` so the email carries the 6-digit code. Documented in
the runbook/HANDOFF as an owner step.

## Non-goals

- No change to roles, permissions or how authorization is decided.
- No multi-factor sign-in.
- No change to password reset (`/recovery`) or normal sign-in.

## Approaches considered

1. **Supabase email OTP for the code (chosen).** The browser asks for a
   code, verifies it, then sets password and name on the new session. Uses
   Auth as today; little new security surface. Needs the email template
   change above.
2. **Backend-issued codes.** The backend generates, stores and checks codes
   and creates the Auth user with the admin API. Full control of the email,
   but new secret storage, rate limiting and an admin key in the backend.
   Rejected as more to build and secure for the same result.
3. **Link-only invitation (token in the URL).** Fewer steps, but the owner
   asked for email entry plus a code, and tokens in URLs conflict with the
   no-secrets-in-URLs rule.

## Calls made for the builder (owner can change)

- Codes are checked against pending invitations by a backend endpoint
  before Supabase sends one, so the "no invitation" message is accurate.
- Invitation expiry stays 14 days; Resend re-sends the same invitation
  (it does not reset the 14 days) — revisit if the owner wants a reset.
- Password rules follow Supabase Auth's settings.
