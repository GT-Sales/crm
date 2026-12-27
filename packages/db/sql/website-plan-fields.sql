-- The plan fields every website uses ("Website slug", "Website headline", …).
-- Part of creating a site, and safe to run again: a field the site already has is
-- left as it is. Keep in step with WEBSITE_PLAN_FIELDS in
-- packages/contracts/src/site-plans.ts; a test compares the two.
-- Replace <slug> with the site's slug. Steps: docs/RUNBOOKS/website-plans.md.
insert into app.properties (workspace_id, object, key, origin, label, kind, position, website_visible)
select w.id, 'plan', f.key, 'custom', f.label, f.kind, f.position, true
from app.workspaces w
cross join (values
  ('custom_website_slug', 'Website slug', 'text', 0),
  ('custom_website_headline', 'Website headline', 'text', 1),
  ('custom_website_name', 'Website name', 'text', 2),
  ('custom_website_summary', 'Website summary', 'text', 3),
  ('custom_website_badge', 'Website badge', 'text', 4),
  ('custom_website_highlighted', 'Website highlighted', 'yesNo', 5),
  ('custom_website_regular_price', 'Website regular price', 'money', 6),
  ('custom_website_price_note', 'Website price note', 'text', 7),
  ('custom_website_features', 'Website features', 'longText', 8),
  ('custom_website_details', 'Website details', 'longText', 9),
  ('custom_website_perks', 'Website perks', 'longText', 10),
  ('custom_website_small_print', 'Website small print', 'longText', 11)
) as f(key, label, kind, position)
where w.slug = '<slug>'
  and not exists (
    select 1 from app.properties p
    where p.workspace_id = w.id and p.object = 'plan' and p.key = f.key
  );
