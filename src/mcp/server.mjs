#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { analyzeComponent, forgeTests, locatorGaps } = require('./tools.js');

const server = new McpServer({ name: 'rn-test-forge', version: '0.1.0' });

// Every tool accepts inline source OR a filesystem path.
const sourceInput = {
  source: z.string().optional().describe('Raw component source (JS/TS/JSX/TSX). Preferred for agents.'),
  filename: z.string().optional().describe('Name used for output naming when source is inline.'),
  path: z.string().optional().describe('Filesystem path to a component file (alternative to source).'),
};

server.registerTool(
  'analyze_component',
  {
    title: 'Analyze RN component',
    description:
      'Parse a React Native component and return its structured model: props, ' +
      'state, handlers, JSX interactions, testIDs/a11y labels, conditional branches, ' +
      'and async/validation flags. Read-only.',
    inputSchema: sourceInput,
  },
  async (args) => analyzeComponent(args)
);

server.registerTool(
  'forge_tests',
  {
    title: 'Forge tests for RN component',
    description:
      'Run the full pipeline: analyze the component, plan which unit/component/e2e ' +
      'tests its functionality warrants, and return generated Jest+RNTL tests, a ' +
      'locator map, and a Maestro flow. Returns files as strings; does not write to disk.',
    inputSchema: sourceInput,
  },
  async (args) => forgeTests(args)
);

server.registerTool(
  'locator_gaps',
  {
    title: 'Find missing testIDs',
    description:
      'Report interactive/assertable JSX elements that lack a testID, with a ' +
      'suggested stable id for each. Pass fix:true to also return the source with ' +
      'testIDs injected (formatting preserved). Never writes to disk.',
    inputSchema: { ...sourceInput, fix: z.boolean().optional().describe('Return fixed source too.') },
  },
  async (args) => locatorGaps(args)
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error('rn-test-forge MCP server running on stdio');
