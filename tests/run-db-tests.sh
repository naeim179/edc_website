#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Supabase CLI skips files with invalid versions, while psql accepts any filename.
# Fail before starting Postgres if the two test environments would diverge.
for migration in supabase/migrations/*.sql; do
  if [[ ! "${migration##*/}" =~ ^[0-9]{14}_[a-zA-Z0-9_-]+\.sql$ ]]; then
    echo "Invalid Supabase migration filename: $migration" >&2
    exit 1
  fi
done
db_container="edc-security-test-$$"
db_image="${TEST_POSTGRES_IMAGE:-postgres:17}"
docker_local() {
  env -u DOCKER_HOST -u DOCKER_CONTEXT -u DOCKER_TLS -u DOCKER_TLS_VERIFY -u DOCKER_CERT_PATH \
    docker --host=unix:///var/run/docker.sock "$@"
}
trap 'docker_local rm -f -v "$db_container" >/dev/null 2>&1 || true' EXIT
docker_local run -d --name "$db_container" -e POSTGRES_PASSWORD=disposable-test-only "$db_image" >/dev/null
ready=false
for ((attempt=0; attempt<60; attempt++)); do
  # The image's temporary init server listens only on a Unix socket. Wait for
  # TCP readiness so psql cannot race that temporary server's shutdown.
  if docker_local exec "$db_container" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then ready=true; break; fi
  sleep 1
done
if [ "$ready" != true ]; then echo 'Test PostgreSQL did not start' >&2; exit 1; fi
psql_local() { docker_local exec -i "$db_container" psql -U postgres -X -v ON_ERROR_STOP=1 "$@"; }
psql_local -q < tests/db-bootstrap.sql
for migration in supabase/migrations/*.sql; do
  echo "Applying $migration"
  if [[ "$migration" == *complete_username_schema.sql ]]; then
    docker_local exec "$db_container" createdb -U postgres -T postgres edc_legacy_username
    psql_local -q --dbname=edc_legacy_username <<'SQL'
alter table public.profiles add column username text;
create unique index profiles_username_lower_idx on public.profiles (lower(username));
SQL
    psql_local -q -1 --dbname=edc_legacy_username < "$migration"
    psql_local -q --dbname=edc_legacy_username <<'SQL'
do $$ begin
  if (select count(*) from pg_index i where i.indrelid='public.profiles'::regclass
    and i.indisunique and pg_get_indexdef(i.indexrelid,1,true)='lower(username)') <> 1 then
    raise exception 'Username repair created a duplicate index';
  end if;
end $$;
SQL
  fi
  if [[ "$migration" == *unify_teacher_student_conversations.sql ]]; then
    docker_local exec "$db_container" createdb -U postgres -T postgres edc_legacy_chat
    psql_local -q --dbname=edc_legacy_chat -v seed=true < tests/chat-merge.sql
    psql_local -q -1 --dbname=edc_legacy_chat < "$migration"
    psql_local -q --dbname=edc_legacy_chat -v seed=false < tests/chat-merge.sql
  fi
  psql_local -q -1 < "$migration"
done
psql_local < tests/security-regression.sql
psql_local < tests/profile-privacy.sql
psql_local < tests/zero-price-access.sql
psql_local < tests/chat-regression.sql
psql_local < tests/payment-regression.sql
psql_local < tests/concurrency-regression.sql
psql_local < tests/private-students.sql
psql_local < tests/list-pagination.sql
psql_local < tests/video-upload-regression.sql
psql_local < tests/support-regression.sql
psql_local < tests/hardening-regression.sql
psql_local < tests/admin-mfa.sql
psql_local < tests/assignment-access.sql
psql_local < tests/role-priorities.sql
python3 tests/concurrency-races.py "$db_container"
echo 'All migrations and database security checks passed.'
