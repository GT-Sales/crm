-- One Agent role does leads and hiring (24 Dec 2026): members and invitations
-- that hold the retired Hiring role hold `leads` ("Agent") instead. Run after
-- the backend that gives `leads` the hiring action is live; before it, these
-- members would lose Hiring for a while. Safe to run twice.
-- `name::text`: a new database runs every migration in one transaction, where
-- the enum value 0056 adds cannot be used as an enum yet.
INSERT INTO "app"."roles" ("workspace_id", "name")
SELECT DISTINCT r."workspace_id", 'leads'::"app"."role_name"
FROM "app"."roles" r
WHERE r."name"::text = 'hiring'
ON CONFLICT ("workspace_id", "name") DO NOTHING;
--> statement-breakpoint
INSERT INTO "app"."membership_roles" ("workspace_id", "membership_id", "role_id")
SELECT mr."workspace_id", mr."membership_id", agent."id"
FROM "app"."membership_roles" mr
JOIN "app"."roles" r ON r."workspace_id" = mr."workspace_id" AND r."id" = mr."role_id" AND r."name"::text = 'hiring'
JOIN "app"."roles" agent ON agent."workspace_id" = mr."workspace_id" AND agent."name" = 'leads'
ON CONFLICT ("workspace_id", "membership_id", "role_id") DO NOTHING;
--> statement-breakpoint
DELETE FROM "app"."membership_roles" mr
USING "app"."roles" r
WHERE r."workspace_id" = mr."workspace_id" AND r."id" = mr."role_id" AND r."name"::text = 'hiring';
