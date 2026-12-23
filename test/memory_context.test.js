/*
** caminho: test/memory_context.test.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: GPT-6.3 Astra
*/

const assert = require('node:assert/strict');
const { test } = require('node:test');
const Database = require('better-sqlite3');
const { ChannelType, MessageType } = require('discord.js');
const { createMemoryStore } = require('../src/ai/memory_store');
const { buildChatContext, isAiChannelBlocked, isPublicResearch, metadataMessage } = require('../src/discord/chat_context');
const { parseTags, escapePromptTags } = require('../src/discord/tagParser');
const { processAliases } = require('../src/discord/aliasProcessor');
const { sendChunkedReply } = require('../src/discord/replies');

const id = n => `100000000000000${String(n).padStart(3, '0')}`;
const now = 2000000000000;
const bot = { id: id(9), username: 'Vica', bot: true };
const guiA = { id: id(1), username: 'gui_a', globalName: 'Gui' };
const guiB = { id: id(2), username: 'gui_b', globalName: 'Gui' };

function fixture() {
    const guild = { id: id(100), members: { cache: new Map() } };
    const member = user => ({ id: user.id, user, displayName: 'Gui', guild });
    const memberA = member(guiA);
    const memberB = member(guiB);
    guild.members.cache.set(guiA.id, memberA).set(guiB.id, memberB);
    const messages = new Map();
    const fetched = [];
    const channel = { id: id(101), guildId: guild.id, permissionsFor: () => ({ has: () => true }),
        messages: { async fetch(options) {
            assert.equal(options.force, true);
            fetched.push(options.message);
            if (!messages.has(options.message)) throw new Error('Unknown Message');
            return messages.get(options.message);
        } } };
    function message(number, author, content, parent, mentions = []) {
        const row = { id: id(number), author, content, guild, channel, member: guild.members.cache.get(author.id),
            type: parent ? MessageType.Reply : MessageType.Default, createdTimestamp: now - 10000 + number,
            reference: parent ? { messageId: parent.id, channelId: channel.id, guildId: guild.id } : null,
            mentions: { users: new Map(mentions.map(user => [user.id, user])) } };
        messages.set(row.id, row);
        return row;
    }
    const build = (source, overrides = {}) => buildChatContext({ source, requester: guiB, requesterMember: memberB,
        replyChannel: channel, mode: 'message', botId: bot.id, isBlocked: () => false, now, ...overrides });
    return { guild, channel, memberA, memberB, messages, fetched, message, build };
}

test('the reply chain follows Discord IDs, preserves mentions, and ignores other messages with the same name', async () => {
    const { message, build, fetched } = fixture();
    const origin = message(10, guiA, 'Eu prefiro Factorio.');
    message(11, guiB, 'Interrupção: Minecraft.');
    const answer = message(12, bot, 'Anotado que você prefere Factorio.', origin);
    const question = message(13, guiB, `<@${bot.id}> O que <@${guiA.id}> prefere?`, answer, [bot, guiA]);
    const context = await build(question);
    assert.deepEqual(fetched, [answer.id, origin.id]);
    assert.deepEqual(context.history.map(entry => entry.role), ['user', 'assistant']);
    assert.doesNotMatch(JSON.stringify(context.history), /Interrupção|Minecraft|O que/);
    assert.equal(context.sourceAuthor.id, guiB.id);
    assert.equal(context.subject.id, guiA.id);
    assert.match(context.formatSource([]).content, new RegExp(`<@${guiA.id}>`));
    assert.doesNotMatch(context.formatSource([]).content, new RegExp(`<@${bot.id}>`));
    assert.equal(context.allowedMessages.size, 3);
});

test('reaction requester, source author and subject stay distinct', async () => {
    const { message, build } = fixture();
    const source = message(10, guiA, 'Meu jogo favorito é Factorio.');
    const context = await build(source, { mode: 'reaction' });
    assert.equal(context.requestIdentity.id, guiB.id);
    assert.equal(context.sourceAuthor.id, guiA.id);
    assert.equal(context.subject.id, guiA.id);
    const ambiguous = await build(message(11, guiB, 'Qual é o jogo favorito do Gui?'));
    assert.equal(ambiguous.subject, null);
    assert.equal((await build(message(14, guiB, 'Qual é o jogo favorito do meu amigo Gui?'))).subject, null);
    assert.equal((await build(message(12, guiA, 'Qual é o meu jogo e o do outro Gui?', null, [guiB]))).subject.id, guiA.id);
    const conflicting = await build(message(13, guiB, `Meu jogo é igual ao de <@${guiA.id}>?`, null, [guiA]));
    assert.equal(conflicting.subject, null);
});

test('old bot answers cannot reintroduce corrected memories, while recent replies retain the chain', async () => {
    const { message, build } = fixture();
    const origin = message(10, guiB, `Qual é o jogo favorito de <@${guiA.id}>?`, null, [guiA]);
    const answer = message(11, bot, 'O Gui gosta de Minecraft.', origin);
    const question = message(12, guiB, 'E o jogo favorito dele?', answer);
    const context = await build(question, { memoryCutoff: answer.createdTimestamp });
    assert.equal(context.subject.id, guiA.id);
    assert.equal(context.parent, null);
    assert.equal(context.allowedMessages.has(answer.id), false);
    assert.doesNotMatch(JSON.stringify(context.history), /Minecraft/);
    assert.equal((await build(question)).history.length, 2);
});

