#!/usr/bin/env bash
# local only: empty the throwaway CI-probe database (public + private) so db-up.sh can rebuild it
set -euo pipefail
psql -q -c "drop schema public cascade; drop schema if exists private cascade; create schema public; delete from auth.users; grant usage on schema public to anon, authenticated, service_role; grant all on schema public to postgres, service_role;" 2>/dev/null
