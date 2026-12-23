/*
** caminho: src/discord/attachment_download.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: GPT-6.3 Astra
*/

const DISCORD_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net']);

async function getDiscordAttachment(rawUrl, maxBytes, signal) {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !DISCORD_HOSTS.has(url.hostname)) {
        throw new Error('Unexpected attachment URL.');
    }
    const response = await fetch(url, { redirect: 'error', signal });
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
        await response.body?.cancel();
        throw new Error('Attachment is unavailable or too large.');
    }
    return response;
}

async function* boundedBytes(body, maxBytes) {
    let size = 0;
    for await (const chunk of body) {
        size += chunk.byteLength;
        if (size > maxBytes) throw new Error('Attachment exceeded its size limit.');
        yield chunk;
    }
}

async function readTextAttachment(attachment, { start_line = 1, end_line }, signal) {
    const maxBytes = 2 * 1024 * 1024;
    if (attachment.size > maxBytes) throw new Error('Attachment exceeded its size limit.');
    const response = await getDiscordAttachment(attachment.url, maxBytes, signal);
    const chunks = [];
    for await (const chunk of boundedBytes(response.body, maxBytes)) chunks.push(chunk);
    const text = new TextDecoder().decode(Buffer.concat(chunks));
    if (text.includes('\0')) throw new Error('Expected a text attachment.');
    const lines = text.split(/\r\n|\n|\r/);
    const excerpt = lines.slice(start_line - 1, end_line).join('\n');
    return { file_name: attachment.name, total_lines: lines.length, content: excerpt.slice(0, 2400), truncated: excerpt.length > 2400 };
}

module.exports = { getDiscordAttachment, boundedBytes, readTextAttachment };
