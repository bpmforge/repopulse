// Model-call cost shapes (W30-06). Each one spends model calls or tokens the
// same work could do without.
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';

const anthropic = new Anthropic();
const openai = new OpenAI();

// call-in-loop: one request per item, where one batched request would do.
export async function summariseAll(docs: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const doc of docs) {
    const r = await anthropic.messages.create({
      model: 'claude-haiku-4-5',
      max_tokens: 400,
      messages: [{ role: 'user', content: doc }],
    });
    out.push(String(r.id));
  }
  return out;
}

export async function embedEach(texts: string[]) {
  return Promise.all(texts.map((t) => openai.embeddings.create({ model: 'text-embedding-3-small', input: t })));
}

// large fixed prompt inline in the call: rebuilt and re-sent, uncached, every call.
export async function review(diff: string) {
  return anthropic.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 1000,
    system: "You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. ",
    messages: [{ role: 'user', content: diff }],
  });
}

// constant request: the same literal input every time; the answer can be kept.
export async function intentVector() {
  return openai.embeddings.create({ model: 'text-embedding-3-small', input: 'refund request' });
}

// top-tier model for a yes or no.
export async function isSpam(text: string) {
  return anthropic.messages.create({
    model: 'claude-opus-4-1',
    max_tokens: 5,
    messages: [{ role: 'user', content: `Spam? Answer yes or no.\n${text}` }],
  });
}

// NEAR MISS kept here because bpm-perf-await-in-loop rightly fires on it:
// An agent's tool loop calls the model until it is done: not a per-item loop.
export async function agent(task: string) {
  const messages = [{ role: 'user' as const, content: task }];
  while (true) {
    const r = await anthropic.messages.create({ model: 'claude-sonnet-4-5', max_tokens: 2000, messages });
    if (r.stop_reason !== 'tool_use') return r;
  }
}
