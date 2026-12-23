/*
** caminho: src/tools/discord_embed.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: OpenCode (GPT-5.3-Codex), GPT-6.3 Astra
*/

/**
 * Extracts embed data from a Discord message.
 * Useful as a fallback when fetch fails to retrieve content from a URL,
 * since Discord may have already generated an embed with metadata.
 */

function normalizeString(value) {
    if (typeof value !== 'string') {
        return '';
    }
    return value.trim();
}

function clampInteger(value, fallback, min, max) {
    if (!Number.isInteger(value)) {
        return fallback;
    }
    if (value < min) return min;
    if (value > max) return max;
    return value;
}

function formatColor(color) {
    if (typeof color !== 'number') return null;
    return '#' + color.toString(16).padStart(6, '0').toUpperCase();
}

function formatTimestamp(timestamp) {
    if (!timestamp) return null;
    try {
        return new Date(timestamp).toISOString();
    } catch {
        return null;
    }
}

function extractEmbedData(embed) {
    return {
        title: embed.title || null,
        description: embed.description || null,
        url: embed.url || null,
        image_url: embed.image?.url || null,
        thumbnail_url: embed.thumbnail?.url || null,
        provider_name: embed.provider?.name || null,
        provider_url: embed.provider?.url || null,
        author_name: embed.author?.name || null,
        author_url: embed.author?.url || null,
        footer_text: embed.footer?.text || null,
        footer_icon_url: embed.footer?.iconURL || null,
        timestamp: formatTimestamp(embed.timestamp),
        color: formatColor(embed.color),
        fields: Array.isArray(embed.fields)
            ? embed.fields.map(f => ({
                name: f.name || '',
                value: f.value || '',
                inline: !!f.inline
            }))
            : []
    };
}

async function execute(args, context) {
    const messageId = normalizeString(args?.message_id) || context?.sourceMessageId;
    const limit = clampInteger(args?.limit, 10, 1, 10);
    const targetMessage = context?.allowedMessages?.get(messageId);
    if (!context?.canReadSourceHistory || !targetMessage) {
        return { success: false, error: 'A mensagem não está disponível nesta conversa.' };
    }

    // Check for embeds
    const embeds = targetMessage.embeds || [];
    if (embeds.length === 0) {
        return {
            success: true,
            embed_count: 0,
            embeds: [],
            message_url: targetMessage.url,
            note: 'A mensagem não contém embeds.'
        };
    }

    // Extract embed data (respecting limit)
    const limitedEmbeds = embeds.slice(0, limit);
    const extractedEmbeds = limitedEmbeds.map(extractEmbedData);

    return {
        success: true,
        embed_count: embeds.length,
        returned_count: extractedEmbeds.length,
        embeds: extractedEmbeds,
        message_url: targetMessage.url,
        message_id: targetMessage.id,
        channel_id: targetMessage.channel.id,
        guild_id: targetMessage.guild?.id || null
    };
}

module.exports = {
    execute
};
