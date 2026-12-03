(() => {
    "use strict";

    const get = id => document.getElementById(id);
    const icon = (path, size = 24) => '<svg width="' + size + '" height="' + size +
        '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + path + '</svg>';
    const downloadIcon = icon('<path d="M12 3v11m-4-4 4 4 4-4M4 16v4h16v-4"/>');
    const noteIcon = icon('<path d="M9 17V6l11-2v11M9 17c0 1.1-1.3 2-3 2s-3-.9-3-2 1.3-2 3-2 3 .9 3 2Zm11-2c0 1.1-1.3 2-3 2s-3-.9-3-2 1.3-2 3-2 3 .9 3 2Z"/>', 20);
    const playIcon = icon('<path d="m9 5 11 7-11 7z" fill="currentColor" stroke="none"/>', 20);
    const nextIcon = icon('<path d="m10 6 6 6-6 6"/>', 20);
    const html = value => String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
    const normalize = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    const order = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
    const audioExtensions = /\.(mp3|m4a|aac|flac|ogg|oga|opus|wav|wma|aif|aiff|alac|m4b|mp4|amr|mka|webm|3ga|mp2|ac3)$/i;
    const sources = new Map();
    let audioFiles = new Map();
    const browserCovers = new Map();
    const metadataCache = new WeakMap();
    const unknownArtist = "Unknown artist";
    const unknownAlbum = "Unknown album";
    const pageSize = 80;
    let transport, native, tracks = [], nativeSources = [], returnButton;
    let mode = "songs", group = null, shown = pageSize, busy = false, loaded = false, needsPermission = false;
    let notice = "", visibleTracks = [], refreshTimer, initialized = false, restoreFolders;
    let refreshAfterScan = false;
    let database;

    function cleanTag(value) {
        const text = String(value ?? "").replace(/\0/g, "").trim();
        return /^<unknown>$/i.test(text) ? "" : text;
    }

    function makeTrack(entry) {
        const stem = entry.name.replace(/\.[^.]+$/, "");
        const separator = stem.indexOf(" - ");
        const artist = cleanTag(entry.artist) || (separator > 0 ? cleanTag(stem.slice(0, separator)) : "");
        const taggedTitle = cleanTag(entry.title);
        return {
            id: "download:" + entry.id,
            localDownload: true,
            title: (taggedTitle !== stem && taggedTitle !== entry.name ? taggedTitle : "") ||
                (separator > 0 ? cleanTag(stem.slice(separator + 3)) : stem) || entry.name,
            artist: artist || unknownArtist,
            album_name: cleanTag(entry.album) || unknownAlbum,
            albumArtist: cleanTag(entry.albumArtist) || artist,
            discNumber: Number.parseInt(entry.disc, 10) || 0,
            trackNumber: Number.parseInt(entry.track, 10) || 0,
            year: Number.parseInt(entry.year, 10) || 0,
            duration_ms: Number(entry.durationMs) || 0,
            cover: entry.cover || ""
        };
    }

    const textDecoder = new TextDecoder();
    const readTagString = bytes => textDecoder.decode(bytes).replace(/\0.*$/s, "").trim();
    const synchsafe = (bytes, offset) => bytes[offset] * 0x200000 + bytes[offset + 1] * 0x4000 +
        bytes[offset + 2] * 0x80 + bytes[offset + 3];

    async function readFileTags(file) {
        if (metadataCache.has(file)) return metadataCache.get(file);
        const tags = {};
        try {
            const header = new Uint8Array(await file.slice(0, 10).arrayBuffer());
            if (header.length === 10 && readTagString(header.subarray(0, 3)) === "ID3") {
                await readId3(file, header, tags);
            } else if (header.length >= 4 && readTagString(header.subarray(0, 4)) === "fLaC") {
                await readFlacTags(file, tags);
            }
            if (/\.mp[23]$/i.test(file.name) && file.size >= 128 &&
                (!tags.title || !tags.artist || !tags.album || !tags.year || !tags.track)) {
                const tail = new Uint8Array(await file.slice(-128).arrayBuffer());
                if (readTagString(tail.subarray(0, 3)) === "TAG") {
                    const latin = new TextDecoder("windows-1252");
                    const field = (start, end) => latin.decode(tail.subarray(start, end)).split("\0")[0].trim();
                    tags.title ||= field(3, 33);
                    tags.artist ||= field(33, 63);
                    tags.album ||= field(63, 93);
                    tags.year ||= field(93, 97);
                    if (tail[125] === 0 && tail[126]) tags.track ||= String(tail[126]);
                }
            }
        } catch {
            // The filename is still usable if the file has malformed or unreadable tags.
        }
        metadataCache.set(file, tags);
        return tags;
    }

    async function readId3(file, header, tags) {
        const version = header[3];
        if (version < 2 || version > 4 || (version === 2 && (header[5] & 0x40))) return;
        let bytes = new Uint8Array(await file.slice(10, 10 + Math.min(synchsafe(header, 6), 2 ** 20)).arrayBuffer());
        const removeUnsync = source => source.filter((byte, index) => byte !== 0 || source[index - 1] !== 255);
        if (version < 4 && (header[5] & 0x80)) bytes = removeUnsync(bytes);
        const fields = {
            TIT2: "title", TPE1: "artist", TALB: "album", TPE2: "albumArtist", TRCK: "track", TPOS: "disc", TYER: "year", TDRC: "year",
            TT2: "title", TP1: "artist", TAL: "album", TP2: "albumArtist", TRK: "track", TPA: "disc", TYE: "year"
        };
        const frameHeaderSize = version === 2 ? 6 : 10;
        const view = new DataView(bytes.buffer);
        let offset = 0;
        if ((header[5] & 0x40) && bytes.length >= 4) {
            offset = version === 4 ? synchsafe(bytes, 0) : 4 + view.getUint32(0);
        }
        while (offset + frameHeaderSize <= bytes.length && bytes[offset]) {
            const frameId = readTagString(bytes.subarray(offset, offset + (version === 2 ? 3 : 4)));
            const field = fields[frameId];
            const isCover = frameId === "APIC" || frameId === "PIC";
            const size = version === 2
                ? view.getUint16(offset + 3) * 256 + bytes[offset + 5]
                : version === 4 ? synchsafe(bytes, offset + 4) : view.getUint32(offset + 4);
            const start = offset + frameHeaderSize;
            if (!size || start + size > bytes.length) break;
            const flags = version === 2 ? 0 : bytes[offset + 9];
            if ((field || isCover) && !(flags & (version === 4 ? 0x4d : 0xe0))) {
                let data = bytes.subarray(start, start + size);
                if (version === 4 && ((header[5] & 0x80) || (flags & 2))) data = removeUnsync(data);
                if (isCover) {
                    const { readPictureFrame } = await import("./assets/id3.js");
                    const picture = readPictureFrame(data, version);
                    if (picture && (picture.type === 3 || !tags.picture)) tags.picture = picture.image;
                } else {
                    const encoding = ["windows-1252", data[1] === 0xfe && data[2] === 0xff ? "utf-16be" : "utf-16le", "utf-16be", "utf-8"][data[0]];
                    if (encoding) tags[field] = new TextDecoder(encoding).decode(data.subarray(1)).split("\0")[0].trim();
                }
            }
            offset = start + size;
        }
    }

    async function readFlacTags(file, tags) {
        const fields = { title: "title", artist: "artist", album: "album", albumartist: "albumArtist", tracknumber: "track", discnumber: "disc", date: "year", year: "year" };
        for (let offset = 4; offset + 4 < file.size;) {
            const header = new DataView(await file.slice(offset, offset + 4).arrayBuffer()).getUint32(0);
            const size = header & 0xffffff;
            offset += 4;
            if ((header >>> 24 & 127) === 4 && size <= 2 ** 20) {
                const bytes = new Uint8Array(await file.slice(offset, offset + size).arrayBuffer());
                const view = new DataView(bytes.buffer);
                let start = 4 + view.getUint32(0, true);
                const count = view.getUint32(start, true);
                start += 4;
                for (let index = 0; index < count && start + 4 <= bytes.length; index++) {
                    const length = view.getUint32(start, true);
                    start += 4;
                    if (start + length > bytes.length) break;
                    const comment = textDecoder.decode(bytes.subarray(start, start + length));
                    const equals = comment.indexOf("=");
                    const field = fields[comment.slice(0, equals).toLowerCase()];
                    if (field) tags[field] ||= comment.slice(equals + 1);
                    start += length;
                }
                return;
            }
            if (header >>> 31) return;
            offset += size;
        }
    }

    function browserDatabase() {
        if (!database) database = new Promise((resolve, reject) => {
            const request = indexedDB.open("spotifly-downloads", 1);
            request.onupgradeneeded = () => request.result.createObjectStore("folders", { keyPath: "id" });
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        return database;
    }

    async function browserFolders(action, value) {
        const db = await browserDatabase();
        return new Promise((resolve, reject) => {
            const tx = db.transaction("folders", action === "getAll" ? "readonly" : "readwrite");
            const store = tx.objectStore("folders");
            const request = action === "getAll" ? store.getAll() : store[action](value);
            tx.oncomplete = () => resolve(request.result);
            tx.onabort = () => reject(tx.error);
        });
    }

    async function* walkFolder(handle) {
        for await (const child of handle.values()) {
            if (child.kind === "directory") yield* walkFolder(child);
            else {
                try { yield await child.getFile(); } catch { }
            }
        }
    }

    function supportedFile(file) {
        return file.size > 0 && file.name.toLowerCase() !== "spotifly_hw_token.mp3" &&
            (audioExtensions.test(file.name) || file.type.startsWith("audio/"));
    }

    async function readBrowserTracks() {
        await restoreFolders;
        const entries = new Map();
        for (const source of sources.values()) {
            try {
                const files = source.handle ? walkFolder(source.handle) : source.files;
                source.unavailable = false;
                for await (const file of files) {
                    if (!supportedFile(file)) continue;
                    // Avoid duplicate selections of a song through the folder and file pickers.
                    const key = JSON.stringify([file.name, file.size, file.lastModified]);
                    if (!entries.has(key)) entries.set(key, file);
                }
            } catch {
                source.unavailable = true;
            }
        }
        const items = [...entries];
        const files = new Map();
        const result = [];
        for (let start = 0; start < items.length; start += 12) {
            const batch = await Promise.all(items.slice(start, start + 12).map(async ([id, file]) => {
                const trackId = "download:" + id;
                files.set(trackId, file);
                const tags = await readFileTags(file);
                if (tags.picture && !browserCovers.has(trackId)) {
                    browserCovers.set(trackId, URL.createObjectURL(tags.picture));
                }
                return makeTrack({ id, name: file.name, ...tags, cover: browserCovers.get(trackId) });
            }));
            result.push(...batch);
        }
        const currentId = transport.current().id;
        for (const [id, url] of browserCovers) {
            if (files.has(id) || id === currentId) continue;
            URL.revokeObjectURL(url);
            browserCovers.delete(id);
        }
        audioFiles = files;
        return result;
    }

    function songCount(count) {
        return count + (count === 1 ? " song" : " songs");
    }

    function renderSources() {
        const folders = native ? nativeSources : [...sources.values()];
        const defaultSource = native
            ? '<p class="downloads-source-default"><strong>Automatic detection</strong><small>Music, Downloads, and other audio folders on this device</small></p>'
            : '<p class="downloads-source-default"><small>Choose Music, Downloads, or another folder to add it to your local library.</small></p>';
        get("downloadsSources").innerHTML = defaultSource + folders.map(source =>
            '<div class="downloads-source"><span><strong>' + html(source.name) + '</strong><small>' +
            (source.unavailable ? "Access pending" : source.sessionOnly ? "This session only" : source.id === "files" ? "Manual selection" : "Folder added") +
            '</small></span>' + (source.unavailable && source.handle
                ? '<button type="button" class="btn-secondary" data-downloads-renew="' + html(source.id) + '">Allow</button>'
                : "") +
            '<button type="button" class="btn-secondary" data-downloads-remove="' + html(source.id) +
            '" aria-label="Remove ' + html(source.name) + '">Remove</button></div>'
        ).join("");
        get("downloadsPermission").classList.toggle("view-hidden", !needsPermission);
        get("downloadsSources").querySelectorAll("button").forEach(button => { button.disabled = busy; });
    }

    function fieldFor(track) {
        if (mode === "artists") return [normalize(track.artist), track.artist, ""];
        const subtitle = track.album_name === unknownAlbum ? "" : track.albumArtist;
        return [JSON.stringify([normalize(track.album_name), normalize(subtitle)]), track.album_name, subtitle];
    }

    function offlineArtwork(track) {
        const image = track.cover ? '<img src="' + html(track.cover) + '" alt="" loading="lazy">' : "";
        return '<span class="downloads-art" aria-hidden="true">' + noteIcon + image + '</span>';
    }

    function renderHomeOffline() {
        const list = get("homeOfflineSongs");
        list.innerHTML = tracks.length ? tracks.slice(0, 2).map((track, index) =>
            '<button type="button" class="downloads-row" data-offline-track="' + index + '">' +
            offlineArtwork(track) + '<span class="downloads-row-copy"><strong>' +
            html(track.title) + '</strong><small>' + html(track.artist) +
            '</small></span><span class="downloads-row-action" aria-hidden="true">' + downloadIcon +
            '</span></button>'
        ).join("") : '<p class="home-offline-empty">Your saved songs will appear here.</p>';
    }

    function refreshHome() {
        if (!native) return;
        if (busy) {
            refreshAfterScan = true;
            return;
        }
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => void scan(), 300);
    }

    function render() {
        const query = normalize(get("downloadsQuery").value);
        const matching = tracks.filter(track => !query ||
            [track.title, track.artist, track.album_name, track.albumArtist, track.year || ""].some(value => normalize(value).includes(query)));
        visibleTracks = group ? matching.filter(track => fieldFor(track)[0] === group.key) : matching;
        if (mode === "albums" && group) {
            const trackOrder = track => track.trackNumber || Number.MAX_SAFE_INTEGER;
            visibleTracks.sort((left, right) => (left.discNumber || 1) - (right.discNumber || 1) ||
                trackOrder(left) - trackOrder(right) || order.compare(left.title, right.title));
        }
        let rows;
        if (mode === "songs" || group) {
            rows = visibleTracks.slice(0, shown).map((track, index) =>
                '<button type="button" class="downloads-row" data-downloads-track="' + index + '">' +
                offlineArtwork(track) + '<span class="downloads-row-copy"><strong>' +
                html(track.title) + '</strong><small>' +
                [track.artist, track.album_name === unknownAlbum ? "" : track.album_name,
                    track.year, track.trackNumber ? "Track " + track.trackNumber : ""].filter(Boolean).map(html).join(" · ") +
                '</small></span><span class="downloads-row-action" aria-hidden="true">' + playIcon +
                '</span></button>');
        } else {
            const groups = new Map();
            for (const track of visibleTracks) {
                const [key, name, subtitle] = fieldFor(track);
                if (!groups.has(key)) groups.set(key, { key, name, subtitle, count: 0, cover: "", year: 0 });
                const item = groups.get(key);
                if (mode === "albums") {
                    item.cover ||= track.cover;
                    item.year ||= track.year;
                }
                item.count++;
            }
            rows = [...groups.values()].sort((left, right) => order.compare(left.name, right.name) || order.compare(left.subtitle, right.subtitle))
                .map(item => '<button type="button" class="downloads-row" data-downloads-group="' + html(item.key) +
                    '" data-downloads-name="' + html(item.name) + '">' +
                    (item.cover ? offlineArtwork(item) : '<span class="downloads-art" aria-hidden="true">' +
                        html([...item.name][0]?.toLocaleUpperCase("en") || "♫") + '</span>') +
                    '<span class="downloads-row-copy"><strong>' + html(item.name) + '</strong><small>' +
                    [item.subtitle, item.year, songCount(item.count)].filter(Boolean).map(html).join(" · ") +
                    '</small></span><span class="downloads-row-action">' + nextIcon + '</span></button>');
        }
        get("downloadsSummary").textContent = tracks.length ? songCount(tracks.length) + " on your device" : "Music on your device";
        document.querySelectorAll("[data-downloads-count]").forEach(element => {
            element.textContent = tracks.length ? songCount(tracks.length) + " · Offline" : "Offline music";
        });
        get("downloadsPlay").disabled = !visibleTracks.length;
        get("downloadsShuffle").disabled = visibleTracks.length < 2;
        get("downloadsPlay").querySelector("span").textContent = group || query ? "Play selection" : "Play all";
        get("downloadsMore").classList.toggle("view-hidden", (group || mode === "songs" ? visibleTracks.length : rows.length) <= shown);
        get("downloadsResults").innerHTML = (group
            ? '<div class="downloads-group-heading"><button type="button" class="downloads-back" data-downloads-up aria-label="Back to ' +
                (mode === "artists" ? "artists" : "albums") + '">‹</button><h3>' + html(group.name) + '</h3></div>'
            : "") + rows.slice(0, shown).join("");
        const message = busy ? "Finding music on your device…" : notice || (!tracks.length
            ? (native && !needsPermission ? "No songs found. Add a folder or choose files."
                : native ? "Allow access to music or choose a folder."
                    : "Add a folder or choose files to start listening.")
            : !visibleTracks.length ? "No results for this search."
                : query ? songCount(visibleTracks.length) + (visibleTracks.length === 1 ? " encontrada" : " encontradas") : "");
        const status = get("downloadsStatus");
        if (status.textContent !== message) status.textContent = message;
        status.classList.toggle("downloads-empty", !busy && !rows.length);
        updatePlayback();
    }

    function setBusy(value) {
        busy = value;
        ["downloadsRefresh", "downloadsPermission", "downloadsAddFolder", "downloadsAddFiles"].forEach(id => { get(id).disabled = value; });
        renderSources();
        render();
    }

    async function scan(action = null) {
        if (busy) return;
        notice = "";
        setBusy(true);
        try {
            if (action) await action();
            if (native) {
                const result = await native.scan();
                tracks = result.tracks.map(makeTrack);
                nativeSources = result.sources;
                needsPermission = !result.permission;
                if (result.partial) notice = "Could not read some folders. Check their permissions.";
            } else {
                tracks = await readBrowserTracks();
            }
            tracks.sort((left, right) => order.compare(left.title, right.title) || order.compare(left.artist, right.artist));
            loaded = true;
        } catch (error) {
            if (!["AbortError", "CANCELLED"].includes(error?.name) && error?.code !== "CANCELLED") {
                notice = "Could not access that location. Try again or choose files.";
                console.warn("Offline songs:", error);
            }
        } finally {
            if ((!tracks.length && !get("downloadsView").classList.contains("view-hidden")) || needsPermission) {
                get("downloadsFolders").open = true;
            }
            setBusy(false);
            renderHomeOffline();
            if (refreshAfterScan) {
                refreshAfterScan = false;
                refreshHome();
            }
        }
    }

    function init(adapter) {
        if (initialized) return;
        initialized = true;
        transport = adapter;
        native = window.Capacitor?.isPluginAvailable?.("DownloadsPlay") ? window.Capacitor.Plugins.DownloadsPlay : null;
        restoreFolders = native ? Promise.resolve() : browserFolders("getAll").then(folders => {
            for (const folder of folders) sources.set(folder.id, folder);
        }).catch(() => {});

        const libraryEntry = get("libraryDownloadsEntry");
        libraryEntry.innerHTML = '<button type="button" class="downloads-entry"><span class="downloads-art">' + downloadIcon +
            '</span><span class="downloads-row-copy"><strong>Offline songs</strong><small data-downloads-count>Music on your device</small></span>' +
            '<span class="downloads-row-action">' + nextIcon + '</span></button>';
        libraryEntry.addEventListener("click", event => {
            returnButton = event.target.closest("button");
            transport.open();
        });
        get("homeOfflineOpen").addEventListener("click", event => {
            returnButton = event.currentTarget;
            transport.open();
        });
        get("homeOfflineSongs").addEventListener("click", event => {
            const button = event.target.closest("[data-offline-track]");
            const index = Number(button?.dataset.offlineTrack);
            if (tracks[index]) transport.play(tracks, { index, shuffle: false });
        });
        for (const id of ["downloadsResults", "homeOfflineSongs"]) {
            get(id).addEventListener("error", event => {
                if (event.target.matches?.(".downloads-art img")) event.target.hidden = true;
            }, true);
        }
        get("downloadsHeroIcon").innerHTML = downloadIcon;
        document.querySelector(".downloads-search-icon").innerHTML = icon('<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>', 20);
        get("downloadsBack").addEventListener("click", transport.back);
        get("downloadsRefresh").addEventListener("click", () => scan());
        get("downloadsPermission").addEventListener("click", () => scan(() => native.requestAudioAccess()));
        get("downloadsAddFolder").addEventListener("click", () => {
            if (native) return scan(() => native.chooseFolder());
            if (!window.showDirectoryPicker) return get("downloadsFolderInput").click();
            void scan(async () => {
                const handle = await window.showDirectoryPicker({ mode: "read", startIn: "music" });
                for (const folder of sources.values()) {
                    if (folder.handle && await handle.isSameEntry(folder.handle)) return;
                }
                const entry = { id: "folder-" + crypto.randomUUID(), name: handle.name, handle };
                sources.set(entry.id, entry);
                try { await browserFolders("put", entry); } catch { entry.sessionOnly = true; }
            });
        });
        get("downloadsAddFiles").addEventListener("click", () => {
            if (native) void scan(() => native.chooseFiles());
            else get("downloadsFilesInput").click();
        });
        for (const id of ["downloadsFolderInput", "downloadsFilesInput"]) {
            get(id).addEventListener("change", event => {
                const input = event.target;
                const files = [...input.files];
                input.value = "";
                if (!files.length) return;
                const folder = id === "downloadsFolderInput";
                const name = folder ? files[0].webkitRelativePath.split("/")[0] || "Selected folder" : "Selected files";
                const sourceId = folder ? "snapshot:" + name : "files";
                void scan(() => {
                    const existing = sources.get(sourceId);
                    sources.set(sourceId, { id: sourceId, name, sessionOnly: true, files: folder ? files : [...(existing?.files || []), ...files] });
                });
            });
        }
        get("downloadsSources").addEventListener("click", event => {
            const button = event.target.closest("button");
            if (!button) return;
            if (button.dataset.downloadsRemove) {
                const id = button.dataset.downloadsRemove;
                void scan(async () => {
                    if (native) return native.removeSource({ id });
                    if (sources.get(id)?.handle && !sources.get(id).sessionOnly) await browserFolders("delete", id);
                    sources.delete(id);
                });
            }
            if (button.dataset.downloadsRenew) {
                const source = sources.get(button.dataset.downloadsRenew);
                void scan(() => source.handle.requestPermission({ mode: "read" }));
            }
        });
        const setMode = (nextMode, resetGroup = true) => {
            mode = nextMode;
            if (resetGroup) group = null;
            shown = pageSize;
            document.querySelectorAll("[data-downloads-mode]").forEach(button => {
                const active = button.dataset.downloadsMode === mode;
                button.classList.toggle("active", active);
                button.setAttribute("aria-pressed", String(active));
            });
            render();
        };
        document.querySelectorAll("[data-downloads-mode]").forEach(button => {
            button.addEventListener("click", () => setMode(button.dataset.downloadsMode));
        });
        get("downloadsQuery").addEventListener("input", () => {
            shown = pageSize;
            render();
        });
        get("downloadsResults").addEventListener("click", event => {
            const button = event.target.closest("button");
            if (!button) return;
            if (button.hasAttribute("data-downloads-up")) {
                setMode(mode);
                document.querySelector('[data-downloads-mode="' + mode + '"]').focus();
            } else if (button.hasAttribute("data-downloads-group")) {
                group = { key: button.dataset.downloadsGroup, name: button.dataset.downloadsName };
                setMode(mode, false);
                get("downloadsResults").querySelector("[data-downloads-up]").focus();
            } else if (button.hasAttribute("data-downloads-track")) {
                playDownloads(Number(button.dataset.downloadsTrack));
            }
        });
        get("downloadsPlay").addEventListener("click", () => playDownloads(0));
        get("downloadsShuffle").addEventListener("click", () => playDownloads(0, true));
        get("downloadsMore").addEventListener("click", () => {
            const selector = mode === "songs" || group ? "[data-downloads-track]" : "[data-downloads-group]";
            const firstNew = shown;
            shown += pageSize;
            render();
            get("downloadsResults").querySelectorAll(selector)[firstNew]?.focus();
        });
        document.addEventListener("visibilitychange", () => {
            if (document.hidden || get("downloadsView").classList.contains("view-hidden") &&
                get("homeView").classList.contains("view-hidden")) return;
            refreshHome();
        });
        // Populate Home from saved sources without requesting a permission dialog.
        setTimeout(() => { if (!loaded && !busy) void scan(); }, 0);
    }

    function playDownloads(index, shuffle = false) {
        if (!visibleTracks[index]) return;
        transport.play(visibleTracks, { index, shuffle, title: group?.name });
    }

    function updatePlayback() {
        if (!initialized || get("downloadsView").classList.contains("view-hidden")) return;
        const current = transport.current();
        get("downloadsResults").querySelectorAll("[data-downloads-track]").forEach(button => {
            const active = current.id === visibleTracks[Number(button.dataset.downloadsTrack)]?.id;
            button.classList.toggle("is-current", active);
            button.setAttribute("aria-current", active ? "true" : "false");
            button.querySelector(".downloads-row-action").innerHTML = active && current.playing
                ? '<span class="downloads-playing">♫</span>' : playIcon;
        });
    }

    function enter() {
        get("downloadsTitle").focus({ preventScroll: true });
        if (!loaded || native) void scan();
        else render();
    }

    async function resolveSource(track) {
        if (native) {
            const { path } = await native.source({ id: track.id.slice("download:".length) });
            return { url: path, source: "local" };
        }
        const file = audioFiles.get(track.id);
        if (!file) throw new Error("This file is no longer available.");
        return { url: URL.createObjectURL(file), source: "local" };
    }

    window.SpotiflyDownloads = {
        init, enter, updatePlayback, resolveSource, refreshHome,
        focusEntry: () => returnButton?.focus({ preventScroll: true })
    };
})();
