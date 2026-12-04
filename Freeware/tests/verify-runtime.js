/**
 * tests/verify-runtime.js
 * Simulates the browser environment to boot index.html and app.js,
 * ensuring no unhandled TypeError or ReferenceError occurs during startup.
 */

const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');

const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'capacitor.config.json'), 'utf8'));
assert.equal(config.plugins?.CapacitorHttp?.enabled, true, 'Android needs native HTTP to reach the MakPlay catalog.');

console.log('[Runtime Test] Simulating browser environment for Spotifly...');

// Load index.html
const htmlPath = path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');

// Basic DOM parser / mock for verification
const elementIds = new Map();
const elementsByTag = new Map();
const elementsByClass = new Map();

// Helper element class
class MockElement {
    constructor(tagName, id = '', className = '') {
        this.tagName = tagName.toUpperCase();
        this.id = id;
        this.className = className;
        this.classList = {
            _classes: new Set(className.split(/\s+/).filter(Boolean)),
            add(...c) { c.forEach(x => this._classes.add(x)); },
            remove(...c) { c.forEach(x => this._classes.delete(x)); },
            toggle(c, force) {
                if (force === undefined) {
                    if (this._classes.has(c)) { this._classes.delete(c); return false; }
                    this._classes.add(c); return true;
                }
                if (force) { this._classes.add(c); return true; }
                this._classes.delete(c); return false;
            },
            contains(c) { return this._classes.has(c); }
        };
        this.dataset = {};
        this.style = {
            _props: {},
            setProperty(k, v) { this._props[k] = v; },
            removeProperty(k) { delete this._props[k]; }
        };
        this.children = [];
        this.parentElement = null;
        this.textContent = '';
        this.innerHTML = '';
        this.value = '';
        this.clientWidth = 320;
        this.isConnected = true;
        this.offsetWidth = 320;
        this.getBoundingClientRect = () => ({ width: 320, height: 480, top: 0, left: 0 });
        this.listeners = new Map();
        if (["startupVersionModal", "licenseActivationModal", "updateModal"].includes(id)) this.classList.add("view-hidden");
    }

    appendChild(child) {
        this.children.push(child);
        if (child && typeof child === 'object') child.parentElement = this;
        return child;
    }

    replaceChildren(...children) {
        this.children = [];
        children.forEach(child => this.appendChild(child));
    }

    insertBefore(child, sibling) {
        const index = this.children.indexOf(sibling);
        if (index < 0) return this.appendChild(child);
        this.children.splice(index, 0, child);
        child.parentElement = this;
        return child;
    }