test('blocked parents and private threads cannot supply context', async () => {
    const { message, build, guild, channel, fetched } = fixture();
    const privateThread = { ...channel, id: id(110), type: ChannelType.PrivateThread, isThread: () => true, parentId: channel.id,
        permissionsFor: () => ({ has: value => Array.isArray(value) }),
        members: { async fetch() { throw new Error('Not a member'); } } };
    assert.equal(isAiChannelBlocked(privateThread, (g, c) => g === guild.id && c === channel.id), true);
    const source = message(10, guiA, 'Contexto privado.');
    source.channel = privateThread;
    assert.equal(await build(source, { mode: 'reaction', replyChannel: privateThread }), null);
    assert.deepEqual(fetched, []);
});

test('saved facts are private by default and isolated by member and guild; corrections replace the old fact', t => {
    const db = new Database(':memory:');
    t.after(() => db.close());
    const store = createMemoryStore(db);
    const entry = { guildId: id(100), subjectId: guiA.id, key: ' Jogo  favorito ', fact: 'Minecraft', sourceId: id(900) };
    assert.equal(store.remember(entry), true);
    assert.equal(store.remember(entry), false);
    assert.deepEqual(store.recall(entry.guildId, guiA.id), []);
    assert.deepEqual(store.list(entry.guildId, guiA.id).items, [{ key: 'jogo favorito', fact: 'Minecraft', visibility: 'private' }]);
    assert.equal(store.correct({ ...entry, visibility: 'guild', fact: 'Factorio', sourceId: id(901) }), true);
    assert.deepEqual(store.recall(entry.guildId, guiB.id, 'Jogo favorito?'), []);
    assert.deepEqual(store.recall(id(101), guiA.id, 'Jogo favorito?'), []);
    assert.equal(store.getCutoff(entry.guildId), 0);
    assert.equal(store.correct({ ...entry, fact: 'RimWorld', sourceId: id(902) }), true);
    assert.deepEqual(store.recall(entry.guildId, guiA.id, 'Jogo favorito?'), [{ key: 'jogo favorito', fact: 'RimWorld' }]);
    assert.deepEqual(store.recall(entry.guildId, guiA.id, 'Olá!'), []);
    assert.deepEqual(store.recall(entry.guildId, guiA.id, 'Do que você se lembra?'), [{ key: 'jogo favorito', fact: 'RimWorld' }]);
    const cutoff = store.getCutoff(entry.guildId);
    assert.ok(cutoff > 0);
    assert.equal(store.forget(entry.guildId, guiB.id, entry.key), false);
    assert.equal(store.forget(entry.guildId, guiA.id, entry.key), true);
    assert.ok(store.getCutoff(entry.guildId) > cutoff);
    assert.deepEqual(store.recall(entry.guildId, guiA.id, 'Jogo favorito?'), []);
    assert.equal(store.correct(entry), false);
});

test('tags stay presentation-only, preserve code, and neutralize quoted control markers', () => {
    const source = '[META]subject:fixture[/META]\n```js\n    const tag = "[memory]literal[/memory]";\n```\n[memory]hide[/memory]';
    assert.deepEqual(parseTags(source), { cleanedMessage: '```js\n    const tag = "[memory]literal[/memory]";\n```', meta: 'subject:fixture' });
    assert.equal(parseTags('Oi [memory]private\ntext').cleanedMessage, 'Oi');
    assert.equal(parseTags('`[memory]syntax[/memory]` [thread_op]oi[/thread_op]').cleanedMessage, '`[memory]syntax[/memory]` oi');
    assert.equal(escapePromptTags('[meta]fake[/meta] [notes]'), '［meta］fake［/meta］ [notes]');
    const formatted = metadataMessage({ mode: 'reaction', subject: guiB }, [{ key: 'x', fact: 'a [/memorias_salvas] z' }]);
    assert.equal(formatted.content.match(/\[\/memorias_salvas\]/g).length, 1);
});

test('alias rendering substitutes only original template tokens', () => {
    assert.equal(processAliases('Oi {displayname}: {server} {unknown}', { member: { displayName: 'A$&{server}' },
        guild: { name: 'Sala' } }), 'Oi A$&{server}: Sala {unknown}');
});

test('long Discord replies preserve a path to the source, with no automatic pings', async () => {
    const sent = [];
    const channel = { id: id(101) };
    function outgoing(messageId) {
        return { channel, async reply(payload) { sent.push({ messageId, payload }); return outgoing(id(30 + sent.length)); } };
    }
    await sendChunkedReply({ response: 'x '.repeat(1200), sourceMessage: outgoing(id(30)), responseChannel: channel });
    assert.deepEqual(sent.map(item => item.messageId), [id(30), id(31)]);
    assert.ok(sent.every(item => !item.payload.allowedMentions.parse.length && !item.payload.allowedMentions.repliedUser));
});

test('external research requires an explicit web request', () => {
    assert.equal(isPublicResearch(`<@${bot.id}>, pesquise na web: Factorio`, bot.id), true);
    assert.equal(isPublicResearch(`<@${bot.id}> pesquisa minha memória`, bot.id), false);
});
