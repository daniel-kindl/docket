// The error codes that each tool can return (SPEC.md, Table 4). scripts/skills.ts compares the
// skills with this list, and the tests fail when a tool returns a code that is not in it.
import type { ErrorCode } from '../src/server/errors.ts';
import type { ToolName } from '../src/shared/schemas.ts';

export const TOOL_ERRORS: Record<ToolName, readonly ErrorCode[]> = {
  next_task: ['invalid_input', 'not_found'],
  find: ['invalid_input', 'not_found'],
  start_task: ['invalid_input', 'not_found', 'not_startable', 'already_claimed'],
  get_task: ['invalid_input', 'not_found'],
  create_tasks: ['invalid_input', 'not_found', 'cycle', 'request_id_reused'],
  update_task: [
    'invalid_input',
    'not_found',
    'not_allowed',
    'claim_ended',
    'version_conflict',
    'cycle',
    'github_unavailable',
    'request_id_reused',
  ],
  move_task: ['invalid_input', 'not_found', 'not_allowed', 'request_id_reused'],
  log_progress: ['invalid_input', 'claim_ended', 'request_id_reused'],
  release_task: ['invalid_input', 'claim_ended', 'request_id_reused'],
  submit_for_review: [
    'invalid_input',
    'not_found',
    'claim_ended',
    'github_unavailable',
    'request_id_reused',
  ],
  record_review: ['invalid_input', 'not_found', 'submission_outdated', 'request_id_reused'],
  finish_task: [
    'invalid_input',
    'claim_ended',
    'not_ready_to_finish',
    'github_unavailable',
    'request_id_reused',
  ],
  ask_owner: ['invalid_input', 'claim_ended', 'request_id_reused'],
  cancel_task: [
    'invalid_input',
    'not_found',
    'not_allowed',
    'already_claimed',
    'claim_ended',
    'request_id_reused',
  ],
  comment: ['invalid_input', 'not_found', 'claim_ended', 'request_id_reused'],
  prepare_upload: ['invalid_input', 'not_found', 'claim_ended'],
  get_file: ['invalid_input', 'not_found'],
  report_time: ['invalid_input', 'not_found'],
  list_projects: ['invalid_input', 'not_found'],
  save_project: ['invalid_input', 'not_found', 'request_id_reused'],
  save_workspace: ['invalid_input', 'not_found', 'request_id_reused'],
  save_status: ['invalid_input', 'not_found', 'request_id_reused'],
  save_view: ['invalid_input', 'not_found', 'request_id_reused'],
};
