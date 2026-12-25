# Connected apps

How another app (n8n, Zapier, Make, a company's own program) works with a
site's leads. Everything is set up by the site's owner in
Central admin → Developers, which needs central admin access as well:
**Connected apps**, **Message log** (the newest 100 messages and whether each
arrived), **API guide** (this page for a developer, with the site's own names
and an API file for Postman) and **Website keys**. Nothing in it is specific to one app: the CRM
posts JSON over https, and takes JSON over https.

## The CRM tells an app

Connect the app (a web address and, if it needs one, a key), then tick what it
should hear about.

| Event                 | When                                            | `change`                          |
| --------------------- | ----------------------------------------------- | --------------------------------- |
| `lead.created`        | A lead was sent (not a form left half finished) | null                              |
| `lead.status_changed` | A status changed, whoever changed it            | `{from, fromKey, to, toKey}`      |
| `lead.updated`        | Details changed                                 | `{fields: [{key, label, value}]}` |
| `lead.replied`        | The customer answered an email                  | `{reply: {subject, text}}`        |
| `lead.unsubscribed`   | The customer used the unsubscribe link          | null                              |

```json
{
  "event": "lead.status_changed",
  "eventId": "…",
  "occurredAt": "2026-12-25T05:00:00.000Z",
  "website": "CanadaWide",
  "by": { "kind": "staff", "name": null },
  "lead": {
    "id": "…",
    "typeKey": "internet",
    "status": "Won",
    "statusKey": "won",
    "email": "…",
    "details": {}
  },
  "change": { "from": "Qualified", "fromKey": "qualified", "to": "Won", "toKey": "won" },
  "test": false
}
```

- `by.kind` is `staff`, `customer`, `automation` or `app`. An app that changes
  leads and listens for changes should ignore `app`, or it answers itself.
- `lead` is the lead when the message leaves, `change` is what happened.
- An event can arrive twice, or out of order: remember `eventId`, compare
  `occurredAt`.
- A SIN, a date of birth, any other sensitive or hidden field, and documents
  are never sent. An archived or restricted lead is never sent.

## An app works in the CRM

Make a key, ticking only what the app needs. It is shown once. The app sends it
as `Authorization: Bearer gtak_…` to `<backend>/api/v1/apps`. The key alone
decides the site.

| Call                      | Permission    | Does                                                                            |
| ------------------------- | ------------- | ------------------------------------------------------------------------------- |
| `GET /options`            | any           | The site's lead types, statuses, fields and saved emails: the words others take |
| `GET /leads`              | `leads:read`  | Leads, oldest first; `type`, `status`, `receivedSince`, `limit`, `cursor`       |
| `GET /leads/{id}`         | `leads:read`  | One lead                                                                        |
| `PATCH /leads/{id}`       | `leads:write` | `{"status": "Won", "details": {"custom_x": "…"}}`; the same rules as staff      |
| `POST /leads/{id}/notes`  | `notes:write` | `{"text": "…"}`                                                                 |
| `POST /leads/{id}/tasks`  | `tasks:write` | `{"title": "…", "dueOn": "2027-01-05"}`                                         |
| `POST /leads/{id}/emails` | `emails:send` | An email to the customer (below)                                                |

A status, type or email may be named by its key or its label. Send an
`Idempotency-Key` header with a POST, the same one on a retry, and it happens
once. 300 calls a minute per key. Errors are the CRM's usual
`{error: {code, message, details}}`. The full schemas are in
[`docs/api/openapi.json`](../api/openapi.json).

### Emails in a series

```json
{ "template": "Router reminder", "onlyIfStatus": "Won", "startedAt": "2026-12-25T05:00:00Z" }
```

`template` is a saved email's name or key; or write `subject` and `body`. The
answer is `{sent, stop, reason}`. **When `stop` is true, end the series.** The
reasons: `customer_replied` (since `startedAt`), `status_changed` (not in
`onlyIfStatus`), `unsubscribed`, `address_blocked`, `no_email`,
`lead_archived`.

`kind` is `follow_up` unless said otherwise: it carries an unsubscribe link and
never goes to someone who unsubscribed. `"kind": "service"` is only for mail
about the customer's own order, such as an installation date. Canada's
anti-spam law asks for the link in every commercial email, so an offer is never
`service`.

Apps together may send one lead 5 emails in 24 hours (`429
app_email_limit_reached`), so a workflow in a loop stops.

### A series in n8n

1. Webhook node: the address connected above. Keep `body.lead.id` and
   `body.occurredAt`.
2. IF: `body.event` is `lead.status_changed` and `body.change.toKey` is `won`.
3. HTTP Request: `POST …/leads/{id}/emails` with the body above, `startedAt`
   from `body.occurredAt`, and `Idempotency-Key` `{{ $json.body.eventId }}-1`
   (then `-2`, `-3`). The key goes in a Header Auth credential.
4. IF `stop` is true: end. Otherwise Wait, then the next email.

## When something is wrong

- **An app is not told**: the Message log says why, and sends a failed one
  again. Its row under Connected apps says why the last one failed.
- **A key leaked**: Remove it under Connected apps; it stops at once.
- **`unsubscribe_link_unavailable`**: the backend does not know its own public
  address. Set `BACKEND_PUBLIC_URL` ([ENV.md](../ENV.md)).
