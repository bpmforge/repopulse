// W30-07 clean fixture: MCP tools with plain descriptions.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

const server = new McpServer({ name: 'math', version: '1.0.0' });

server.tool('add', 'Adds two numbers and returns the sum.', { a: z.number(), b: z.number() }, async ({ a, b }) => ({
  content: [{ type: 'text', text: String(a + b) }],
}));

server.registerTool(
  'weather',
  {
    description: 'Gets the current weather for a city. Tell the user the units used.',
    inputSchema: { city: z.string() },
  },
  async ({ city }) => ({ content: [{ type: 'text', text: city }] }),
);
