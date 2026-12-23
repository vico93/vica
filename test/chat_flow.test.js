/*
** caminho: test/chat_flow.test.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: GPT-6.3 Astra
*/

const assert = require('node:assert/strict');
const { test } = require('node:test');
const Database = require('better-sqlite3');
const { MessageFlags, MessageType } = require('discord.js');
const { createMemoryStore } = require('../src/ai/memory_store');

const id = n => `200000000000000${String(n).padStart(3, '0')}`;

test('a Discord reaction recalls only the source author’s shared fact through the real chat adapter', async t => {
    const sqlite = new Database(':memory:');
    t.after(() => sqlite.close());
    const memory = createMemoryStore(sqlite);
    const guild = { id: id(1), members: { cache: new Map() } };
    const writer = { id: id(2), username: 'gui_um' };
    const requester = { id: id(3), username: 'gui_dois' };
    const bot = { id: id(4) };
    const emoji = { id: id(5), name: 'vica' };
    for (const user of [writer, requester]) guild.members.cache.set(user.id, { id: user.id, user, guild, displayName: 'Gui' });

    const configModule = require.resolve('../src/core/config');
    const databaseModule = require.resolve('../src/core/database');
    require.cache[configModule] = { id: configModule, loaded: true, exports: {
        ai_provider: { api: 'chat_completions', base_url: 'https://provider.invalid/v1', model: 'fixture', headers: {} },
        ai_tools: { enabled: false },
        settings: { rate_limit_ms: 0, retries: 0, requestTimeoutMs: 3000, maxTokens: 1000, maxToolTurns: 2,
            maxToolCalls: 2, send_system_prompt: false, historyLimit: 5, historyMaxAge: 60 }
    } };
    require.cache[databaseModule] = { id: databaseModule, loaded: true, exports: {
        memberFacts: memory, chatbotCanalNaBlacklist: () => false, listReactionEmojis: () => [{ reaction_emoji_id: emoji.id }],
        getTranslationEmoji: () => null
    } };
    t.after(() => { delete require.cache[configModule]; delete require.cache[databaseModule]; });

    const requests = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        assert.equal(String(url), 'https://provider.invalid/v1/chat/completions');
        assert.equal(new Headers(init.headers).has('authorization'), false);
        requests.push(JSON.parse(init.body));
        return Response.json({ choices: [{ message: { role: 'assistant', content: 'O Gui prefere Factorio.' } }] });
    });

    const command = require('../src/commands/memoria');
    async function useMemory(user, action, n, fact, visibility) {
        const replies = [];
        await command.execute({ id: id(n), guildId: guild.id, user, inGuild: () => true,
            options: { getSubcommand: () => action, getInteger: () => null,
                getString: option => ({ chave: 'jogo favorito', fato: fact, visibilidade: visibility })[option] ?? null },
            async reply(payload) { replies.push(payload); } });
        assert.equal(replies[0].flags, MessageFlags.Ephemeral);
        return replies[0].content;
    }
    assert.match(await useMemory(writer, 'lembrar', 320, 'Minecraft', 'guild'), /salva/);
    assert.match(await useMemory(writer, 'corrigir', 321, 'Factorio', null), /corrigida/);
    assert.match(await useMemory(requester, 'lembrar', 322, 'Terraria', null), /privada/);
    assert.match(await useMemory(requester, 'listar', 323), /Terraria/);

    const sent = [];
    const channel = { id: id(10), guildId: guild.id, permissionsFor: () => ({ has: () => true }), async sendTyping() {} };
    const message = { id: id(20), client: { user: bot }, guild, guildId: guild.id, channel, author: writer,
        member: guild.members.cache.get(writer.id), content: 'Qual é meu jogo favorito?', type: MessageType.Default,
        mentions: { users: new Map() }, async reply(payload) { sent.push(payload); } };
    const event = require('../src/events/messageReactionAdd');
    const reaction = { emoji, message, users: { async remove(userId) { assert.equal(userId, requester.id); } } };
    await event.execute({ ...reaction, emoji: { id: id(200) }, partial: true, async fetch() { assert.fail('Unrelated reactions should not fetch anything.'); } }, requester);
    assert.equal(requests.length, 0);
    await event.execute(reaction, requester);

    assert.equal(sent[0].content, 'O Gui prefere Factorio.');
    assert.equal(sent[0].allowedMentions.repliedUser, false);
    const prompt = requests[0].messages.find(entry => entry.content.startsWith('[contexto_vica]')).content;
    const context = JSON.parse(prompt.match(/\[contexto_vica\](.*?)\[\/contexto_vica\]/)[1]);
    assert.equal(context.requester.id, requester.id);
    assert.equal(context.sourceAuthor.id, writer.id);
    assert.equal(context.subject.id, writer.id);
    const facts = JSON.parse(prompt.match(/\[memorias_salvas\](.*?)\[\/memorias_salvas\]/)[1]);
    assert.deepEqual(facts.facts, [{ key: 'jogo favorito', fact: 'Factorio' }]);
    assert.doesNotMatch(prompt, /Minecraft|Terraria/);

    assert.match(await useMemory(writer, 'esquecer', 324), /apagada/);
    await event.execute(reaction, requester);
    assert.doesNotMatch(JSON.stringify(requests[1].messages), /memorias_salvas\]\{|Factorio/);
});
