/*
** caminho: src/tools/discord_guild_management.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: OpenCode (GPT-5.3-Codex), GPT-6.3 Astra
*/

async function execute(args, context) {
    const { guildId, requesterMember, memberIds } = context;
    if (requesterMember?.guild?.id !== guildId || !['ranking', 'user_rank'].includes(args.action)) {
        return { success: false, error: 'Só posso consultar o ranking deste servidor.' };
    }

    const database = require('../core/database');
    if (args.action === 'ranking') {
        const limit = Math.min(20, Math.max(1, args.limit ?? 5));
        return { success: true, ranking: database.buscarRank(guildId, limit).map((row, i) => ({
            position: i + 1, user_id: row.usuario_id, xp: row.xp, level: row.nivel
        })) };
    }

    const targetId = args.target_user_id;
    if (!memberIds?.has(targetId)) return { success: false, error: 'O membro precisa estar identificado nesta conversa.' };
    const row = database.buscarUsuarioXP(guildId, targetId);
    if (!row) return { success: true, found: false };
    return { success: true, found: true, user_id: targetId, xp: row.xp, level: row.nivel };
}

module.exports = { execute };
