function mp3Start(bytes) {
    let frame = 0;
    if (bytes.length >= 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
        frame = 10 + ((bytes[6] & 127) << 21) + ((bytes[7] & 127) << 14) +
            ((bytes[8] & 127) << 7) + (bytes[9] & 127);
        if (bytes[3] === 4 && (bytes[5] & 16)) frame += 10;
    }
    return frame;
}

const MPEG1_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG2_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

function mp3Frame(bytes, offset) {
    const layout = bytes[offset + 1];
    const header = bytes[offset + 2];
    const version = (layout >> 3) & 3;
    const sampleRate = [44100, 48000, 32000][(header >> 2) & 3];
    if (offset + 4 > bytes.length || bytes[offset] !== 255 ||
        (layout & 0xe6) !== 0xe2 || version === 1 || !sampleRate) return null;
    const bitrate = (version === 3 ? MPEG1_BITRATES : MPEG2_BITRATES)[header >> 4];
    if (!bitrate) return null;
    const rate = sampleRate / (version === 3 ? 1 : version === 2 ? 2 : 4);
    const size = Math.floor((version === 3 ? 144000 : 72000) * bitrate / rate) + ((header >> 1) & 1);
    return { bitrate, size };
}

export function isMp3(bytes) {
    return Boolean(mp3Frame(bytes, mp3Start(bytes)));
}

export function hasMp3Bitrate(bytes, bitrate) {
    let offset = mp3Start(bytes);
    let frames = 0;
    while (offset < bytes.length) {
        if (frames && bytes.length - offset === 128 &&
            bytes[offset] === 84 && bytes[offset + 1] === 65 && bytes[offset + 2] === 71) break;
        const frame = mp3Frame(bytes, offset);
        if (!frame || frame.bitrate !== bitrate || offset + frame.size > bytes.length) return false;
        offset += frame.size;
        frames++;
    }
    return frames > 0;
}

export async function encodeMp3(audio, bitRate, yieldToUi = true) {
    const { Mp3Encoder } = await import("./lamejs.js");
    const stereo = audio.numberOfChannels > 1;
    const encoder = new Mp3Encoder(stereo ? 2 : 1, audio.sampleRate, bitRate);
    const left = audio.getChannelData(0);
    const right = stereo ? audio.getChannelData(1) : left;
    const blockSize = 1152;
    const blocks = [];
    const leftPcm = new Int16Array(blockSize);
    const rightPcm = stereo ? new Int16Array(blockSize) : leftPcm;
    const pcm = sample => Math.round(Math.max(-1, Math.min(1, sample)) * (sample < 0 ? 32768 : 32767));

    let sliceStarted = performance.now();
    for (let offset = 0; offset < audio.length; offset += blockSize) {
        const count = Math.min(blockSize, audio.length - offset);
        for (let index = 0; index < count; index += 1) {
            leftPcm[index] = pcm(left[offset + index]);
            if (stereo) rightPcm[index] = pcm(right[offset + index]);
        }
        const block = encoder.encodeBuffer(leftPcm.subarray(0, count), rightPcm.subarray(0, count));
        if (block.length) blocks.push(block);
        if (performance.now() - sliceStarted >= 24) {
            if (yieldToUi) await new Promise(resolve => setTimeout(resolve, 0));
            sliceStarted = performance.now();
        }
    }
    const tail = encoder.flush();
    if (tail.length) blocks.push(tail);
    if (!blocks.length) throw new Error("The MP3 encoder returned no audio.");
    return new Blob(blocks, { type: "audio/mpeg" });
}

export async function makeMp3(data, bitRate) {
    if (hasMp3Bitrate(new Uint8Array(data), bitRate)) return new Blob([data], { type: "audio/mpeg" });
    const context = new OfflineAudioContext(2, 1, 44100);
    const audio = await context.decodeAudioData(data);
    if (!audio.length) throw new Error("The source file contains no audio.");
    if (typeof Worker === "function") {
        let worker;
        try {
            worker = new Worker(new URL("./mp3-worker.js", import.meta.url), { type: "module" });
            const channels = Array.from({ length: Math.min(2, audio.numberOfChannels) },
                (_, index) => audio.getChannelData(index).slice());
            return await new Promise((resolve, reject) => {
                worker.onmessage = ({ data }) => data.blob ? resolve(data.blob) : reject(new Error(data.error));
                worker.onerror = reject;
                worker.onmessageerror = reject;
                worker.postMessage({ channels, sampleRate: audio.sampleRate, bitRate },
                    channels.map(channel => channel.buffer));
            });
        } catch (error) {
            console.debug("Could not use the MP3 worker:", error);
        } finally {
            worker?.terminate();
        }
    }
    return encodeMp3(audio, bitRate);
}
