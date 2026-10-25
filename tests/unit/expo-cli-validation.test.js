import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { beforeAll, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);
const expoRequire = createRequire(require.resolve('expo/package.json'));
const cliPackage = expoRequire.resolve('@expo/cli/package.json');
const server = path.join(path.dirname(cliPackage), 'build/src/start/server');
const { PluginSchema, DevToolsPluginOutputSchema } = require(path.join(server, 'DevToolsPlugin.schema.js'));
const { DevToolsPlugin } = require(path.join(server, 'DevToolsPlugin.js'));
const { createMCPDevToolsExtensionSchema } = require(path.join(server, 'createMCPDevToolsExtensionSchema.js'));
const { DevToolsPluginCliExtensionResults } = require(path.join(server, 'DevToolsPluginCliExtensionResults.js'));
const { DevToolsPluginCliExtensionExecutor } = require(path.join(server, 'DevToolsPluginCliExtensionExecutor.js'));
const { addMcpCapabilities } = require(path.join(server, 'MCPDevToolsPluginCLIExtensions.js'));
const fixture = path.join(root, '.codex-progress/tmp/expo-cli-validation-' + randomUUID());
const parameters = [{ name: 'count', type: 'number' }, { name: 'label', type: 'text' }, { name: 'confirm', type: 'confirm' }];
const descriptor = () => ({
 packageName: 'synthetic-devtool', packageRoot: fixture, bannerTitle: 'Synthetic',
 cliExtensions: { description: 'Local validation fixture', entryPoint: 'command.cjs', commands: [
  { name: 'inspect', title: 'Inspect', environments: ['cli', 'mcp'], parameters },
  { name: 'local', title: 'Local only', environments: ['cli'] },
 ] },
});

beforeAll(async () => {
 await fs.mkdir(fixture, { recursive: true });
 await fs.writeFile(path.join(fixture, 'command.cjs'), `
  const [command, raw] = process.argv.slice(2);
  const args = JSON.parse(raw);
  process.stdout.write(JSON.stringify([{type:'text',level:'info',text:JSON.stringify({command,args})}]));
 `);
});

it('validates real Expo plugin descriptors and preserves readonly/unknown-field semantics', () => {
 const parsed = PluginSchema.parse({ ...descriptor(), unknown: 'discard' });
 expect(parsed.unknown).toBeUndefined();
 expect(Object.isFrozen(parsed.cliExtensions.commands[0].environments)).toBe(true);
 expect(new DevToolsPlugin(parsed, root).bannerTitle).toBe('Synthetic');
 expect(PluginSchema.safeParse({ ...descriptor(), packageName: 1 }).success).toBe(false);
 const invalid = descriptor(); invalid.cliExtensions.commands[0].parameters = [{ name: '', type: 'invalid' }];
 expect(() => new DevToolsPlugin(invalid, root)).toThrow('Invalid plugin configuration');
 expect(PluginSchema.safeParse({ ...descriptor(), cliExtensions: { ...descriptor().cliExtensions, commands: [] } }).success).toBe(false);
});

it('builds real strict MCP command schemas with typed parameters, enums and descriptions', () => {
 const schema = createMCPDevToolsExtensionSchema(descriptor());
 const input = { command: 'inspect', count: 2, label: 'Синтетика', confirm: true };
 expect(schema.parse(input)).toEqual(input);
 expect(schema.shape.count.description).toContain('inspect');
 expect(schema.safeParse({ command: 'unknown' }).success).toBe(false);
 expect(schema.safeParse({ ...input, count: '2' }).success).toBe(false);
 expect(schema.safeParse({ ...input, confirm: 'true' }).success).toBe(false);
 expect(schema.safeParse({ ...input, unexpected: true }).success).toBe(false);
});

it('parses actual CLI output and retains invalid-JSON and plain-text behavior', () => {
 const output = new DevToolsPluginCliExtensionResults();
 output.append(JSON.stringify([{ type: 'text', text: 'ready', level: 'info' }, { type: 'image', url: 'https://example.test/synthetic.png' }]));
 output.append(JSON.stringify([{ type: 'image', url: 'invalid' }]));
 output.append('local plain text\nsecond line');
 output.exit(2);
 const lines = output.getOutput();
 expect(lines[0]).toEqual({ type: 'text', text: 'ready', level: 'info' });
 expect(lines[1]).toEqual({ type: 'image', url: 'https://example.test/synthetic.png' });
 expect(lines[2]).toMatchObject({ type: 'text', level: 'error', text: expect.stringContaining('Invalid JSON:') });
 expect(lines.slice(3, 5).map(line => line.text)).toEqual(['local plain text', 'second line']);
 expect(lines[5]).toMatchObject({ level: 'error', text: 'Process exited with code 2' });
 expect(DevToolsPluginOutputSchema.safeParse([{ type: 'text', text: 1 }]).success).toBe(false);
});

it('executes a real local Node plugin after validation and rejects invalid calls before execution', async () => {
 const executor = new DevToolsPluginCliExtensionExecutor(descriptor(), root);
 const args = { count: 2, label: 'Синтетика', confirm: false };
 const lines = await executor.execute({ command: 'inspect', args, metroServerOrigin: 'http://127.0.0.1:1' });
 expect(lines).toHaveLength(1);
 expect(JSON.parse(lines[0].text)).toEqual({ command: 'inspect', args });
 expect(() => executor.validate({ command: 'missing', args })).toThrow('not found');
 expect(() => executor.validate({ command: 'inspect', args: { ...args, count: '2' } })).toThrow('expected number');
 expect(() => executor.validate({ command: 'inspect', args: { count: 2 } })).toThrow('Expected 3');
 expect(() => new DevToolsPluginCliExtensionExecutor({ ...descriptor(), cliExtensions: { ...descriptor().cliExtensions, entryPoint: '../escape.cjs' } }, root)).toThrow('escapes packageRoot');
});

it('registers MCP-scoped real schemas and executes the handler through the local plugin', async () => {
 // Only the optional external MCP transport is isolated; schemas/executor/child are real.
 const tools = [];
 const transport = { registerTool: (name, definition, handler) => tools.push({ name, definition, handler }) };
 const plugin = new DevToolsPlugin(descriptor(), root);
 const manager = { projectRoot: root, devtoolsPluginManager: { queryPluginsAsync: async () => [plugin] },
  getDefaultDevServer: () => ({ getJsInspectorBaseUrl: () => 'http://127.0.0.1:1' }) };
 await addMcpCapabilities(transport, manager);
 expect(tools).toHaveLength(1);
 const tool = tools[0]; const schema = tool.definition.inputSchema.parameters;
 expect(tool.name).toBe('synthetic-devtool');
 expect(schema.safeParse({ command: 'local' }).success).toBe(false);
 expect(schema.safeParse({ command: 'inspect', count: '2' }).success).toBe(false);
 const args = { command: 'inspect', count: 2, label: 'Синтетика', confirm: true };
 const response = await tool.handler({ parameters: schema.parse(args) });
 expect(response.isError).toBeUndefined();
 expect(JSON.parse(response.content[0].text)).toEqual({ command: 'inspect', args: { count: 2, label: 'Синтетика', confirm: true } });
});
