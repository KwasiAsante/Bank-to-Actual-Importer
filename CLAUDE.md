# Project rules for Claude

## Ask first
Unless in auto mode or told otherwise, ask before doing anything: before editing files, running commands that change state, committing, pushing, or creating or changing anything on GitHub.

## Research before answering or acting
ALWAYS research on the web before answering or acting on something. Avoid guesswork:
- Research first, then answer.
- Provide links to the sources that support the answer (official docs, release notes, GitHub issues).
- If something cannot be verified, say so explicitly instead of presenting it as fact.

## Branches and pull requests
- **Issues, new features and bug fixes:** work on a branch and open a PR. Then wait for the user to merge it. Merge only when the user says to.
- **Chores that don't need a PR:** a version bump of a tool or dependency, or a change of 1-2 lines in a single file. These can be committed directly on `main`.
- If unsure which applies, ask.
