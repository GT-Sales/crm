# Building and testing lead automations

Open **Automations** inside the intended website. The list says what each automation does in one sentence, the team's own first, then the ready-made customer emails. Search it before making another one, and read the warnings above it: they name automations that email a customer at the same moment.

1. Choose **New automation** and pick the closest idea, or **Start from scratch**. It opens on the first thing it still needs. The status bar at the top counts what is missing, and **Show me** opens the next one.
2. The first card says when it starts. Pick **A status changes** to follow a lead moving from one status to another; only permitted moves are offered. **Only when…** narrows it to some leads.
3. Add steps with **+**, exactly where they should happen. A **Yes or no check** splits what follows in two and is always the last step of its list. Every edit saves by itself and changes nothing that is running. Undo and redo cover the last 30 edits until the page is left.
   In an email step, **Write a new email** and **See or change this email** open the words with a live preview, without leaving the page. An email is shared: saving a change counts right away, everywhere that email is used, also in an automation that is on. A lead without a detail the email names, such as a plan, does not get it.
4. **Test** runs it on a made-up lead and says what each step would do. No email is sent unless you tick the box, and then only to your own sign-in address. A test cannot prove document rules, delivery or real waiting.
5. **Turn on** makes it live and starts it. When customers can get email it asks first and names the emails. It acts on what happens from then on, never on earlier leads.
6. Edits to an automation that is on wait until **Make changes live**; until then it runs as before. **Discard changes** drops them. The **⋯** menu holds rename, earlier versions, archive and, for a ready-made one, going back to the original.
7. **History** shows each lead it ran for and what every step did. **Nothing was sent** means it ran to its end but every email was skipped, with the reason beside it: often a detail in the email that the lead does not have. When an automation stops for a lead because of a fault, the website's owners get an email with the lead's link, at most once a day for each automation. A skipped email does not send that mail.

Behind the screens an automation is still a flow with one draft and one active version. **Turn on** activates the draft (when there is one) and sets the switch, in that order; the switch in the list only sets the switch and leaves the draft alone.

## Email leads that aren't qualified yet

This idea waits 2 days after a lead comes in and then emails it only if its status is still one that comes before Qualified (New or Contacted). The status is read when the time is up, not when the lead came in. It names those statuses instead of "is not Qualified", which would also email leads that were won or lost. It is offered on websites whose leads have a Qualified status, so not for SIM orders.

It trusts the status in the CRM. Do not turn it on for a website whose staff still work leads somewhere else: every lead there still looks New, so all of them would be emailed.

## Start an automation with a tag

1. In the automation, choose **A lead gets a tag** as the start and pick or type the tag.
2. Turn it on.
3. Add the tag on a lead, or tick up to 100 leads in **Leads** and press **Add tag**.

Every automation set for that tag starts, also when others already run. Removing the tag stops the emails it started. **Update the lead** can add or remove a tag as a step.

## See how many leads are in an automation

- **Campaigns** compares them: in it now, came in today, and the last 14 days with a small bar for each day. Every bar on the page has the same scale.
- **Automations** says the same under each one that had leads.
- Open one to see each day with its number, and what became of those leads: still in it, finished, finished but nothing was sent or done, left early, or taken out when it was turned off. The steps say how many leads wait at each, on a phone too.

A lead that came in on two days counts on both, and once in the total. Days end at midnight in the website's time zone (**Automations › Settings**).

## Send a lead to Claude or another app

The step **Send to another app** posts a lead to any address that takes JSON over https (Zapier, Make, n8n, your own API), or starts a Claude routine. Like every step it runs when the automation's start and checks say so.

