#!/usr/bin/env bash
# Run manually only. All addresses are internal Unix sockets in a new container.
set -euo pipefail
cd "$(dirname "$0")/../.."
container="academy-sizing-$$"
docker_local() {
  env -u DOCKER_HOST -u DOCKER_CONTEXT -u DOCKER_TLS -u DOCKER_TLS_VERIFY -u DOCKER_CERT_PATH \
    docker --host=unix:///var/run/docker.sock "$@"
}
inside() { docker_local exec -i "$container" "$@"; }
psql_local() { inside psql -qAtX -U postgres -v ON_ERROR_STOP=1 -d "$@"; }
docker_local run -d --network none --memory=512m --cpus=1 --name "$container" \
  -e POSTGRES_PASSWORD=disposable-sizing-only postgres:17 -c max_connections=60 -c shared_buffers=96MB >/dev/null
trap 'docker_local rm -fv "$container" >/dev/null' EXIT
for i in {1..60}; do
  if inside pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
inside createdb -U postgres sizing
{
  cat tests/db-bootstrap.sql
  for migration in supabase/migrations/*.sql; do
    printf '\nBEGIN;\n'
    cat "$migration"
    printf '\nCOMMIT;\n'
  done
} | psql_local sizing >/dev/null
inside createdb -U postgres -T sizing empty_schema
inside sh -c 'cat > /student.sql' < tests/capacity/student.sql
measure() {
  echo "students=$1 months=$2 messages=$3 attachments=$4"
  psql_local sizing -v students="$1" -v months="$2" -v messages="$3" -v attachments="$4" < tests/capacity/fixtures.sql
}
for scenario in '200 12 30 4' '200 24 30 4' '250 12 30 7' '250 24 100 7'; do
  read -r students months messages attachments <<< "$scenario"
  measure "$students" "$months" "$messages" "$attachments"
  inside dropdb -U postgres sizing
  inside createdb -U postgres -T empty_schema sizing
done
measure 250 24 30 7
for clients in 1 10 25 40; do
  report=$(inside pgbench -U postgres -n -D students=250 -c "$clients" -j 2 -T 10 -f /student.sql \
    -l --log-prefix="/bench-$clients" sizing)
  echo "$report"
  grep -q 'number of failed transactions: 0 ' <<< "$report"
  inside sh -c "cat /bench-$clients.*" | awk '{print $3}' | sort -n | \
    awk '{a[NR]=$1} END{if(!NR) exit 1;printf "successful=%d p95_ms=%.2f p99_ms=%.2f\n", NR, a[int((NR-1)*.95)+1]/1000,a[int((NR-1)*.99)+1]/1000}'
done
# Verify a second database from a custom-format dump, including all fixture
# tables. Stream row digests in stable order, keeping all data in the container.
inside pg_dump -U postgres -Fc -f /sizing.dump sizing
inside createdb -U postgres -T template0 recovered
inside pg_restore -U postgres -d recovered --exit-on-error /sizing.dump
digest() {
  inside sh -ec 'psql -U postgres -XqAt -v ON_ERROR_STOP=1 -d "$1" -f /verify.sql >/rows-"$1"; sha256sum /rows-"$1" | cut -d" " -f1' _ "$1"
}
psql_local sizing -c "select format('select %L,md5(row_to_json(r)::text) from %I.%I r order by 2;',schemaname||'.'||tablename,schemaname,tablename) from pg_tables where schemaname not in ('pg_catalog','information_schema') order by schemaname,tablename" | inside sh -c 'cat >/verify.sql'
before=$(digest sizing)
after=$(digest recovered)
[[ "$before" == "$after" && -n "$before" ]]
echo "Restored database rows verified: $before"
