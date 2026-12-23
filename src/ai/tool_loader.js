/*
** caminho: src/ai/tool_loader.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: Roo, ChatGPT (GPT-5), Claude Opus 4.6, pi, GPT 6.2 Astra, GPT-6.3 Astra
*/

const fs = require('node:fs');
const path = require('node:path');
const Ajv = require('ajv');
const Ajv2020 = require('ajv/dist/2020');
const { connectMcp } = require('./mcp_client');
const { readTextAttachment } = require('../discord/attachment_download');

const validatorOptions = { strict: false, validateFormats: false, logger: false };
const ajv = new Ajv(validatorOptions);
const ajv2020 = new Ajv2020(validatorOptions);
const SAFE_NAME = /^[a-zA-Z0-9_-]{1,64}$/;
const SNOWFLAKE = '^\\d{17,20}$';
const RIVAL_TOOLS = ['web_search', 'news_aggregation', 'content_operations', 'research_topic', 'social_search',
    'github_search', 'map_website', 'document_analysis', 'scientific_research'];
const mcpServers = new Map();
const textParameters = objectSchema({ start_line: { type: 'integer', minimum: 1 }, end_line: { type: 'integer', minimum: 1 } });
let toolsConfig = null;
let startPromise = null;
let lifecycle = null;

function loadToolsConfig() {
    if (toolsConfig !== null) return toolsConfig;
    const config = require('../core/config');
    const filename = path.resolve(__dirname, '../..', config.ai_tools.tools_file);
    try {
        const parsed = JSON.parse(fs.readFileSync(filename, 'utf8'));
        if (!Array.isArray(parsed.tools)) throw new TypeError('Expected a tools array.');
        toolsConfig = parsed;
    } catch (error) {
        console.warn('[TOOL_LOADER][WARN] Could not load tool settings:', error.code || error.name);
        toolsConfig = { tools: [] };
    }
    return toolsConfig;
}

function objectSchema(properties = {}, required = []) {
    return { type: 'object', properties, required, additionalProperties: false };
}

const discordTools = {
    discord_calendar: {
        description: 'Lista eventos agendados visíveis para quem chamou a Vica. Use action=list.',
        parameters: objectSchema({ action: { const: 'list', type: 'string' } }, ['action']),
        handler: '../tools/discord_calendar'
    },
    discord_guild_management: {
        description: 'Consulta o ranking de XP. Use ranking, ou user_rank com o ID de um membro identificado.',
        parameters: objectSchema({
            action: { type: 'string', enum: ['ranking', 'user_rank'] },
            target_user_id: { type: 'string', pattern: SNOWFLAKE },
            limit: { type: 'integer', minimum: 1, maximum: 20 }
        }, ['action']),
        handler: '../tools/discord_guild_management'
    },
    get_message_embeds: {
        description: 'Lê os embeds da mensagem selecionada ou de uma mensagem na cadeia de respostas desta conversa.',
        parameters: objectSchema({ message_id: { type: 'string', pattern: SNOWFLAKE }, limit: { type: 'integer', minimum: 1, maximum: 10 } }),
        handler: '../tools/discord_embed'
    }
};

function isObjectSchema(schema) {
    return schema?.type === 'object' && !Array.isArray(schema);
}

// Restrict the documented operation set of each multiplexed public tool. New operations stay disabled.
function allowedRivalOperation(name, args) {
    if (name === 'content_operations') return ['retrieve', 'stream', 'analyze', 'extract', 'score', 'find_conflicts'].includes(args.operation);
    if (name === 'research_topic') return ['topic', 'entity'].includes(args.mode ?? 'topic');
    if (name === 'scientific_research') return ['academic_search', 'dataset_discovery'].includes(args.operation);
    return true;
}

