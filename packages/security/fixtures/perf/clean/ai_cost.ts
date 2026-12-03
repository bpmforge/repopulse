// The same jobs done without the waste (W30-06 near misses).
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';

const anthropic = new Anthropic();
const openai = new OpenAI();

// One embeddings request for the whole list.
export async function embedAll(texts: string[]) {
  return openai.embeddings.create({ model: 'text-embedding-3-small', input: texts });
}

// A loop that only builds the requests; one batch call sends them.
export function requestsFor(docs: string[]) {
  const reqs = [];
  for (const doc of docs) reqs.push({ custom_id: doc.slice(0, 8), params: { model: 'claude-haiku-4-5', max_tokens: 400, messages: [{ role: 'user', content: doc }] } });
  return reqs;
}

// A short system prompt is fine inline.
export async function classify(text: string) {
  return anthropic.messages.create({
    model: 'claude-haiku-4-5',
    max_tokens: 5,
    system: 'Answer yes or no.',
    messages: [{ role: 'user', content: text }],
  });
}

// A large prompt held once and marked for caching.
const REVIEW_PROMPT = "You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. You are a careful reviewer. ";
export async function review(diff: string) {
  return anthropic.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 1000,
    system: [{ type: 'text', text: REVIEW_PROMPT, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: diff }],
  });
}

// A top-tier model asked for a long answer is not a yes or no.
export async function plan(text: string) {
  return anthropic.messages.create({ model: 'claude-opus-4-1', max_tokens: 4000, messages: [{ role: 'user', content: text }] });
}

// The input varies: nothing to keep.
export async function vectorFor(text: string) {
  return openai.embeddings.create({ model: 'text-embedding-3-small', input: text });
}
