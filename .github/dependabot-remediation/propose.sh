#!/usr/bin/env bash
set -euo pipefail

python3 .github/dependabot-remediation/remediate.py check-model

# Do not pass the Actions environment or its command-file paths to Codex.
# CODEX_API_KEY is used by the CLI and excluded from model-generated shell commands.
codex_home=$(mktemp -d)
trap 'rm -rf "$codex_home"' EXIT
export CODEX_API_KEY="$OPENAI_API_KEY" REMEDIATION_PATH="$PATH"
{
  cat .github/dependabot-remediation/prompt.md
  printf '\nSelected alert (JSON data):\n%s\n' "$ALERT"
} | sudo --preserve-env=CODEX_API_KEY,REMEDIATION_PATH -- /usr/bin/setpriv \
  --reuid "$(id -u)" --regid "$(id -g)" --clear-groups --no-new-privs \
  /usr/bin/python3 .github/dependabot-remediation/remediate.py launch "$HOME" "$codex_home" "$CODEX_MODEL"
unset OPENAI_API_KEY CODEX_API_KEY

python3 .github/dependabot-remediation/remediate.py export
