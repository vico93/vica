/*
** caminho: src/discord/vision_input.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: GPT-6.3 Astra
*/

const { isImageAttachment, isAudioAttachment, isPdfAttachment, isTextAttachment,
    getFirstAttachmentByPredicate, buildAttachmentHint } = require('./message_attachments');
const { isVideoAttachment, extractFirstFrameFromVideo, MAX_VIDEO_BYTES } = require('./video_frame');
const { getDiscordAttachment, boundedBytes } = require('./attachment_download');

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

async function imageData(attachment, signal) {
    if (attachment.size > MAX_IMAGE_BYTES) return null;
    try {
        const response = await getDiscordAttachment(attachment.url, MAX_IMAGE_BYTES, signal);
        const mime = response.headers.get('content-type')?.split(';')[0];
        if (!mime || !/^image\/(png|jpeg|gif|webp|bmp)$/i.test(mime)) {
            await response.body.cancel();
            return null;
        }
        const chunks = [];
        for await (const chunk of boundedBytes(response.body, MAX_IMAGE_BYTES)) chunks.push(chunk);
        return `data:${mime};base64,${Buffer.concat(chunks).toString('base64')}`;
    } catch (error) {
        signal?.throwIfAborted();
        console.warn('[VISION][WARN] Could not read an attached image:', error.code || error.name);
        return null;
    }
}

async function prepareSourceAttachments(source, repliedTo, botId, signal) {
    const image = getFirstAttachmentByPredicate(source, isImageAttachment);
    const video = getFirstAttachmentByPredicate(source, item => isVideoAttachment(item) && !isAudioAttachment(item));
    const previous = repliedTo?.author?.id === botId ? getFirstAttachmentByPredicate(repliedTo, isImageAttachment) : null;
    const hints = [];
    let dataUrl = null;
    if (image) {
        dataUrl = await imageData(image, signal);
        hints.push(buildAttachmentHint({ type: 'image', name: image.name, status: dataUrl ? 'inline' : 'unavailable' }));
    } else if (video) {
        if (!(video.size > MAX_VIDEO_BYTES)) dataUrl = await extractFirstFrameFromVideo(video.url, signal);
        hints.push(buildAttachmentHint({ type: 'video', name: video.name, status: dataUrl ? 'first_frame' : 'unavailable' }));
    } else if (previous) {
        dataUrl = await imageData(previous, signal);
        if (dataUrl) hints.push(buildAttachmentHint({ type: 'image', source: 'replied_bot_image' }));
    }
    const text = getFirstAttachmentByPredicate(source, isTextAttachment);
    for (const [type, predicate] of [['audio', isAudioAttachment], ['pdf', isPdfAttachment]]) {
        const item = getFirstAttachmentByPredicate(source, predicate);
        if (item) hints.push(buildAttachmentHint({ type, name: item.name, status: 'unavailable' }));
    }
    return { hints, dataUrl, text };
}

module.exports = { prepareSourceAttachments };
