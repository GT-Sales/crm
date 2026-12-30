ALTER TABLE app.agent_performance_settings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.agent_commission_settings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.agent_conversions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.agent_goals FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.agent_performance_settings, app.agent_commission_settings,
  app.agent_conversions, app.agent_goals FROM PUBLIC, app_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON app.agent_performance_settings TO app_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.agent_commission_settings TO app_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT ON app.agent_conversions, app.agent_goals TO app_runtime;
--> statement-breakpoint
GRANT UPDATE (actor_id, reversed_at) ON app.agent_conversions TO app_runtime;
--> statement-breakpoint
GRANT UPDATE (target, model, amount_minor, renew, paid_at, paid_minor) ON app.agent_goals TO app_runtime;
--> statement-breakpoint
GRANT SELECT ON app.agent_performance_settings, app.agent_commission_settings,
  app.agent_conversions, app.agent_goals TO backup_reader;
--> statement-breakpoint
CREATE FUNCTION app.record_agent_conversion() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, app
AS $$
DECLARE
  rules jsonb;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.stage IS NOT DISTINCT FROM OLD.stage THEN
    RETURN NEW;
  END IF;

  SELECT stage_rules -> NEW.lead_type INTO rules
    FROM app.agent_performance_settings WHERE workspace_id = NEW.workspace_id;
  IF rules IS NULL THEN
    RETURN NEW;
  END IF;

  IF (rules -> 'reversals') ? NEW.stage THEN
    -- Use the same workspace lock as allocation, goal changes and marking paid.
    PERFORM pg_advisory_xact_lock(hashtextextended('agent-goals:' || NEW.workspace_id::text, 0));
    UPDATE app.agent_conversions
       SET reversed_at = clock_timestamp()
     WHERE workspace_id = NEW.workspace_id AND lead_id = NEW.id AND reversed_at IS NULL;
  -- A lead already at a qualifying stage made its sale earlier: moving it to the next
  -- one is not a new conversion, also when that sale predates these rules.
  ELSIF (rules -> 'qualifying') ? NEW.stage
    AND NOT (TG_OP = 'UPDATE' AND (rules -> 'qualifying') ? OLD.stage) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('agent-goals:' || NEW.workspace_id::text, 0));
    INSERT INTO app.agent_conversions (workspace_id, lead_id, lead_type, stage, actor_id, converted_at)
    VALUES (
      NEW.workspace_id, NEW.id, NEW.lead_type, NEW.stage,
      (SELECT m.user_id
         FROM app.memberships m
         JOIN app.membership_roles mr ON mr.workspace_id = m.workspace_id AND mr.membership_id = m.id
         JOIN app.roles r ON r.workspace_id = mr.workspace_id AND r.id = mr.role_id
        WHERE m.workspace_id = NEW.workspace_id AND m.user_id = NEW.assigned_actor_id
          AND m.membership_type = 'staff' AND m.status = 'active'
        GROUP BY m.user_id
       HAVING bool_or(r.name = 'leads') AND NOT bool_or(r.name IN ('owner', 'manager'))),
      clock_timestamp()
    )
    ON CONFLICT (workspace_id, lead_id) DO UPDATE SET reversed_at = NULL
     WHERE agent_conversions.reversed_at IS NOT NULL;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.record_agent_conversion() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER leads_record_agent_conversion
  AFTER INSERT OR UPDATE OF stage ON app.leads
  FOR EACH ROW EXECUTE FUNCTION app.record_agent_conversion();
