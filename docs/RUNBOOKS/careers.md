# Careers: job posts and applications

The website's careers pages (`/careers`, `/careers/<slug>`) read open job
posts from the CRM and send applications back to it. Staff work both under
**Hiring** in the sidebar. Only owners see it (`hiring.manage`); the backend
checks this on every call.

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
     application.
- **Drafts nobody submitted** (the applicant left halfway) are erased two
  days later, files included, by the nightly data retention run. Submitted
  applications are kept until someone deletes them.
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

## Check the thank-you email

The "Application received" email is sent from the site's Settings → Email
sender. Without a saved sender, applications still arrive but no email goes
out (the log line is `application_email_skipped`). Edit its words in
Settings → Email → Application received.

## Turn it off

On the website, unset `CRM_CAREERS` and redeploy: `/careers` says
applications aren't open online (and is kept out of search), job pages
answer 404, and no request reaches the CRM. Closing every job also empties
the list, and the general form stays available.
