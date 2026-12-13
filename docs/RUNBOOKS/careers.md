# Careers: job posts and applications

The GT Sales website's careers pages (`/careers`, `/careers/<slug>`) read open job
posts from the CRM and send applications back to it. Staff work both under
**Hiring** in the sidebar. Only owners and members with the **Hiring** role
see it (`hiring.manage`); the backend checks this on every call. To give
someone Hiring without making them an owner, invite them with the Hiring
role, or choose **Edit access** beside an existing member (Settings → Team).
A member who holds only the Hiring role sees just Hiring and Settings (General
and Team): no Dashboard, Leads, Tasks, Mail, Analytics, Automations, Ask AI or
lead search, and they land on Hiring after signing in.

In Hiring → Applications, use **Filter** beside the tabs to narrow the list by
job, stage (Table only), or applicants who answered “No.” Remove an active filter
using its chip below the toolbar. Select a table row or board card to review
the applicant beside the list, or choose **Open full page** for the full record.
In **Files**, **Open** previews a PDF or image CV over the application. Use
**Download** for Word documents or when the browser cannot show the preview.
The application count under **Job posts** opens the list filtered to that job.

## How it fits together

- **Job posts** (`app.job_postings`) are written in Hiring → Job posts. A new
  post is a draft. **Open** shows it on the careers page. **Close** takes it
  off the list, and its page then says the position is closed. A job that was
  ever open keeps its web address, so links already shared keep working.
- **Applying** takes three steps from the website's server, on the site key it
  already has (`leads:write` for the job list and the application,
  `uploads:customer` for files):
  1. `POST /api/v1/website/applications` creates a draft application and
     returns a two-hour grant.
  2. The CV and voice note go through the usual upload: an intent, a browser
     `PUT` to the signed storage target, then finalize. The CRM sniffs the
     bytes: CVs must be PDF, DOC, DOCX, JPG or PNG; voice notes must be MP3,
     M4A, WAV or OGG. Each file can be up to 10 MB.
  3. `POST .../applications/{id}/submit` checks the files and marks the
     application submitted. It queues the "Application received" email
     (always sent, no automation needed), and from then on staff can see the
     application. Its answer says whether the email was queued
     (`confirmationEmail: queued | not_sent`); the website mentions an email
     only when it was. Submitting again replays: the same application, no
     second email.
  - The application's row is locked by both submit and every file attach, so
    they run one after the other. A file finalized after submit is refused
    (`409 application_submitted`) and never replaces the CV under review.
  - The website sends the yes/no question as the applicant saw it. If the
    job's question changed since, the CRM refuses (`409
screening_question_changed`, with the current question), so an answer is
    never filed under a question nobody asked.
- **Drafts nobody submitted** (the applicant left halfway) are erased once
  two days old, files included, by the daily data retention run: oldest first,
  in batches of 500, up to 20 batches per site per run. If a run ends with
  expired drafts still left, its result carries `oldestExpiredDraftHours`
  (null when none is left); above 72 the privacy notice's "within three days"
  is at risk, so run the retention job again. Submitted applications are kept
  until someone erases them (below).
- **The owner list** pages 100 at a time, newest first (`nextCursor`; "Load
  older applications" in the table and board).
- Applications are their own tables, not leads, so they never show in Leads,
  the dashboard, reports or automations.

## Pre-load the Cold Callers job (Get Canada Sim)

Run once, after 0052 and 0053 are applied, in the Supabase SQL editor as
`postgres`. It creates the job as a **draft**. Read it in Hiring → Job posts,
then press **Open**. If a job with the slug `cold-caller` already exists, it
does nothing.

```sql
insert into app.job_postings (
  workspace_id, slug, status, title, summary, intro, key_details, sections, closing,
  voice_note, voice_guidelines_url, screening_question, employment_type, work_mode,
  locality, region, country, salary
)
select
  w.id,
  'cold-caller',
  'draft',
  'Cold Callers (Canadian Project)',
  'Call Canadian customers from our Aftab Nagar office and sell Canadian SIM plans. Full-time night shift; freshers welcome.',
  'Are you a confident communicator with a passion for sales? Get Canada SIM is expanding its international sales team and looking for motivated individuals to join our Canadian telecommunications project.',
  '[
    {"label": "Salary", "value": "BDT 16,000–30,000 + performance-based commissions"},
    {"label": "Employment status", "value": "Full-time"},
    {"label": "Job nature", "value": "On-site"},
    {"label": "Location", "value": "Aftab Nagar, Dhaka"},
    {"label": "Working hours", "value": "9:00 PM – 6:00 AM (including a 1-hour break)"},
    {"label": "Working days", "value": "5 days a week"},
    {"label": "Market", "value": "Canada"}
  ]'::jsonb,
  '[
    {"heading": "Responsibilities", "style": "bullets", "items": [
      "Make outbound cold calls to potential Canadian customers.",
      "Promote and sell telecommunications products and services.",
      "Understand customer requirements and recommend suitable packages.",
      "Handle customer objections and close sales effectively.",
      "Meet and exceed monthly sales targets and KPIs.",
      "Maintain accurate customer records in CRM systems."
    ]},
    {"heading": "Requirements", "style": "bullets", "items": [
      "Excellent English fluency and communication skills are a must.",
      "HSC, O-Level, A-Level or Bachelor''s degree in any discipline.",
      "Freshers are highly encouraged to apply.",
      "Previous experience in international cold calling or telesales will be an added advantage.",
      "Strong communication and persuasion skills.",
      "Self-motivated, financially driven and results-oriented.",
      "Must be comfortable working night shifts from our Aftab Nagar office."
    ]},
    {"heading": "Benefits", "style": "bullets", "items": [
      "Competitive fixed base salary.",
      "Attractive performance-based commissions.",
      "Weekly and monthly performance bonuses.",
      "Fitness membership allowance.",
      "Career growth and promotion opportunities.",
      "Friendly and performance-driven work environment."
    ]},
    {"heading": "Please do not apply if", "style": "do_not", "items": [
      "You are uncomfortable making outbound calls.",
      "You struggle with English communication.",
      "You are unable to work night shifts on-site.",
      "You are not a team player.",
      "You are not motivated to achieve sales targets and KPIs."
    ]}
  ]'::jsonb,
  'Whether you''re an experienced cold caller or a fresher looking to start your career in international sales, we want to hear from you!',
  'required',
  'https://drive.google.com/file/d/1pl5Wxudy1-PgTWv5Ppy30K8n2_5xtYta/view?usp=sharing',
  'Do you understand that this is a full-time, on-site night shift position and that you will be required to commute to our office in Aftab Nagar, Dhaka?',
  'full_time',
  'on_site',
  'Aftab Nagar, Dhaka',
  'Dhaka',
  'BD',
  '{"min": 16000, "max": 30000, "currency": "BDT", "unit": "month"}'::jsonb
