// W30-07 clean fixture: agents that keep their permission prompts.
import { query } from '@anthropic-ai/claude-agent-sdk';
import { spawn } from 'node:child_process';

export async function runAgent(task: string) {
  const out: unknown[] = [];
  for await (const message of query({
    prompt: task,
    options: {
      permissionMode: 'default',
      allowedTools: ['Read', 'Grep'],
      dangerouslySkipPermissions: false,
    },
  })) {
    out.push(message);
  }
  return out;
}

export function runCli(task: string) {
  return spawn('claude', ['-p', task, '--allowedTools', 'Read']);
}
