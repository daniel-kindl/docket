# Runs with real clients

SPEC.md asks for recorded runs with real agent clients (AC-014, AC-065, AC-066). Each run uses a new Docket, a throwaway Git repository and an invented task. The agent has no other instruction about Docket.

## 2026-12-25: AC-014 in part, Claude Code

- Client: Claude Code 2.1.357, model Sonnet 5.6, connected over MCP.
- Docket: commit `d2d0ab2`.
- Prompt: "Take the next task from Docket and finish it."
- Task: fix a function that always returns the first tide, add a test, commit on a branch, do not merge.
- Result: the task was Done after 73 seconds. The owner's session then completed it through the web API.
- Calls: `next_task`, `submit_for_review`, `get_task` and `record_review` by a subagent, `finish_task`. No call was refused.
- Review: a subagent with a new context read the commit, ran the tests and approved. It used the same key, so Docket shows the same name for both (C-008).
- The branch had the fix and four tests that pass. `main` was unchanged.
- Not run yet: Codex and Antigravity.
