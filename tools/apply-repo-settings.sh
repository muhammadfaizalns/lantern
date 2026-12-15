#!/usr/bin/env bash
# Applies the repository's GitHub settings. Safe to run again: every call sets a value.
# Needs the GitHub CLI logged in as an admin of the repository: gh auth login
set -euo pipefail

REPO="${1:-muhammadfaizalns/lantern}"
echo "Applying settings to $REPO"

# General: description, topics, features, merge rules
gh api -X PATCH "repos/$REPO" --silent \
  -f description="Power tools for Odoo 16 to 20 in one browser extension: merge duplicates, bulk edit with undo, explain access rights, diff databases, import/export spreadsheets." \
  -F has_issues=true -F has_wiki=false -F has_projects=false -F has_discussions=false \
  -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false \
  -f squash_merge_commit_title=PR_TITLE -f squash_merge_commit_message=PR_BODY \
  -F delete_branch_on_merge=true -F allow_auto_merge=true -F allow_update_branch=true
echo "  general settings"

gh api -X PUT "repos/$REPO/topics" --silent \
  -f "names[]=odoo" -f "names[]=odoo-tools" -f "names[]=browser-extension" -f "names[]=chrome-extension" \
  -f "names[]=firefox-addon" -f "names[]=erp" -f "names[]=data-quality" -f "names[]=deduplication" \
  -f "names[]=bulk-edit" -f "names[]=excel"
echo "  topics"

# Security: private vulnerability reports, Dependabot alerts and fixes, secret scanning, code scanning
gh api -X PUT "repos/$REPO/private-vulnerability-reporting" --silent
gh api -X PUT "repos/$REPO/vulnerability-alerts" --silent
gh api -X PUT "repos/$REPO/automated-security-fixes" --silent
gh api -X PATCH "repos/$REPO" --silent --input - <<'JSON'
{"security_and_analysis": {
  "secret_scanning": {"status": "enabled"},
  "secret_scanning_push_protection": {"status": "enabled"},
  "secret_scanning_non_provider_patterns": {"status": "enabled"}
}}
JSON
gh api -X PATCH "repos/$REPO/code-scanning/default-setup" --silent -f state=configured -f query_suite=extended
echo "  security features"

# Actions: read-only token by default; workflows can't approve pull requests
gh api -X PUT "repos/$REPO/actions/permissions/workflow" --silent \
  -f default_workflow_permissions=read -F can_approve_pull_request_reviews=false
echo "  actions permissions"

# Protect the default branch: changes go through a pull request with green CI, no force pushes or deletion
ruleset_id=$(gh api "repos/$REPO/rulesets" --jq '.[] | select(.name=="Protect main") | .id')
method=POST; path="repos/$REPO/rulesets"
if [ -n "$ruleset_id" ]; then method=PUT; path="repos/$REPO/rulesets/$ruleset_id"; fi
gh api -X "$method" "$path" --silent --input - <<'JSON'
{
  "name": "Protect main",
  "target": "branch",
  "enforcement": "active",
  "conditions": {"ref_name": {"include": ["~DEFAULT_BRANCH"], "exclude": []}},
  "rules": [
    {"type": "deletion"},
    {"type": "non_fast_forward"},
    {"type": "required_linear_history"},
    {"type": "pull_request", "parameters": {
      "required_approving_review_count": 0,
      "dismiss_stale_reviews_on_push": true,
      "require_code_owner_review": false,
      "require_last_push_approval": false,
      "required_review_thread_resolution": true
    }},
    {"type": "required_status_checks", "parameters": {
      "strict_required_status_checks_policy": true,
      "required_status_checks": [{"context": "test"}]
    }}
  ]
}
JSON
echo "  branch ruleset 'Protect main'"
echo "Done."
