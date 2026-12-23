/*
** caminho: src/commands/memoria.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: GPT-6.3 Astra
*/

const { SlashCommandBuilder, InteractionContextType, MessageFlags, escapeMarkdown } = require('discord.js');
const { normalizeKey, normalizeFact, MAX_KEY_LENGTH, MAX_FACT_LENGTH } = require('../ai/memory_store');

function addKey(option) {
    return option.setName('chave').setDescription('Nome curto do fato, por exemplo: jogo favorito')
        .setRequired(true).setMaxLength(MAX_KEY_LENGTH);
}

function addFactOptions(subcommand) {
    return subcommand.addStringOption(addKey)
        .addStringOption(option => option.setName('fato').setDescription('O que você quer que a Vica lembre sobre você')
            .setRequired(true).setMaxLength(MAX_FACT_LENGTH))
        .addStringOption(option => option.setName('visibilidade').setDescription('Quem pode ver esta memória')
            .addChoices(
                { name: 'Privada — só aparece na sua lista', value: 'private' },
                { name: 'Servidor — a Vica pode citar nas respostas', value: 'guild' }
            ));
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('memoria')
        .setDescription('Gerencie o que a Vica lembra sobre você neste servidor')
        .setContexts(InteractionContextType.Guild)
        .addSubcommand(sub => addFactOptions(sub.setName('lembrar').setDescription('Guarda um fato sobre você')))
        .addSubcommand(sub => addFactOptions(sub.setName('corrigir').setDescription('Atualiza um fato que você salvou')))
        .addSubcommand(sub => sub.setName('listar').setDescription('Mostra suas memórias neste servidor')
            .addIntegerOption(option => option.setName('pagina').setDescription('Página da lista')
                .setMinValue(1).setMaxValue(10000)))
        .addSubcommand(sub => sub.setName('esquecer').setDescription('Apaga uma das suas memórias').addStringOption(addKey)),

    async execute(interaction) {
        const reply = content => interaction.reply({ content, flags: MessageFlags.Ephemeral,
            allowedMentions: { parse: [], repliedUser: false } });
        if (!interaction.inGuild()) return reply('Use este comando em um servidor.');

        const { guildId, user: { id: subjectId }, id: sourceId, options } = interaction;
        try {
            const { memberFacts } = require('../core/database');
            const action = options.getSubcommand();
            if (action === 'listar') {
                const page = options.getInteger('pagina') ?? 1;
                const { items, hasNextPage } = memberFacts.list(guildId, subjectId, page);
                if (!items.length) return reply('Você não tem memórias nesta página.');
                const lines = items.map(item => `**${escapeMarkdown(item.key)}** (${item.visibility === 'guild' ? 'servidor' : 'privada'}): ${escapeMarkdown(item.fact)}`);
                return reply([`**Suas memórias — página ${page}**`, ...lines,
                    ...(hasNextPage ? [`Para continuar, use \`/memoria listar pagina:${page + 1}\`.`] : [])].join('\n'));
            }

            const key = normalizeKey(options.getString('chave', true));
            if (!key) return reply('Informe uma chave curta para a memória.');
            if (action === 'esquecer') {
                return reply(memberFacts.forget(guildId, subjectId, key)
                    ? 'Memória apagada.' : 'Você não tem uma memória com essa chave.');
            }

            const fact = normalizeFact(options.getString('fato', true));
            if (!fact) return reply('Escreva o fato que você quer guardar.');
            const visibility = options.getString('visibilidade');
            const entry = { guildId, subjectId, key, fact, visibility, sourceId };
            if (action === 'corrigir') {
                return reply(memberFacts.correct(entry)
                    ? 'Memória corrigida.' : 'Você não tem uma memória com essa chave. Use `/memoria lembrar` para criá-la.');
            }
            return reply(memberFacts.remember(entry)
                ? (visibility === 'guild' ? 'Memória salva para uso nas respostas deste servidor.' : 'Memória salva como privada. Ela aparece só na sua lista.')
                : 'Já existe uma memória com essa chave. Use `/memoria corrigir` para atualizá-la.');
        } catch (error) {
            console.error('[MEMORIA][ERROR] Failed to manage memory:', error.code || error.name);
            return reply('Não consegui atualizar ou consultar suas memórias agora.');
        }
    }
};
