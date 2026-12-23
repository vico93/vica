/*
** caminho: src/commands/translate.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: Gemini, GPT-6.3 Astra
*/

/*
 * Comando /translate para traduzir conversas recentes
 * Baseado no comando /comment, mas focado em tradução
 * Usa o sistema de tradução definido em oai_interface.js
 */

const {
  SlashCommandBuilder,
  InteractionContextType,
  MessageFlags
} = require('discord.js');
const database = require('../core/database');
const oaiInterface = require('../ai/oai_interface');
const { canReadHistory, isAiChannelBlocked } = require('../discord/chat_context');
const { splitText } = require('../discord/text');
const { silentMentions } = require('../discord/replies');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('translate')
    .setDescription('Traduz um bloco de mensagens recentes do canal')
    .setContexts(InteractionContextType.Guild)
    .addIntegerOption(option =>
      option.setName('count')
        .setDescription('Quantidade de mensagens a traduzir (1 a 20)')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(20)),

  async execute(interaction) {
    console.log('[TRANSLATE][START] Comando iniciado');

    const count = interaction.options.getInteger('count');
    const channel = interaction.channel;
    const guild = interaction.guild;
    const isBlocked = () => isAiChannelBlocked(channel, database.chatbotCanalNaBlacklist);
    if (isBlocked()) return interaction.reply({ content: 'O chatbot está desativado neste canal.', flags: MessageFlags.Ephemeral });
    await interaction.deferReply();

    console.log(`[TRANSLATE][PARAMS] count=${count}, channel=${channel?.id}, guild=${guild?.id}`);

    try {
      if (!await canReadHistory(channel, interaction.member)) {
        return interaction.editReply({ content: 'Não posso ler o histórico deste canal para traduzir.' });
      }
      /* --- BUSCAR HISTÓRICO DE MENSAGENS --- */
      // limit = count, offset = 0 (pegar as últimas X mensagens)
      const messageHistory = database.buscarHistoricoCanalRange(guild.id, channel.id, count, 0);

      if (messageHistory.length === 0) {
        return interaction.editReply({
          content: '❌ Não há mensagens suficientes no histórico deste canal.'
        });
      }

      /* --- BUSCAR CONTEÚDO DAS MENSAGENS --- */
      const messages = [];
      
      // Ordenar do mais antigo para o mais recente para a tradução fazer sentido
      // buscarHistoricoCanalRange retorna do mais recente para o mais antigo (reverse() no DB layer)
      // Mas para o contexto de tradução, queremos ler de cima para baixo.
      // A função do DB já faz .reverse() no retorno, então index 0 é a mais antiga retornada pelo range?
      // Vamos verificar database.js: 
      // stmts.channelMsgHistoryRange.all(...) -> timestamp DESC
      // .reverse() -> timestamp ASC (mais antiga primeiro)
      // Então messageHistory[0] é a mais antiga do bloco. 
      
      for (const record of messageHistory) {
        try {
          const message = await channel.messages.fetch({ message: record.message_id, force: true, cache: false });
          // Incluir mensagens de bots se não for o próprio comando ou mensagens de sistema
          // Mas geralmente queremos traduzir o que usuários falaram.
          // Vamos incluir tudo que tiver conteúdo de texto.
          
          if (message.content) {
            const nickname = message.member?.displayName || message.author.displayName || message.author.username;
            messages.push({
              nickname,
              content: message.content
            });
          }
        } catch (error) {
          // Mensagem deletada ou inacessível
        }
      }

      if (messages.length === 0) {
        return interaction.editReply({
          content: '❌ Nenhuma mensagem válida com texto encontrada para traduzir.'
        });
      }

      /* --- FORMATAR CONVERSA PARA TRADUÇÃO --- */
      let textToTranslate = '';
      
      for (const msg of messages) {
        textToTranslate += `<${msg.nickname}>: ${msg.content}\n`;
      }

      /* --- VERIFICAR LIMITE DE CARACTERES --- */
      // O input pode ser maior que o output se for reduzido, mas tradução costuma manter tamanho.
      
      if (textToTranslate.length > 4000) { // Limite arbitrário para input da API
         return interaction.editReply({
          content: `❌ O bloco de mensagens é muito longo (${textToTranslate.length} caracteres). Tente um número menor de mensagens.`
        });
      }

      /* --- GERAR TRADUÇÃO VIA API --- */
      if (isBlocked()) return interaction.editReply({ content: 'O chatbot está desativado neste canal.' });
      const translation = await oaiInterface.gerarTraducao(textToTranslate);

      /* --- RESPONDER NO CANAL --- */
      const header = `🔄 **Tradução das últimas ${messages.length} mensagens:**\n\n`;
      if (isBlocked()) return interaction.editReply({ content: 'O chatbot está desativado neste canal.' });
      const [first, ...rest] = splitText(header + translation);
      await interaction.editReply({ content: first, allowedMentions: silentMentions });
      for (const content of rest) await channel.send({ content, allowedMentions: silentMentions });

    } catch (error) {
      console.error('[TRANSLATE][ERROR] Erro ao executar comando:', error.code || error.name);
      await interaction.editReply({
        content: '❌ Ocorreu um erro ao gerar a tradução.'
      });
    }
  },
};
