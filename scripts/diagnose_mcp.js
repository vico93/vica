/*
** caminho: scripts/diagnose_mcp.js
** últimaMod: 2026-11-26 12:14
** autor: Vico
** colaboração: GPT 6.2 Astra
*/

const diagnostics = require('node:diagnostics_channel');
const http = require('node:http');
const https = require('node:https');
const { parseArgs } = require('node:util');

function logConnection(socket) {
    const family = socket.remoteFamily || 'desconhecida';
    const alpn = socket.alpnProtocol || 'nenhum';
    console.log(`[MCP_DEBUG][INFO] Conexão: ${family}, TLS=${socket.getProtocol?.() || 'não'}, ALPN=${alpn}`);
}

// Prefer structured codes: raw errors can contain URLs, header values or response bodies.
function errorCode(error) {
    const cause = error.cause || error;
    if (Array.isArray(cause.errors)) {
        return cause.errors.map(item => item.code || item.name).join(', ');
    }
    return cause.code || cause.name;
}

async function postWithFetch(url, options) {
    const connected = ({ socket }) => logConnection(socket);
    diagnostics.subscribe('undici:client:connected', connected);
    try {
        const response = await fetch(url, { ...options, redirect: 'manual' });
        console.log(`[MCP_DEBUG][INFO] HTTP ${response.status}`);
        if (!response.ok) await response.body?.cancel();
        return {
            status: response.status,
            contentType: response.headers.get('content-type'),
            body: response.ok ? await response.text() : ''
        };
    } finally {
        diagnostics.unsubscribe('undici:client:connected', connected);
    }
}

async function postHttp1(url, { headers, body, signal }) {
    const transport = url.protocol === 'https:' ? https : http;
    const response = await new Promise((resolve, reject) => {
        const request = transport.request(url, { method: 'POST', headers, signal }, resolve);
        request.on('socket', socket => {
            const event = socket.encrypted ? 'secureConnect' : 'connect';
            socket.once(event, () => logConnection(socket));
        });
        request.on('error', reject);
        request.end(body);
    });
    const status = response.statusCode;
    console.log(`[MCP_DEBUG][INFO] HTTP ${status} (HTTP/${response.httpVersion})`);
    try {
        const chunks = [];
        if (status >= 200 && status < 300) {
            for await (const chunk of response) chunks.push(chunk);
        }
        return { status, contentType: response.headers['content-type'], body: Buffer.concat(chunks).toString('utf8') };
    } finally {
        response.destroy();
    }
}

async function main() {
    const usage = 'Uso: node scripts/diagnose_mcp.js <servidor> [--http1]';
    const { values, positionals } = parseArgs({
        options: { http1: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
        allowPositionals: true
    });
    if (values.help) {
        console.log(usage);
        return;
    }
    if (positionals.length !== 1) throw new Error(usage);

    const config = require('../src/core/config');
    const { loadToolsConfig } = require('../src/ai/tool_loader');
    const { createInitializeRequest, getHttpHeaders, parseHttpResponseBody } = require('../src/ai/mcp_client');
    const target = loadToolsConfig().tools?.find(tool => tool.type === 'mcp' && tool.name === positionals[0]);
    if (!target) throw new Error('Servidor MCP não encontrado na configuração de ferramentas.');
    if (target.transport !== 'http') throw new Error('Este diagnóstico requer um servidor MCP com transporte http.');
    const url = new URL(target.url);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        throw new Error('O endereço MCP precisa ser HTTP(S) sem credenciais embutidas.');
    }

    const { undici, openssl } = process.versions;
    const mode = values.http1 ? 'node:http(s) HTTP/1.1' : 'fetch padrão';
    console.log(`[MCP_DEBUG][INFO] Node ${process.version} (${process.execPath}), ${process.platform}/${process.arch}, Undici ${undici}, OpenSSL ${openssl}`);
    console.log(`[MCP_DEBUG][INFO] ${mode}, destino=${url.origin}, método=initialize`);
    const proxyVars = Object.keys(process.env).filter(key => /^(https?_proxy|no_proxy|node_use_env_proxy)$/i.test(key));
    console.log(`[MCP_DEBUG][INFO] Variáveis de proxy definidas: ${proxyVars.join(', ') || 'nenhuma'}`);

    const request = createInitializeRequest();
    const options = {
        method: 'POST',
        headers: getHttpHeaders({ config: target }),
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(config.settings.mcpToolTimeoutMs || 30000)
    };
    const started = Date.now();
    const traceAttempts = ({ socket }) => {
        socket.on('connectionAttempt', (_address, _port, family) => console.log(`[MCP_DEBUG][INFO] Tentativa TCP: IPv${family}`));
    };
    diagnostics.subscribe('net.client.socket', traceAttempts);
    let response;
    try {
        response = values.http1 ? await postHttp1(url, options) : await postWithFetch(url, options);
    } catch (error) {
        const reason = options.signal.aborted ? 'tempo limite excedido' : errorCode(error);
        throw new Error(`Falha em initialize após ${Date.now() - started} ms: ${reason}`);
    } finally {
        diagnostics.unsubscribe('net.client.socket', traceAttempts);
    }
    if (response.status < 200 || response.status >= 300) {
        throw new Error(`Initialize retornou HTTP ${response.status} após ${Date.now() - started} ms.`);
    }

    let reply;
    try {
        reply = parseHttpResponseBody(response.body, response.contentType || '', request.id);
    } catch {
        throw new Error('A resposta não contém JSON/fluxo de eventos MCP válido.');
    }
    if (reply?.error) throw new Error(`Erro JSON-RPC ${Number(reply.error.code)} em initialize.`);
    if (reply?.id !== request.id || reply.jsonrpc !== '2.0' || !/^\d{4}-\d{2}-\d{2}$/.test(reply.result?.protocolVersion)) {
        throw new Error('A resposta não contém o resultado de initialize com o ID esperado.');
    }
    console.log(`[MCP_DEBUG][INFO] Initialize OK em ${Date.now() - started} ms (MCP ${reply.result.protocolVersion}).`);
}

main().catch(error => {
    console.error(`[MCP_DEBUG][ERROR] ${error.message}`);
    process.exitCode = 1;
});
