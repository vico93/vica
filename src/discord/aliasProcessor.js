/*
** caminho: src/discord/aliasProcessor.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: OpenCode, GPT-6.3 Astra
*/

/*
  Sistema de Alias para Macros e mensagens dinâmicas.
  Substitui placeholders em strings por dados do contexto Discord.
  
  Alias suportados:
    {mention}     -> <@userId>
    {username}    -> user.username
    {displayname} -> member.displayName
    {globalname}  -> user.globalName || user.username
    {server}      -> guild.name
    {channel}     -> <#channelId>
    {role}        -> role.name
    {role_mention}-> <@&roleId>
    {reason}      -> reason (quando fornecido no contexto)
*/

/**
 * Processa alias em uma string, substituindo placeholders por valores do contexto.
 * Aceita tanto GuildMember quanto User como 'member' no contexto.
 * @param {string} content - String contendo alias
 * @param {object} context - Objeto de contexto
 * @param {import('discord.js').GuildMember|import('discord.js').User|null} [context.member] - Membro ou User do Discord
 * @param {import('discord.js').Guild|null} [context.guild] - Servidor
 * @param {import('discord.js').Channel|null} [context.channel] - Canal
 * @param {import('discord.js').Role|null} [context.role] - Cargo
 * @param {string|null} [context.reason] - Razão (para kicks/bans)
 * @returns {string} String com alias processados
 */
function processAliases(content, context = {}) {
    if (typeof content !== 'string') return '';
    if (!content) return '';

    const { member, guild, channel, role, reason } = context;
    const user = member?.user || member;
    const values = {
        mention: user?.id ? `<@${user.id}>` : undefined,
        username: user?.username,
        displayname: member?.displayName || user?.globalName || user?.username,
        globalname: user?.globalName || user?.username,
        server: guild?.name,
        channel: channel?.id ? `<#${channel.id}>` : undefined,
        role: role?.name,
        role_mention: role?.id ? `<@&${role.id}>` : undefined,
        reason
    };
    return content.replace(/\{(mention|username|displayname|globalname|server|channel|role|role_mention|reason)\}/g,
        (token, key) => values[key] ?? token);
}

module.exports = { processAliases };
