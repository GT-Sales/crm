# Building and testing lead automations

Open **Automations** inside the intended website. Search for a flow or filter by status changes before creating another one. Check for overlapping customer emails, including built-in flows.

1. Choose **New flow**, give it a name and open **Trigger**.
2. Select **Lead status changes** and the lead type. Status means the pipeline stage. Use any source and destination to catch every move, or set **From status** to Pending and **To status** to On hold for a SIM order follow-up. Only permitted transitions are available.
3. Add actions. Use **Jump to step** to inspect both paths of an If/else, or use Previous and Next. Switch to List view on a small screen. Undo and redo cover the last 30 local edits. Reloading clears that history.
4. Save the draft. Use **Test run** to choose a sample move and review the path. Email is simulated by default. Opting in can queue mail to your verified staff address. Sample data cannot prove real document eligibility, provider delivery or delayed execution.
5. Review and activate the version. Check the switch separately. New flows start off. Turning on a flow affects future events only. Check **Runs** after a matching move.

## Audit findings and design choices

- **Event semantics**. Existing stage entry flows can run on initial submission. They keep that behavior. The new trigger requires two distinct stages in a CRM update. Initial submissions, unrelated edits and replaying the same event do not qualify. A later genuine repeat move can qualify. Direct database edits bypass the CRM event path.
- **Test safety**. The previous builder could default to sending test mail and its preview skipped trigger conditions. Tests now evaluate conditions against a sample and require explicit delivery selection. AI simulation supports a previous sample stage and never sends mail.
- **Navigation**. Finding a flow and following a nested branch required scanning the list or canvas. Filters and a step selector now provide direct navigation. The canvas remains available for understanding branches.

[HubSpot's enrollment guide](https://knowledge.hubspot.com/workflows/set-your-workflow-enrollment-triggers) distinguishes events from current record filters. Its [workflow guide](https://knowledge.hubspot.com/workflows/create-workflows) separates enrollment, actions and review. [Pipedrive's automation guide](https://support.pipedrive.com/en/article/workflow-automation) pairs triggers with configurable actions. These patterns informed the separate change event, configuration panel and review steps.

## Release

No database migration is required. Update backend and worker readers before exposing the new builder. A stage entry definition without `fromStage` retains the original semantics. New change definitions use `fromStage` with an exact stage or `any`. Older readers may reject these definitions. Before rolling back, check for new definitions in saved drafts and versions and retain compatible readers. Do not remove the source constraint as a workaround because that changes who enters the flow.
