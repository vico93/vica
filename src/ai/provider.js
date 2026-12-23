/*
** caminho: src/ai/provider.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: GPT-6.3 Astra
*/

function asFunction(tool) {
    return { name: tool.name, description: tool.description, parameters: tool.parameters };
}

function toResponsesInput(messages) {
    return messages.map(({ role, content }) => ({
        role,
        content: Array.isArray(content) ? content.map(part => part.type === 'image_url'
            ? { type: 'input_image', image_url: part.image_url.url, detail: part.image_url.detail ?? 'auto' }
            : { type: 'input_text', text: part.text }) : content
    }));
}

function createProvider({ client, api = 'chat_completions', model }) {
    return {
        session({ messages, tools = [], maxTokens, temperature, signal }) {
            if (api === 'responses') {
                const input = toResponsesInput(messages);
                const declarations = tools.map(tool => ({ type: 'function', ...asFunction(tool), strict: false }));
                return {
                    async next(useTools) {
                        const response = await client.responses.create({
                            model, input, store: false, max_output_tokens: Math.max(16, maxTokens),
                            // Stateless requests need the opaque reasoning items when continuing a tool call.
                            ...(tools.length ? { include: ['reasoning.encrypted_content'] } : {}),
                            ...(declarations.length ? { tools: declarations, ...(useTools ? {} : { tool_choice: 'none' }) } : {})
                        }, { signal });
                        const items = response.output ?? [];
                        const calls = items.filter(item => item.type === 'function_call').map(item => ({
                            id: item.call_id, name: item.name, args: item.arguments
                        }));
                        input.push(...items);
                        return { text: response.output_text ?? '', calls, incomplete: response.status === 'incomplete' };
                    },
                    addResults(results) {
                        input.push(...results.map(({ id, content }) => ({ type: 'function_call_output', call_id: id, output: content })));
                    }
                };
            }

            const history = [...messages];
            const declarations = tools.map(tool => ({ type: 'function', function: asFunction(tool) }));
            return {
                async next(useTools) {
                    const result = await client.chat.completions.create({
                        model, messages: history, max_tokens: maxTokens,
                        ...(temperature != null ? { temperature } : {}),
                        ...(declarations.length ? { tools: declarations, ...(useTools ? {} : { tool_choice: 'none' }) } : {})
                    }, { signal });
                    const choice = result.choices?.[0];
                    const message = choice?.message;
                    const toolCalls = message?.tool_calls ?? [];
                    if (toolCalls.length) {
                        const assistant = { role: 'assistant', content: message.content ?? null, tool_calls: toolCalls };
                        if (message.reasoning_content != null) assistant.reasoning_content = message.reasoning_content;
                        if (message.reasoning_details != null) assistant.reasoning_details = message.reasoning_details;
                        history.push(assistant);
                    }
                    return {
                        text: message?.content ?? '',
                        calls: toolCalls.map(call => ({ id: call.id, name: call.function?.name, args: call.function?.arguments })),
                        incomplete: choice?.finish_reason === 'length'
                    };
                },
                addResults(results) {
                    history.push(...results.map(({ id, content }) => ({ role: 'tool', tool_call_id: id, content })));
                }
            };
        }
    };
}

module.exports = { createProvider };
