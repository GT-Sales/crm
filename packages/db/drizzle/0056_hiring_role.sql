-- The Hiring role (13 Dec 2026): job posts and applications (`hiring.manage`)
-- and nothing else, so an owner can hand Hiring to someone without making them
-- an owner. A site gets the role's app.roles row the first time an invitation
-- names it (staff/store.ts inviteStaff), since a new enum value cannot be used
-- in the transaction that adds it. Safe to run twice.
ALTER TYPE "app"."role_name" ADD VALUE IF NOT EXISTS 'hiring';
