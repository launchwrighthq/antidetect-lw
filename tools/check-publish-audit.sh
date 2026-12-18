#!/usr/bin/env bash
# Usage: tools/check-publish-audit.sh <owner/repo> <sha>
#
# The first step of each publish job. It waits until the commit has the commit status
# `publish-audit` with state success, which the local publish gate sets after a clean audit, and
# fails without it. It asks every 15 s for up to 10 minutes. gh reads GH_TOKEN, which needs
# `statuses: read`. PUBLISH_AUDIT_POLL_SECONDS and PUBLISH_AUDIT_WAIT_SECONDS change the times.
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: $0 <owner/repo> <sha>" >&2
  exit 2
fi
repo="$1"
sha="$2"
poll="${PUBLISH_AUDIT_POLL_SECONDS:-15}"
wait_limit="${PUBLISH_AUDIT_WAIT_SECONDS:-600}"
start=$SECONDS
last=""

# A commit that CI made, such as the release-branch commit of the engine release watch, never
# passes the local gate. It holds only generated content, so the check moves to its nearest
# ancestor that a person made. Ten steps at most.
bot="github-actions[bot]"
for _ in 1 2 3 4 5 6 7 8 9 10; do
  # A failed lookup counts as a person's commit; the status check below then reports the gh error.
  author=$(gh api "repos/$repo/commits/$sha" --jq '.author.login // ""' 2>/dev/null) || author=""
  [ "$author" = "$bot" ] || break
  parent=$(gh api "repos/$repo/commits/$sha" --jq '.parents[0].sha // ""')
  if [ -z "$parent" ]; then
    echo "::error::$repo $sha is a commit of $bot with no parent to check." >&2
    exit 1
  fi
  echo "publish-audit: $sha is a commit of $bot, so the check moves to its parent $parent"
  sha="$parent"
done

while :; do
  if state=$(gh api "repos/$repo/commits/$sha/status" \
      --jq '[.statuses[] | select(.context == "publish-audit") | .state][0] // "none"' 2>&1); then
    case "$state" in
      success)
        echo "publish-audit: $repo $sha has the publish-audit success status"
        exit 0
        ;;
      failure | error)
        echo "::error::$repo $sha has the publish-audit status $state. Publish nothing from this commit."
        exit 1
        ;;
    esac
    last="the publish-audit status is $state"
  else
    last="gh api failed: $(printf '%s\n' "$state" | tail -n 1)"
  fi
  if [ $((SECONDS - start + poll)) -gt "$wait_limit" ]; then
    break
  fi
  echo "publish-audit: waiting for the status of $sha ($last)"
  sleep "$poll"
done

echo "::error::$repo $sha has no publish-audit success status after $wait_limit s ($last)." \
  "The local publish gate sets it after a clean push from a repository that opts in," \
  "or stamp.py of the publish-audit skill sets it. Audit the commit, then run this workflow again."
exit 1
