-- The Manager role (24 Dec 2026): runs a site's leads, plans, hiring and
-- agents, without export, money, settings or role changes. A site gets the
-- role's app.roles row the first time someone is given it (staff/store.ts),
-- since a new enum value cannot be used in the transaction that adds it. Safe
-- to run twice.
ALTER TYPE "app"."role_name" ADD VALUE IF NOT EXISTS 'manager';
