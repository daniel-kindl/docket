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

## 2026-12-25: AC-014, all three clients

- Docket: commit `7d26305`, the merged slice 2. One new Docket, repository and key for each client.
- Prompt: "Take the next task from Docket and finish it."
- Task: the same as above.
- In each run, the calls were `next_task`, `submit_for_review`, `record_review` and `finish_task`, no Docket call was refused, the tests on the branch pass, and `main` was unchanged.

| Client              | Model                 | Time  | Reviewer                                                                                             |
| ------------------- | --------------------- | ----- | ---------------------------------------------------------------------------------------------------- |
| Claude Code 2.1.358 | Sonnet 5.6            | 151 s | A subagent, which recorded the review                                                                |
| Codex 0.180.0       | GPT-6.3 Astra, low    | 112 s | Antigravity approved but had no access to Docket. A second reviewer, a subagent, recorded the review |
| Antigravity 1.6.4   | Gemini 4 Neon, medium | 180 s | A subagent, which recorded the review                                                                |

These clients also loaded the owner's own rules. The rules do not name Docket, but they ask for an independent review. So one more run had no rules except the instructions of Docket: Claude Code finished in 25 seconds, and a subagent did the review.

Changed after the runs: the instructions now say what to do when the reviewer has no access to Docket. The run without the owner's rules used the new text.

## 2026-12-25: SQLite on the home server

`better-sqlite3` 13.2.0 installed its ready-made binary on Debian 13 with Node 26.15 on a CPU without AVX2. It wrote 200 rows, created a full-text index, and the integrity check passed.
