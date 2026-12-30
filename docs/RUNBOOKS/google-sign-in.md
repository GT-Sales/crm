# Google sign-in for CRM staff

## Plan and scope

1. Keep email and password, invitations and password recovery available. Add Google as an optional sign-in method on the admin login page.
2. Use Supabase Auth with PKCE. A temporary browser client keeps the verifier in the originating tab. The callback and password login check the verified staff workspace response before saving a session. A matching invitation can be accepted from /join or /login using Google. Returning staff visiting / or /login go to their first permitted site page. Recovery and callback routes remain separate.
3. Test the redirect and failure paths locally. Configure the provider and test approved identities before enabling the UI in production. No database migrations or changes to grants are needed.

The Supabase project is shared. Enabling Google there allows Google authentication at the project level, even if the admin button is hidden. With signups enabled, a Google account can create an Auth user. It receives no site permissions merely by authenticating. The existing verified email invitation flow can claim pending invitations. Central access still requires a grant for the verified Supabase UUID. Check that existing staff keep the same UUID when linking accounts. Never transfer grants automatically by email.

## Provider setup

- In Google Cloud, configure the OAuth consent screen and a Web application client. Use only the basic email, profile and openid scopes. For testing, add the intended test users. Set the authorized JavaScript origin to `https://crm.gtsales.ca` and the authorized redirect URI to `https://jituvmyewayfmbyuyhwx.supabase.co/auth/v1/callback`.
- In Supabase Auth, enable [Google](https://supabase.com/docs/guides/auth/social-sign-in/auth-google) and save the client ID and secret in the provider settings. Keep email verification and nonce checks enabled. Never put the Google client secret in Coolify build args, client code, logs or source control.
- In Supabase Auth URL configuration, confirm that `https://crm.gtsales.ca/login/google/callback` is allowed. Use an exact URL for any additional test origin. Google returns to Supabase, which then redirects to this admin route.
- Set `NEXT_PUBLIC_GOOGLE_SIGN_IN: 'true'` in the `admin-build` job of `.github/workflows/ci.yml` and merge. The existing Supabase URL and publishable key are still required.

## Verification and rollback

- Verify a current staff member reaches the correct site, a user without membership sees the denial page, and a pending invite is accepted only for its verified email. Check that an ordinary owner cannot enter central admin without a grant.
- Check cancellation, expired code, a callback opened in a different tab, password login, recovery and sign-out. Do not capture callback codes, tokens or personal information in reports.
- To hide the button, set the flag to false and rebuild. Disabling Google in Supabase affects all apps sharing the project. Coordinate that separately. Existing sessions are independent of the UI flag.
