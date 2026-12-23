/*
** caminho: src/events/messageReactionAdd.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: Copilot (gpt-4o), GLM 4.5 Air, Grok Code (Fast), GPT-6.3 Astra
*/

const oai = require('../ai/oai_interface');
const database = require('../core/database');
const { getOpenThreadForMessage } = require('../discord/threads');
const { sendChunkedReply } = require('../discord/replies');
const { canReadHistory, isAiChannelBlocked } = require('../discord/chat_context');

module.exports = {
    name: 'messageReactionAdd',
    async execute(reaction, user) {
        if (user.bot || !reaction.message.guildId) return;
        const isBlocked = channel => isAiChannelBlocked(channel, database.chatbotCanalNaBlacklist);
        try {
            const { guildId } = reaction.message;
            const { id: emojiId, name: emojiName } = reaction.emoji;
            const askVica = emojiId && database.listReactionEmojis(guildId).some(emoji => emoji.reaction_emoji_id === emojiId);
            const translationEmoji = database.getTranslationEmoji(guildId);
            const translate = translationEmoji && (emojiId === translationEmoji || emojiName === translationEmoji);
            const createThread = emojiName === '🧵' && database.isThreadReactionEnabled(guildId);
            if (!askVica && !translate && !createThread) return;

            if (reaction.partial) await reaction.fetch();
            const message = reaction.message.partial ? await reaction.message.fetch() : reaction.message;
            if (!message.guild || (message.author.bot && !message.webhookId) || isBlocked(message.channel)) return;
            const requesterMember = message.guild.members.cache.get(user.id) ?? await message.guild.members.fetch(user.id);
            if (!await canReadHistory(message.channel, requesterMember)) return;

            if (askVica) {
                const thread = await getOpenThreadForMessage(message);
                const responseChannel = thread && !isBlocked(thread) && await canReadHistory(thread, requesterMember) ? thread : message.channel;
                await responseChannel.sendTyping().catch(() => {});
                const response = await oai.gerarRespostaContextual({ source: message, requester: user,
                    requesterMember, replyChannel: responseChannel, mode: 'reaction' });
                if (response != null) await sendChunkedReply({ response, sourceMessage: message, responseChannel });
            }

            if (translate && message.content) {
                await message.channel.sendTyping().catch(() => {});
                const translation = await oai.gerarTraducao(message.content);
                if (!isBlocked(message.channel)) {
                    await sendChunkedReply({ response: `🔄 Tradução:\n\n${translation}`, sourceMessage: message, responseChannel: message.channel });
                }
            }

            if (createThread && !message.hasThread) {
                await message.startThread({ name: 'Tópico automaticamente aberto (renomear depois)', autoArchiveDuration: 60 });
            }
            await reaction.users.remove(user.id).catch(() => {});
        } catch (error) {
            console.error('[VICA][REACTION] Falha ao processar reação:', error.code || error.name);
        }
    }
};
