/*
** caminho: src/discord/video_frame.js
** últimaMod: 2026-12-22 21:27
** autor: Vico
** colaboração: GPT-5.4, GPT-6.3 Astra
*/

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { pipeline } = require('node:stream/promises');
const config = require('../core/config');
const { getDiscordAttachment, boundedBytes } = require('./attachment_download');

const exec = promisify(execFile);
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v']);
let extracting = false;

function isVideoAttachment(attachment) {
    return Boolean(attachment && (attachment.contentType?.startsWith('video/') ||
        VIDEO_EXTENSIONS.has(path.extname((attachment.name || '').toLowerCase()))));
}

async function extractFirstFrameFromVideo(videoUrl, signal) {
    if (!videoUrl || extracting) return null;
    extracting = true;
    let dir;
    try {
        dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vica-frame-'));
        const input = path.join(dir, 'video');
        const output = path.join(dir, 'frame.png');
        const response = await getDiscordAttachment(videoUrl, MAX_VIDEO_BYTES, signal);
        await pipeline(boundedBytes(response.body, MAX_VIDEO_BYTES), fs.createWriteStream(input), { signal });
        await exec(config.ffmpeg_path || 'ffmpeg', ['-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'file',
            '-threads', '1', '-i', input, '-vf', "scale='min(1024,iw)':-2", '-frames:v', '1', '-update', '1', output],
        { signal, timeout: 15000, windowsHide: true });
        const frame = await fs.promises.readFile(output);
        return frame.length ? `data:image/png;base64,${frame.toString('base64')}` : null;
    } catch (error) {
        signal?.throwIfAborted();
        console.warn('[VIDEO][WARN] Could not create a frame:', error.code || error.name);
        return null;
    } finally {
        if (dir) await fs.promises.rm(dir, { recursive: true, force: true }).catch(error => {
            console.warn('[VIDEO][WARN] Could not clean up a frame:', error.code || error.name);
        });
        extracting = false;
    }
}

module.exports = { isVideoAttachment, extractFirstFrameFromVideo, MAX_VIDEO_BYTES };
