const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function main() {
    const { encodeMp3, hasMp3Bitrate, isMp3, makeMp3 } = await import("../assets/mp3.js");
    const sampleRate = 44100;
    const length = sampleRate;
    const tone = Float32Array.from({ length }, (_, index) =>
        0.25 * Math.sin(2 * Math.PI * 440 * index / sampleRate));
    const silence = new Float32Array(length);
    const audio = {
        sampleRate, length, numberOfChannels: 2,
        getChannelData: index => index === 0 ? tone : silence
    };

    const output = await encodeMp3(audio, 160);
    const bytes = new Uint8Array(await output.arrayBuffer());
    assert.equal(output.type, "audio/mpeg");
    assert.ok(isMp3(bytes), "Encoder produced MPEG Layer III frames");
    assert.ok(bytes.length > 15000, "Encoder included the full synthetic song");
    assert.equal(isMp3(Uint8Array.of(0x4f, 0x67, 0x67, 0x53, 0, 2)), false);
    assert.equal(isMp3(Uint8Array.of(0xff, 0xf1, 0x50, 0x80)), false, "AAC is a different codec");

    // Verify an existing tagged MP3 is copied without a lossy transcode.
    const tagged = new Uint8Array(13 + bytes.length);
    tagged.set([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 3]);
    tagged.set(bytes, 13);
    assert.ok(isMp3(tagged));
    assert.equal(hasMp3Bitrate(tagged, 160), true);
    assert.equal(hasMp3Bitrate(tagged, 96), false);
    const unchanged = await makeMp3(tagged.buffer, 160);
    assert.deepEqual(new Uint8Array(await unchanged.arrayBuffer()), tagged);
    global.OfflineAudioContext = class {
        async decodeAudioData() { return audio; }
    };
    try {
        for (const bitrate of [96, 320]) {
            const converted = await makeMp3(tagged.buffer, bitrate);
            assert.equal(hasMp3Bitrate(new Uint8Array(await converted.arrayBuffer()), bitrate), true);
        }
    } finally {
        delete global.OfflineAudioContext;
    }
    const { embedMp3Metadata, readPictureFrame } = await import("../assets/id3.js");
    const cover = fs.readFileSync(path.join(__dirname, "../assets/discover-radar.jpg"));
    const picture = new Blob([cover], { type: "image/jpeg" });

    const imageInTag = data => {
        assert.equal(data.toString("ascii", 0, 3), "ID3");
        const size = (data[6] << 21) | (data[7] << 14) | (data[8] << 7) | data[9];
        assert.equal(data.toString("ascii", 10, 14), "APIC");
        const pictureBytes = data[3] === 4 ?
            (data[14] << 21) | (data[15] << 14) | (data[16] << 7) | data[17] : data.readUInt32BE(14);
        const frame = readPictureFrame(data.subarray(20, 20 + pictureBytes), data[3]);
        assert.equal(frame.type, 3);
        assert.equal(frame.image.type, "image/jpeg");
        return { size, frame, nextFrame: 20 + pictureBytes };
    };

    const withCover = await embedMp3Metadata(output, {}, picture);
    const data = Buffer.from(await withCover.arrayBuffer());
    const { size, frame } = imageInTag(data);
    assert.deepEqual(Buffer.from(await frame.image.arrayBuffer()), cover);
    assert.deepEqual(data.subarray(10 + size), Buffer.from(bytes), "Embedding art preserves the encoded audio exactly");
    assert.equal(await embedMp3Metadata(withCover, {}, picture), withCover, "An existing front cover stays intact");
    assert.equal(await embedMp3Metadata(output), output, "Missing artwork never blocks a download");

    for (const version of [3, 4]) {
        const title = Buffer.from([0, 84, 111, 110, 101]);
        const frameHeader = Buffer.from([84, 73, 84, 50, 0, 0, 0, title.length, 0, 0]);
        const tag = Buffer.from([73, 68, 51, version, 0, 0, 0, 0, 0, frameHeader.length + title.length]);
        const original = new Blob([tag, frameHeader, title, bytes], { type: "audio/mpeg" });
        const updated = Buffer.from(await (await embedMp3Metadata(original, {}, picture)).arrayBuffer());
        const result = imageInTag(updated);
        assert.equal(updated[3], version);
        assert.deepEqual(updated.subarray(result.nextFrame, 10 + result.size), Buffer.concat([frameHeader, title]));
        assert.deepEqual(updated.subarray(10 + result.size), Buffer.from(bytes));
    }

    const metadata = { title: "Canci\u00f3n", artist: "Int\u00e9rprete", album: "\u00c1lbum", albumArtist: "Various Artists", trackNumber: 4, year: 2026 };
    const complete = Buffer.from(await (await embedMp3Metadata(output, metadata, picture)).arrayBuffer());
    const embedded = imageInTag(complete);
    const fields = {};
    for (let offset = embedded.nextFrame; offset < 10 + embedded.size;) {
        const length = complete.readUInt32BE(offset + 4);
        assert.equal(complete[offset + 10], 1, "ID3v2.3 uses Unicode with a BOM");
        fields[complete.toString("ascii", offset, offset + 4)] =
            new TextDecoder("utf-16le").decode(complete.subarray(offset + 11, offset + 10 + length));
        offset += 10 + length;
    }
    assert.deepEqual(fields, {
        TIT2: metadata.title, TPE1: metadata.artist, TALB: metadata.album, TPE2: metadata.albumArtist,
        TRCK: "4", TYER: "2026"
    });
    assert.deepEqual(complete.subarray(10 + embedded.size), Buffer.from(bytes));
    const noCover = await embedMp3Metadata(output, { title: "Tone" });
    assert.equal(Buffer.from(await noCover.arrayBuffer()).toString("ascii", 10, 14), "TIT2");
    const updated = Buffer.from(await (await embedMp3Metadata(noCover, { title: "Replacement" })).arrayBuffer());
    assert.equal(updated.indexOf("TIT2", 11, "ascii"), -1, "Replacing a tag does not leave a duplicate frame");

    console.log("MP3 encoding, text tags, album artwork and audio integrity verified.");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
