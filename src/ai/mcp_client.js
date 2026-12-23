/*
** caminho: src/ai/mcp_client.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: Roo, GPT 6.2 Astra, GPT-6.3 Astra
*/

const { Client, StreamableHTTPClientTransport } = require('@modelcontextprotocol/client');
const { StdioClientTransport } = require('@modelcontextprotocol/client/stdio');

// Keep the standalone transport probe independent of SDK negotiation.
let probeId = 0;
function createInitializeRequest() {
    return { jsonrpc: '2.0', id: ++probeId, method: 'initialize', params: {
        protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'vica-discord-bot', version: '1.0.0' }
    } };
}

function getHttpHeaders(server) {
    return { Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json', ...server.config.headers };
}

function parseHttpResponseBody(body, contentType, requestId) {
    if (!contentType.includes('text/event-stream')) return JSON.parse(body);
    for (const event of body.split(/\r?\n\r?\n/)) {
        const data = event.split(/\r?\n/).filter(line => line.startsWith('data:'))
            .map(line => line.slice(5).trimStart()).join('\n');
        if (!data || data === '[DONE]') continue;
        const reply = JSON.parse(data);
        if (reply.id === requestId) return reply;
    }
    return null;
}

async function connectMcp(server, { timeout, signal } = {}) {
    const client = new Client({ name: 'vica-discord-bot', version: '1.0.0' }, { listMaxPages: 8, logger: {} });
    let transport;
    if (server.transport === 'http') {
        const url = new URL(server.url);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new TypeError('Invalid MCP URL.');
        transport = new StreamableHTTPClientTransport(url, { requestInit: { headers: server.headers } });
    } else if (server.transport === 'stdio') {
        // The SDK inherits its minimal default environment; extra values are explicit in the server config.
        transport = new StdioClientTransport({ command: server.command, args: server.args, env: server.env, stderr: 'ignore' });
    } else {
        throw new TypeError('Unsupported MCP transport.');
    }
    try {
        await client.connect(transport, { timeout, signal });
        return client;
    } catch (error) {
        await client.close().catch(() => {});
        throw error;
    }
}

module.exports = { connectMcp, createInitializeRequest, getHttpHeaders, parseHttpResponseBody };
