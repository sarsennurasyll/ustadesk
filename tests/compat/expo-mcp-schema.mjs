// Manual offline compatibility gate for the optional Expo MCP tunnel package.
// Install that package only in an isolated workspace tmp fixture; see REMEDIATION_16.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import console from 'node:console';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';

const root = fs.realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
const require = createRequire(import.meta.url);
const insideRoot = input => {
 assert.ok(input, 'Provide an installed MCP package.json inside workspace tmp');
 const resolved = fs.realpathSync(path.resolve(input));
 const relative = path.relative(root, resolved);
 assert.ok(relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), 'Fixture must stay inside this repository');
 return resolved;
};
const mcpPackage = insideRoot(process.argv[2]);
const mcpMetadata = JSON.parse(fs.readFileSync(mcpPackage, 'utf8'));
assert.equal(mcpMetadata.name, '@expo/mcp-tunnel');
const cliPackage = process.argv[3] ? insideRoot(process.argv[3])
 : createRequire(require.resolve('expo/package.json')).resolve('@expo/cli/package.json');
const cliRequire = createRequire(cliPackage);
assert.equal(cliRequire('./package.json').name, '@expo/cli');
const { createMCPDevToolsExtensionSchema } = cliRequire('./build/src/start/server/createMCPDevToolsExtensionSchema.js');
const { TunnelMcpServerProxy } = await import(pathToFileURL(path.join(path.dirname(mcpPackage), 'dist/TunnelMcpServerProxy.js')).href);
const plugin = { packageName: 'synthetic-tool', packageRoot: root, cliExtensions: {
 description: 'Local schema check', entryPoint: 'synthetic.cjs', commands: [{
  name: 'inspect', title: 'Inspect', environments: ['mcp'], parameters: [
   { name: 'count', type: 'number' }, { name: 'label', type: 'text' }, { name: 'confirm', type: 'confirm' },
  ],
 }],
} };
const schema = createMCPDevToolsExtensionSchema(plugin);
// The real constructor/registerTool serializes offline. Never call start/connect:
// this test must not connect to an external MCP service or even the loopback URL.
const proxy = new TunnelMcpServerProxy('ws://127.0.0.1:1', { devServerUrl: 'http://127.0.0.1:1', projectRoot: root });
proxy.registerTool('synthetic-tool', { inputSchema: { parameters: schema } }, () => {});
const serialized = proxy.getRegisteredTools().get('synthetic-tool').inputSchema;
assert.equal(proxy.isConnected, false);
assert.equal(serialized.type, 'object');
assert.ok(serialized.properties.parameters, 'MCP converter discarded the entire command schema');
const command = serialized.properties.parameters;
assert.equal(command.type, 'object');
assert.equal(command.additionalProperties, false);
assert.deepEqual(command.required, ['command']);
assert.deepEqual(command.properties.command.enum, ['inspect']);
assert.equal(command.properties.count.type, 'number');
assert.equal(command.properties.label.type, 'string');
assert.equal(command.properties.confirm.type, 'boolean');
assert.equal(command.properties.count.description, 'Parameter for: all commands');
console.log(JSON.stringify({ passed: true, cli: cliRequire('./package.json').version,
 zod: cliRequire('zod/package.json').version, mcpTunnel: mcpMetadata.version, connected: false }));
