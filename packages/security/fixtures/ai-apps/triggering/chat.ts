// W30-07 triggering fixture: request input written into a model's
// instructions. Each `ruleid:` comment names the rule that must fire on the
// next line.
import express from 'express';
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { generateText } from 'ai';
import { Agent } from '@openai/agents';
import { SystemMessage } from '@langchain/core/messages';

const app = express();
const openai = new OpenAI();
const anthropic = new Anthropic();

app.post('/chat', async (req, res) => {
  const completion = await openai.chat.completions.create({
    model: 'gpt-4.1-mini',
    messages: [
      // ruleid: bpm-ai-untrusted-system-prompt
      { role: 'system', content: `You are a support bot for ${req.body.company}.` },
      { role: 'user', content: req.body.message },
    ],
  });
  res.json(completion.choices[0]?.message);
});

app.post('/claude', async (req, res) => {
  const persona = req.query.persona;
  const msg = await anthropic.messages.create({
    model: 'claude-haiku',
    max_tokens: 512,
    // ruleid: bpm-ai-untrusted-system-prompt
    system: 'Act as ' + persona,
    messages: [{ role: 'user', content: String(req.body.message) }],
  });
  res.json(msg);
});

export async function POST(request: Request) {
  const body = await request.json();
  const { text } = await generateText({
    model: 'openai/gpt-4.1-mini',
    // ruleid: bpm-ai-untrusted-system-prompt
    system: body.rules,
    prompt: 'Summarise the ticket.',
  });
  return Response.json({ text });
}

app.post('/agent', async (req, res) => {
  const agent = new Agent({
    name: 'helper',
    // ruleid: bpm-ai-untrusted-system-prompt
    instructions: req.body.instructions,
  });
  res.json({ name: agent.name });
});

app.get('/lc', async (req, res) => {
  // ruleid: bpm-ai-untrusted-system-prompt
  const sys = new SystemMessage(`Answer in the style of ${req.headers['x-style']}`);
  res.json({ sys });
});
