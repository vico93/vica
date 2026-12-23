/*
** caminho: src/tools/discord_calendar.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: Gemini, GPT-6.3 Astra
*/

const { GuildScheduledEventEntityType, PermissionFlagsBits } = require('discord.js');

async function execute(args, context) {
    const { guildId, requesterMember } = context;
    const guild = requesterMember?.guild;
    if (args.action !== 'list' || guild?.id !== guildId) {
        return { success: false, error: 'Só posso consultar eventos deste servidor.' };
    }

    const events = await guild.scheduledEvents.fetch();
    return { success: true, events: [...events.values()].filter(event => {
        if (event.entityType === GuildScheduledEventEntityType.External) return true;
        const channel = guild.channels.cache.get(event.channelId);
        return channel?.permissionsFor(requesterMember)?.has(PermissionFlagsBits.ViewChannel) === true;
    }).slice(0, 10).map(event => ({
        name: event.name,
        description: event.description?.slice(0, 400),
        starts_at: event.scheduledStartAt?.toISOString(),
        ends_at: event.scheduledEndAt?.toISOString(),
        location: event.entityMetadata?.location,
        url: event.url,
        status: event.status
    })) };
}

module.exports = { execute };
