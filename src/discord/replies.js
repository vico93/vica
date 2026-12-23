/*
** caminho: src/discord/replies.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: AI assistants, GPT-6.3 Astra
*/

const { splitText } = require('./text');

const silentMentions = { parse: [], repliedUser: false };

async function sendChunkedReply({ response, sourceMessage, responseChannel }) {
    const chunks = splitText(response);
    if (chunks.length === 0) {
        const fallback = 'Bah, dei uma travada e não consegui montar a resposta 😵‍💫. Tenta de novo em seguida.';
        if (responseChannel.id === sourceMessage?.channel.id) {
            await sourceMessage.reply({ content: fallback, failIfNotExists: false, allowedMentions: silentMentions });
        } else {
            await responseChannel.send({ content: fallback, allowedMentions: silentMentions });
        }
        return false;
    }

    if (chunks.length > 1) {
        console.log(`[VICA][REPLY][INFO] Response length > 2000, splitting into ${chunks.length} chunks`);
    }

    let previous = responseChannel.id === sourceMessage?.channel.id ? sourceMessage : null;
    for (const content of chunks) {
        const payload = { content, allowedMentions: silentMentions };
        // A reply to any chunk can follow the same conversation back to its source.
        previous = sourceMessage && previous?.reply
            ? await previous.reply({ ...payload, failIfNotExists: false })
            : await responseChannel.send(payload);
    }

    return true;
}

module.exports = { sendChunkedReply, silentMentions };
