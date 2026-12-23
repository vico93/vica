/*
** caminho: src/ai/memory_store.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: GPT-6.3 Astra
*/

const MAX_KEY_LENGTH = 48;
const MAX_FACT_LENGTH = 300;
const PAGE_SIZE = 2;

function lookupText(value) {
    return value.normalize('NFKD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
}

function normalizeKey(value) {
    const key = typeof value === 'string' ? value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR') : '';
    return key.length > 0 && key.length <= MAX_KEY_LENGTH ? key : null;
}

function normalizeFact(value) {
    const text = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
    return text.length > 0 && text.length <= MAX_FACT_LENGTH ? text : null;
}

function isDiscordId(value) {
    return typeof value === 'string' && /^\d{17,20}$/.test(value);
}

function requireScope(guildId, subjectId) {
    if (!isDiscordId(guildId) || !isDiscordId(subjectId)) {
        throw new TypeError('A guild ID and member ID are required.');
    }
}

function createMemoryStore(db) {
    // Start with explicit, attributed facts. The legacy memory tables remain untouched.
    db.exec(`
        CREATE TABLE IF NOT EXISTS member_facts (
            guild_id TEXT NOT NULL,
            subject_id TEXT NOT NULL,
            fact_key TEXT NOT NULL,
            fact TEXT NOT NULL,
            visibility TEXT NOT NULL CHECK (visibility IN ('private', 'guild')),
            source_interaction_id TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (guild_id, subject_id, fact_key)
        );
        CREATE TABLE IF NOT EXISTS member_fact_cutoffs (
            guild_id TEXT PRIMARY KEY,
            cutoff_ms INTEGER NOT NULL
        );
    `);
    const insert = db.prepare(`
        INSERT INTO member_facts (guild_id, subject_id, fact_key, fact, visibility, source_interaction_id, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(guild_id, subject_id, fact_key) DO NOTHING
    `);
    const update = db.prepare(`
        UPDATE member_facts SET fact = ?, visibility = COALESCE(?, visibility), source_interaction_id = ?, updated_at = ?
        WHERE guild_id = ? AND subject_id = ? AND fact_key = ?
    `);
    const remove = db.prepare('DELETE FROM member_facts WHERE guild_id = ? AND subject_id = ? AND fact_key = ?');
    const existing = db.prepare('SELECT visibility FROM member_facts WHERE guild_id = ? AND subject_id = ? AND fact_key = ?');
    const cutoff = db.prepare('SELECT cutoff_ms FROM member_fact_cutoffs WHERE guild_id = ?');
    const advanceCutoff = db.prepare(`
        INSERT INTO member_fact_cutoffs (guild_id, cutoff_ms) VALUES (?, ?)
        ON CONFLICT(guild_id) DO UPDATE SET cutoff_ms = MAX(excluded.cutoff_ms, cutoff_ms + 1)
    `);
    const list = db.prepare(`
        SELECT fact_key AS key, fact, visibility FROM member_facts WHERE guild_id = ? AND subject_id = ?
        ORDER BY fact_key LIMIT ? OFFSET ?
    `);
    const recent = db.prepare(`
        SELECT fact_key AS key, fact FROM member_facts WHERE guild_id = ? AND subject_id = ? AND visibility = 'guild'
        ORDER BY updated_at DESC, fact_key
    `);
    const correct = db.transaction((guildId, subjectId, factKey, text, visibility, sourceId) => {
        const old = existing.get(guildId, subjectId, factKey);
        if (!old) return false;
        const now = Date.now();
        update.run(text, visibility ?? null, sourceId, now, guildId, subjectId, factKey);
        if (old.visibility === 'guild') advanceCutoff.run(guildId, now);
        return true;
    });
    const forget = db.transaction((guildId, subjectId, factKey) => {
        const old = existing.get(guildId, subjectId, factKey);
        if (!old) return false;
        remove.run(guildId, subjectId, factKey);
        if (old.visibility === 'guild') advanceCutoff.run(guildId, Date.now());
        return true;
    });

    function write({ guildId, subjectId, key, fact, visibility, sourceId }, isCorrection) {
        requireScope(guildId, subjectId);
        const factKey = normalizeKey(key);
        const text = normalizeFact(fact);
        if (!factKey || !text || !isDiscordId(sourceId) ||
            (visibility != null && visibility !== 'private' && visibility !== 'guild')) {
            throw new TypeError('Invalid fact, visibility or source.');
        }
        if (isCorrection) {
            return correct(guildId, subjectId, factKey, text, visibility, sourceId);
        }
        return insert.run(guildId, subjectId, factKey, text, visibility ?? 'private', sourceId, Date.now()).changes > 0;
    }

    return {
        remember: input => write(input, false),
        correct: input => write(input, true),
        forget(guildId, subjectId, key) {
            requireScope(guildId, subjectId);
            const factKey = normalizeKey(key);
            return factKey != null && forget(guildId, subjectId, factKey);
        },
        list(guildId, subjectId, page = 1) {
            requireScope(guildId, subjectId);
            if (!Number.isSafeInteger(page) || page < 1 || page > 10000) throw new RangeError('Invalid page.');
            const items = list.all(guildId, subjectId, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE);
            return { items: items.slice(0, PAGE_SIZE), hasNextPage: items.length > PAGE_SIZE };
        },
        recall(guildId, subjectId, requestText = '') {
            requireScope(guildId, subjectId);
            const query = lookupText(requestText);
            const facts = recent.all(guildId, subjectId);
            const attributions = facts.filter(item => query.includes(lookupText(item.key))).slice(0, 4);
            return attributions.length || !/\b(?:lembra\w*|memorias?|recorda\w*|sabe sobre|remember)\b/.test(query)
                ? attributions : facts.slice(0, 4);
        },
        getCutoff: guildId => cutoff.get(guildId)?.cutoff_ms ?? 0
    };
}

module.exports = { createMemoryStore, normalizeKey, normalizeFact, MAX_KEY_LENGTH, MAX_FACT_LENGTH };