function hasDiscordReference(value) {
    if (typeof value === 'string') {
        return /<[@#][!&]?\d+>|\b(?:discord(?:app)?\.com|discordapp\.net)\/(?:channels|(?:ephemeral-)?attachments)\//i.test(value);
    }
    return value != null && typeof value === 'object' && Object.values(value).some(hasDiscordReference);
}

function createMcpTools(server, client, listed, timeout) {
    const allowed = Array.isArray(server.allowed_tools) ? server.allowed_tools : server.name === 'rival' ? RIVAL_TOOLS : [];
    const tools = [];
    for (const spec of listed) {
        const name = `${server.name}_${spec.name}`;
        if (!allowed.includes(spec.name) || !SAFE_NAME.test(name) || !isObjectSchema(spec.inputSchema)) continue;
        if (server.name === 'rival' ? !RIVAL_TOOLS.includes(spec.name) : spec.annotations?.readOnlyHint !== true) continue;
        try {
            const validator = spec.inputSchema.$schema?.includes('draft-07') ? ajv : ajv2020;
            const validate = validator.compile(spec.inputSchema);
            tools.push({
                name,
                description: String(spec.description ?? spec.name).slice(0, 1000),
                parameters: spec.inputSchema,
                validate: args => !hasDiscordReference(args) && validate(args) && (server.name !== 'rival' || allowedRivalOperation(spec.name, args)),
                external: true,
                async execute(args, { signal } = {}) {
                    const result = await client.callTool({ name: spec.name, arguments: args }, { timeout, signal });
                    if (result.isError) return { success: false, error: 'O serviço externo não conseguiu concluir a consulta.' };
                    const text = result.content?.filter(part => part.type === 'text').map(part => part.text).join('\n');
                    return { success: true, result: result.structuredContent ?? text ?? null };
                }
            });
        } catch (error) {
            console.warn(`[TOOL_LOADER][WARN] Invalid schema for ${name}:`, error.code || error.name);
        }
    }
    return tools;
}

function startMCPServers() {
    if (startPromise) return startPromise;
    const config = require('../core/config');
    if (config.ai_tools.enabled === false) return Promise.resolve();
    const definitions = loadToolsConfig().tools.filter(tool => tool?.type === 'mcp' && SAFE_NAME.test(tool.name ?? ''));
    const unique = [...new Map(definitions.map(server => [server.name, server])).values()];
    const controller = new AbortController();
    lifecycle = controller;
    const timeout = config.settings.mcpToolTimeoutMs;

    startPromise = Promise.all(unique.map(async server => {
        if (mcpServers.has(server.name)) return true;
        if (server.name !== 'rival' && (!Array.isArray(server.allowed_tools) || !server.allowed_tools.length)) return false;
        let client;
        try {
            const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]);
            client = await connectMcp(server, { timeout, signal });
            const { tools: listed } = await client.listTools(undefined, { timeout, signal });
            signal.throwIfAborted();
            const tools = createMcpTools(server, client, listed, timeout);
            mcpServers.set(server.name, { client, tools });
            client.onclose = () => {
                if (mcpServers.get(server.name)?.client === client) mcpServers.delete(server.name);
            };
            console.log(`[TOOL_LOADER][INFO] ${server.name}: ${tools.length} MCP tools enabled.`);
            return true;
        } catch (error) {
            await client?.close().catch(() => {});
            if (!controller.signal.aborted) {
                console.warn(`[TOOL_LOADER][WARN] MCP ${server.name} unavailable:`, error.code || error.name);
            }
            return false;
        }
    })).then(results => {
        if (!controller.signal.aborted) {
            console.log(`[TOOL_LOADER][INFO] MCP servers started: ${results.filter(Boolean).length}/${unique.length}`);
        }
    }).finally(() => { startPromise = null; });
    return startPromise;
}

async function stopAllMCPServers() {
    lifecycle?.abort();
    await startPromise;
    const servers = [...mcpServers.values()];
    mcpServers.clear();
    await Promise.allSettled(servers.map(server => server.client.close()));
}

function getChatTools(context, options = {}) {
    const config = options.config ?? require('../core/config');
    if (config.ai_tools.enabled === false) return [];
    const configured = options.definitions ?? loadToolsConfig().tools;
    const tools = [];
    const seen = new Set();

    for (const definition of context.allowExternal ? [] : configured) {
        const name = definition?.name;
        if (definition?.type || seen.has(name)) continue;
        if (name === 'read_text_attachment' && context.textAttachment) {
            const validate = ajv.compile(textParameters);
            tools.push({ name, parameters: textParameters, description: 'Lê o anexo de texto selecionado. Opcionalmente, informe um intervalo de linhas.',
                validate: args => validate(args) && (!args.end_line || !args.start_line || args.end_line >= args.start_line),
                execute: (args, { signal }) => readTextAttachment(context.textAttachment, args, signal) });
            seen.add(name);
            continue;
        }
        if (!Object.hasOwn(discordTools, name)) continue;
        if (name === 'get_message_embeds' && !context.canReadSourceHistory) continue;
        const { description, parameters, handler } = discordTools[name];
        const validate = ajv.compile(parameters);
        const execute = options.handlers?.[name] ?? require(handler).execute;
        seen.add(name);
        tools.push({ name, description, parameters,
            validate: args => validate(args) && (args.action !== 'user_rank' || context.memberIds?.has(args.target_user_id)) &&
                (!args.message_id || context.allowedMessages?.has(args.message_id)),
            execute: args => execute(args, context)
        });
    }
    if (context.allowExternal) {
        for (const tool of options.mcpTools ?? [...mcpServers.values()].flatMap(server => server.tools)) {
            if (seen.has(tool.name)) continue;
            seen.add(tool.name);
            tools.push(tool);
        }
    }
    return tools;
}

module.exports = { loadToolsConfig, startMCPServers, stopAllMCPServers, createMcpTools, getChatTools };
