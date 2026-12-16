# Website intake pilot v1

Use `@gt-sales/contracts/site-intake` in Node server routes for new final creates.
This is a private workspace package. Pin the reviewed CRM revision and include
its workspace dependencies when packaging it for a website. Keep draft creation,
grant-based updates, existing orders, callbacks and fallback delivery unchanged.

## Bind one site

Provision a separate key with `leads:write` and only the required lead types.
Verify the workspace in Settings when issuing it. Keep the HTTPS API origin
(without a trailing slash), workspace UUID and SHA-256 hex digest of that verified
key in trusted server configuration. Keep the key in a separate secret. Never
derive the expected digest from the runtime key at startup. A mismatched key
then fails before a request. Rotate both together. A misconfigured pair could
still write to the wrong workspace, so test the binding on synthetic data first.
Do not log the key, digest, request, response or contact fields.

## Final create

Build the body on the server from validated form fields. Take the consent
decision from the recorded action and the disclosure version the visitor saw.
Use one random idempotency key per logical submission, kept with the immutable
submission across attempts. Keep bot checks enabled where required.

```ts
import { createSiteIntake } from '@gt-sales/contracts/site-intake';

const send = createSiteIntake({ baseUrl, workspaceId, credential, credentialHash, leadTypes });
const receipt = await send({
  consentAccepted,
  idempotencyKey,
  turnstileToken,
  body: {
    leadType: 'contact_message',
    submit: true,
    consentVersion,
    contact,
    form: { schemaVersion: 1, payload: { message } },
  },
});
```

For internet and mobility, use the same envelope with the matching type, full
name, email and phone. Validate the version 1 payload against the corresponding
[contract](../../packages/contracts/src/lead-types.ts) before sending.

```ts
const internet = { schemaVersion: 1, payload: internetLeadPayloadSchema.parse(internetFields) };
const mobility = { schemaVersion: 1, payload: mobilityLeadPayloadSchema.parse(mobilityFields) };
```

For a new single-step SIM order include the selected plan UUID and quantity
in the body. A physical SIM also needs a shipping address in the payload.

```ts
const sim = {
  leadType: 'sim_order',
  submit: true,
  contact,
  consentVersion,
  form: { schemaVersion: 1, payload: { delivery: 'esim' } },
  order: { planId, quantity: 1 },
};
```

## Recovery

- Only `submitted` confirms success. A replay represents the same lead.
- On `uncertain` (including the eight-second timeout), retain the same body
  and key. Retry once with backoff within 24 hours, renewing bot proof if
  required. Reconcile any unresolved outcome before another attempt.
- For `invalid` or `rejected`, check the fields and configured permissions.
  For `wrong_site`, stop submissions and investigate the binding immediately.
  Do not retry against another site.
- Run the credential lead types integration suite against a disposable local
  database. Verify one stored lead after replay and refusal of a swapped key.
  No existing website is switched by this pilot.
