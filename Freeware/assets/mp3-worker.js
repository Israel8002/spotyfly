import { encodeMp3 } from "./mp3.js";

self.onmessage = async ({ data: { channels, sampleRate, bitRate } }) => {
    try {
        const blob = await encodeMp3({
            sampleRate,
            length: channels[0].length,
            numberOfChannels: channels.length,
            getChannelData: index => channels[index]
        }, bitRate, false);
        self.postMessage({ blob });
    } catch (error) {
        self.postMessage({ error: error.message });
    }
};
