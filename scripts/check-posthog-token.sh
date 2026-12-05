#!/usr/bin/env bash
# ZNLY-494: the production build must carry the PostHog token of the Zennly-prod project, or every analytics / speed event
# goes to another project (or nowhere) without any error. Fails when the built JS has no phc_ token starting with the expected prefix.
# Usage: POSTHOG_PROJECT_TOKEN_PREFIX=phc_xxxx scripts/check-posthog-token.sh [build-dir]
# The prefix is a plain GitHub variable (not a secret); only prefixes are ever printed, never a whole token.
set -euo pipefail
dir="${1:-build}"
want="${POSTHOG_PROJECT_TOKEN_PREFIX:-}"
if [[ ! "$want" =~ ^phc_[A-Za-z0-9]+$ ]]; then
  echo "::error::GitHub variable POSTHOG_PROJECT_TOKEN_PREFIX is empty or not like phc_xxxx. Set it (Settings > Environments > production > Variables) to the first characters of the Zennly-prod PostHog project token."
  exit 1
fi
[ -d "$dir" ] || { echo "::error::build directory '$dir' not found"; exit 1; }
n=${#want}
built=$(grep -rhoE --include='*.js' 'phc_[A-Za-z0-9]{20,}' "$dir" | sort -u | cut -c1-"$n" || true)
if [ -z "$built" ]; then
  echo "::error::No PostHog token (phc_...) in the built JS: the VITE_POSTHOG_KEY secret is empty or missing, so production would send no analytics."
  exit 1
fi
if printf '%s\n' "$built" | grep -qxF "$want"; then
  echo "PostHog token check passed: the build carries a token starting $want"
else
  echo "::error::PostHog token mismatch: the build carries a token starting $(printf "%s" "$built" | tr "\n" ","), but Zennly-prod expects $want. Fix the VITE_POSTHOG_KEY secret in the production environment."
  exit 1
fi
