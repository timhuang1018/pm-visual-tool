import { readFileSync } from 'node:fs';
import type { SessionUpdate } from '../shared/types';

const EVENTS = {
  SessionStart: 'start',
  UserPromptSubmit: 'prompt',
  PreToolUse: 'tool',
  PostToolUse: 'tool',
  Stop: 'idle',
  Interrupt: 'idle',
  SessionEnd: 'close',
} as const;

const TOOL_ACTIVITY: Record<string, string> = {
  apply_patch: 'Editing files',
  edit: 'Editing files',
  multiedit: 'Editing files',
  write: 'Editing files',
  read: 'Reading files',
  glob: 'Finding files',
  grep: 'Searching files',
  bash: 'Running commands',
  exec_command: 'Running commands',
  websearch: 'Searching the web',
  webfetch: 'Reading a web page',
  update_plan: 'Planning work',
  agent: 'Coordinating work',
};

export type Runtime = 'codex' | 'claude';
export const RUNTIME_NAMES: Record<Runtime, string> = { codex: 'Codex', claude: 'Claude' };

export function hookConfig(runtime: Runtime, toolActivity = false) {
  const handler = { type: 'command', command: `pmv session hook ${runtime}`, timeout: 2 };
  return {
    hooks: Object.fromEntries(
      Object.keys(EVENTS)
        .filter((event) => event !== 'Interrupt' || runtime === 'codex')
        .filter((event) => event !== 'PostToolUse' && (event !== 'PreToolUse' || toolActivity))
        .map((event) => [event, [{ hooks: [handler] }]]),
    ),
  };
}

export function readSessionHook(runtime: Runtime): { id: string; cwd: string; update: SessionUpdate } | null {
  const payload = JSON.parse(readFileSync(0, 'utf8'));
  const id = payload?.session_id;
  const event = payload?.hook_event_name;
  if (typeof id !== 'string' || !/^[\w][\w.-]{0,119}$/.test(id) || typeof payload.cwd !== 'string') return null;
  if (typeof event !== 'string' || !Object.hasOwn(EVENTS, event)) return null;
  if (event === 'SessionStart' && payload.source === 'compact') return null;
  const kind = EVENTS[event as keyof typeof EVENTS];
  const update: SessionUpdate = { kind };
  if (kind === 'tool') {
    const name = typeof payload.tool_name === 'string' ? payload.tool_name.toLowerCase() : '';
    update.text = Object.hasOwn(TOOL_ACTIVITY, name) ? TOOL_ACTIVITY[name] : 'Using tools';
  }
  return { id: `${runtime}:${id}`, cwd: payload.cwd, update };
}
