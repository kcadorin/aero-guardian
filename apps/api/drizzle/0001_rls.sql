-- Tenant isolation, second barrier behind application-level scoping.
--
-- The API connects as "aero_app", which owns nothing and cannot bypass RLS.
-- Each transaction declares its scope with set_config(..., true):
--   app.company_id = '<uuid>'  -> sees only that company's rows
--   app.system     = 'on'      -> trusted server code (login, MQTT ingestion, workers)
-- With neither set, every policy evaluates to false and no row is visible.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aero_app') THEN
    CREATE ROLE aero_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO aero_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO aero_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO aero_app;
--> statement-breakpoint
CREATE FUNCTION app_is_system() RETURNS boolean
  LANGUAGE sql STABLE
  AS $$ SELECT current_setting('app.system', true) = 'on' $$;
--> statement-breakpoint
CREATE FUNCTION app_company_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.company_id', true), '')::uuid $$;
--> statement-breakpoint
ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE companies FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON companies
  USING (app_is_system() OR id = app_company_id())
  WITH CHECK (app_is_system() OR id = app_company_id());
--> statement-breakpoint
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users', 'invites', 'client_profiles', 'sites', 'routes', 'route_sites', 'devices',
    'ronda_requests', 'rondas', 'ronda_audience', 'ronda_events', 'recordings',
    'push_subscriptions', 'outbox'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (app_is_system() OR company_id = app_company_id())
         WITH CHECK (app_is_system() OR company_id = app_company_id())', t);
  END LOOP;
END
$$;
--> statement-breakpoint
-- Sessions carry no tenant data and are only ever read by token hash from
-- trusted server code, so they are restricted to the system scope.
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE sessions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY system_only ON sessions USING (app_is_system()) WITH CHECK (app_is_system());
