// W30-07 triggering fixture: agents with permission prompts bypassed.
import { query } from '@anthropic-ai/claude-agent-sdk';
import { spawn } from 'node:child_process';

export async function runAgent(task: string) {
  const out: unknown[] = [];
  for await (const message of query({
    prompt: task,
    options: {
      // ruleid: bpm-ai-agent-permissions-bypassed
      permissionMode: 'bypassPermissions',
    },
  })) {
    out.push(message);
  }
  return out;
}

export function runCli(task: string) {
  // ruleid: bpm-ai-agent-permissions-bypassed
  return spawn('claude', ['-p', task, '--dangerously-skip-permissions']);
}
