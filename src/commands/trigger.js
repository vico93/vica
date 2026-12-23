/*
** caminho: src/commands/trigger.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: Roo Sonic (xai/grok-code-fast-1), OpenAI Codex, GPT-6.3 Astra
*/

const { SlashCommandBuilder, InteractionContextType, PermissionsBitField, MessageFlags } = require('discord.js');
const database = require('../core/database');
const oai_interface = require('../ai/oai_interface');
const {
  isUnknownInteraction,
  safeDeferReply,
  safeEditReply,
  safeReply
} = require('../discord/discord_interaction');
const { isAiChannelBlocked } = require('../discord/chat_context');
const { sendChunkedReply } = require('../discord/replies');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('trigger')
    .setDescription('Envia um prompt de trigger para a IA gerar uma resposta.')
    .setContexts(InteractionContextType.Guild)
    .addStringOption(option =>
      option.setName('prompt')
        .setDescription('O prompt de trigger para enviar à IA.')
        .setRequired(true)
    )
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild),

  async execute(interaction) {
    const prompt = interaction.options.getString('prompt');

    try {
      const isBlocked = () => isAiChannelBlocked(interaction.channel, database.chatbotCanalNaBlacklist);
      if (isBlocked()) return safeReply(interaction, { content: 'O chatbot está desativado neste canal.', flags: MessageFlags.Ephemeral });
      await safeDeferReply(interaction, { flags: MessageFlags.Ephemeral });

      const response = await oai_interface.gerarTriggerViaAPI({ guildId: interaction.guild.id,
        requester: interaction.user, requesterMember: interaction.member, prompt });
      if (isBlocked()) return safeEditReply(interaction, { content: 'O chatbot está desativado neste canal.' });
      await sendChunkedReply({ response, responseChannel: interaction.channel });

      await safeEditReply(interaction, { content: 'Trigger enviado com sucesso.' });
    } catch (error) {
      console.error('[TRIGGER][ERROR] Erro ao processar trigger:', error.code || error.name);

      if (isUnknownInteraction(error)) {
        console.warn('[TRIGGER][WARN] Interação expirou antes da resposta final (code 10062).');
        return;
      }

      const payload = { content: 'Erro ao processar o trigger.' };

      try {
        if (interaction.deferred || interaction.replied) {
          await safeEditReply(interaction, payload);
        } else {
          await safeReply(interaction, { ...payload, flags: MessageFlags.Ephemeral });
        }
      } catch (replyError) {
        console.error('[TRIGGER][ERROR] Falha ao enviar mensagem de erro:', replyError);
      }
    }
  }
};
