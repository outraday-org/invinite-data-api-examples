---
name: commit-and-push
description: Commit the selected changes in this Examples repository and push the feature branch.
disable-model-invocation: true
argument-hint: '[paths or scope]'
---

# Commit and push

Use only when the user explicitly invokes this command or asks to commit and push. Work from the `invinite-data-api-examples` repository root; do not act on sibling checkouts.

1. Inspect `git status --short --branch`, staged and unstaged diffs, and the last five commit subjects. Include untracked files in the scope review. If there's nothing to commit, stop without making an empty commit or pushing. If Git has a merge/rebase in progress or HEAD is detached, stop. On the default branch, create a feature branch before committing; never push the default branch directly.
2. If the user names a scope, include only that scope. Otherwise include the pending changes that belong to the requested work. Ask if ownership or scope is unclear, or if the index already contains anything outside that scope; don't reset or unstage someone else's work. Stage vetted paths explicitly, including the old and new sides of task-file renames; don't use a blanket `git add -A`.
3. Keep `.env`, local settings, credentials, dependency folders, raw responses, and local media out of the index. `.env.example` is allowed only with placeholders. Review the staged paths and diff before committing. Use `gitleaks git --staged --redact` if installed. Stop if a secret, unapproved private file, or unrelated change is staged; report paths only, never values. Run `git diff --cached --check`.
4. Commit with a short, imperative subject matching the repository style (for example, `Add Pi research terminal`). End the message with `Co-Authored-By: Claude Code <noreply@anthropic.com>`. Never amend or skip hooks. This command doesn't initiate builds, live API calls, or recordings. If a hook fails, report it and keep the user's changes intact.
5. Push the committed feature branch to its matching upstream on `origin`, or use `git push -u origin HEAD` if it has no upstream. Stop if the configured upstream points elsewhere or the push is rejected. Never force-push. Do not create or merge a PR from this command.
6. Report the commit SHA, branch, and whether the push succeeded. Note any pending changes outside the commit scope.
