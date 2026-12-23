/*
** caminho: test/assistant.test.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: GPT-6.3 Astra
*/

const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { test } = require('node:test');
const { runAssistant } = require('../src/ai/assistant');
const { createProvider } = require('../src/ai/provider');
const { connectMcp } = require('../src/ai/mcp_client');
const { createMcpTools, getChatTools } = require('../src/ai/tool_loader');

const schema = { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false };
const chatMessage = { role: 'user', content: 'Pesquise na web sobre Factorio.' };
const chatCall = (id, name, args) => ({ id, type: 'function', function: { name, arguments: args } });

test('Chat Completions validates, correlates and stops tool calls when its budget runs out', async () => {
    const requests = [];
    const executed = [];
    const client = { chat: { completions: { async create(request) {
        requests.push(structuredClone(request));
        if (requests.length === 1) return { choices: [{ message: { role: 'assistant', content: null, tool_calls: [
            chatCall('call_valid', 'lookup', '{"query":"Factorio"}'),
            chatCall('call_duplicate', 'lookup', '{ "query": "Factorio" }'),
            chatCall('call_invalid', 'lookup', '{"query":42}'),
            chatCall('call_unknown', 'not_declared', '{}'),
            chatCall('call_over_budget', 'lookup', '{"query":"Minecraft"}')
        ] } }] };
        return { choices: [{ message: { content: 'Resultado.' } }] };
    } } } };
    const result = await runAssistant({ provider: createProvider({ client, model: 'fixture' }), messages: [chatMessage], maxCalls: 4,
        tools: [{ name: 'lookup', description: 'Read public info.', parameters: schema, validate: args => typeof args.query === 'string',
            execute: async args => { executed.push(args); return { result: '"'.repeat(2000) }; } }], maxResultChars: 500 });
    assert.equal(result.text, 'Resultado.');
    assert.deepEqual(executed, [{ query: 'Factorio' }]);
    assert.ok(requests[0].tools[0].function.parameters);
    assert.equal(requests[1].tool_choice, 'none');
    const results = requests[1].messages.filter(item => item.role === 'tool');
    assert.deepEqual(results.map(item => item.tool_call_id), ['call_valid', 'call_duplicate', 'call_invalid', 'call_unknown', 'call_over_budget']);
    assert.equal(JSON.parse(results[0].content).truncated, true);
    assert.equal(results[0].content, results[1].content);
    assert.match(JSON.parse(results[2].content).error, /Argumentos inválidos/);
    assert.match(JSON.parse(results[3].content).error, /indisponível/);
    assert.match(JSON.parse(results[4].content).error, /Limite/);
});

test('Responses replays opaque output and uses call_id without saving a response', async () => {
    const requests = [];
    const items = [{ type: 'reasoning', id: 'rs_fixture', encrypted_content: 'opaque', summary: [] },
        { type: 'function_call', id: 'fc_fixture', call_id: 'call_fixture', name: 'lookup', arguments: '{"query":"Factorio"}' }];
    const client = { responses: { async create(request) {
        requests.push(structuredClone(request));
        return requests.length === 1 ? { id: 'resp_first', output: items, output_text: '' }
            : { id: 'resp_second', output: [], output_text: 'Resultado.' };
    } } };
    const messages = [{ role: 'user', content: [{ type: 'text', text: 'O que é isto?' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }] }];
    const result = await runAssistant({ provider: createProvider({ client, api: 'responses', model: 'fixture' }), messages,
        tools: [{ name: 'lookup', description: 'Example', parameters: schema, validate: () => true, execute: async () => ({ ok: true }) }] });
    assert.equal(result.text, 'Resultado.');
    assert.equal(requests[0].input[0].content[1].type, 'input_image');
    assert.equal(requests[0].tools[0].name, 'lookup');
    assert.deepEqual(requests[0].include, ['reasoning.encrypted_content']);
    assert.ok(requests.every(request => request.store === false && !('previous_response_id' in request)));
    assert.deepEqual(requests[1].input.slice(1, 3), items);
    assert.deepEqual(requests[1].input.at(-1), { type: 'function_call_output', call_id: 'call_fixture', output: '{"ok":true}' });
});

test('Discord tool definitions reject mutating actions and unrelated IDs', () => {
    const id = '100000000000000001';
    const available = getChatTools({ canReadSourceHistory: true, allowedMessages: new Map([[id, {}]]), memberIds: new Set([id]) }, {
        config: { ai_tools: { enabled: true } }, definitions: ['discord_calendar', 'discord_guild_management', 'get_message_embeds', 'image_generation']
            .map(name => ({ name, handler: 'this path is ignored' })), mcpTools: []
    });
    assert.deepEqual(available.map(tool => tool.name), ['discord_calendar', 'discord_guild_management', 'get_message_embeds']);
    assert.equal(available[0].validate({ action: 'create' }), false);
    assert.equal(available[0].validate({ action: 'list' }), true);
    assert.equal(available[1].validate({ action: 'ban', target_user_id: id }), false);
    assert.equal(available[1].validate({ action: 'user_rank', target_user_id: id }), true);
    assert.equal(available[2].validate({ message_id: '100000000000000002' }), false);
});

test('official Streamable HTTP client discovers and calls an allowlisted MCP tool', async t => {
    const calls = [];
    const server = createServer(async (request, response) => {
        if (request.method !== 'POST') { response.writeHead(405).end(); return; }
        let body = '';
        for await (const chunk of request) body += chunk;
        const { id, method, params } = JSON.parse(body);
        if (id == null) { response.writeHead(202).end(); return; }
        let result;
        if (method === 'initialize') {
            result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } };
        } else if (method === 'tools/list') {
            result = { tools: [{ name: 'lookup', description: 'Reads public data.', inputSchema: schema, annotations: { readOnlyHint: true } },
                { name: 'write', description: 'Test write which must be excluded.', inputSchema: schema }] };
        } else if (method === 'tools/call') {
            calls.push({ ...params });
            result = { content: [{ type: 'text', text: 'fallback' }], structuredContent: { answer: 'Factorio' } };
        }
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }));
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.close(); server.closeAllConnections(); });
    const config = { name: 'fixture', transport: 'http', url: `http://127.0.0.1:${server.address().port}/mcp`, allowed_tools: ['lookup', 'write'] };
    const client = await connectMcp(config, { timeout: 2000 });
    t.after(() => client.close());
    const listed = (await client.listTools(undefined, { timeout: 2000 })).tools;
    const mcpTools = createMcpTools(config, client, listed, 2000);
    const options = { config: { ai_tools: { enabled: true } }, mcpTools, definitions: [{ name: 'discord_calendar' }] };
    const available = getChatTools({ allowExternal: true }, options);
    assert.deepEqual(available.map(tool => tool.name), ['fixture_lookup']);
    assert.ok(!getChatTools({}, options).some(tool => tool.external));
    assert.equal(available[0].validate({ query: 12 }), false);
    assert.equal(available[0].validate({ query: 'https://discord.com/channels/1/2/3' }), false);
    assert.deepEqual(await available[0].execute({ query: 'Factorio' }), { success: true, result: { answer: 'Factorio' } });
    assert.deepEqual(calls.map(({ name, arguments: args }) => ({ name, args })), [{ name: 'lookup', args: { query: 'Factorio' } }]);
});
