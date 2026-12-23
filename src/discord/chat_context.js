/*
** caminho: src/discord/chat_context.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: GPT-6.3 Astra
*/

const { ChannelType, MessageType, PermissionFlagsBits } = require('discord.js');
const { escapePromptTags } = require('./tagParser');

const MAX_CONTEXT_MESSAGES = 8;
const MAX_MESSAGE_CHARS = 2000;

function isAiChannelBlocked(channel, isBlocked) {
    const guildId = channel?.guildId ?? channel?.guild?.id;
    return !guildId || !channel.id || isBlocked(guildId, channel.id) ||
        Boolean(channel.isThread?.() && channel.parentId && isBlocked(guildId, channel.parentId));
}

async function canReadHistory(channel, member) {
    if (!member || !channel?.permissionsFor) return false;
    const permissions = channel.permissionsFor(member);
    if (!permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory])) return false;
    if (channel.type !== ChannelType.PrivateThread || permissions.has(PermissionFlagsBits.ManageThreads)) return true;
    try {
        return Boolean(await channel.members.fetch({ member: member.id, force: true, cache: false }));
    } catch {
        return false;
    }
}

async function fetchReply(message) {
    const ref = message.reference;
    if (!ref?.messageId || (message.type != null && message.type !== MessageType.Reply) ||
        (ref.channelId && ref.channelId !== message.channel.id) || (ref.guildId && ref.guildId !== message.guild.id)) {
        return null;
    }
    try {
        const parent = await message.channel.messages.fetch({ message: ref.messageId, force: true, cache: false });
        return parent?.id === ref.messageId && parent.guild?.id === message.guild.id && parent.channel?.id === message.channel.id
            ? parent : null;
    } catch {
        return null;
    }
}

function identity(user, member) {
    if (!user?.id) return null;
    return {
        id: user.id,
        username: String(user.username || '').slice(0, 80),
        displayName: String(member?.displayName || user.globalName || user.username || '').slice(0, 80),
        globalName: String(user.globalName || user.username || '').slice(0, 80)
    };
}

function promptField(value) {
    return escapePromptTags(value).replace(/\|/g, '｜').replace(/[\r\n]/g, ' ');
}

function formatMessage(message, botId, { opener = false, hints = [] } = {}) {
    const author = identity(message.author, message.member);
    let text = escapePromptTags((message.content || '').slice(0, MAX_MESSAGE_CHARS))
        .replace(new RegExp(`<@!?${botId}>`, 'g'), '').trim();
    if (!text && !hints.length && !message.embeds?.length) return null;
    if (message.author.id === botId) return { role: 'assistant', content: text || '[mensagem sem texto]' };
    if (message.embeds?.length) text += '\n[has_embed]';
    if (hints.length) text += `\n${hints.join('\n')}`;
    if (message.webhookId) text = `[webhook] ${text}`;
    const attributed = `${promptField(author?.displayName || author?.username)}: ${text}`;
    const meta = `[meta]user:${promptField(author?.username)}|globalname:${promptField(author?.globalName)}|id:${author?.id}[/meta]`;
    return { role: 'user', content: opener ? `[thread_op]${attributed}[/thread_op]${meta}` : `${attributed} ${meta}` };
}

function explicitMembers(message, botId) {
    const members = new Map();
    for (const [, id] of (message.content || '').matchAll(/<@!?(\d{17,20})>/g)) {
        if (id === botId) continue;
        const user = message.mentions?.users?.get(id);
        if (user && !user.bot) members.set(id, identity(user, message.guild.members?.cache?.get(id)));
    }
    return [...members.values()];
}

function firstPersonText(source) {
    return /\b(?:sobre mim|about me|(?:meu|minha|meus|minhas|my)\s+(?!(?:amig\w*|irm[aã]\w*|colega\w*|conhecid\w*|friend\w*|sister\w*|brother\w*)\b))/i.test(source.content || '');
}

function humanAuthor(message) {
    return message?.author && !message.author.bot && !message.webhookId ? identity(message.author, message.member) : null;
}

function explicitSubject(source, mentioned) {
    const self = humanAuthor(source);
    if (!self || mentioned.length > 1 || (firstPersonText(source) && mentioned.length && mentioned[0].id !== self.id)) return null;
    if (mentioned.length) return mentioned[0];
    if (firstPersonText(source)) return self;
    return null;
}

function selectSubject({ source, mentioned, chain, botId }) {
    const subject = explicitSubject(source, mentioned);
    if (subject || mentioned.length || !humanAuthor(source) || !/\b(dele|dela|dessa pessoa|desse membro)\b/i.test(source.content || '')) return subject;
    const parent = chain.at(-1);
    const previous = parent?.author?.id === botId ? chain.at(-2) : parent;
    return humanAuthor(previous) ? explicitSubject(previous, explicitMembers(previous, botId)) : null;
}

