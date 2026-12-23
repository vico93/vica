/*
** caminho: src/ai/assistant.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: GPT-6.3 Astra
*/

const toolError = error => ({ success: false, error });

function encodeResult(value, maxChars) {
    const json = JSON.stringify(value ?? null);
    if (json.length <= maxChars) return json;
    // Keep valid JSON and include as much of the result as fits when escaped.
    let prefix = json.slice(0, maxChars - 60);
    let shortened;
    do {
        shortened = JSON.stringify({ truncated: true, preview: prefix });
        if (shortened.length > maxChars) prefix = prefix.slice(0, Math.floor(prefix.length / 2));
    } while (shortened.length > maxChars);
    return shortened;
}

function fingerprint(value) {
    if (Array.isArray(value)) return `[${value.map(fingerprint).join(',')}]`;
    if (!value || typeof value !== 'object') return JSON.stringify(value);
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${fingerprint(value[key])}`).join(',')}}`;
}

async function runAssistant({ provider, messages, tools = [], maxTokens = 1000, temperature, signal,
    maxTurns = 5, maxCalls = 6, maxResultChars = 4000, maxSearchCalls = 2 }) {
    const available = new Map(tools.map(tool => [tool.name, tool]));
    const session = provider.session({ messages, tools, maxTokens, temperature, signal });
    const seen = new Map();
    let count = 0;
    let searches = 0;
    let useTools = tools.length > 0;
    const resultLimit = Math.min(20000, Math.max(500, maxResultChars));

    for (let turn = 0; ; turn++) {
        signal?.throwIfAborted();
        const response = await session.next(useTools);
        signal?.throwIfAborted();
        if (response.incomplete || !response.calls.length) return response;
        if (!useTools || response.calls.length > 32 || response.calls.some(call => typeof call.id !== 'string' || !call.id) ||
            new Set(response.calls.map(call => call.id)).size !== response.calls.length) {
            return { ...response, calls: [] };
        }

        const results = [];
        for (const call of response.calls) {
            signal?.throwIfAborted();
            count++;
            let value;
            const tool = available.get(call.name);
            let args;
            if (typeof call.args === 'string' && call.args.length <= 12000) {
                try { args = JSON.parse(call.args); } catch { /* Report malformed arguments to the model. */ }
            }
            if (count > maxCalls) {
                value = toolError('Limite de ferramentas atingido.');
            } else if (!tool) {
                value = toolError('Ferramenta indisponível nesta conversa.');
            } else if (!args || typeof args !== 'object' || Array.isArray(args) || !tool.validate(args)) {
                value = toolError('Argumentos inválidos para esta ferramenta.');
            } else {
                const key = `${call.name}:${fingerprint(args)}`;
                if (seen.has(key)) {
                    results.push({ id: call.id, content: seen.get(key) });
                    continue;
                }
                if (tool.external && searches >= maxSearchCalls) {
                    value = toolError('Limite de consultas externas atingido.');
                } else {
                    if (tool.external) searches++;
                    try {
                        value = await tool.execute(args, { signal });
                    } catch (error) {
                        signal?.throwIfAborted();
                        console.warn(`[AI][TOOL] ${tool.name} failed:`, error.code || error.name);
                        value = toolError('A ferramenta não está disponível no momento.');
                    }
                }
                const content = encodeResult(value, resultLimit);
                seen.set(key, content);
                results.push({ id: call.id, content });
                continue;
            }
            results.push({ id: call.id, content: encodeResult(value, resultLimit) });
        }
        session.addResults(results);
        useTools = turn + 1 < maxTurns && count < maxCalls;
    }
}

module.exports = { runAssistant };
