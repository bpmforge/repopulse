// W30-07 clean fixture: near-misses for bpm-ai-untrusted-system-prompt. None
// of these may fire.
import express from 'express';
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { generateText } from 'ai';

const app = express();
const openai = new OpenAI();
const anthropic = new Anthropic();

const SYSTEM_PROMPT = 'You are a support bot. Answer from the help centre only.';
const PERSONAS: Record<string, string> = {
  formal: 'Answer formally.',
  casual: 'Answer casually.',
};

app.post('/chat', async (req, res) => {
  // The user's text goes in the user turn; the system turn is a constant.
  const completion = await openai.chat.completions.create({
    model: 'gpt-4.1-mini',
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: req.body.message },
    ],
  });
  res.json(completion.choices[0]?.message);
});

app.post('/claude', async (req, res) => {
  // Per-request variation picked from a constant table.
  const style = PERSONAS[req.query.persona as string] ?? PERSONAS.formal;
  const msg = await anthropic.messages.create({
    model: 'claude-haiku',
    max_tokens: 512,
    system: `${SYSTEM_PROMPT} ${style}`,
    messages: [{ role: 'user', content: String(req.body.message) }],
  });
  res.json(msg);
});

export async function POST(request: Request) {
  const body = await request.json();
  const { text } = await generateText({
    model: 'openai/gpt-4.1-mini',
    system: SYSTEM_PROMPT,
    prompt: String(body.question),
  });
  return Response.json({ text });
}

// `instructions` on an order is delivery instructions, not a model's.
app.post('/orders', async (req, res) => {
  const order = { item: req.body.item, instructions: req.body.instructions };
  res.json(order);
});
