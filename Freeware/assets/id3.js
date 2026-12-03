const ascii = new TextDecoder("windows-1252");
const encoder = new TextEncoder();
const maxTagSize = 8 * 1024 * 1024;

function readSynchsafe(bytes, offset) {
    return (bytes[offset] & 127) * 0x200000 + (bytes[offset + 1] & 127) * 0x4000 +
        (bytes[offset + 2] & 127) * 0x80 + (bytes[offset + 3] & 127);
}

function writeSynchsafe(bytes, offset, size) {
    for (let index = 3; index >= 0; index--) {
        bytes[offset + index] = size & 127;
        size >>>= 7;
    }
}

export function pictureMime(bytes) {
    if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
    if (bytes[0] === 137 && ascii.decode(bytes.subarray(1, 4)) === "PNG") return "image/png";
    if (ascii.decode(bytes.subarray(0, 4)) === "GIF8") return "image/gif";
    if (ascii.decode(bytes.subarray(0, 4)) === "RIFF" &&
        ascii.decode(bytes.subarray(8, 12)) === "WEBP") return "image/webp";
    return "";
}

export function readPictureFrame(data, version) {
    const encoding = data[0];
    if (encoding > 3) return null;
    const mimeEnd = version === 2 ? 3 : data.indexOf(0, 1);
    if (mimeEnd < 1 || mimeEnd + 2 >= data.length) return null;
    const type = data[mimeEnd + 1];
    const description = mimeEnd + 2;
    const step = encoding === 1 || encoding === 2 ? 2 : 1;
    for (let index = description; index + step <= data.length; index += step) {
        if (data[index] !== 0 || (step === 2 && data[index + 1] !== 0)) continue;
        const bytes = data.subarray(index + step);
        const mime = pictureMime(bytes);
        return mime ? { type, image: new Blob([bytes], { type: mime }) } : null;
    }
    return null;
}

function makePictureFrame(image, mime, version) {
    const shortHeader = version === 2;
    const mediaType = shortHeader ? (mime === "image/png" ? "PNG" : "JPG") : mime + "\0";
    const bodyPrefix = encoder.encode("\0" + mediaType + "\x03\0");
    const frame = new Uint8Array(shortHeader ? 6 : 10);
    const size = bodyPrefix.length + image.size;
    frame.set(encoder.encode(shortHeader ? "PIC" : "APIC"));
    if (shortHeader) {
        frame[3] = size >>> 16;
        frame[4] = size >>> 8;
        frame[5] = size;
    } else if (version === 4) {
        writeSynchsafe(frame, 4, size);
    } else {
        new DataView(frame.buffer).setUint32(4, size);
    }
    return new Blob([frame, bodyPrefix, image]);
}

function makeTextFrame(id, value, version) {
    const text = String(value).replace(/\0/g, "");
    let body;
    if (version === 4) {
        const encoded = encoder.encode(text);
        body = new Uint8Array(1 + encoded.length);
        body[0] = 3;
        body.set(encoded, 1);
    } else {
        body = new Uint8Array(3 + text.length * 2);
        body.set([1, 255, 254]);
        const view = new DataView(body.buffer);
        for (let index = 0; index < text.length; index++) {
            view.setUint16(3 + index * 2, text.charCodeAt(index), true);
        }
    }
    const header = new Uint8Array(version === 2 ? 6 : 10);
    header.set(encoder.encode(id));
    if (version === 2) {
        header[3] = body.length >>> 16;
        header[4] = body.length >>> 8;
        header[5] = body.length;
    } else if (version === 4) {
        writeSynchsafe(header, 4, body.length);
    } else {
        new DataView(header.buffer).setUint32(4, body.length);
    }
    return new Blob([header, body]);
}

export async function embedMp3Metadata(mp3, metadata = {}, image = null) {
    const mime = image?.size ? pictureMime(new Uint8Array(await image.slice(0, 12).arrayBuffer())) : "";
    const supportedCover = mime === "image/jpeg" || mime === "image/png";
    const existingHeader = new Uint8Array(await mp3.slice(0, 10).arrayBuffer());
    const hasTag = existingHeader.length === 10 && ascii.decode(existingHeader.subarray(0, 3)) === "ID3";
    const version = hasTag ? existingHeader[3] : 3;
    const fields = [
        ["TT2", "TIT2", metadata.title],
        ["TP1", "TPE1", metadata.artist],
        ["TAL", "TALB", metadata.album],
        ["TP2", "TPE2", metadata.albumArtist],
        ["TRK", "TRCK", metadata.trackNumber],
        ["TPA", "TPOS", metadata.discNumber],
        ["TYE", version === 4 ? "TDRC" : "TYER", metadata.year]
    ];
    const replacements = new Map(fields.filter(([, , value]) => value)
        .map(([shortId, longId, value]) => [version === 2 ? shortId : longId, value]));
    if (!supportedCover && !replacements.size) return mp3;
    let audioOffset = 0;
    let hasFrontCover = false;
    const frames = [];
    if (hasTag) {
        // Preserve tagged files whose headers require CRC, footer or global unsynchronization handling.
        if (version < 2 || version > 4 || existingHeader[5] !== 0) return mp3;
        const size = readSynchsafe(existingHeader, 6);
        audioOffset = 10 + size;
        if (size > maxTagSize || audioOffset >= mp3.size) return mp3;
        const bytes = new Uint8Array(await mp3.slice(10, audioOffset).arrayBuffer());
        const headerSize = version === 2 ? 6 : 10;
        const idSize = version === 2 ? 3 : 4;
        const view = new DataView(bytes.buffer);
        let offset = 0;
        while (offset + headerSize <= bytes.length && bytes[offset]) {
            const id = ascii.decode(bytes.subarray(offset, offset + idSize));
            if (!/^[A-Z0-9]+$/.test(id)) return mp3;
            const length = version === 2 ? view.getUint16(offset + 3) * 256 + bytes[offset + 5] :
                version === 4 ? readSynchsafe(bytes, offset + 4) : view.getUint32(offset + 4);
            const start = offset + headerSize;
            const end = start + length;
            if (end > bytes.length) return mp3;
            if (supportedCover && (id === "APIC" || id === "PIC")) {
                const picture = readPictureFrame(bytes.subarray(start, end), version);
                if (picture?.type === 3) hasFrontCover = true;
            }
            if (!replacements.has(id)) frames.push(bytes.subarray(offset, end));
            offset = end;
        }
        if (bytes.subarray(offset).some(byte => byte !== 0)) return mp3;
    }

    const newFrames = [...replacements].map(([id, value]) => makeTextFrame(id, value, version));
    if (supportedCover && !hasFrontCover) newFrames.unshift(makePictureFrame(image, mime, version));
    if (!newFrames.length) return mp3;
    const tag = new Blob([...newFrames, ...frames]);
    if (tag.size > maxTagSize) return mp3;
    const header = Uint8Array.of(73, 68, 51, version, 0, 0, 0, 0, 0, 0);
    writeSynchsafe(header, 6, tag.size);
    return new Blob([header, tag, mp3.slice(audioOffset)], { type: "audio/mpeg" });
}