    get parentNode() { return this.parentElement; }
    get nextSibling() { return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] || null; }

    removeChild(child) {
        this.children = this.children.filter(c => c !== child);
        child.parentElement = null;
        return child;
    }

    remove() { this.parentNode?.removeChild(this); }

    closest(selector) {
        return null;
    }

    contains(child) {
        return this.children.includes(child);
    }

    addEventListener(event, fn) {
        if (!this.listeners.has(event)) this.listeners.set(event, []);
        this.listeners.get(event).push(fn);
    }

    removeEventListener(event, fn) {
        if (!this.listeners.has(event)) return;
        this.listeners.set(event, this.listeners.get(event).filter(f => f !== fn));
    }

    dispatchEvent(event) {
        const list = this.listeners.get(event.type) || [];
        list.forEach(fn => fn(event));
        return true;
    }

    click() {
        if (!this.disabled) this.dispatchEvent(new Event("click"));
    }

    setAttribute(k, v) { this[k] = v; }
    getAttribute(k) { return this[k] || null; }
    removeAttribute(k) { delete this[k]; }
    querySelector(selector) {
        return new MockElement('div', '', (selector || '').replace(/^[.#]/, ''));
    }
    querySelectorAll(selector) {
        return [new MockElement('div', '', (selector || '').replace(/^[.#]/, ''))];
    }
    scrollIntoView() {}
    focus() {}
    blur() {}
}

// Extract IDs from index.html
const idRegex = /id=["']([a-zA-Z0-9_-]+)["']/g;
let m;
while ((m = idRegex.exec(html)) !== null) {
    const id = m[1];
    if (!elementIds.has(id)) {
        elementIds.set(id, new MockElement('div', id));
    }
}

const audioElements = [];
class MockAudio extends MockElement {
    constructor() {
        super('audio');
        this.currentTime = 0;
        this.duration = 180;
        this.paused = true;
        this.playCount = 0;
        this.sourceAssignments = 0;
        this.loadCount = 0;
        audioElements.push(this);
    }

    set src(value) {
        this.source = value;
        this.sourceAssignments++;
    }
    get src() { return this.source || ""; }
    removeAttribute(name) {
        if (name === "src") delete this.source;
        else super.removeAttribute(name);
    }
    load() { this.loadCount++; }
    async play() {
        this.paused = this.ended = false;
        this.playCount++;
        this.dispatchEvent(new Event("play"));
        this.dispatchEvent(new Event("playing"));
    }
    pause() {
        if (this.paused) return;
        this.paused = true;
        this.dispatchEvent(new Event("pause"));
    }
    finish() {
        this.currentTime = this.duration;
        this.ended = true;
        this.pause();
        this.dispatchEvent(new Event("ended"));
    }
}
global.Audio = MockAudio;
const audioElement = new MockAudio();
audioElement.id = "audio";
elementIds.set("audio", audioElement);

// Mock global environment
global.window = global;
global.window.addEventListener = (event, fn) => {};
global.window.removeEventListener = (event, fn) => {};
global.window.dispatchEvent = (event) => true;
global.document = {
    createElement(tag) {
        return new MockElement(tag);
    },
    createDocumentFragment() {
        return new MockElement('fragment');
    },
    getElementById(id) {
        return elementIds.get(id) || null;
    },
    querySelector(selector) {
        if (selector.startsWith('#')) return elementIds.get(selector.slice(1)) || null;
        return new MockElement('div');
    },
    querySelectorAll(selector) {
        if (selector === '.nav-item') {
            return ['homeView', 'recommendationsView', 'searchView', 'libraryView', 'settingsView'].map(view => {
                const el = new MockElement('button', '', 'nav-item');
                el.dataset.view = view;
                return el;
            });
        }
        return [new MockElement('div')];
    },
    addEventListener() {},
    removeEventListener() {},
    body: new MockElement('body'),
    head: new MockElement('head'),
    documentElement: new MockElement('html')
};

global.navigator = {
    userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile',
    mediaSession: {
        setActionHandler() {},
        playbackState: 'none'
    }
};

global.localStorage = {
    _data: new Map(),
    get length() { return this._data.size; },
    key(index) { return [...this._data.keys()][index] ?? null; },
    getItem(k) { return this._data.get(k) || null; },
    setItem(k, v) { this._data.set(k, String(v)); },
    removeItem(k) { this._data.delete(k); },
    clear() { this._data.clear(); }
};

global.location = {
    href: 'http://localhost/',
    origin: 'http://localhost',
    pathname: '/'
};

global.history = {
    replaceState() {},
    pushState() {}
};

let updateChecks = 0;
let updateProgress;
let resolveDownload;
let installerCalls = 0;
let nativeCacheBytes = 2 * 1024 * 1024;
let cacheClearFails = false;
let copiedNetworkReport;
const releaseNotes = "<b>Mejoras y correcciones</b>";

global.Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
        SpotiflyNative: {
            addListener: () => ({ remove() {} }),
            setMetadata: async () => {},
            setPlayback: async () => {},
            getDevice: () => Promise.resolve({ uuid: "SPF-5445-5354-AAAA-BBBB" }),
            async getCacheStorage() { return { bytes: nativeCacheBytes }; },
            async clearWebCache() {
                if (cacheClearFails) throw new Error("Cache unavailable");
                nativeCacheBytes = 0;
            },
            async getNetworkStatus() { return { transport: "Wi-Fi", internet: "Internet access verified by Android" }; },
            async copyNetworkDiagnostics({ text }) { copiedNetworkReport = text; }
        },
        SpotiflyUpdates: {
            async check() {
                updateChecks += 1;
                return { status: "available", installed: "1.4.5", version: "1.4.7", notes: releaseNotes };
            },
            async addListener(name, listener) {
                assert.equal(name, "updateProgress");
                updateProgress = listener;
                return { remove() {} };
            },
            download({ version }) {
                assert.equal(version, "1.4.7");
                return new Promise(resolve => { resolveDownload = resolve; });
            },
            async cancel() {
                resolveDownload({ status: "cancelled" });
            },
            async install() {
                installerCalls += 1;
                return { status: installerCalls === 1 ? "permission-required" : "installer-opened" };
            }
        }
    }
};

global.requestAnimationFrame = (cb) => setTimeout(cb, 16);
global.cancelAnimationFrame = (id) => clearTimeout(id);
global.getComputedStyle = () => ({
    columnGap: '36px',
    gap: '36px'
});
global.Image = class extends MockElement {
    constructor() {
        super("img");
        this.complete = true;
        this.naturalWidth = this.naturalHeight = 100;
    }
};

const downloadRequests = [];
const streamDelays = new Map();
let probeResponse;
let probeRequests = 0;
global.fetch = async (url, options) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname === "/release" && searchParams.get("limit") === "1") {
        assert.equal(options.cache, "no-store");
        probeRequests++;
        return await probeResponse;
    }
    if (pathname === "/download") {
        const { id } = JSON.parse(options.body);
        downloadRequests.push(id);
        await streamDelays.get(id);
        return Response.json({ stream_url: "/test-audio/" + id, source: "test", cached: true });
    }
    const tracks = pathname === "/trackRecommendation" ? [{ id: "R".repeat(22), name: "Recommendation" }] : [];
    return Response.json({ tracks });
};

// Configure Spotifly brand hook as defined in index.html
window.MakPlayHomeComposer = {
    greetingForLocalHour: function() { return "Spotifly"; }
};

// Now evaluate app.js
const appJsPath = path.join(__dirname, '..', 'app.js');
const appJsCode = fs.readFileSync(appJsPath, 'utf8');

try {
    eval(appJsCode);
    console.log('  ✓ app.js evaluated cleanly without uncaught runtime errors');
} catch (err) {
    console.error('  ✗ Error executing app.js:', err);
    process.exit(1);
}

// Verify app state
if (!window.state) {
    console.error('  ✗ Error: window.state is undefined');
    process.exit(1);
}

console.log(`  ✓ window.state initialized: active view = "${window.state.view}"`);

// Verify brand greeting
const greetingEl = document.getElementById('homeGreeting');
if (greetingEl && greetingEl.textContent === 'Spotifly') {
    console.log(`  ✓ #homeGreeting displays brand: "${greetingEl.textContent}"`);
} else {
    console.warn(`  ⚠ #homeGreeting textContent: "${greetingEl?.textContent}"`);
}

const get = id => document.getElementById(id);
const event = new Event("click");
assert.equal(get("startupVersionModal").classList.contains("view-hidden"), false);
assert.equal(get("licenseActivationModal").classList.contains("view-hidden"), true);
const nextTick = () => new Promise(resolve => setImmediate(resolve));

async function verifySettingsDiagnostics() {
    const cacheNames = new Set(["makplay-legacy", "spotifly-assets", "another-app-assets"]);
    window.caches = {
        async keys() { return [...cacheNames]; },
        async delete(name) { return cacheNames.delete(name); }
    };
    navigator.storage = { async estimate() { return { usage: 1024, quota: 2048 }; } };
    localStorage.setItem("makplay-player-cache:lyrics:track", "[\"cached\"]");
    localStorage.setItem("makplay_playlists", "[\"saved\"]");
    const clearButton = get("settingsClearAudioCache");
    clearButton.click();
    assert.equal(clearButton.disabled, true);
    await nextTick();
    assert.equal(clearButton.disabled, false);
    assert.deepEqual([...cacheNames], ["another-app-assets"]);
    assert.equal(localStorage.getItem("makplay-player-cache:lyrics:track"), null);
    assert.equal(localStorage.getItem("makplay_playlists"), "[\"saved\"]");
    assert.match(get("settingsAudioCacheStatus").textContent, /Android app cache: 0 B · Player cache: 0 entries/);
    assert.equal(get("settingsStorageUsed").textContent, "1 KB");
    assert.equal(get("settingsStorageBar").style.width, "50.0%");

    cacheClearFails = true;
    clearButton.click();
    await nextTick();
    assert.equal(clearButton.disabled, false);
    assert.match(get("toast").textContent, /Some cached files could not be cleared/);

    let finishProbe;
    probeResponse = new Promise(resolve => { finishProbe = resolve; });
    const testButton = get("settingsRefreshNetworkDiagnostics");
    testButton.click();
    testButton.click();
    assert.equal(probeRequests, 1);
    assert.equal(testButton.disabled, true);
    finishProbe(Response.json({ tracks: [] }));
    await nextTick();
    assert.equal(testButton.disabled, false);
    assert.match(get("settingsNetworkServer").textContent, /Reachable · \d+ ms/);
    assert.equal(get("settingsNetworkTransport").textContent, "Wi-Fi");
    get("settingsCopyNetworkDiagnostics").click();
    await nextTick();
    assert.match(copiedNetworkReport, /server: Reachable · \d+ ms/);
    assert.match(copiedNetworkReport, /transport: Wi-Fi/);

    probeResponse = Response.json({}, { status: 503 });
    testButton.click();
    await nextTick();
    assert.match(get("settingsNetworkServer").textContent, /Server returned HTTP 503/);
    probeResponse = new Response("<html>Sign in</html>");
    testButton.click();
    await nextTick();
    assert.match(get("settingsNetworkServer").textContent, /Unexpected server response/);
    console.log("[Runtime Test] Cache clearing, partial failure and server diagnostics verified.");
}

async function verifyNextSongPlayback() {
    const [first, second, removed, replacement, last] = [..."ABCDE"].map(letter => ({
        id: letter.repeat(22), name: "Test track " + letter, artist: "Artist", duration_ms: 180000
    }));
    window.state.view = "settingsView";
    window.state.homeFirstPlaybackRefreshHandled = true;
    window.state.queue = [first, second, removed, replacement, last];
    get("nextButton").click();
    await nextTick();
    const playing = document.body.children.find(element => element.id === "audio");
    assert.ok(playing);
    assert.deepEqual(downloadRequests, [first.id]);

    playing.currentTime = 130;
    playing.dispatchEvent(new Event("timeupdate"));
    await nextTick();
    const prepared = audioElements.at(-1);
    assert.deepEqual(downloadRequests, [first.id, second.id], "Request the next source during playback.");
    assert.equal(prepared.parentNode, null);
    assert.equal(prepared.playCount, 0);
    assert.ok(prepared.src.endsWith(second.id));
    assert.equal(window.state.current.id, first.id);
    assert.equal(get("fullPlayer").dataset.playbackState, "playing");

    playing.finish();
    await nextTick();
    assert.equal(window.state.current.id, second.id);
    assert.equal(document.body.children.find(element => element.id === "audio"), prepared);
    assert.equal(prepared.playCount, 1);
    assert.equal(prepared.sourceAssignments, 1, "Handoff must preserve the buffered audio element and source.");
    assert.equal(prepared.loadCount, 1, "Handoff must not reload the prepared audio.");
    assert.deepEqual(downloadRequests, [first.id, second.id]);

    let finishRemovedRequest;
    streamDelays.set(removed.id, new Promise(resolve => { finishRemovedRequest = resolve; }));
    prepared.currentTime = 130;
    prepared.dispatchEvent(new Event("timeupdate"));
    const discarded = audioElements.at(-1);
    assert.equal(downloadRequests.at(-1), removed.id);
    window.state.queue = [first, second, replacement, last];
    prepared.dispatchEvent(new Event("timeupdate"));
    finishRemovedRequest();
    await nextTick();
    assert.equal(discarded.src, "", "A late response must not reload the removed track.");
    assert.equal(discarded.playCount, 0);
    assert.equal(downloadRequests.at(-1), replacement.id);
    const updated = audioElements.at(-1);
    prepared.finish();
    await nextTick();
    assert.equal(window.state.current.id, replacement.id);
    assert.equal(updated.playCount, 1);

    get("repeatButton").click();
    get("repeatButton").click();
    updated.currentTime = 130;
    updated.dispatchEvent(new Event("timeupdate"));
    updated.finish();
    await nextTick();
    assert.equal(updated.playCount, 2);
    assert.equal(window.state.current.id, replacement.id);
    assert.equal(downloadRequests.includes(last.id), false);
    console.log("[Runtime Test] Next-track preparation, buffered handoff, queue changes and repeat verified.");
}

async function verifyAndroidRuntime() {
    await nextTick();
    assert.equal(updateChecks, 1);
    assert.equal(get("updateModal").classList.contains("view-hidden"), true, "The update waits for the welcome dialog.");
    get("closeStartupModal").click();
    assert.equal(get("updateModal").classList.contains("view-hidden"), false);
    assert.equal(get("updateTitle").textContent, "Spotifly v1.4.7");
    assert.equal(get("updateNotes").textContent, releaseNotes);
    assert.equal(get("updateNotes").innerHTML, "");
    assert.equal(window.spotiflyDismissDialog(), true);
    assert.equal(get("updateModal").classList.contains("view-hidden"), true);

    get("settingsManageLicense").dispatchEvent(event);
    assert.equal(get("licenseActivationModal").classList.contains("view-hidden"), false);
    assert.equal(get("deviceUuidDisplay").textContent, "SPF-5445-5354-AAAA-BBBB");
    const contact = new URL(get("licenseTelegramLink").href);
    assert.equal(contact.searchParams.get("text"), "I would like to activate my license.\nUUID: SPF-5445-5354-AAAA-BBBB");
    get("closeLicenseModal").click();

    get("settingsCheckUpdates").click();
    await nextTick();
    assert.equal(updateChecks, 2);
    get("updateAction").click();
    await nextTick();
    updateProgress({ bytes: 200, total: 400 });
    assert.equal(get("updateProgress").value, 50);
    get("closeUpdateModal").click();
    await nextTick();
    assert.equal(installerCalls, 0);
    assert.equal(get("updateAction").textContent, "Download and install");

    get("updateAction").click();
    await nextTick();
    resolveDownload({ status: "ready" });
    await nextTick();
    assert.equal(installerCalls, 1, "Downloading a verified APK opens the installer automatically.");
    assert.equal(get("updateAction").textContent, "Install");
    get("updateAction").click();
    await nextTick();
    assert.equal(installerCalls, 2);
    assert.match(get("updateStatus").textContent, /Confirm the update/);
    console.log('\n[Runtime Test] Android startup, activation and update flow verified.');
    await verifySettingsDiagnostics();
    await verifyNextSongPlayback();
    process.exit(0);
}
verifyAndroidRuntime().catch(error => {
    console.error(error);
    process.exit(1);
});
