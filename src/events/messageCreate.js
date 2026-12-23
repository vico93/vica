/*
** caminho: src/events/messageCreate.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: Grok Code (Fast), ChatGPT (GPT-5), GPT-6.3 Astra
*/

/*
  Evento disparado sempre que uma mensagem é enviada em algum canal.
  Responsabilidades:
  1. Conceder XP ao autor (se canal não estiver na blacklist e respeitar cooldown);
  2. Armazenar a mensagem no histórico para o chatbot;
  3. Verificar se a VICA foi mencionada ou se a mensagem respondeu à VICA;
  4. Gerar resposta via IA (respeitando blacklist) e enviar.
*/

const { PermissionsBitField } = require('discord.js');
const oai = require('../ai/oai_interface');
const database = require('../core/database');
const { processAliases } = require('../discord/aliasProcessor');
const { sendChunkedReply, silentMentions } = require('../discord/replies');
const { canReadHistory, fetchReply, isAiChannelBlocked } = require('../discord/chat_context');

/* ----------------------------------------------------------
   Cooldown local em memória (guildId:userId -> timestamp)
---------------------------------------------------------- */
const cooldownMap = new Map();
const COOLDOWN_MS = 5_000;

/* ----------------------------------------------------------
   Helpers
---------------------------------------------------------- */
// Remove caracteres repetidos para evitar spam
function removerRepetidos(str) {
  return str.toLowerCase().replace(/(.)\1+/g, '$1');
}

/* ----------------------------------------------------------
    Calcula XP baseado no texto limpo
 ---------------------------------------------------------- */
function calcularXP(textoLimpo) {
  const min = Math.ceil(textoLimpo.length / 7);
  const max = Math.ceil(textoLimpo.length / 4);
  let ganho = Math.floor(Math.random() * (max - min + 1)) + min;
  return Math.min(ganho, 35); // teto
}

/* ----------------------------------------------------------
   Exporta o handler
---------------------------------------------------------- */
module.exports = {
  name: 'messageCreate',
  async execute(message, client) {
    // Ignora bots e mensagens em DM
    if (message.author.bot || !message.guild || !message.member) return;

    const guildId = message.guild.id;
    const canalId = message.channel.id;
    const usuarioId = message.author.id;

    /* ---------------- Macros ---------------- */
    if (message.content.startsWith('!')) {
      const macroName = message.content.slice(1).split(/\s+/)[0].toLowerCase().trim();
      if (macroName) {
        try {
          const macro = database.getMacro(guildId, macroName);
          if (macro) {
            // Verifica se é moderador-only
            if (macro.moderatorOnly && !message.member.permissions.has(PermissionsBitField.Flags.ManageMessages)) {
              // Silenciosamente ignora se não for moderador
              return;
            }

            // Deleta a mensagem do usuário
            try {
              await message.delete();
            } catch (deleteErr) {
              console.warn('[MACRO][WARN] Falha ao deletar mensagem do usuário:', deleteErr.message);
            }

            // Processa alias no conteúdo
            const processedContent = processAliases(macro.content, {
              member: message.member,
              guild: message.guild,
              channel: message.channel
            });

            // Envia como mensagem nova separada (não reply)
            await message.channel.send(processedContent);
            return;
          }
        } catch (macroErr) {
          console.error('[MACRO][ERROR] Erro ao processar macro:', macroErr);
        }
      }
    }

    /* ---------------- XP ---------------- */
    if (!database.xpCanalNaBlacklist(guildId, canalId)) {
      const key = `${guildId}:${usuarioId}`;
      const now = Date.now();

      if (!cooldownMap.has(key) || now - cooldownMap.get(key) > COOLDOWN_MS) {
        const textoLimpo = removerRepetidos(message.content);
        if (message.content.length > 5 && textoLimpo.length > 12) {
          let xpGanho = calcularXP(textoLimpo);

          const roleIds = Array.from(message.member.roles.cache.keys());
          const multiplicadores = database.buscarMultiplicadoresParaUsuario(guildId, roleIds);
          const multiplicadorFinal = multiplicadores.length ? Math.max(...multiplicadores) : 1;
          xpGanho = Math.ceil(xpGanho * multiplicadorFinal);

          const { levelUp, novoNivel } = database.atualizarUsuarioXP(
            guildId, usuarioId, xpGanho, now
          );

          if (levelUp) {
            // --- LÓGICA DE CANAL DE SISTEMA ---
            const systemChannelId = database.getSystemChannel(guildId);
            let targetChannel = message.channel; // Padrão: canal atual

            if (systemChannelId) {
              const foundChannel = message.guild.channels.cache.get(systemChannelId);
              if (foundChannel) {
                targetChannel = foundChannel; // Se encontrou o canal configurado, usa ele
              } else {
                console.warn(`[AVISO] Canal de sistema (${systemChannelId}) não encontrado no servidor ${guildId}. Usando canal de origem.`);
              }
            }

            try {
              await targetChannel.send(
                `🎉 Parabéns, <@${usuarioId}>! Você avançou para o nível **${novoNivel}**!`
              );
            } catch (err) {
              console.error(`[ERRO] Falha ao enviar mensagem de level up no canal ${targetChannel.id}:`, err);
            }
            // --- FIM DA LÓGICA ---
          }
        }
        cooldownMap.set(key, now);
      }
    }

    const isBlocked = channel => isAiChannelBlocked(channel, database.chatbotCanalNaBlacklist);
    if (isBlocked(message.channel)) return;

    // Keep IDs for the explicit range commands. Conversational history comes from Discord references.
    try {
        database.inserirMensagem(
        guildId,
        canalId,
        usuarioId,
        message.id,
        message.createdTimestamp
      );
    } catch (err) {
      console.error('[VICA][DB] Falha ao inserir mensagem:', err, '| ID:', message.id);
    }

    const botId = client.user.id;
    const mentionedBot = message.mentions.users.has(botId);
    if (!mentionedBot && (!message.reference?.messageId ||
      (message.mentions.repliedUser && message.mentions.repliedUser.id !== botId))) return;

    let repliedTo = null;
    const responseChannel = message.channel;
    try {
      if (message.reference?.messageId && await canReadHistory(message.channel, message.member)) repliedTo = await fetchReply(message);
      if (!mentionedBot && repliedTo?.author.id !== botId) return;

      await responseChannel.sendTyping().catch(() => {});
      const response = await oai.gerarRespostaContextual({ source: message, requester: message.author,
        requesterMember: message.member, replyChannel: responseChannel, repliedTo });
      if (response != null) await sendChunkedReply({ response, sourceMessage: message, responseChannel });
    } catch (err) {
      console.error('[VICA][CHATBOT] Falha ao responder:', err.code || err.name);
      if (!isBlocked(message.channel) && !isBlocked(responseChannel)) {
        const content = 'Deu um tilt aqui nos meus circuitos. Tenta de novo em seguida. 😢';
        const payload = { content, allowedMentions: silentMentions };
        await message.reply({ ...payload, failIfNotExists: false })
          .catch(error => console.warn('[VICA][CHATBOT] Falha ao enviar aviso:', error.code || error.name));
      }
    }
  }
};