1. **Connect an app** once per website: a name, the web address, and a key if the app wants one (as `Authorization: Bearer`, or in a header with its own name). For Claude, open [your routines](https://claude.ai/code/routines), add an API trigger to one, and paste its address and token. **Send a test** sends a made-up lead; for Claude that starts the routine for real.
2. Choose what goes: everything the customer submitted, or only some details. A sensitive property (SIN, date of birth) never leaves, whatever the step names, and documents are not sent.
3. Add a message; for Claude it is what the routine should do with the lead.

What an app gets:

```json
{
  "test": false,
  "website": "CanadaWide",
  "automation": "Send new leads",
  "message": null,
  "lead": {
    "id": "…",
    "type": "Internet",
    "status": "New",
    "reference": null,
    "link": "https://crm.gtsales.ca/w/canadawide/leads/…",
    "name": "…",
    "email": "…",
    "phone": "…",
    "details": { "city": "Toronto" }
  }
}
```

An app that wants a body of its own shape (the Claude Messages API, for one) needs something in between, such as n8n or a routine.

- The step queues a job that names the lead and the app; the job reads both when it sends, up to a minute later. A lead archived, restricted or erased since is not sent, nor is anything to an app that was removed.
- A busy or broken app (408, 429, 5xx, no connection) is tried again, up to eight times, and every try carries the same `Idempotency-Key`. Another refusal is final. A routine that did not answer is not started a second time, because that would do the work twice; the job stays `uncertain`.
- The last failure shows on the step until something arrives. Codes only: nothing the app answers is stored or logged.
- Keys are sealed with `SENSITIVE_FIELDS_KEY`, as SINs are, and never shown. A saved key goes only to the host it was typed for. Removing an app erases its key.
- The backend connects to public addresses only, checked on the lookup the connection uses, and follows no redirect.
- Connecting an app needs `integration.manage`. Turning on an automation with this step also needs `lead.manage`, and the step stops when the person who turned it on loses it.
- Ask AI may add the step but never chooses the app, and leaves an existing one as it is.

## When a date changes

An automation that waits for a delivery or installation date follows it. If the date moves before a reminder went out, the reminder moves with it. If it moves later after one went out, the reminders start again for the new day: the customer gets "tomorrow" and "today" for that day too, and so does the team. A task that was already made is not made again. Putting a wrong date right again repeats nothing.

- The customer hears of the new day when its first reminder is due, not at the moment the date changes. Add an automation that starts when a lead detail changes to tell them at once.
- A lead that already finished the automation is not reminded again.
- During a plain **Wait** the new date is read when that wait ends.

## Pause a campaign

**Pause** on Campaigns, or on the campaign's page, stops it sending and keeps every lead in place. New leads still come in and wait at the start. A reply, an unsubscribe or a status change still ends a lead's place, as the campaign's rules say. **Start again** runs what fell due at the next scheduler tick, within about five minutes. It leaves out reminders whose day has passed.

Turning a campaign off takes every lead in it out for good, so the page asks first and offers Pause. An email already handed to the sender when you pause may still go out. A wait for a detail with a day limit keeps counting while paused.

## Audit findings and design choices

- **Event semantics**. Existing stage entry flows can run on initial submission. They keep that behavior. The new trigger requires two distinct stages in a CRM update. Initial submissions, unrelated edits and replaying the same event do not qualify. A later genuine repeat move can qualify. Direct database edits bypass the CRM event path.
- **Test safety**. The previous builder could default to sending test mail and its preview skipped trigger conditions. Tests now evaluate conditions against a sample and require explicit delivery selection. AI simulation supports a previous sample stage and never sends mail.
- **One list instead of a canvas** (2026-12-23). The canvas, its list view and the side panel showed the same steps three times, and saving, activating and switching on were three separate controls. Nearly every automation here is one start and one or two steps, so the page is now one column of sentences that open in place, with one status bar and one next action. Everything a flow could do before can still be done. Since 2026-12-26 wide windows show a drawn canvas instead, on the owner's request; phones keep the list.

[HubSpot's enrollment guide](https://knowledge.hubspot.com/workflows/set-your-workflow-enrollment-triggers) distinguishes events from current record filters. Its [workflow guide](https://knowledge.hubspot.com/workflows/create-workflows) separates enrollment, actions and review. [Pipedrive's automation guide](https://support.pipedrive.com/en/article/workflow-automation) pairs triggers with configurable actions. These patterns informed the separate change event, configuration panel and review steps.

## Release

The **Send to another app** step needs migrations 0070 and 0071, applied to production on 2026-12-24. On a database without them the step says it is not set up, and everything else works.

Campaigns need migrations 0078 and 0079, and pausing one needs 0080, applied before the backend that uses them. Tags need 0081 applied before the backend that uses them, and 0082 after it is live ([database.md](database.md)). Nothing else here needs a migration. Update backend and worker readers before exposing the new builder. A stage entry definition without `fromStage` retains the original semantics. New change definitions use `fromStage` with an exact stage or `any`. Older readers may reject these definitions. Before rolling back, check for new definitions in saved drafts and versions and retain compatible readers. Do not remove the source constraint as a workaround because that changes who enters the flow.
