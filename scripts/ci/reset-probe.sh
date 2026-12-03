#!/usr/bin/env bash
# local only: empty the throwaway CI-probe database so db-up.sh can rebuild it, back to what a FRESH Supabase database looks like (CI's start):
# public recreated with Supabase's own grants and default privileges (dropping the schema drops its default privileges; without them the probe
# hid a privilege difference CI caught). Needs the cluster superuser (PGSUPERUSER, default supabase_admin).
set -euo pipefail
SU="${PGSUPERUSER:-supabase_admin}"
psql -q -v ON_ERROR_STOP=1 -U "$SU" >/dev/null <<'SQL'
SET client_min_messages = warning;
DROP SCHEMA public CASCADE; DROP SCHEMA IF EXISTS private CASCADE; DELETE FROM auth.users;
CREATE SCHEMA public AUTHORIZATION pg_database_owner;
GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL ON SCHEMA public TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres, anon, authenticated, service_role;
SQL