from app.workspaces w
where w.slug = 'getcanadasim'
on conflict (workspace_id, slug) do nothing;
```

The voice note guidelines link must stay viewable by anyone with the link
(Google Drive → Share → General access: Anyone with the link).

## Erase an application on request

The privacy notice promises deletion on request. To carry one out:

1. In Hiring → Applications, find the applicant (filter by job; the detail
   lists the same email's other applications, erase each one asked for).
2. Open the application, **Erase application…**, then **Erase permanently**.
   This deletes the row and its notes, tombstones the CV and voice note with
   their storage objects queued for deletion (purged on the next object
   deletion tick), and cancels an unsent thank-you email, removing the
   address from it. The audit log keeps `job_application.erased` with the id
   only. The API is `DELETE /api/v1/staff/workspaces/{id}/hiring/applications/{applicationId}`
   (owner only).
3. A sent thank-you email cannot be recalled; the outbox keeps no copy of a
   sent customer email's address (its payload is scrubbed once sent).
4. Backups: the application stays in restore points taken before the
   erasure until backup retention prunes them (up to 30 days in the daily
   points, 12 months in the monthly ones; see [backup.md](backup.md)). After
   any restore, redo every erasure made since that restore point. Tell the
   applicant their data is erased from the live system now and from backups
   as they expire.
5. Reply to the applicant that it is done.

## Release checklist (the one to follow)

1. Migrations 0052 and 0053: **applied to production on 2026-12-09** (both
   tracker rows present, schema verified; [database.md](database.md)). The
   review fixes add no migration. Before relying on it, confirm with
   `select to_regclass('app.job_postings'), to_regclass('app.job_applications');`
   (both non-null).
2. The Cold Callers job: **seeded as a draft** on 2026-12-09. Do not run the
   seed again; check with `select slug, status from app.job_postings;`.
3. Merge and deploy this CRM change.
4. Settings → Email: a sender saved, and the "Application received" preview
   reads right.
5. Hiring → Job posts → Cold Callers: read it, then **Open**.
6. GT Sales website: set `CRM_CAREERS=on` in Vercel and verify its site key
   reads the workspace that owns the job. On Get Canada Sim, old Careers links
   redirect to `https://gtsales.ca/careers`.
7. Staging/first-day checks, from the GT Sales job link with signed storage: one application with CV and voice note (the owner opens the CV,
   plays the voice note, reads the exact question and answer); a stage change
   under a stage filter (the row leaves the list); two tabs at once (two
   records, each with its own files); Submit pressed again after a dropped
   answer (one record, one email); a job closed and a question edited with a
   form open. Then rehearse an erasure (above) on a test application.
8. Point the Facebook post's apply link at `https://gtsales.ca/careers/cold-caller`.

## Check applicant emails

Hiring uses the site's sender in **Settings → Email**. A successful submission
queues **Application received**. Moving a submitted application to **Rejected**
from the board or record queues **Application rejected**. The queue deduplicates
repeated notices for the same application. The message uses the applicant's
first name, the job title, and the site's name. Owners can see both triggers
under **Automations → Hiring emails** and open each template in **Settings →
Email**. If the site has
no sender or the provider is disabled, the application and stage still save
and no email is queued. Apply migration 0054 before saving a custom rejection
template on a hosted database.

## Turn it off

On the GT Sales website, unset `CRM_CAREERS` and redeploy: `/careers` says
applications aren't open online (and is kept out of search), job pages
answer 404, and no request reaches the CRM. Closing every job also empties
the list, and the general form stays available.

A website can send a fresh UUID in the Idempotency-Key header when starting an application. Retrying the same answers with that key resumes the same draft within the original two-hour grant lifetime. Final submission checks the job is still open while holding the job row lock. Replaying an already submitted application returns its original receipt even after the job closes.
