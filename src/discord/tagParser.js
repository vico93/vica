/*
** caminho: src/discord/tagParser.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: Gemini, ChatGPT, Grok Code Fast, Kimi, GPT-6.3 Astra
*/

const HIDDEN_TAGS = 'meta|memory|canal_contexto|contexto_vica|memorias_salvas';
const MARKERS = 'imagem|imagem_gerada|trigger|pergunta|welcome|leave|kick|ban|up_role|thread_op|webhook|has_embed|voice_message';
const markerPattern = `\\[\\/?(?:${HIDDEN_TAGS}|${MARKERS})\\]|\\[Attachment:[^\\]\\r\\n]*\\]`;
const marker = new RegExp(markerPattern, 'gi');
const codePattern = /(?<code>^[ \t]{0,3}(?<fence>`{3,}|~{3,})[^\r\n]*(?:\r?\n[\s\S]*?(?:\r?\n[ \t]{0,3}\k<fence>[ \t]*(?=\r?$)|(?![\s\S]))|$)|(?<!`)(?<inline>`+)(?!`)[^\r\n]*?(?<!`)\k<inline>(?!`))/.source;
const hiddenPattern = `\\[(?<hidden>${HIDDEN_TAGS})\\](?<body>[\\s\\S]*?)(?:\\[\\/\\k<hidden>\\]|(?![\\s\\S]))`;
const outputTokens = new RegExp(`${codePattern}|${hiddenPattern}|${markerPattern}`, 'gim');

/** Keep the control markers distinct from quoted Discord text. */
function escapePromptTags(value) {
    return String(value ?? '').replace(marker, match => match.replace('[', '［').replace(/\]$/, '］'));
}

/** Clean model output; these tags never write memory or identify a Discord user. */
function parseTags(message) {
    if (typeof message !== 'string') return { cleanedMessage: '', meta: null };
    let meta = null;
    const text = message.replace(outputTokens, (match, ...parts) => {
        const { code, hidden, body } = parts.at(-1);
        if (code != null) return match;
        if (hidden?.toLowerCase() === 'meta' && meta === null) meta = body.trim();
        return '';
    });
    return { cleanedMessage: text.trimEnd().replace(/^(?:[ \t]*\r?\n)+/, ''), meta };
}

module.exports = { parseTags, escapePromptTags };
