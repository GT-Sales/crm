# Building and testing lead automations

Open **Automations** inside the intended website. The list says what each automation does in one sentence, the team's own first, then the ready-made customer emails. Search it before making another one, and read the warnings above it: they name automations that email a customer at the same moment.

1. Choose **New automation** and pick the closest idea, or **Start from scratch**. It opens on the first thing it still needs. The status bar at the top counts what is missing, and **Show me** opens the next one.
2. The first card says when it starts. Pick **A status changes** to follow a lead moving from one status to another; only permitted moves are offered. **Only when…** narrows it to some leads.
3. Add steps with **+**, exactly where they should happen. A **Yes or no check** splits what follows in two and is always the last step of its list. Every edit saves by itself and changes nothing that is running. Undo and redo cover the last 30 edits until the page is left.
   In an email step, **Write a new email** and **See or change this email** open the words with a live preview, without leaving the page. An email is shared: saving a change counts right away, everywhere that email is used, also in an automation that is on. A lead without a detail the email names, such as a plan, does not get it.
4. **Test** runs it on a made-up lead and says what each step would do. No email is sent unless you tick the box, and then only to your own sign-in address. A test cannot prove document rules, delivery or real waiting.
5. **Turn on** makes it live and starts it. When customers can get email it asks first and names the emails. It acts on what happens from then on, never on earlier leads.
6. Edits to an automation that is on wait until **Make changes live**; until then it runs as before. **Discard changes** drops them. The **⋯** menu holds rename, earlier versions, archive and, for a ready-made one, going back to the original.
7. **History** shows each lead it ran for and what every step did.

Behind the screens an automation is still a flow with one draft and one active version. **Turn on** activates the draft (when there is one) and sets the switch, in that order; the switch in the list only sets the switch and leaves the draft alone.

## Email leads that aren't qualified yet

This idea waits 2 days after a lead comes in and then emails it only if its status is still one that comes before Qualified (New or Contacted). The status is read when the time is up, not when the lead came in. It names those statuses instead of "is not Qualified", which would also email leads that were won or lost. It is offered on websites whose leads have a Qualified status, so not for SIM orders.

It trusts the status in the CRM. Do not turn it on for a website whose staff still work leads somewhere else: every lead there still looks New, so all of them would be emailed.

## Audit findings and design choices

- **Event semantics**. Existing stage entry flows can run on initial submission. They keep that behavior. The new trigger requires two distinct stages in a CRM update. Initial submissions, unrelated edits and replaying the same event do not qualify. A later genuine repeat move can qualify. Direct database edits bypass the CRM event path.
- **Test safety**. The previous builder could default to sending test mail and its preview skipped trigger conditions. Tests now evaluate conditions against a sample and require explicit delivery selection. AI simulation supports a previous sample stage and never sends mail.
- **One list instead of a canvas** (2026-12-23). The canvas, its list view and the side panel showed the same steps three times, and saving, activating and switching on were three separate controls. Nearly every automation here is one start and one or two steps, so the page is now one column of sentences that open in place, with one status bar and one next action. Everything a flow could do before can still be done.

[HubSpot's enrollment guide](https://knowledge.hubspot.com/workflows/set-your-workflow-enrollment-triggers) distinguishes events from current record filters. Its [workflow guide](https://knowledge.hubspot.com/workflows/create-workflows) separates enrollment, actions and review. [Pipedrive's automation guide](https://support.pipedrive.com/en/article/workflow-automation) pairs triggers with configurable actions. These patterns informed the separate change event, configuration panel and review steps.

## Release

No database migration is required. Update backend and worker readers before exposing the new builder. A stage entry definition without `fromStage` retains the original semantics. New change definitions use `fromStage` with an exact stage or `any`. Older readers may reject these definitions. Before rolling back, check for new definitions in saved drafts and versions and retain compatible readers. Do not remove the source constraint as a workaround because that changes who enters the flow.
