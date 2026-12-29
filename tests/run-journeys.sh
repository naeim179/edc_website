#!/usr/bin/env bash
# Spin up disposable services only on a fresh, hosted runner.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted ]]; then
  echo 'Requires a disposable GitHub-hosted runner.' >&2
  exit 1
fi
export NEXT_TELEMETRY_DISABLED=1
cleanup() {
  if [[ -n ${server_pid:-} ]]; then kill "$server_pid" 2>/dev/null || true; fi
  node_modules/.bin/supabase stop --no-backup >/dev/null || true
}
trap cleanup EXIT
node_modules/.bin/supabase start -x studio,imgproxy,edge-runtime,logflare,vector,postgres-meta,mailpit > /dev/null
# Only the local CLI provides credentials. Never read a linked project's env.
eval "$(node_modules/.bin/supabase status -o env | grep -E '^(API_URL|ANON_KEY|SERVICE_ROLE_KEY)=')"
[[ "$API_URL" == http://127.0.0.1:54321 && -n "$ANON_KEY" && -n "$SERVICE_ROLE_KEY" ]]
# Run the SDK + server action regression against this fresh stack. Missing
# fixtures or setup errors must fail validation, never silently skip checkout.
TEST_CHECKOUT_SUPABASE_URL="$API_URL" TEST_CHECKOUT_ANON_KEY="$ANON_KEY" \
  TEST_CHECKOUT_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" npm run test:all

export NEXT_PUBLIC_SUPABASE_URL="$API_URL" NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$ANON_KEY"
export SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" SITE_URL=http://127.0.0.1:3000
npm install --no-save --ignore-scripts playwright-core@1.56.1
node_modules/.bin/playwright-core install --with-deps firefox webkit
# Development headers allow the local Supabase origin for browser MFA.
# The separate application job builds both production targets with strict CSP.
node_modules/.bin/next dev --webpack --hostname 127.0.0.1 --port 3000 &
server_pid=$!
curl -fsS --retry 20 --retry-connrefused --retry-delay 1 "$SITE_URL/login" >/dev/null
node tests/role-journeys.mjs