function isPublicResearch(text, botId) {
    const request = String(text ?? '').replace(new RegExp(`^\\s*<@!?${botId}>[,:]?[ \\t]*`, 'g'), '').trim();
    return /^(?:por favor,?\s+)?(?:(?:pesquise|busque|procure)\s+na\s+(?:web|internet)|search the web|look up online)\b/i.test(request);
}

async function buildChatContext({ source, requester, requesterMember, mode, replyChannel, repliedTo,
    botId, isBlocked, historyLimit = 6, historyMaxAge = 60, memoryCutoff = 0, now = Date.now(), signal }) {
    const requestIdentity = identity(requester, requesterMember);
    const guildId = source.guild.id;
    const channel = source.channel;
    if (!requestIdentity || requesterMember?.id !== requestIdentity.id || requesterMember.guild?.id !== guildId ||
        isAiChannelBlocked(channel, isBlocked) || isAiChannelBlocked(replyChannel, isBlocked) ||
        (replyChannel.guildId ?? replyChannel.guild?.id) !== guildId ||
        (replyChannel.id !== channel.id && (!replyChannel.isThread?.() || replyChannel.parentId !== channel.id))) return null;

    signal?.throwIfAborted();
    const canReadSource = await canReadHistory(channel, requesterMember);
    if ((mode === 'reaction' && !canReadSource) ||
        (replyChannel.id !== channel.id && !await canReadHistory(replyChannel, requesterMember))) return null;

    const seen = new Set([source.id]);
    const allowedMessages = new Map([[source.id, source]]);
    const chain = [];
    const limit = Math.max(0, Math.min(MAX_CONTEXT_MESSAGES, historyLimit));
    let cursor = source;
    while (canReadSource && chain.length < limit) {
        signal?.throwIfAborted();
        const parent = cursor === source && repliedTo !== undefined ? repliedTo : await fetchReply(cursor);
        if (!parent || parent.id !== cursor.reference?.messageId || seen.has(parent.id) || parent.guild?.id !== guildId || parent.channel?.id !== channel.id ||
            (historyMaxAge > 0 && now - parent.createdTimestamp > historyMaxAge * 60000)) break;
        seen.add(parent.id);
        chain.unshift(parent);
        if (parent.author.id !== botId || parent.createdTimestamp > memoryCutoff) allowedMessages.set(parent.id, parent);
        cursor = parent;
    }

    // For messages redirected to an attached thread, its first bot reply has no Discord reply reference.
    // Use the real thread starter as context; its author is still independent of the person invoking Vica.

    // The first message of a Discord thread is its only implicit context.
    const thread = replyChannel.isThread?.() ? replyChannel : null;
    const openerId = thread?.id;
    const parent = chain.at(-1);
    const mentioned = explicitMembers(source, botId);
    const subject = selectSubject({ source, mentioned, chain, botId });
    if (canReadSource && openerId && !seen.has(openerId)) {
        const openerChannel = thread.parent?.messages?.fetch ? thread.parent : thread;
        if (!isAiChannelBlocked(openerChannel, isBlocked) &&
            (openerChannel.id === channel.id || openerChannel.id === thread.id || await canReadHistory(openerChannel, requesterMember))) {
            try {
                const opener = await thread.fetchStarterMessage({ force: true, cache: false });
                if (opener?.id === openerId && opener.guild?.id === guildId &&
                    (opener.channel?.id === thread.id || opener.channel?.id === thread.parentId)) {
                    chain.unshift(opener);
                    if (opener.author.id !== botId || opener.createdTimestamp > memoryCutoff) allowedMessages.set(opener.id, opener);
                }
            } catch {
                // Deleted starters are no longer part of the conversation.
            }
        }
    }

    return {
        guildId, mode, requestIdentity, source, replyChannel, allowedMessages,
        canReadSourceHistory: canReadSource,
        parent: allowedMessages.has(parent?.id) ? parent : null,
        sourceAuthor: identity(source.author, source.member),
        subject,
        mentioned,
        history: chain.filter(message => allowedMessages.has(message.id))
            .map(message => formatMessage(message, botId, { opener: message.id === openerId })).filter(Boolean),
        formatSource: hints => formatMessage(source, botId, { opener: source.id === openerId, hints })
    };
}

function metadataMessage(context, facts = []) {
    const { mode, requestIdentity, sourceAuthor, subject, mentioned } = context;
    const data = escapePromptTags(JSON.stringify({ mode, requester: requestIdentity, sourceAuthor, subject, mentioned }));
    const memory = facts.length
        ? `\n[memorias_salvas]${escapePromptTags(JSON.stringify({ subjectId: subject.id, facts }))}[/memorias_salvas]` : '';
    return { role: 'user', content: `[contexto_vica]${data}[/contexto_vica]${memory}` };
}

module.exports = { buildChatContext, canReadHistory, fetchReply, identity, isAiChannelBlocked, isPublicResearch, metadataMessage };
