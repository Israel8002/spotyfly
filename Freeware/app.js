(() => {
    "use strict";

    let storedBase = (localStorage.getItem("makplay_api_base") || "https://api.makplay.com").replace(/\/+$/, "");
    if (storedBase === "https://localhost" || storedBase === "http://localhost" || storedBase === "capacitor://localhost") {
        storedBase = "https://api.makplay.com";
        try { localStorage.setItem("makplay_api_base", storedBase); } catch { }
    }
    const API_BASE = storedBase;
    const androidNative = window.Capacitor?.isNativePlatform?.()
        ? window.Capacitor.Plugins.SpotiflyNative
        : null;
    const HOME_FEED_CACHE_KEY = "home-feed:v1";
    const HOME_FEED_CACHE_VERSION = 2;
    const PLAYER_DATA_CACHE_PREFIX = "makplay-player-cache:";
    const appStorage = window.MakPlayStorage || localStorage;
    const STORAGE = {
        recent: "makplay_recent_tracks",
        queue: "makplay_queue",
        liked: "makplay_liked_tracks",
        likedTracks: "makplay_liked_track_data",
        playlists: "makplay_playlists",
        current: "makplay_current_track",
        playbackSession: "makplay_playback_session"
    };

    const HIDDEN_TRACKS_STORAGE_KEY = "makplay_hidden_tracks";
    const HIDDEN_TRACKS_TTL_MS = 30 * 24 * 60 * 60 * 1000;

    function loadHiddenTrackExpiry() {
        const raw = safeParse(HIDDEN_TRACKS_STORAGE_KEY, []);
        const now = Date.now();
        const expiry = new Map();
        (Array.isArray(raw) ? raw : []).forEach(entry => {
            // Legacy saves only held IDs. Start their 30-day maximum lifetime at migration.
            if (typeof entry === "string" || typeof entry === "number") {
                const id = String(entry);
                if (id) expiry.set(id, now + HIDDEN_TRACKS_TTL_MS);
                return;
            }
            if (!entry || typeof entry !== "object") return;
            const id = String(entry.id ?? entry.trackId ?? "");
            const expiresAt = Number(entry.expiresAt);
            if (id && Number.isFinite(expiresAt) && expiresAt > now) expiry.set(id, expiresAt);
        });
        const limited = new Map([...expiry.entries()].slice(-500));
        appStorage.setItem(HIDDEN_TRACKS_STORAGE_KEY, JSON.stringify(
            [...limited.entries()].map(([id, expiresAt]) => ({ id, expiresAt }))
        ));
        return limited;
    }

    const initialHiddenTrackExpiry = loadHiddenTrackExpiry();

    const state = {
        view: "homeView",
        current: null,
        queue: [],
        playbackSession: null,
        recent: [],
        liked: new Set(),
        likedTracks: [],
        playlists: [],
        playlistModalMode: "create",
        playlistModalTrack: null,
        playlistModalTracks: [],
        recommendations: [],
        homePersonalizedRecommendations: [],
        listenerProfile: null,
        homeComposition: null,
        homePlaybackSectionsKey: "",
        catalogMetadataCoverage: null,
        homePersonalizedSeedKey: "",
        loadedHomePersonalizedSeedKey: "",
        homePersonalizedLoaded: false,
        homePersonalizedStatus: "idle",
        license: null,
        related: [],
        isPlaying: false,
        playbackIntent: false,
        isBuffering: false,
        shuffle: false,
        repeat: "off",
        searchType: "all",
        searchTimer: null,
        requestId: 0,
        homeRefreshing: false,
        homeFirstPlaybackRefreshHandled: false,
        homeRequestId: 0,
        homeAbort: null,
        homeStatus: { releases: "loading", recommendations: "idle" },
        homeCacheHydrated: false,
        homeCacheHydrationPromise: null,
        homeEntitiesLoaded: false,
        loadedHomeRecommendationSeedId: "",
        releases: [],
        releasesLoaded: false,
        releasesOffset: 0,
        releasesHasMore: true,
        releasesLoadingMore: false,
        releasesLoadPromise: null,
        releasesFillPromise: null,
        recommendationSeedId: "",
        homeEntities: { artists: [], albums: [], tracks: [], albumTracks: [], seedAlbum: null, internalTracks: [], similarAlbums: [], playlists: [], catalog: [], primaryArtist: null, latestReleases: [], singles: [], compilations: [], moreFromArtist: [] },
        homeEntitySeedId: "",
        similarAlbumsSeedId: "",
        similarAlbumsLoaded: false,
        playbackRequestId: 0,
        lyricsRequestId: 0,
        lyricsTrackId: "",
        lyricsLines: [],
        queueRefreshSeedId: "",
        activePlaylistId: "",
        hiddenTrackExpiry: initialHiddenTrackExpiry,
        hiddenTracks: new Set(initialHiddenTrackExpiry.keys())
    };
    window.state = state;
    const $ = (id) => document.getElementById(id);
    let audio = $("audio");

    function updateHomeGreeting() {
        const greeting = $("homeGreeting");
        if (!greeting) return;
        // getHours() uses the browser/device's local timezone; no server clock or UTC conversion.
        const localHour = new Date().getHours();
        const helper = window.MakPlayHomeComposer?.greetingForLocalHour;
        greeting.textContent = typeof helper === "function"
            ? helper(localHour)
            : (localHour >= 5 && localHour < 12 ? "GOOD MORNING"
                : localHour >= 12 && localHour < 17 ? "GOOD AFTERNOON"
                    : localHour >= 17 && localHour < 22 ? "GOOD EVENING" : "GOOD NIGHT");
    }

    updateHomeGreeting();
    window.setInterval(() => {
        if (!document.hidden) updateHomeGreeting();
    }, 60_000);
    window.addEventListener("focus", updateHomeGreeting);
    window.addEventListener("pageshow", updateHomeGreeting);
    document.addEventListener("visibilitychange", updateHomeGreeting);

    // Hard input lock: while the opening shield exists, ignore every fresh
    // pointer/touch/click event across the page, including taps whose hit target
    // lands on an invisible full-player control during the fade-in. This guard is
    // registered before other app handlers, so Home cannot start another track.
    // The mini-player click that starts opening has already passed document capture
    // before the transition creates the shield; normal input resumes when it is removed.
    function blockInputDuringPlayerOpening(event) {
        if (!document.getElementById("makplayFullPlayerOpeningShield")) return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
    }
    document.addEventListener("pointerdown", blockInputDuringPlayerOpening, true);
    document.addEventListener("pointerup", blockInputDuringPlayerOpening, true);
    document.addEventListener("pointercancel", blockInputDuringPlayerOpening, true);
    document.addEventListener("mousedown", blockInputDuringPlayerOpening, true);
    document.addEventListener("touchstart", blockInputDuringPlayerOpening, { capture: true, passive: false });
    document.addEventListener("touchend", blockInputDuringPlayerOpening, { capture: true, passive: false });
    document.addEventListener("touchcancel", blockInputDuringPlayerOpening, { capture: true, passive: false });
    document.addEventListener("click", blockInputDuringPlayerOpening, true);

    let playbackSessionSequence = 0;
    let activePlaybackAbort = null;
    let activeAudioSourceTrackId = "";
    let activeAudioSourceUrl = "";
    let activeLocalAudioUrl = "";
    let activeStreamSource = "";
    let activeStreamQuality = null;
    let activeStreamComplete = false;
    let requestedSeek = null;
    let seekFetchController = null;
    let seekReloadAudio = null;
    let draggingSeekSlider = false;
    let completedDownloadTrackId = "";
    let completedDownloadDurationSeconds = 0;
    let activePlaybackStarted = false;
    let failedPlaybackTrackId = "";
    let pendingPlaybackTrackId = "";
    let pendingPlaybackIntent = null;
    let preparedPlayback = null;
    const boundAudioElements = new WeakSet();
    const audioTargetVolumes = new WeakMap();
    const pendingStreamUrlRequests = new Map();

    function waitForSharedRequest(promise, signal) {
        if (!signal) return promise;
        if (signal.aborted) return Promise.reject(signal.reason || new DOMException("Request cancelled", "AbortError"));

        return new Promise((resolve, reject) => {
            const cleanup = () => signal.removeEventListener("abort", onAbort);
            const onAbort = () => {
                cleanup();
                reject(signal.reason || new DOMException("Request cancelled", "AbortError"));
            };
            signal.addEventListener("abort", onAbort, { once: true });
            promise.then(
                value => { cleanup(); resolve(value); },
                error => { cleanup(); reject(error); }
            );
        });
    }

    function initializeAudioSourceOnce(trackId, streamUrl) {
        if (!audio || !trackId || !streamUrl) throw new Error("A valid audio source is required.");
        const normalizedUrl = new URL(streamUrl, window.location.href).href;
        const currentUrl = audio.src ? new URL(audio.src, window.location.href).href : "";
        const alreadyAssigned = currentUrl === normalizedUrl;

        // Used only for initial restore when there is no audible source to protect.
        if (!alreadyAssigned) audio.src = normalizedUrl;
        activeAudioSourceTrackId = String(trackId);
        activeAudioSourceUrl = normalizedUrl;
        failedPlaybackTrackId = "";
        return !alreadyAssigned;
    }

    // Each title and artist owns its own measured marquee. Short strings remain still;
    // only text that exceeds its own viewport gets an independently paced loop.
    const pendingMarqueeMeasures = new Set();
    const observedMarqueeElements = new WeakSet();
    const playerMarqueeObservers = [];
    let marqueeMeasureFrame = 0;

    function measurePlayerMarquee(element) {
        if (!element || !element.isConnected || element.clientWidth <= 0) return;
        const track = element.querySelector(":scope > .player-marquee-track");
        const firstCopy = track?.firstElementChild;
        if (!track || !firstCopy) return;
        const contentWidth = firstCopy.getBoundingClientRect().width;
        const viewportWidth = element.clientWidth;
        const overflow = contentWidth > viewportWidth + 2;

        if (!overflow) {
            element.classList.remove("is-overflowing");
            if (track.children.length > 1) track.lastElementChild.remove();
            track.style.removeProperty("--marquee-distance");
            track.style.removeProperty("--marquee-duration");
            return;
        }

        if (track.children.length < 2) {
            const duplicate = firstCopy.cloneNode(true);
            duplicate.setAttribute("aria-hidden", "true");
            duplicate.classList.add("player-marquee-copy-duplicate");
            track.appendChild(duplicate);
        }
        const trackStyle = getComputedStyle(track);
        const gap = Number.parseFloat(trackStyle.columnGap || trackStyle.gap) || 36;
        const distance = contentWidth + gap;
        // Long titles move at a calm reading speed and pause briefly at both ends.
        const duration = Math.max(7, Math.min(18, 2.4 + distance / 36));
        track.style.setProperty("--marquee-distance", distance.toFixed(2) + "px");
        track.style.setProperty("--marquee-duration", duration.toFixed(2) + "s");
        element.classList.add("is-overflowing");
    }

    function schedulePlayerMarqueeMeasure(element) {
        if (!element) return;
        pendingMarqueeMeasures.add(element);
        if (marqueeMeasureFrame) return;
        marqueeMeasureFrame = requestAnimationFrame(() => {
            marqueeMeasureFrame = 0;
            const elements = [...pendingMarqueeMeasures];
            pendingMarqueeMeasures.clear();
            elements.forEach(measurePlayerMarquee);
        });
    }

    function setPlayerMarqueeText(element, value) {
        if (!element) return;
        const text = String(value ?? "");
        if (element.dataset.marqueeText === text) {
            schedulePlayerMarqueeMeasure(element);
            return;
        }
        element.dataset.marqueeText = text;
        element.setAttribute("aria-label", text);
        element.classList.add("player-marquee-viewport");
        element.classList.remove("is-overflowing");
        const track = document.createElement("span");
        track.className = "player-marquee-track";
        const copy = document.createElement("span");
        copy.className = "player-marquee-copy";
        copy.textContent = text;
        track.appendChild(copy);
        element.replaceChildren(track);

        if (!observedMarqueeElements.has(element)) {
            observedMarqueeElements.add(element);
            if (typeof ResizeObserver === "function") {
                const observer = new ResizeObserver(() => schedulePlayerMarqueeMeasure(element));
                observer.observe(element);
                playerMarqueeObservers.push(observer);
            }
        }
        schedulePlayerMarqueeMeasure(element);
    }

    window.addEventListener("resize", () => {
        document.querySelectorAll(".player-marquee-viewport").forEach(schedulePlayerMarqueeMeasure);
    }, { passive: true });
    if (document.fonts?.ready && typeof document.fonts.ready.then === "function") {
        document.fonts.ready.then(() => {
            document.querySelectorAll(".player-marquee-viewport").forEach(schedulePlayerMarqueeMeasure);
        }).catch(() => { });
    }

    function safeParse(key, fallback) {
        try { return JSON.parse(appStorage.getItem(key) || JSON.stringify(fallback)); }
        catch { return fallback; }
    }

    function beginPlaybackSession(options = {}) {
        const tracks = uniqueTracks(options.tracks || []);
        const mode = options.mode === "collection" ? "collection" : options.mode === "mood" ? "mood" : "track";
        const session = {
            id: ++playbackSessionSequence, mode,
            sourceType: String(options.sourceType || (mode === "track" ? "track" : "collection")),
            sourceId: String(options.sourceId || ""), sourceTitle: String(options.sourceTitle || ""),
            sourceTrackIds: new Set(tracks.map(track => String(idOf(track))).filter(Boolean)),
            moodRecommendationsAdded: false, moodRecommendationIds: new Set(), moodRefreshSeedId: "", moodRefreshPromise: null
        };
        state.playbackSession = session;
        state.queueRefreshSeedId = mode === "track" ? String(idOf(state.current) || "") : "";
        return session;
    }

    function save() {
        appStorage.setItem(STORAGE.recent, JSON.stringify(state.recent.slice(0, 50)));
        appStorage.setItem(STORAGE.queue, JSON.stringify(state.queue.filter(track => !isLocalDownload(track)).slice(0, 50)));
        appStorage.setItem(STORAGE.liked, JSON.stringify([...state.liked]));
        appStorage.setItem(STORAGE.likedTracks, JSON.stringify(state.likedTracks.slice(0, 500).map(compactTrack)));
        appStorage.setItem(STORAGE.playlists, JSON.stringify(state.playlists.slice(0, 100).map(playlist => ({
            ...playlist,
            remoteOffset: playlist.sourceType === "remote" ? Math.min(Number(playlist.remoteOffset) || uniqueTracks(playlist.tracks).length, 500) : playlist.remoteOffset,
            tracks: uniqueTracks(playlist.tracks).slice(0, 500).map(compactTrack)
        }))));
        if (state.current && !isLocalDownload(state.current)) appStorage.setItem(STORAGE.current, JSON.stringify(state.current));
        else appStorage.removeItem(STORAGE.current);
        if (state.playbackSession && state.playbackSession.sourceType !== "downloads") {
            const session = state.playbackSession;
            appStorage.setItem(STORAGE.playbackSession, JSON.stringify({
                id: session.id, mode: session.mode, sourceType: session.sourceType,
                sourceId: session.sourceId, sourceTitle: session.sourceTitle,
                sourceTrackIds: [...(session.sourceTrackIds || [])].slice(0, 1000),
                moodRecommendationsAdded: Boolean(session.moodRecommendationsAdded),
                moodRecommendationIds: [...(session.moodRecommendationIds || [])].slice(0, 100),
                moodRefreshSeedId: session.moodRefreshSeedId || ""
            }));
        } else appStorage.removeItem(STORAGE.playbackSession);
    }

    const SPOTIFY_ID_RE = /^[A-Za-z0-9]{22}$/;
    const placeholderCover = "/assets/icon.svg";
    const isCatalogArtwork = url => typeof url === "string" && Boolean(url.trim()) &&
        !url.trim().split(/[?#]/)[0].endsWith(placeholderCover) &&
        !url.includes("android-chrome") && !url.startsWith("data:image/svg+xml");

    const storedRecentTracks = safeParse(STORAGE.recent, []);
    const storedQueueTracks = safeParse(STORAGE.queue, []);
    const storedLikedIds = safeParse(STORAGE.liked, []);
    state.recent = Array.isArray(storedRecentTracks) ? storedRecentTracks : [];
    state.queue = Array.isArray(storedQueueTracks) ? storedQueueTracks : [];
    state.liked = new Set((Array.isArray(storedLikedIds) ? storedLikedIds : [])
        .map(value => canonicalSpotifyTrackId(String(value || ""))).filter(Boolean));
    state.current = safeParse(STORAGE.current, null);
    state.current = spotifyTrackIdOf(state.current) ? normalizeTrack(state.current) : null;
    state.recent = uniqueTracks(state.recent).slice(0, 50);
    state.queue = uniqueTracks(state.queue).slice(0, 50);
    const storedPlaybackSession = safeParse(STORAGE.playbackSession, null);
    if (storedPlaybackSession && ["track", "collection", "mood"].includes(storedPlaybackSession.mode)) {
        state.playbackSession = {
            ...storedPlaybackSession, id: Number(storedPlaybackSession.id) || 0,
            sourceTrackIds: new Set(Array.isArray(storedPlaybackSession.sourceTrackIds) ? storedPlaybackSession.sourceTrackIds.map(String) : []),
            moodRecommendationIds: new Set(Array.isArray(storedPlaybackSession.moodRecommendationIds) ? storedPlaybackSession.moodRecommendationIds.map(String) : []),
            moodRefreshPromise: null
        };
        playbackSessionSequence = state.playbackSession.id;
    } else if (state.current) {
        state.playbackSession = {
            id: ++playbackSessionSequence, mode: "track", sourceType: "track",
            sourceId: String(idOf(state.current) || ""), sourceTitle: titleOf(state.current),
            sourceTrackIds: new Set([String(idOf(state.current) || "")]), moodRecommendationsAdded: false,
            moodRecommendationIds: new Set(), moodRefreshSeedId: "", moodRefreshPromise: null
        };
    }
    state.queue = uniqueTracks(state.queue).filter(track => !isHiddenTrack(track) || idOf(track) === idOf(state.current));
    state.queueRefreshSeedId = idOf(state.current);
    state.playlists = safeParse(STORAGE.playlists, []).filter(item => item && typeof item.name === "string" && item.id).map(item => {
        const tracks = uniqueTracks(Array.isArray(item.tracks) ? item.tracks : []);
        return {
            id: String(item.id), name: item.name.slice(0, 48), description: typeof item.description === "string" ? item.description.slice(0, 180) : "",
            createdAt: Number(item.createdAt) || Date.now(), tracks,
            sourceType: item.sourceType === "remote" ? "remote" : "local",
            remoteId: typeof item.remoteId === "string" ? item.remoteId : "",
            remoteOffset: Math.max(tracks.length, Number(item.remoteOffset) || 0),
            totalTracks: Math.max(tracks.length, Number(item.totalTracks) || tracks.length),
            ownerName: typeof item.ownerName === "string" ? item.ownerName : "",
            cover: typeof item.cover === "string" ? item.cover : ""
        };
    }).slice(0, 100);

    // Migrate any older likes we can recover from recent/queued/current tracks.
    state.likedTracks = uniqueTracks([
        ...safeParse(STORAGE.likedTracks, []),
        ...state.recent.filter(track => state.liked.has(idOf(track))),
        ...state.queue.filter(track => state.liked.has(idOf(track))),
        ...(state.current && state.liked.has(idOf(state.current)) ? [state.current] : [])
    ]);
    if (typeof appStorage.releaseStartupCache === "function") appStorage.releaseStartupCache();

    function esc(value) {
        return String(value ?? "").replace(/[&<>"']/g, (c) => ({
            "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
        }[c]));
    }

    function isAudioPreviewSource(value, track) {
        const url = (typeof value === "string" ? value : value?.url || value?.src || "").trim();
        if (!url) return false;
        const audioSources = [
            track?.preview_url, track?.previewUrl, track?.audio_url, track?.audioUrl,
            track?.stream_url, track?.streamUrl, track?.audio_src, track?.audioSrc
        ].filter(source => typeof source === "string" && source.trim()).map(source => source.trim());
        return audioSources.includes(url) || /^data:audio\//i.test(url) ||
            /\.(?:mp3|m4a|aac|ogg|oga|opus|wav|flac)(?:[?#]|$)/i.test(url);
    }

    function artworkUrlOf(value) {
        return (typeof value === "string" ? value : value?.url || value?.src || "").trim();
    }

    function artworkPairOf(track) {
        // Spotify supplies a descending set of artwork sizes (usually 640, 300,
        // and 64 px). Keep the largest source for full artwork and the next-largest
        // available source for previews. Ignore stale legacy fields when Spotify
        // variants exist, because preview_cover may belong to an older track.
        const imageLists = [track?.album?.images, track?.images];
        const seenVariantUrls = new Set();
        const variants = imageLists.flatMap(list => Array.isArray(list) ? list : [])
            .filter(image => {
                const url = typeof image?.url === "string" ? image.url.trim() : "";
                if (!url || isAudioPreviewSource(url, track) || seenVariantUrls.has(url)) return false;
                seenVariantUrls.add(url);
                return true;
            })
            .sort((a, b) =>
                ((Number(b.width) || 0) * (Number(b.height) || 0)) -
                ((Number(a.width) || 0) * (Number(a.height) || 0)));

        if (variants.length) {
            const cover = variants[0].url.trim();
            // Reuse the high-quality image when the API provides no second size.
            // If the 300 px variant is absent but a 64 px variant exists, it becomes
            // the next-best available preview by virtue of the sorted list.
            return { cover, preview_cover: variants[1]?.url?.trim() || cover };
        }

        // Compatibility for records that have no image-variant arrays. Do not
        // blindly trust `cover` to be highest quality: older playlist/search
        // mappings sometimes copied a preview URL into it. Rank known Spotify sizes
        // from the URL itself, keeping original order when dimensions are unknown.
        const fallbacks = [
            track?.cover, track?.preview_cover, track?.image, track?.artwork
        ].map(artworkUrlOf).filter((url, index, all) =>
            url && !isAudioPreviewSource(url, track) && all.indexOf(url) === index);
        const rankedFallbacks = fallbacks
            .map((url, index) => ({ url, index, area: artworkSourceDetails(url)?.area || 0 }))
            .sort((a, b) => (b.area - a.area) || (a.index - b.index));
        const cover = rankedFallbacks[0]?.url || placeholderCover;
        const preview = rankedFallbacks.find(item => item.url !== cover)?.url || cover;
        return { cover, preview_cover: preview };
    }

    function coverOf(track) {
        return artworkPairOf(track).cover;
    }

    function previewCoverOf(track) {
        // The image preview field is preview_cover. Spotify's preview_url is an
        // audio clip URL, so never assign it to an <img> element.
        const artwork = artworkPairOf(track);
        const candidate = artworkUrlOf(track?.preview_cover) || artwork.preview_cover || artwork.cover;
        return candidate && !isAudioPreviewSource(candidate, track) ? candidate : coverOf(track);
    }

    function artworkSourceDetails(value) {
        const url = (typeof value === "string" ? value : value?.url || value?.src || value?.image_url || value?.uri || "").trim();
        if (!url) return null;
        let width = Number(value && typeof value === "object" ? value.width : 0) || 0;
        let height = Number(value && typeof value === "object" ? value.height : 0) || 0;
        const pair = url.match(/(?:^|[^\d])(\d{2,4})\s*[x×]\s*(\d{2,4})(?=[^\d]|$)/i);
        if (pair) {
            width = width || Number(pair[1]) || 0;
            height = height || Number(pair[2]) || 0;
        }
        const queryWidth = url.match(/[?&](?:w|width)=(\d{2,4})/i);
        const queryHeight = url.match(/[?&](?:h|height)=(\d{2,4})/i);
        width = width || Number(queryWidth?.[1]) || 0;
        height = height || Number(queryHeight?.[1]) || 0;
        // Spotify's album-image URL encodes the rendition in its ID even when a
        // compact track record has no width/height metadata: b273=640, 1e02=300,
        // and 4851=64. Use this to prevent stale preview metadata outranking 640px art.
        const spotifyAlbumImage = url.match(/\/ab67616d0000(b273|1e02|4851)([0-9a-f]{24})(?:[?#].*)?$/i);
        const spotifyAlbumSize = spotifyAlbumImage
            ? ({ b273: 640, "1e02": 300, "4851": 64 }[spotifyAlbumImage[1].toLowerCase()] || 0)
            : 0;
        width = width || spotifyAlbumSize;
        height = height || spotifyAlbumSize;
        // Music artwork is square; some providers expose only one dimension.
        if (width > 0 && !height) height = width;
        if (height > 0 && !width) width = height;
        return {
            url, width, height, area: width * height,
            variantCount: Number(value && typeof value === "object" ? value.variantCount : 0) || 0,
            variantResolutionKnown: Boolean(value && typeof value === "object" && value.variantResolutionKnown)
        };
    }

    function fullArtworkSourceOf(track) {
        const variants = [];
        const singles = [];
        const seen = new Set();
        const add = (value, isVariant) => {
            const candidate = artworkSourceDetails(value);
            if (!candidate || seen.has(candidate.url)) return;
            seen.add(candidate.url);
            (isVariant ? variants : singles).push(candidate);
        };
        const imageLists = [
            track?.album?.images,
            track?.images,
            track?.album?.coverArt?.sources,
            track?.album?.cover_art?.sources,
            track?.coverArt?.sources,
            track?.cover_art?.sources,
            track?.visualIdentity?.squareCoverImage?.sources,
            track?.visual_identity?.square_cover_image?.sources,
            track?.album?.visualIdentity?.squareCoverImage?.sources
        ];
        imageLists.forEach(list => {
            if (Array.isArray(list)) list.forEach(image => {
                if (!isAudioPreviewSource(image, track)) add(image, true);
            });
        });
        [
            track?.cover,
            track?.image,
            track?.artwork,
            track?.picture,
            track?.thumbnail,
            track?.preview_cover
        ].forEach(value => {
            if (!isAudioPreviewSource(value, track)) add(value, false);
        });

        const measuredVariants = variants.filter(candidate => candidate.width > 0 && candidate.height > 0);
        const measuredSingles = singles.filter(candidate => candidate.width > 0 && candidate.height > 0);
        const bestVariant = measuredVariants.length
            ? measuredVariants.reduce((best, candidate) =>
                candidate.width * candidate.height > best.width * best.height ? candidate : best)
            : variants[0];
        const bestSingle = measuredSingles.length
            ? measuredSingles.reduce((best, candidate) =>
                candidate.width * candidate.height > best.width * best.height ? candidate : best)
            : singles[0];
        let best = bestVariant || bestSingle;
        if (bestVariant && bestSingle) {
            const variantArea = bestVariant.width * bestVariant.height;
            const singleArea = bestSingle.width * bestSingle.height;
            if (singleArea > variantArea && (variantArea > 0 || singleArea >= 640 * 640)) best = bestSingle;
        }
        if (best) {
            return {
                ...best,
                variantCount: variants.length,
                variantResolutionKnown: variants.length > 0 &&
                    variants.every(candidate => candidate.width > 0 && candidate.height > 0),
            };
        }
        return artworkSourceDetails(coverOf(track)) || {
            url: placeholderCover, width: 0, height: 0, area: 0, variantCount: 0,
            variantResolutionKnown: false
        };
    }

    function titleOf(track) {
        return track?.title || track?.name || "Unknown song";
    }

    function artistOf(track) {
        if (track?.artist) return track.artist;
        const credits = Array.isArray(track?.artists) ? track.artists : [];
        return credits.map(artist => typeof artist === "string" ? artist : artist?.name || artist?.title)
            .filter(Boolean).join(", ") || track?.artist_name || "Unknown artist";
    }

    function canonicalSpotifyId(value, kind = "track") {
        if (value && typeof value === "object") {
            return spotifyEntityIdOf(value, kind);
        }
        if (typeof value !== "string") return "";
        const raw = value.trim();
        const uriMatch = raw.match(new RegExp("^spotify:" + kind + ":([A-Za-z0-9]{22})$"));
        if (uriMatch) return uriMatch[1];
        try {
            if (/^https?:\/\//i.test(raw)) {
                const url = new URL(raw);
                if (url.hostname === "spotify.com" || url.hostname.endsWith(".spotify.com")) {
                    const parts = url.pathname.split("/").filter(Boolean);
                    const kindIndex = parts.findIndex(part => part === kind || part === kind + "s");
                    if (kindIndex >= 0 && SPOTIFY_ID_RE.test(parts[kindIndex + 1] || "")) return parts[kindIndex + 1];
                }
                return "";
            }
        } catch { }
        return SPOTIFY_ID_RE.test(raw) ? raw : "";
    }

    function spotifyReferenceKind(value) {
        if (typeof value !== "string") return "";
        const uri = value.trim();
        const uriMatch = uri.match(/^spotify:(track|album|artist|playlist):/);
        if (uriMatch) return uriMatch[1];
        try {
            if (!/^https?:\/\//i.test(uri)) return "";
            const url = new URL(uri);
            if (url.hostname !== "spotify.com" && !url.hostname.endsWith(".spotify.com")) return "";
            const kinds = {
                track: "track", tracks: "track",
                album: "album", albums: "album",
                artist: "artist", artists: "artist",
                playlist: "playlist", playlists: "playlist"
            };
            return url.pathname.split("/").filter(Boolean).map(part => kinds[part]).find(Boolean) || "";
        } catch {
            return "";
        }
    }

    function spotifyEntityIdOf(value, kind = "track") {
        if (!value || typeof value !== "object") return canonicalSpotifyId(value, kind);
        const typedCandidates = [value.uri, value.spotify_uri, value.external_urls?.spotify, value.href];
        for (const candidate of typedCandidates) {
            if (typeof candidate !== "string" || !candidate.trim()) continue;
            const referenceKind = spotifyReferenceKind(candidate);
            if (referenceKind) {
                return referenceKind === kind ? canonicalSpotifyId(candidate, kind) : "";
            }
            // If an object explicitly carries a non-Spotify URI/URL, do not fall
            // through to a generic id that might belong to another provider.
            if (/^(spotify:|https?:\/\/)/i.test(candidate)) return "";
        }
        return canonicalSpotifyId(value.spotify_id, kind) || canonicalSpotifyId(value.id, kind);
    }

    function canonicalSpotifyTrackId(value) {
        return canonicalSpotifyId(value, "track");
    }

    function spotifyTrackIdOf(track) {
        if (!track) return "";
        const declaredKind = [
            track.uri,
            track.spotify_uri,
            track.external_urls?.spotify,
            track.href
        ].map(spotifyReferenceKind).find(Boolean);
        if (declaredKind && declaredKind !== "track") return "";
        // Never promote a JioSaavn/provider audio_id to a catalog ID. Identity must
        // come from Spotify metadata (URI/URL/spotify_id, or a Spotify catalog id).
        return spotifyEntityIdOf(track, "track");
    }

    function idOf(track) {
        return isLocalDownload(track) ? track.id : spotifyTrackIdOf(track);
    }

    function isLocalDownload(track) {
        return track?.localDownload === true && typeof track.id === "string" && track.id.startsWith("download:");
    }

    function persistHiddenTrackPreferences() {
        const now = Date.now();
        for (const [id, expiresAt] of state.hiddenTrackExpiry) {
            if (!Number.isFinite(expiresAt) || expiresAt <= now) state.hiddenTrackExpiry.delete(id);
        }
        state.hiddenTracks = new Set(state.hiddenTrackExpiry.keys());
        appStorage.setItem(HIDDEN_TRACKS_STORAGE_KEY, JSON.stringify(
            [...state.hiddenTrackExpiry.entries()].slice(-500).map(([id, expiresAt]) => ({ id, expiresAt }))
        ));
    }

    function isHiddenTrackId(trackId) {
        const id = String(trackId ?? "");
        if (!id) return false;
        const expiresAt = state.hiddenTrackExpiry.get(id);
        if (!expiresAt) return false;
        if (expiresAt <= Date.now()) {
            state.hiddenTrackExpiry.delete(id);
            state.hiddenTracks.delete(id);
            persistHiddenTrackPreferences();
            return false;
        }
        return true;
    }

    function hiddenTrackDaysRemaining(track) {
        const expiry = state.hiddenTrackExpiry.get(String(idOf(track)));
        return expiry ? Math.max(1, Math.ceil((expiry - Date.now()) / (24 * 60 * 60 * 1000))) : 0;
    }

    function isHiddenTrack(track) {
        return isHiddenTrackId(idOf(track));
    }

    function trackMetadataOf(track) {
        const year = [track?.album?.release_date, track?.release_date, track?.releaseDate, track?.year]
            .map(value => String(value ?? "").match(/^([1-9]\d{3})(?:$|[-/])/))
            .find(Boolean);
        return {
            title: titleOf(track),
            artist: artistOf(track) || "Unknown artist",
            album: track?.album?.name || track?.album?.title || track?.album_name || "",
            albumArtist: (Array.isArray(track?.album?.artists) ? artistOf({ artists: track.album.artists }) : "") || track?.albumArtist || "",
            trackNumber: Number.parseInt(track?.track_number || track?.trackNumber, 10) || 0,
            discNumber: Number.parseInt(track?.disc_number || track?.discNumber, 10) || 0,
            totalTracks: Number.parseInt(track?.album?.total_tracks || track?.totalTracks, 10) || 0,
            year: Number(year?.[1]) || 0
        };
    }

    function normalizeTrack(track) {
        if (!track) return null;
        if (isLocalDownload(track)) return track;
        const spotifyId = spotifyTrackIdOf(track);
        if (!spotifyId) return null;
        const artwork = artworkPairOf(track);
        return {
            ...track,
            id: spotifyId,
            spotify_id: spotifyId,
            audio_id: spotifyId,
            uri: "spotify:track:" + spotifyId,
            title: titleOf(track),
            artist: artistOf(track),
            // Always derive both fields from the same source list so a previous
            // preview_cover cannot overwrite the correct per-track lower resolution.
            cover: artwork.cover,
            preview_cover: artwork.preview_cover,
            catalog_metadata: window.MakPlayCatalogIntelligence?.normalizeTrack
                ? window.MakPlayCatalogIntelligence.normalizeTrack(track)
                : null
        };
    }

    function compactTrack(track) {
        const normalized = normalizeTrack(track);
        const spotifyId = spotifyTrackIdOf(normalized);
        if (!normalized || !spotifyId) return null;
        const artwork = artworkPairOf(normalized);
        const metadata = trackMetadataOf(normalized);
        return {
            id: spotifyId,
            spotify_id: spotifyId,
            uri: "spotify:track:" + spotifyId,
            audio_id: spotifyId,
            title: titleOf(normalized),
            artist: artistOf(normalized),
            cover: artwork.cover,
            preview_cover: artwork.preview_cover,
            album_name: metadata.album,
            album_id: normalized.album?.id || normalized.album_id || "",
            albumArtist: metadata.albumArtist,
            trackNumber: metadata.trackNumber,
            discNumber: metadata.discNumber,
            totalTracks: metadata.totalTracks,
            year: metadata.year,
            duration_ms: normalized.duration_ms
        };
    }

    const catalogMetadataRequests = new Map();

    function catalogMetadataRequest(key, load) {
        if (catalogMetadataRequests.has(key)) return catalogMetadataRequests.get(key);
        const request = load().catch(() => {
            if (catalogMetadataRequests.get(key) === request) catalogMetadataRequests.delete(key);
            return null;
        });
        catalogMetadataRequests.set(key, request);
        if (catalogMetadataRequests.size > 150) catalogMetadataRequests.delete(catalogMetadataRequests.keys().next().value);
        return request;
    }

    function fetchTrackDetails(trackId) {
        return catalogMetadataRequest("track:" + trackId, async () => {
            const data = await api("/getTrack?track_id=" + encodeURIComponent(trackId), { timeout: 9000 });
            const track = data?.track || data?.data?.track || data?.data || data;
            if (!track || typeof track !== "object" || !(track.name || track.title || track.album || track.images) ||
                (spotifyTrackIdOf(track) && spotifyTrackIdOf(track) !== trackId)) {
                throw new Error("Track details are unavailable.");
            }
            return track;
        });
    }

    async function enrichTrackMetadata(track) {
        const id = spotifyTrackIdOf(track);
        if (!id) return track;
        const needsAlbum = candidate => {
            const metadata = trackMetadataOf(candidate);
            return !metadata.album || !metadata.year || coverOf(candidate) === placeholderCover;
        };
        const metadata = trackMetadataOf(track);
        if (metadata.title !== "Unknown song" && metadata.artist !== "Unknown artist" &&
            metadata.trackNumber && !needsAlbum(track)) return track;

        const details = await fetchTrackDetails(id);
        const originalAlbum = track.album;
        let album = {
            ...originalAlbum, ...details?.album,
            name: details?.album?.name || originalAlbum?.name,
            release_date: details?.album?.release_date || originalAlbum?.release_date,
            images: details?.album?.images?.length ? details.album.images : originalAlbum?.images
        };
        let result = details ? normalizeTrack({
            ...track, ...details, id,
            title: details.title || details.name || metadata.title,
            artist: details.artist || (details.artists?.length ? artistOf(details) : metadata.artist),
            album
        }) || track : track;
        const albumId = canonicalSpotifyId(album.id || result.album_id || result.albumId, "album");
        if (albumId && needsAlbum(result)) {
            const data = await catalogMetadataRequest("album:" + albumId, () => fetchAlbumDetails(albumId, { limit: 1 }));
            const albumDetails = data?.album || data?.data?.album || data?.data || data;
            if (albumDetails) {
                album = { ...album, ...albumDetails };
                const { id, name, title, images, artists, release_date, total_tracks } = album;
                result = normalizeTrack({ ...result, album: { id, name, title, images, artists, release_date, total_tracks } });
            }
        }
        return result;
    }

    function updateCurrentTrackMetadata(track, requestId) {
        void enrichTrackMetadata(track).then(enriched => {
            const id = idOf(track);
            if (enriched === track || state.playbackRequestId !== requestId || idOf(state.current) !== id) return;
            state.current = enriched;
            state.queue = state.queue.map(item => idOf(item) === id ? enriched : item);
            state.recent = state.recent.map(item => idOf(item) === id ? enriched : item);
            save();
            updateMediaSession();
            renderMini();
            renderFull({ includeQueue: false });
        }).catch(error => console.debug("Could not update track metadata:", error));
    }

    function uniqueTracks(items) {
        const seen = new Set();
        return (items || []).map(normalizeTrack).filter(track => {
            const id = idOf(track);
            if (!id || seen.has(id)) return false;
            seen.add(id);
            return true;
        });
    }

    function formatTime(seconds) {
        const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
        const m = Math.floor(value / 60);
        const s = String(value % 60).padStart(2, "0");
        return m + ":" + s;
    }

    function formatDuration(ms) {
        return formatTime((Number(ms) || 0) / 1000);
    }

    function shuffleArray(items) {
        const a = [...items];
        for (let i = a.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [a[i], a[j]] = [a[j], a[i]];
        }
        return a;
    }

    async function api(path, options = {}) {
        const { signal: externalSignal, timeout = 12000, ...requestOptions } = options;
        const headers = { ...(requestOptions.headers || {}) };
        if (requestOptions.body && !Object.keys(headers).some(key => key.toLowerCase() === "content-type")) {
            headers["Content-Type"] = "application/json";
        }
        const method = String(requestOptions.method || "GET").toUpperCase();
        const maxAttempts = 3;
        let lastError;
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            if (externalSignal?.aborted) throw externalSignal.reason || new Error("Request cancelled");
            const controller = new AbortController();
            const abortFromCaller = () => controller.abort(externalSignal.reason);
            if (externalSignal) externalSignal.addEventListener("abort", abortFromCaller, { once: true });
            const timeoutId = setTimeout(() => {
                const error = new Error("Request timed out after " + Math.round(timeout / 1000) + " seconds.");
                error.name = "TimeoutError";
                controller.abort(error);
            }, timeout);
            let retryable = false;
            try {
                const res = await fetch(API_BASE + path, { ...requestOptions, headers, signal: controller.signal });
                const text = await res.text();
                let data = null;
                if (text) {
                    try { data = JSON.parse(text); }
                    catch { data = { message: text.slice(0, 300) }; }
                }
                if (!res.ok) {
                    const error = new Error(data?.detail || data?.message || "API request failed (" + res.status + ")");
                    error.status = res.status;
                    retryable = (method === "GET" || method === "HEAD") && [429, 502, 503, 504].includes(res.status);
                    if (!retryable || attempt === maxAttempts - 1) throw error;
                    lastError = error;
                } else {
                    return data;
                }
            } catch (err) {
                if (controller.signal.aborted && controller.signal.reason?.name === "TimeoutError") {
                    lastError = controller.signal.reason;
                    retryable = method === "GET" || method === "HEAD";
                } else {
                    lastError = err;
                    retryable = (method === "GET" || method === "HEAD") &&
                        !(err && Number.isFinite(err.status) && ![429, 502, 503, 504].includes(err.status));
                }
                if (!retryable || attempt === maxAttempts - 1 || externalSignal?.aborted) throw lastError;
            } finally {
                clearTimeout(timeoutId);
                if (externalSignal) externalSignal.removeEventListener("abort", abortFromCaller);
            }
            await new Promise(resolve => setTimeout(resolve, 350 * (attempt + 1)));
        }
        throw lastError || new Error("API request failed.");
    }

    async function getReleases(offset, signal) {
        const data = await api("/release?offset=" + encodeURIComponent(offset) + "&limit=10", { signal, timeout: 20000 });
        if (!Array.isArray(data?.tracks)) throw new Error("The release endpoint returned an unexpected response.");
        return {
            tracks: uniqueTracks(data.tracks).filter(track => !isHiddenTrack(track)),
            hasMore: Boolean(data.has_more),
            nextOffset: Number(data.offset) + Number(data.limit)
        };
    }

    async function getRecommendations(seedIds, signal) {
        const ids = [...new Set((seedIds || []).map(value => canonicalSpotifyTrackId(value)).filter(id => id && !isHiddenTrackId(id)))].slice(0, 12);
        if (!ids.length) {
            console.warn("Recommendations skipped: no valid catalog track ID was supplied.");
            return [];
        }

        // A successful response with an empty tracks array is still a failed
        // recommendation attempt for the UI. The catalog-backed endpoint provides
        // top-track/discography fallbacks, so try it for both empty and failed calls.
        let primaryError = null;
        try {
            const data = await api("/trackRecommendation", {
                method: "POST",
                body: JSON.stringify({ tracks: { track_ids: ids } }),
                signal,
                timeout: 10000
            });
            if (!Array.isArray(data?.tracks)) throw new Error("The recommendation endpoint returned an unexpected response.");
            const tracks = uniqueTracks(data.tracks).filter(track => {
                const spotifyId = spotifyTrackIdOf(track);
                return spotifyId && !ids.includes(spotifyId) && !isHiddenTrack(track);
            });
            if (tracks.length) return tracks;
            primaryError = new Error("The related-artist endpoint returned no tracks.");
        } catch (err) {
            if (signal?.aborted) throw err;
            primaryError = err;
        }

        try {
            const data = await api("/recommendations?q=" + encodeURIComponent(ids.join(",")), { signal, timeout: 15000 });
            if (!Array.isArray(data?.tracks)) throw new Error("The catalog fallback returned an unexpected response.");
            const tracks = uniqueTracks(data.tracks).filter(track => {
                const spotifyId = spotifyTrackIdOf(track);
                return spotifyId && !ids.includes(spotifyId) && !isHiddenTrack(track);
            });
            if (tracks.length) return tracks;
            console.warn("Catalog fallback returned no recommendations.", primaryError);
            return [];
        } catch (fallbackError) {
            if (signal?.aborted) throw fallbackError;
            console.warn("Both recommendation paths failed.", primaryError, fallbackError);
            throw new Error("Recommendations are temporarily unavailable. " + (fallbackError?.message || primaryError?.message || ""));
        }
    }

    function buildHomeRecommendationPlan(profile) {
        const engine = window.MakPlayHomeRecommendationEngine;
        if (!engine || typeof engine.buildPlan !== "function") return { seed_ids: [], key: "" };
        return engine.buildPlan(profile, {
            now: Date.now(),
            currentTrackId: idOf(state.current),
            recentTrackIds: state.recent.map(idOf)
        });
    }

    async function fillHomeRecommendationRail(seedTrack, recommendations, signal) {
        const currentId = idOf(seedTrack);
        let tracks = uniqueTracks(recommendations)
            .filter(track => idOf(track) !== currentId && !isHiddenTrack(track))
            .slice(0, 50);
        if (tracks.length >= 50 || !seedTrack) return tracks;

        const artists = [...new Set(String(artistOf(seedTrack) || "")
            .split(/,|\\s+feat(?:uring)?\\.?\\s+|\\s+&\\s+|\\s+and\\s+/i)
            .map(name => name.trim()).filter(Boolean))].slice(0, 5);
        const title = String(titleOf(seedTrack) || "").trim();
        const queries = [];
        for (const artist of artists) {
            queries.push('artist:"' + artist.replace(/"/g, "") + '"');
            queries.push(artist);
            if (title) queries.push('track:"' + title.replace(/"/g, "") + '" artist:"' + artist.replace(/"/g, "") + '"');
        }
        if (title) queries.push(title);
        queries.push([title, artists[0]].filter(Boolean).join(" "));

        const uniqueQueries = [...new Set(queries.map(query => query.trim()).filter(Boolean))];
        const seen = new Set(tracks.map(idOf));
        for (const query of uniqueQueries) {
            if (tracks.length >= 50) break;
            if (signal?.aborted) throw signal.reason || new Error("Home request cancelled");
            // A search page can repeat tracks or return fewer than requested. Advance
            // offsets rather than assuming the first page filled the Home rail.
            for (const offset of [0, 50, 100]) {
                if (tracks.length >= 50) break;
                if (signal?.aborted) throw signal.reason || new Error("Home request cancelled");
                try {
                    const data = await api("/search?q=" + encodeURIComponent(query) +
                        "&limit=50&offset=" + offset, { signal, timeout: 15000 });
                    const page = uniqueTracks(Array.isArray(data?.tracks) ? data.tracks : []);
                    let added = 0;
                    for (const track of page) {
                        const id = idOf(track);
                        if (!id || id === currentId || seen.has(id) || isHiddenTrack(track)) continue;
                        seen.add(id);
                        tracks.push(track);
                        added++;
                        if (tracks.length >= 50) break;
                    }
                    // If the endpoint returned a short page, higher offsets are unlikely
                    // to help for this query. Move on to another artist/query instead.
                    if (page.length < 50 || added === 0) break;
                } catch (error) {
                    if (signal?.aborted) throw error;
                    console.warn("Could not expand the Home track rail for query " + query + ":", error);
                    break;
                }
            }
        }
        return uniqueTracks(tracks).filter(track => idOf(track) !== currentId && !isHiddenTrack(track)).slice(0, 50);
    }

    async function downloadAndGetStream(track, signal, quality = effectiveAudioQuality()) {
        if (signal?.aborted) throw signal.reason;
        const id = String(idOf(track) || "");
        if (!id) throw new Error("This track has no playable id.");

        const pending = pendingStreamUrlRequests.get(id);
        if (pending) {
            if (pending.quality === quality) return waitForSharedRequest(pending.request, signal);
            // A quality change supersedes an older preparation, but the backend
            // still needs to finish the existing request for this track first.
            await waitForSharedRequest(pending.request.catch(() => {}), signal);
            return downloadAndGetStream(track, signal, quality);
        }

        // The server returns the progressive stream URL before finishing the download.
        // Caller cancellation only detaches that caller from the shared request.
        const request = api("/download", {
            method: "POST",
            body: JSON.stringify({ id, name: titleOf(track), artist: artistOf(track), quality }),
            timeout: 30000
        }).then(data => {
            if (!data?.stream_url) throw new Error("No stream URL returned.");
            return {
                url: data.stream_url.startsWith("http") ? data.stream_url : API_BASE + data.stream_url,
                source: String(data.source || "").trim(),
                progressive: Boolean(data.progressive),
                cached: Boolean(data.cached),
                seekSupported: data.seek_supported === true,
                quality
            };
        });
        pendingStreamUrlRequests.set(id, { request, quality });
        const clearRequest = () => {
            if (pendingStreamUrlRequests.get(id)?.request === request) pendingStreamUrlRequests.delete(id);
        };
        request.then(clearRequest, clearRequest);
        return waitForSharedRequest(request, signal);
    }


    const DOWNLOAD_STATUS_POLL_MS = 1000;
    const DOWNLOAD_STATUS_REQUEST_TIMEOUT_MS = 5000;
    const DOWNLOAD_STATUS_NO_PROGRESS_TIMEOUT_MS = 20000;
    const DOWNLOAD_STATUS_STARTUP_TIMEOUT_MS = 90000;
    const DOWNLOAD_STATUS_POST_COMPLETE_PLAY_TIMEOUT_MS = 15000;

    async function fetchDownloadStatus(trackId, parentSignal) {
        if (parentSignal?.aborted) throw parentSignal.reason || new Error("Download status check cancelled.");
        const controller = new AbortController();
        const abortFromParent = () => controller.abort(parentSignal.reason);
        parentSignal?.addEventListener("abort", abortFromParent, { once: true });
        const timeoutId = setTimeout(
            () => controller.abort(new Error("Download status request timed out.")),
            DOWNLOAD_STATUS_REQUEST_TIMEOUT_MS
        );
        try {
            const response = await fetch(
                API_BASE + "/download-status/" + encodeURIComponent(trackId),
                {
                    method: "GET",
                    cache: "no-store",
                    headers: { "Accept": "application/json" },
                    signal: controller.signal
                }
            );
            if (!response.ok) throw new Error("Download status returned HTTP " + response.status);
            return await response.json();
        } finally {
            clearTimeout(timeoutId);
            parentSignal?.removeEventListener("abort", abortFromParent);
        }
    }

    function playbackHasActuallyStarted(targetAudio, trackId, requestId) {
        if (requestId !== state.playbackRequestId ||
            targetAudio !== audio ||
            String(idOf(state.current) || "") !== trackId) return false;
        return activePlaybackStarted ||
            (!targetAudio.paused && !targetAudio.ended &&
                Number(targetAudio.currentTime) > 0.25);
    }

    async function monitorDownloadStatus(track, requestId, signal, targetAudio, options = {}) {
        const trackId = String(idOf(track) || "");
        if (!trackId || !targetAudio) return;
        const skipIfNotPlaying = options.skipIfNotPlaying !== false;
        const startedAt = Date.now();
        let lastProgressAt = startedAt;
        let lastStatusAt = startedAt;
        let lastDownloaded = 0;
        let lastLoggedErrorAt = 0;
        let downloadFinishedAt = 0;
        console.info("[MakPlay download monitor] Started", { trackId });

        const stillCurrent = () =>
            !signal?.aborted &&
            requestId === state.playbackRequestId &&
            String(idOf(state.current) || "") === trackId &&
            targetAudio === audio;

        const failTrack = async reason => {
            if (!stillCurrent()) return;
            console.error("Track download failed:", { trackId, reason });
            if (state.playbackIntent && skipIfNotPlaying) {
                await skipFailedTrack(track, requestId);
            } else {
                showToast("Download failed for " + titleOf(track) + ". Press Play to retry.");
            }
        };

        while (stillCurrent()) {
            try {
                const status = await fetchDownloadStatus(trackId, signal);
                if (!stillCurrent()) return;
                const now = Date.now();
                lastStatusAt = now;

                const downloaded = Math.max(
                    0,
                    Number(status?.downloaded) || 0,
                    Number(status?.file_size) || 0
                );
                if (downloaded > lastDownloaded) {
                    lastDownloaded = downloaded;
                    lastProgressAt = now;
                }

                if (status?.error) {
                    await failTrack(status.error);
                    return;
                }

                if (status?.finished && status?.downloading === false && downloaded > 0) {
                    if (!downloadFinishedAt) {
                        downloadFinishedAt = now;
                        console.info("[MakPlay download monitor] Download completed", {
                            trackId,
                            bytes: downloaded
                        });
                    }
                    completedDownloadTrackId = trackId;
                    activeStreamComplete = true;
                    const reportedDuration = Number(status?.duration_seconds);
                    if (Number.isFinite(reportedDuration) && reportedDuration > 0) {
                        completedDownloadDurationSeconds = reportedDuration;
                    }
                    resolveRequestedSeek();
                    updateProgress();
                    updateMediaSessionPositionState();
                    // Refresh metadata and position together once the backend publishes the
                    // final duration. Android notification controls can otherwise retain
                    // the original placeholder snapshot until another playback event.
                    if (String(idOf(state.current) || "") === trackId) updateMediaSession();
                    console.info("[MakPlay download monitor] Duration available", {
                        trackId,
                        durationSeconds: completedDownloadDurationSeconds
                    });
                    // Keep the monitor alive until the browser has discovered the final
                    // duration. The next seek uses the same media element: the backend
                    // fulfils its non-zero Range request after the file has completed.
                    if ((Number.isFinite(targetAudio.duration) && targetAudio.duration > 0) ||
                        completedDownloadDurationSeconds > 0) return;
                    if (now - downloadFinishedAt >= DOWNLOAD_STATUS_POST_COMPLETE_PLAY_TIMEOUT_MS) {
                        console.warn("[MakPlay download monitor] Completed file but no usable duration was returned", {
                            trackId,
                            browserDuration: targetAudio.duration,
                            backendDuration: completedDownloadDurationSeconds
                        });
                        return;
                    }
                    // Keep checking the status endpoint briefly even if playback already
                    // started. The backend may need one additional read to publish the
                    // final OGG duration; this monitor never blocks the audio element.
                } else if (status?.downloading === false) {
                    await failTrack("The download stopped before the file was completed.");
                    return;
                }

                const hasStarted = playbackHasActuallyStarted(targetAudio, trackId, requestId);
                if (skipIfNotPlaying && state.playbackIntent && !hasStarted) {
                    if (downloadFinishedAt &&
                        now - downloadFinishedAt >= DOWNLOAD_STATUS_POST_COMPLETE_PLAY_TIMEOUT_MS) {
                        await failTrack("The download completed, but the audio player did not start.");
                        return;
                    }
                    if (now - lastProgressAt >= DOWNLOAD_STATUS_NO_PROGRESS_TIMEOUT_MS) {
                        await failTrack("No audio data has arrived before playback started.");
                        return;
                    }
                    if (now - startedAt >= DOWNLOAD_STATUS_STARTUP_TIMEOUT_MS) {
                        await failTrack("The track did not become playable before the startup timeout.");
                        return;
                    }
                }

                if (hasStarted && status?.finished && status?.downloading === false) return;
            } catch (error) {
                if (signal?.aborted || !stillCurrent()) return;
                const now = Date.now();
                if (now - lastLoggedErrorAt >= 15000) {
                    console.warn("Download status check failed; retrying:", error);
                    lastLoggedErrorAt = now;
                }
                if (skipIfNotPlaying && state.playbackIntent &&
                    !playbackHasActuallyStarted(targetAudio, trackId, requestId) &&
                    now - lastStatusAt >= DOWNLOAD_STATUS_REQUEST_TIMEOUT_MS * 5) {
                    await failTrack(error?.message || "Download status could not be checked.");
                    return;
                }
            }

            await new Promise(resolve => setTimeout(resolve, DOWNLOAD_STATUS_POLL_MS));
        }
    }

    function updateAmbient(track) {
        const url = coverOf(track);
        document.documentElement.style.setProperty("--ambient-image", "url(" + JSON.stringify(url) + ")");
        $("fullPlayer").querySelector(".full-player-backdrop").style.setProperty("--ambient-image", "url(" + JSON.stringify(url) + ")");
    }

    function showToast(message) {
        const el = $("toast");
        el.textContent = message;
        el.classList.add("show");
        clearTimeout(showToast.timer);
        showToast.timer = setTimeout(() => el.classList.remove("show"), 2200);
    }


    // A URL-backed item exists only when the browser opened Makplay directly on
    // /track/:id, /album/:id, /artist/:id or /playlist/:id. In-app item selections
    // remain internal UI state and never rewrite the address bar.
    let lastItemRouteOrigin = null;
    let pendingItemReturnContext = null;
    let directItemRouteActive = Boolean(parseItemRoute());

    function setCanonicalItemUrl() {
        // Kept as a compatibility shim for older call sites. Item selections no
        // longer push/replace browser URLs.
        return false;
    }

    // Navigate item detail routes inside the app without changing the URL.
    function navigateToItemRoute(type, rawId) {
        const normalizedType = String(type ?? "").trim().toLowerCase();
        const allowed = new Set(["track", "album", "artist", "playlist"]);
        let id = String(rawId ?? "").trim();
        if (!allowed.has(normalizedType) || !id) return false;

        if (["track", "album", "artist"].includes(normalizedType)) {
            id = canonicalSpotifyId(id, normalizedType);
            if (!id) return false;
        }

        void loadItemFromRoute({ type: normalizedType, id }, { fromAddressBar: false });
        return true;
    }

    // Device-local preferences: Auto uses browser network hints when available and
    // falls back to the best-quality stream when a browser cannot report them.
    const SETTINGS_KEYS = {
        quality: "makplay_audio_quality",
        appearance: "makplay_appearance",
        motion: "makplay_motion_enabled"
    };
    const ALLOWED_QUALITIES = new Set(["auto", "96", "160", "320"]);
    const ALLOWED_APPEARANCES = new Set(["white", "blue", "black"]);

    function audioQualityPreference() {
        // Quality is a device-local preference, not an IndexedDB-managed record.
        // Read the canonical localStorage key directly so the request path always
        // observes the same value that the Settings buttons write.
        let stored = null;
        try { stored = localStorage.getItem(SETTINGS_KEYS.quality); } catch { }
        if (stored === null) {
            try { stored = appStorage.getItem(SETTINGS_KEYS.quality); } catch { }
        }
        return ALLOWED_QUALITIES.has(String(stored)) ? String(stored) : "auto";
    }

    function appearancePreference() {
        const stored = appStorage.getItem(SETTINGS_KEYS.appearance);
        return ALLOWED_APPEARANCES.has(String(stored)) ? String(stored) : "black";
    }

    function motionEffectsEnabled() {
        const rootPreference = document.documentElement.dataset.motion;
        if (rootPreference === "off") return false;
        if (rootPreference === "on") return true;
        let stored = null;
        try { stored = localStorage.getItem(SETTINGS_KEYS.motion); } catch { }
        if (stored === null) { try { stored = appStorage.getItem(SETTINGS_KEYS.motion); } catch { } }
        return stored !== "false";
    }

    function setMotionEffectsEnabled(enabled) {
        const next = Boolean(enabled), value = next ? "true" : "false";
        try { localStorage.setItem(SETTINGS_KEYS.motion, value); } catch { }
        try { if (appStorage !== localStorage) appStorage.setItem(SETTINGS_KEYS.motion, value); } catch { }
        document.documentElement.dataset.motion = next ? "on" : "off";
        window.dispatchEvent(new CustomEvent("makplay-motion-preference-change", { detail: { enabled: next } }));
        return next;
    }

    const PLAYBACK_BUFFER_WINDOW_MS = 4 * 60 * 1000;
    const playbackBufferingTimestamps = [];
    let lastPlaybackBufferingAt = 0;

    function getNetworkConnection() {
        try {
            return navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
        } catch {
            return null;
        }
    }

    function recentPlaybackBufferingCount() {
        const cutoff = Date.now() - PLAYBACK_BUFFER_WINDOW_MS;
        while (playbackBufferingTimestamps.length && playbackBufferingTimestamps[0] < cutoff) {
            playbackBufferingTimestamps.shift();
        }
        return playbackBufferingTimestamps.length;
    }

    function recordPlaybackBufferingEvent() {
        if (!audio || audio.paused || audio.ended) return;
        const now = Date.now();
        // waiting/stalled can fire repeatedly for one event. Count at most one warning per 12 seconds.
        if (now - lastPlaybackBufferingAt < 12000) return;
        lastPlaybackBufferingAt = now;
        playbackBufferingTimestamps.push(now);
        recentPlaybackBufferingCount();
        renderSettingsControls();
    }

    function networkQualityDecision() {
        const connection = getNetworkConnection();
        const type = String(connection?.effectiveType || "").toLowerCase();
        const downlink = Number(connection?.downlink) || 0;
        const rtt = Number(connection?.rtt) || 0;
        const hasHints = Boolean(connection && (type || downlink > 0 || rtt > 0));
        const recentBuffering = recentPlaybackBufferingCount();
        const dataSaver = connection?.saveData === true;
        let quality = 160;
        let reason = "Network speed hints are unavailable or incomplete, so Auto starts at a safer 160 kbps.";

        if (dataSaver) {
            quality = 96;
            reason = "Data Saver is enabled, so Auto chooses 96 kbps to reduce data use.";
        } else if (!hasHints) {
            // Auto deliberately stays at 160 or 320 unless Data Saver is explicitly on.
            reason = "This browser or Telegram WebView does not expose usable speed hints, so Auto starts at 160 kbps.";
        } else if (type === "slow-2g" || type === "2g" || (downlink > 0 && downlink < 1) || rtt >= 1500) {
            quality = 160;
            reason = "The reported connection looks slow, so Auto stays at 160 kbps. Enable Data Saver to use 96 kbps.";
        } else if (type === "3g" || (downlink > 0 && downlink < 2.5) || (rtt >= 600 && rtt < 1500)) {
            quality = 160;
            reason = "The reported connection looks moderate, so Auto chooses 160 kbps.";
        } else if (downlink >= 2.5 && (!rtt || rtt < 600)) {
            quality = 320;
            reason = "The reported connection has enough headroom for Auto to choose 320 kbps.";
        } else if (type === "4g" || type === "5g") {
            quality = 160;
            reason = "The connection type is reported, but usable speed details are missing, so Auto starts at 160 kbps.";
        }

        if (!dataSaver && recentBuffering > 0) {
            quality = Math.min(quality, 160);
            reason += recentBuffering >= 3
                ? " Repeated playback buffering was detected, so Auto has stepped down to 160 kbps for the next track."
                : " Recent playback buffering limits Auto to 160 kbps for the next track.";
        }

        return { quality, reason, hasHints, recentBuffering };
    }

    let androidNetworkStatus;
    let networkStatusRequest = 0;
    let networkServerStatus = "Run a connection test";
    let networkServerCheckedAt;

    async function refreshAndroidNetworkStatus() {
        if (!androidNative?.getNetworkStatus) return;
        const request = ++networkStatusRequest;
        const status = await androidNative.getNetworkStatus().catch(() => null);
        if (request !== networkStatusRequest) return;
        androidNetworkStatus = status;
        renderNetworkDiagnostics();
    }

    function networkDiagnosticsSnapshot() {
        const connection = getNetworkConnection();
        const userAgent = String(navigator.userAgent || "");
        const telegramWebApp = Boolean(window.Telegram && window.Telegram.WebApp);
        const telegramUserAgent = /telegram/i.test(userAgent);
        const runtime = androidNative ? "Spotifly for Android" : telegramWebApp
            ? "Telegram Web App API detected"
            : telegramUserAgent
                ? "Telegram user agent detected"
                : "Browser / WebView (Telegram not detected)";
        const engine = /(?:Chrome|Chromium|CriOS|EdgA?|EdgiOS)\//i.test(userAgent)
            ? "Chromium-based engine"
            : /AppleWebKit/i.test(userAgent)
                ? "WebKit-based engine"
                : "Engine not identified";
        const decision = networkQualityDecision();
        const preference = audioQualityPreference();
        const activeQuality = preference === "auto" ? decision.quality : Number(preference);
        const downlink = Number(connection?.downlink) || 0;
        const rtt = Number(connection?.rtt) || 0;
        const effectiveType = String(connection?.effectiveType || "");
        const typeLabel = effectiveType ? effectiveType.toUpperCase() : "Network";
        const quickSummary = downlink > 0
            ? typeLabel + " · about " + (downlink >= 10 ? downlink.toFixed(0) : downlink.toFixed(1)) + " Mbps estimated"
            : effectiveType
                ? typeLabel + " · speed estimate unavailable"
                : "Speed estimate unavailable · Auto starts at 160 kbps";
        return {
            server: networkServerStatus,
            checkedAt: networkServerCheckedAt?.toLocaleTimeString() || "Not tested",
            transport: androidNetworkStatus?.transport || connection?.type || "Not reported",
            runtime,
            engine,
            hints: connection ? (decision.hasHints ? "Available (with readings)" : "API present; readings incomplete") : "Unavailable",
            effectiveType: effectiveType || "Not reported",
            quickSummary,
            downlink: downlink > 0 ? downlink.toFixed(2) + " Mbps (estimate)" : "Not reported",
            rtt: rtt > 0 ? rtt + " ms (estimate)" : "Not reported",
            saveData: typeof connection?.saveData === "boolean" ? (connection.saveData ? "On" : "Off") : "Not reported",
            online: androidNetworkStatus?.internet || (navigator.onLine === false ? "Browser reports offline" :
                navigator.onLine === true ? "Browser reports online" : "Not reported"),
            buffering: decision.recentBuffering + " warning(s) in the last 4 minutes",
            recommendation: (preference === "auto" ? "Auto · " : "Manual · ") + activeQuality + " kbps",
            userAgent
        };
    }

    function renderNetworkDiagnostics() {
        const snapshot = networkDiagnosticsSnapshot();
        const values = [
            ["settingsNetworkServer", snapshot.server + (networkServerCheckedAt ? " · " + snapshot.checkedAt : "")],
            ["settingsNetworkTransport", snapshot.transport],
            ["settingsNetworkQuickSummary", snapshot.quickSummary],
            ["settingsNetworkContext", snapshot.runtime],
            ["settingsNetworkEngine", snapshot.engine],
            ["settingsNetworkHints", snapshot.hints],
            ["settingsNetworkEffectiveType", snapshot.effectiveType],
            ["settingsNetworkDownlink", snapshot.downlink],
            ["settingsNetworkRtt", snapshot.rtt],
            ["settingsNetworkSaveData", snapshot.saveData],
            ["settingsNetworkOnline", snapshot.online],
            ["settingsNetworkBuffering", snapshot.buffering],
            ["settingsNetworkRecommendation", snapshot.recommendation]
        ];
        values.forEach(([id, value]) => {
            const element = $(id);
            if (element && element.textContent !== value) element.textContent = value;
        });
        const note = $("settingsNetworkDiagnosticsNote");
        if (note) {
            const preference = audioQualityPreference();
            note.textContent = (preference === "auto"
                ? networkQualityDecision().reason
                : preference + " kbps is fixed for the next track.") +
                " Downlink and RTT are browser estimates. The connection test times a request to the music server.";
        }
    }

    async function testNetworkConnection(button) {
        if (button.disabled) return;
        button.disabled = true;
        button.textContent = "Testing…";
        networkServerStatus = "Contacting music server…";
        networkServerCheckedAt = null;
        renderNetworkDiagnostics();
        void refreshAndroidNetworkStatus();

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 6000);
        const started = performance.now();
        try {
            const response = await fetch(API_BASE + "/release?offset=0&limit=1", {
                cache: "no-store", signal: controller.signal, headers: { Accept: "application/json" }
            });
            if (!response.ok) {
                networkServerStatus = "Server returned HTTP " + response.status;
            } else {
                const data = await response.json();
                networkServerStatus = Array.isArray(data?.tracks)
                    ? "Reachable · " + Math.max(1, Math.round(performance.now() - started)) + " ms"
                    : "Unexpected server response";
            }
        } catch (error) {
            networkServerStatus = controller.signal.aborted ? "Connection timed out" :
                error instanceof SyntaxError ? "Unexpected server response" : "Could not reach the music server";
        } finally {
            clearTimeout(timeout);
            networkServerCheckedAt = new Date();
            button.disabled = false;
            button.textContent = "Test connection";
            renderNetworkDiagnostics();
        }
    }

    async function copyNetworkDiagnostics() {
        const snapshot = networkDiagnosticsSnapshot();
        const report = Object.entries(snapshot).map(([key, value]) => key + ": " + value).join("\n");
        try {
            if (androidNative?.copyNetworkDiagnostics) {
                await androidNative.copyNetworkDiagnostics({ text: report });
            } else if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
                await navigator.clipboard.writeText(report);
            } else {
                throw new Error("Clipboard API unavailable");
            }
        } catch {
            let copied = false;
            const textarea = document.createElement("textarea");
            textarea.value = report;
            textarea.setAttribute("readonly", "");
            textarea.style.position = "fixed";
            textarea.style.opacity = "0";
            document.body.appendChild(textarea);
            textarea.select();
            try { copied = Boolean(document.execCommand("copy")); } catch { }
            textarea.remove();
            if (!copied) {
                showToast("Copy is blocked here. You can still read the diagnostics above.");
                return;
            }
        }
        showToast("Network diagnostic report copied.");
    }

    function effectiveAudioQuality() {
        const preference = audioQualityPreference();
        return preference === "auto" ? networkQualityDecision().quality : Number(preference);
    }

    function formatStorageBytes(value) {
        const bytes = Math.max(0, Number(value) || 0);
        const formatScaled = (divisor, unit) => {
            const scaled = bytes / divisor;
            const display = scaled >= 10 ? String(Math.round(scaled)) : String(Number(scaled.toFixed(1)));
            return display + " " + unit;
        };
        if (bytes >= 1024 * 1024 * 1024) return formatScaled(1024 * 1024 * 1024, "GB");
        if (bytes >= 1024 * 1024) return formatScaled(1024 * 1024, "MB");
        if (bytes >= 1024) return Math.round(bytes / 1024) + " KB";
        return Math.round(bytes) + " B";
    }

    async function makplayCacheNames() {
        if (!window.caches) return [];
        return (await window.caches.keys()).filter(name => /^(?:makplay|spotifly)(?:$|[-_:])/i.test(name));
    }

    function playerDataCacheKeys() {
        return Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
            .filter(key => key?.startsWith(PLAYER_DATA_CACHE_PREFIX));
    }

    function renderSettingsControls() {
        const preference = audioQualityPreference();
        const actualQuality = effectiveAudioQuality();
        document.querySelectorAll("[data-audio-quality]").forEach(button => {
            const active = button.dataset.audioQuality === preference;
            button.classList.toggle("active", active);
            button.setAttribute("aria-pressed", String(active));
        });

        const summary = $("settingsQualitySummary");
        if (summary) summary.textContent = preference === "auto" ? "Auto · " + actualQuality + " kbps" : preference + " kbps";
        const note = $("settingsQualityNote");
        if (note) {
            note.textContent = preference === "auto"
                ? networkQualityDecision().reason + " Auto applies to new streams and MP3 downloads."
                : preference + " kbps for new streams and MP3 downloads. Some playback sources use their own bitrate.";
        }

        const motionToggle = $("settingsMotionToggle"), motionStatus = $("settingsMotionStatus");
        const motionEnabled = motionEffectsEnabled();
        if (motionToggle) {
            motionToggle.setAttribute("aria-checked", String(motionEnabled));
            motionToggle.classList.toggle("is-enabled", motionEnabled);
        }
        if (motionStatus) motionStatus.textContent = motionEnabled ? "On · Interface effects enabled; full-player motion paused." : "Off · Interface effects disabled; full-player remains static.";
        const appearance = appearancePreference();
        document.querySelectorAll("[data-appearance]").forEach(button => {
            const active = button.dataset.appearance === appearance;
            button.classList.toggle("active", active);
            button.setAttribute("aria-pressed", String(active));
        });
        renderNetworkDiagnostics();
    }

    function applyAppearance(appearance, persist = false) {
        const next = ALLOWED_APPEARANCES.has(appearance) ? appearance : "black";
        document.documentElement.dataset.appearance = next;
        if (persist) appStorage.setItem(SETTINGS_KEYS.appearance, next);
        const themeColor = document.querySelector('meta[name="theme-color"]');
        if (themeColor) themeColor.content = next === "white" ? "#f3f5fa" : next === "blue" ? "#081326" : "#090a0c";
        renderSettingsControls();
    }

    let settingsStorageRequest = 0;

    async function refreshSettingsStorage() {
        const used = $("settingsStorageUsed");
        const quota = $("settingsStorageQuota");
        const bar = $("settingsStorageBar");
        const meter = bar?.parentElement;
        const audioStatus = $("settingsAudioCacheStatus");
        if (!used || !quota || !bar || !audioStatus) return;

        const request = ++settingsStorageRequest;
        used.textContent = "Checking…";
        quota.textContent = "—";
        const [estimate, cacheNames, androidCache] = await Promise.allSettled([
            Promise.resolve().then(() => navigator.storage?.estimate?.()),
            makplayCacheNames(),
            Promise.resolve().then(() => androidNative?.getCacheStorage?.())
        ]);
        if (request !== settingsStorageRequest) return;

        const usage = estimate.value?.usage;
        const limit = estimate.value?.quota;
        used.textContent = Number.isFinite(usage) ? formatStorageBytes(usage) : "Unavailable";
        quota.textContent = Number.isFinite(limit) ? formatStorageBytes(limit) : "Unavailable";
        const percent = Number.isFinite(usage) && limit > 0 ? Math.min(100, usage / limit * 100) : 0;
        bar.style.width = percent.toFixed(1) + "%";
        meter?.setAttribute("aria-valuenow", String(Math.round(percent)));
        if (meter) meter.hidden = !Number.isFinite(usage) || !(limit > 0);

        const summaries = [];
        if (androidNative) {
            const bytes = androidCache.value?.bytes;
            summaries.push("Android app cache: " + (Number.isFinite(bytes) ? formatStorageBytes(bytes) : "unavailable"));
        }
        try {
            const keys = playerDataCacheKeys();
            summaries.push("Player cache: " + keys.length + (keys.length === 1 ? " entry" : " entries"));
        } catch {
            summaries.push("Player cache: unavailable");
        }
        const browserCaches = cacheNames.value?.length;
        if (browserCaches) summaries.push(browserCaches + (browserCaches === 1 ? " site cache" : " site caches"));
        if (cacheNames.status === "rejected") summaries.push("Site caches: unavailable");
        audioStatus.textContent = summaries.join(" · ");
    }

    function renderSettings() {
        renderSettingsControls();
        void refreshSettingsStorage();
        void refreshAndroidNetworkStatus();
    }

    function deleteIndexedDbIfPresent(name) {
        return new Promise((resolve, reject) => {
            if (!window.indexedDB) {
                resolve();
                return;
            }
            const request = window.indexedDB.deleteDatabase(name);
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
            request.onblocked = () => reject(new Error("The legacy audio cache is in use."));
        });
    }

    async function clearMakplayBrowserCaches() {
        const names = await makplayCacheNames();
        const results = await Promise.allSettled(names.map(name => window.caches.delete(name)));
        if (results.some(result => result.status === "rejected")) throw new Error("Some site caches could not be cleared.");
    }

    function initializeSettingsControls() {
        document.documentElement.dataset.motion = motionEffectsEnabled() ? "on" : "off";
        applyAppearance(appearancePreference());
        renderSettingsControls();
        const yearEl = $("currentYear");
        if (yearEl) yearEl.textContent = new Date().getFullYear();
        $("settingsMotionToggle")?.addEventListener("click", () => {
            const enabled = setMotionEffectsEnabled(!motionEffectsEnabled());
            renderSettingsControls();
            showToast(enabled ? "Motion effects enabled." : "Motion effects disabled.");
        });

        document.querySelectorAll("[data-audio-quality]").forEach(button => {
            button.addEventListener("click", () => {
                const value = button.dataset.audioQuality;
                if (!ALLOWED_QUALITIES.has(value)) return;
                appStorage.setItem(SETTINGS_KEYS.quality, value);
                renderSettingsControls();
                const quality = effectiveAudioQuality();
                updateQueueDownloadButton();
                showToast(value === "auto" ? "Auto quality enabled · " + quality + " kbps right now." : value + " kbps saved for the next track.");
            });
        });

        document.querySelectorAll("#appearanceOptions [data-appearance]").forEach(button => {
            button.addEventListener("click", event => {
                // This action belongs only to the explicit appearance picker. Do not
                // toast when the already-selected palette is tapped or an unrelated
                // interaction reaches this handler through a stale/overlapping UI.
                if (!event.isTrusted || !button.isConnected || !button.closest("#appearanceOptions")) return;
                const value = button.dataset.appearance;
                if (!ALLOWED_APPEARANCES.has(value)) return;
                const current = appearancePreference();
                if (value === current) {
                    renderSettingsControls();
                    return;
                }
                applyAppearance(value, true);
                showToast(value.charAt(0).toUpperCase() + value.slice(1) + " appearance applied.");
            });
        });

        const clearCacheButton = $("settingsClearAudioCache");
        clearCacheButton?.addEventListener("click", async () => {
            if (clearCacheButton.disabled) return;
            clearCacheButton.disabled = true;
            clearCacheButton.textContent = "Clearing…";
            try {
                const results = await Promise.allSettled([
                    Promise.resolve().then(() => playerDataCacheKeys().forEach(key => localStorage.removeItem(key))),
                    clearMakplayBrowserCaches(),
                    deleteIndexedDbIfPresent("makplay-audio-cache"),
                    Promise.resolve().then(() => androidNative?.clearWebCache?.())
                ]);
                await refreshSettingsStorage();
                showToast(results.some(result => result.status === "rejected")
                    ? "Some cached files could not be cleared. Try again." : "Spotifly cached files cleared.");
            } finally {
                clearCacheButton.disabled = false;
                clearCacheButton.textContent = "Clear cached files";
            }
        });

        const onNetworkChange = () => {
            renderSettingsControls();
            if (state.view === "settingsView") void refreshAndroidNetworkStatus();
        };
        const connection = getNetworkConnection();
        connection?.addEventListener?.("change", onNetworkChange);
        window.addEventListener("online", onNetworkChange);
        window.addEventListener("offline", onNetworkChange);
        const testConnectionButton = $("settingsRefreshNetworkDiagnostics");
        testConnectionButton?.addEventListener("click", () => void testNetworkConnection(testConnectionButton));
        $("settingsCopyNetworkDiagnostics")?.addEventListener("click", copyNetworkDiagnostics);
        renderNetworkDiagnostics();
    }

    const topLevelViewOrder = Object.freeze({
        homeView: 0,
        searchView: 1,
        libraryView: 2,
        settingsView: 3,
        downloadsView: 3
    });
    let downloadsReturnView = "homeView";

    function openDownloads() {
        downloadsReturnView = state.view === "libraryView" ? "libraryView" : "homeView";
        setView("downloadsView");
        window.history.pushState({ spotiflyDownloads: downloadsReturnView }, "");
    }

    function closeDownloads() {
        if (window.history.state?.spotiflyDownloads) window.history.back();
        else {
            setView(downloadsReturnView);
            window.SpotiflyDownloads?.focusEntry();
        }
    }

    function animatePageTurn(view, previousViewId, nextViewId) {
        if (!view) return;
        view.classList.remove("page-turn-enter-from-left", "page-turn-enter-from-right");
        if (previousViewId === nextViewId ||
            !motionEffectsEnabled()) return;

        const previousIndex = Number.isFinite(topLevelViewOrder[previousViewId])
            ? topLevelViewOrder[previousViewId] : topLevelViewOrder.homeView;
        const nextIndex = Number.isFinite(topLevelViewOrder[nextViewId])
            ? topLevelViewOrder[nextViewId] : previousIndex;
        // Tabs to the right enter from the right; returning to an earlier tab enters from the left.
        const direction = nextIndex >= previousIndex ? "right" : "left";
        const className = "page-turn-enter-from-" + direction;
        void view.offsetWidth;
        view.classList.add(className);
    }

    let homeProfileUnsubscribe = null;

    function bindHomeProfileUpdates() {
        const analytics = window.MakPlayListeningAnalytics;
        if (homeProfileUnsubscribe || typeof analytics?.subscribe !== "function") return false;
        state.listenerProfile = analytics.getProfile?.() || state.listenerProfile;
        homeProfileUnsubscribe = analytics.subscribe(profile => {
            // Keep the latest profile in memory. It is consumed on the next explicit
            // Home refresh; playback checkpoints must not rebuild the Home feed.
            if (profile) state.listenerProfile = profile;
        });
        return true;
    }

    function setView(viewId, options = {}) {
        closeHomeExplore();
        const previousViewId = state.view;
        const viewChanged = previousViewId !== viewId;
        if (previousViewId === "downloadsView" && viewChanged && window.history.state?.spotiflyDownloads) {
            window.history.replaceState({ makplayView: viewId }, "");
        }

        // A direct item URL remains intact while its item detail is being restored.
        // A user switching to any app tab exits that direct URL and returns to /.
        if (!options.preserveAddressBarRoute && directItemRouteActive && parseItemRoute()) {
            loadItemFromRoute.requestId = (loadItemFromRoute.requestId || 0) + 1;
            loadItemFromRoute.activeRoute = null;
            window.history.replaceState({ makplayView: viewId }, "", "/");
            directItemRouteActive = false;
            lastItemRouteOrigin = null;
            pendingItemReturnContext = null;
        }
        const leavingSearch = previousViewId === "searchView" && viewId !== "searchView";
        if (viewId !== "searchView") {
            $("searchView").classList.remove("detail-immersive");
            $("topBar")?.classList.remove("view-hidden");
        }
        const leavingLibrary = previousViewId === "libraryView" && viewId !== "libraryView";
        if (leavingLibrary || (viewId === "libraryView" && previousViewId === "libraryView")) state.activePlaylistId = "";
        state.view = viewId;
        $("refreshHome").classList.toggle("view-hidden", viewId === "downloadsView");
        ["homeView", "recommendationsView", "searchView", "libraryView", "settingsView", "downloadsView"].forEach(id => {
            const view = $(id);
            if (view) view.classList.toggle("view-hidden", id !== viewId);
        });
        const navView = viewId === "downloadsView" ? downloadsReturnView : viewId;
        document.querySelectorAll(".nav-item").forEach(btn => btn.classList.toggle("active", btn.dataset.view === navView));

        // Use a small horizontal page turn, not whole-screen snapshots or scale transforms.
        if (viewChanged) animatePageTurn($(viewId), previousViewId, viewId);

        if (leavingSearch) {
            // Don't carry the previous query/results across tabs; returning to Search
            // should start clean and show the recent items list again.
            state.requestId++;
            clearTimeout(state.searchTimer);
            $("searchInput").value = "";
            searchHistoryRequested = false;
            setSearchInputFocused(false);
            $("searchInput").blur();
            renderSearchHistory();
        }
        if (viewId === "searchView") {
            searchHistoryRequested = false;
            renderSearchHistory();
        }
        if (viewId === "libraryView") renderLibrary();
        if (viewId === "settingsView") renderSettings();
        if (viewId === "recommendationsView") window.MakPlayRecommendationPage?.render();
        if (viewId === "homeView") renderHomePlaybackSections();
        // Avoid fighting the horizontal page motion with a separate animated scroll.
        window.scrollTo({ top: 0, behavior: "auto" });
        if (viewId === "downloadsView") window.SpotiflyDownloads?.enter();
    }

    document.querySelectorAll(".nav-item").forEach(btn => {
        btn.addEventListener("click", () => setView(btn.dataset.view));
    });

    $("openSearchTop").addEventListener("click", () => setView("searchView"));
    $("closeSearch").addEventListener("click", () => setView("homeView"));
    $("brandButton").addEventListener("click", event => {
        const player = $("fullPlayer");
        const transition = window.MakPlayLiquidPlayerTransition;
        // The full-player close animation temporarily disables its own hit-testing.
        // Ignore any click that leaks through to the Home profile during that handoff.
        if (player && (
            !player.classList.contains("view-hidden") ||
            player.getAttribute("aria-hidden") !== "true" ||
            (transition && typeof transition.isTransitioning === "function" && transition.isTransitioning())
        )) {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        showToast("Spotifly profile is coming with accounts.");
    });
    $("playerMore").addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        if (!state.current) {
            showToast("Play a song to see its options.");
            return;
        }
        // Reuse the exact same track actions available from Home, Search and Library.
        // The sheet is appended to document.body, so it sits above the fixed full player.
        openItemActions(state.current, "Song");
    });
    $("refreshHome").addEventListener("click", () => loadHome(true));

    // Native browser pull-to-refresh is disabled in CSS; provide MakPlay's own
    // pull gesture and route it through the existing Home refresh implementation.
    const homePullIndicator = document.createElement("div");
    homePullIndicator.id = "makplayPullRefresh";
    homePullIndicator.className = "makplay-pull-refresh";
    homePullIndicator.setAttribute("aria-hidden", "true");
    homePullIndicator.innerHTML = '<span class="makplay-pull-refresh-icon" aria-hidden="true">↻</span><span class="makplay-pull-refresh-label">Pull to refresh</span>';
    document.body.appendChild(homePullIndicator);

    const HOME_PULL_THRESHOLD = 76;
    let homePullStartX = 0;
    let homePullStartY = 0;
    let homePullDistance = 0;
    let homePullTracking = false;
    let homePullClaimed = false;

    function resetHomePullRefresh() {
        homePullTracking = false;
        homePullClaimed = false;
        homePullDistance = 0;
        homePullIndicator.classList.remove("is-visible", "is-ready", "is-loading");
        homePullIndicator.style.top = "";
        homePullIndicator.style.opacity = "";
        homePullIndicator.style.transform = "";
        homePullIndicator.setAttribute("aria-hidden", "true");
    }

    function isHomePullAllowed(target) {
        const home = $("homeView");
        if (!home || home.classList.contains("view-hidden") || state.homeRefreshing) return false;
        if ((window.scrollY || document.documentElement.scrollTop || 0) > 2) return false;
        if (target instanceof Element && target.closest(
            "input,textarea,select,button,a,[contenteditable='true'],.carousel,.home-explore-overlay,.full-player,.mini-player,.playlist-modal,.modal"
        )) return false;
        return true;
    }

    document.addEventListener("touchstart", event => {
        if (event.touches.length !== 1 || !isHomePullAllowed(event.target)) {
            homePullTracking = false;
            return;
        }
        homePullStartX = event.touches[0].clientX;
        homePullStartY = event.touches[0].clientY;
        homePullDistance = 0;
        homePullTracking = true;
        homePullClaimed = false;
    }, { passive: true });

    document.addEventListener("touchmove", event => {
        if (!homePullTracking || event.touches.length !== 1) return;
        const touch = event.touches[0];
        const deltaY = touch.clientY - homePullStartY;
        const deltaX = touch.clientX - homePullStartX;
        if (deltaY <= 0) {
            resetHomePullRefresh();
            return;
        }
        if (Math.abs(deltaX) > Math.max(12, deltaY * 0.8)) {
            homePullTracking = false;
            return;
        }
        if (deltaY < 6) return;
        homePullClaimed = true;
        if (event.cancelable) event.preventDefault();
        homePullDistance = Math.min(HOME_PULL_THRESHOLD * 1.55, deltaY * 0.58);
        homePullIndicator.classList.add("is-visible");
        homePullIndicator.classList.toggle("is-ready", homePullDistance >= HOME_PULL_THRESHOLD);
        homePullIndicator.setAttribute("aria-hidden", "false");
        homePullIndicator.style.top = Math.max(8, Math.min(70, homePullDistance - 30)) + "px";
        homePullIndicator.style.opacity = String(Math.min(1, homePullDistance / 35));
        homePullIndicator.querySelector(".makplay-pull-refresh-label").textContent =
            homePullDistance >= HOME_PULL_THRESHOLD ? "Release to refresh" : "Pull to refresh";
    }, { passive: false });

    document.addEventListener("touchend", () => {
        if (!homePullTracking) return;
        const shouldRefresh = homePullClaimed && homePullDistance >= HOME_PULL_THRESHOLD && !state.homeRefreshing;
        homePullTracking = false;
        if (!shouldRefresh) {
            resetHomePullRefresh();
            return;
        }
        homePullIndicator.classList.add("is-visible", "is-loading");
        homePullIndicator.classList.remove("is-ready");
        homePullIndicator.querySelector(".makplay-pull-refresh-label").textContent = "Refreshing Home…";
        homePullIndicator.style.top = "18px";
        homePullIndicator.style.opacity = "1";
        homePullIndicator.style.transform = "translateX(-50%) scale(1)";
        loadHome(true);
    }, { passive: true });

    document.addEventListener("touchcancel", resetHomePullRefresh, { passive: true });

    function updateSearchClearButton() {
        const hasQuery = Boolean($("searchInput").value.trim());
        $("clearSearch").classList.toggle("is-visible", hasQuery);
        $("clearSearch").setAttribute("aria-hidden", String(!hasQuery));
        $("clearSearch").tabIndex = hasQuery ? 0 : -1;
    }
    updateSearchClearButton();
    $("clearSearch").addEventListener("click", () => {
        $("searchInput").value = "";
        clearTimeout(state.searchTimer);
        state.requestId++;
        searchHistoryRequested = true;
        setSearchInputFocused(true);
        updateSearchClearButton();
        renderSearchHistory();
        $("searchInput").focus();
    });

    function setSearchType(type) {
        state.searchType = type;
        const norm = String(type || "all").toLowerCase();
        document.querySelectorAll("[data-search-type]").forEach(button => {
            const btnType = String(button.dataset.searchType || "").toLowerCase();
            const isMatch = btnType === norm ||
                ((norm === "track" || norm === "songs" || norm === "song") && (btnType === "songs" || btnType === "track")) ||
                ((norm === "artist" || norm === "artists") && (btnType === "artists" || btnType === "artist")) ||
                ((norm === "album" || norm === "albums") && (btnType === "albums" || btnType === "album")) ||
                ((norm === "playlist" || norm === "playlists") && (btnType === "playlists" || btnType === "playlist"));
            button.classList.toggle("active", isMatch);
        });
    }

    document.querySelectorAll("[data-search-type]").forEach(btn => {
        btn.addEventListener("click", () => {
            setSearchType(btn.dataset.searchType);
            clearTimeout(state.searchTimer);
            const query = $("searchInput").value.trim();
            if (!query) {
                state.requestId++;
                renderSearchHistory();
                return;
            }
            if (window.__lastSearchData) {
                renderSearchResults(window.__lastSearchData);
            } else {
                runSearch(query);
            }
        });
    });

    function artistIdOf(item) {
        if (!item) return "";
        if (typeof item === "string") return item.replace(/^spotify:artist:/i, "");
        return String(item.id || item.artist_id || item.spotify_id || "").trim() ||
            (item.uri ? String(item.uri).replace(/^spotify:artist:/i, "") : "");
    }

    const artistPlaceholderSvg = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' fill='%23282828'/%3E%3Ccircle cx='32' cy='24' r='12' fill='%23535353'/%3E%3Cpath d='M16 54 C16 42 22 38 32 38 C42 38 48 42 48 54 Z' fill='%23535353'/%3E%3C/svg%3E";

    const artistAvatarCache = new Map();

    function fetchArtistImageAsync(artistId) {
        if (!artistId || artistAvatarCache.has("fetching_" + artistId)) return;
        artistAvatarCache.set("fetching_" + artistId, true);
        api("/getArtist?artist_id=" + encodeURIComponent(artistId))
            .then(data => {
                const cover = catalogArtistPortrait(data);
                if (cover) {
                    artistAvatarCache.set(artistId, cover);
                    document.querySelectorAll('img[data-artist-avatar-id="' + artistId + '"]').forEach(img => {
                        img.src = cover;
                    });
                    try {
                        const history = safeParse(SEARCH_HISTORY_KEY, []);
                        let changed = false;
                        history.forEach(entry => {
                            if (entry && entry.type === "Artist" && entry.id === artistId) {
                                if (entry.cover !== cover) { entry.cover = cover; changed = true; }
                                if (entry.subtitle === "Unknown artist") { entry.subtitle = "Artist"; changed = true; }
                            }
                        });
                        if (changed) appStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(history));
                    } catch {}
                }
            })
            .catch(() => {});
    }

    const SEARCH_HISTORY_KEY = "makplay_search_history";
    const RECENT_SEARCHES_KEY = "makplay_recent_search_queries";
    const MAX_RECENT_SEARCHES = 5;

    function rememberSearchQuery(query) {
        const normalized = String(query || "").trim().replace(/\s+/g, " ");
        if (!normalized) return;
        const searches = safeParse(RECENT_SEARCHES_KEY, []).filter(value => typeof value === "string" && value.trim());
        const deduped = searches.filter(value => value.toLocaleLowerCase() !== normalized.toLocaleLowerCase());
        appStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify([normalized, ...deduped].slice(0, MAX_RECENT_SEARCHES)));
    }

    function openSearchHistoryItem(item, sourceElement = null) {
        if (!item || !item.id) return false;
        const types = { Song: "track", Album: "album", Artist: "artist", Playlist: "playlist" };
        const type = types[item.type];
        if (!type) return false;
        let id = String(item.id || "").trim().split("?")[0].split("#")[0];
        if (id.includes("/")) id = id.split("/").filter(Boolean).pop() || "";
        if (id.includes(":")) id = id.split(":").filter(Boolean).pop() || "";
        if (!id) return false;
        clearTimeout(state.searchTimer);
        if (type === "track") {
            const cover = String(item.cover || placeholderCover);
            const title = String(item.title || "Unknown track");
            playTrack({
                id, spotify_id: id, audio_id: id, uri: "spotify:track:" + id,
                title, name: title, artist: String(item.subtitle || ""),
                cover, preview_cover: cover
            }, { sourceType: "search-history", sourceTitle: "Recent items", motionSource: sourceElement });
            searchHistoryRequested = false;
            return true;
        }
        navigateToItemRoute(type, id);
        return true;
    }
    function isPlaylistSearchItem(item, typeHint = "") {
        const hinted = String(typeHint || "").trim().toLowerCase();
        const rawType = String(item?.type || item?.item_type || item?.media_type || "").trim().toLowerCase();
        const uri = String(item?.uri || item?.spotify_uri || item?.external_urls?.spotify || "").toLowerCase();
        if (hinted.includes("playlist") || rawType.includes("playlist")) return true;
        if (item?.playlist_id || uri.includes("playlist")) return true;
        const hasOwner = Boolean(item?.owner?.display_name || item?.owner?.name || item?.owner_name);
        const trackCount = item?.tracks?.total ?? item?.total_tracks ?? item?.track_count ?? item?.total;
        const hasTrackCount = trackCount !== undefined && trackCount !== null && Number.isFinite(Number(trackCount));
        const hasCover = Boolean(item?.cover || item?.images?.length || item?.image || item?.artwork);
        return hasOwner && hasTrackCount && hasCover && !rawType.includes("album");
    }

    function searchItemType(item, fallback = "") {
        const raw = String(item?.type || item?.item_type || item?.media_type || fallback || "").trim().toLowerCase();
        if (isPlaylistSearchItem(item, raw)) return "Playlist";
        if (raw.includes("album")) return "Album";
        if (raw.includes("artist")) return "Artist";
        if (raw.includes("playlist")) return "Playlist";
        return "Song";
    }

    function rememberSearchItem(item, query, fallbackType = "") {
        const type = isPlaylistSearchItem(item, fallbackType) ? "Playlist" : searchItemType(item, fallbackType);
        const routeType = ({ Song: "track", Album: "album", Artist: "artist", Playlist: "playlist" })[type];
        const itemId = (type === "Artist") ? artistIdOf(item) : (routeType ? spotifyEntityIdOf(item, routeType) : "");
        if (!itemId) return;

        let subtitle = "";
        let cover = "";
        if (type === "Song") {
            subtitle = artistOf(item);
            cover = coverOf(item);
        } else if (type === "Artist") {
            subtitle = "Artist";
            cover = artistAvatarCache.get(itemId) || catalogEntityCover(item) || coverOf(item) || "";
        } else if (type === "Album") {
            const yr = item.release_date ? String(item.release_date).slice(0, 4) : "";
            const art = catalogEntityArtist(item) || artistOf(item);
            subtitle = [yr, art !== "Unknown artist" ? art : "Album"].filter(Boolean).join(" • ");
            cover = catalogEntityCover(item) || coverOf(item) || "";
        } else if (type === "Playlist") {
            subtitle = item.description || (item.owner?.display_name ? "De " + item.owner.display_name : "Playlist");
            cover = catalogEntityCover(item) || coverOf(item) || "";
        } else {
            subtitle = item.description || artistOf(item);
            cover = coverOf(item);
        }

        const entry = {
            id: itemId, query: String(query || titleOf(item)), title: titleOf(item),
            subtitle,
            ownerName: item?.owner?.display_name || item?.owner?.name || item?.owner_name || "",
            description: String(item?.description || "").slice(0, 180),
            totalTracks: Number(item?.tracks?.total ?? item?.total_tracks ?? item?.track_count ?? 0) || 0,
            type, cover
        };
        const history = safeParse(SEARCH_HISTORY_KEY, []).filter(x =>
            x && typeof x === "object" && !(itemId && String(x.id || "") === itemId && String(x.type || "") === type)
        );
        appStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify([entry, ...history].slice(0, 6)));
    }
    let searchHistoryRequested = false;
    let searchHistorySelectionPending = false;
    let searchInputFocused = false;

    function actuallyPlayingTrackId() {
        const trackId = String(idOf(state.current) || "");
        return trackId &&
            state.isPlaying &&
            activePlaybackStarted &&
            audio &&
            !audio.paused &&
            !audio.ended &&
            activeAudioSourceTrackId === trackId
            ? trackId
            : "";
    }

    function syncSearchPlayingHighlight(root = document) {
        const playingTrackId = actuallyPlayingTrackId();
        root.querySelectorAll(".search-row").forEach(row => {
            const isTrack = row.dataset.searchTrack === "1";
            const rowTrackId = String(row.dataset.searchId || "");
            row.classList.toggle(
                "is-current-track",
                Boolean(playingTrackId && isTrack && rowTrackId && rowTrackId === playingTrackId)
            );
        });
    }

    function renderSearchHistory() {
        const history = safeParse(SEARCH_HISTORY_KEY, [])
            .filter(item => item && typeof item === "object" && item.title).slice(0, 6);
        const recentSearches = safeParse(RECENT_SEARCHES_KEY, [])
            .filter(item => typeof item === "string" && item.trim()).slice(0, MAX_RECENT_SEARCHES);
        const query = $("searchInput").value.trim();
        if (state.view !== "searchView" || query) return;

        const itemsMarkup = history.length
            ? history.map((item, index) => {
                const isArtist = item.type === "Artist";
                let cover = isCatalogArtwork(item.cover) ? item.cover : "";
                if (isArtist) {
                    cover = cover || artistAvatarCache.get(item.id) || artistPlaceholderSvg;
                    if (!artistAvatarCache.has(item.id)) {
                        fetchArtistImageAsync(item.id);
                    }
                } else {
                    cover = cover || placeholderCover;
                }

                let subtitle = item.subtitle || "";
                if (isArtist && (!subtitle || subtitle === "Unknown artist")) {
                    subtitle = "Artist";
                }

                const artistAttr = isArtist ? ' data-artist-avatar-id="' + esc(item.id) + '"' : '';
                const imgClass = isArtist ? 'search-artist-avatar' : '';
                const fallbackSvg = isArtist ? artistPlaceholderSvg : 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 48 48\'%3E%3Crect width=\'48\' height=\'48\' fill=\'%23282828\'/%3E%3C/svg%3E';

                return '<div class="search-row-wrap"><button type="button" class="search-row' +
                    '" data-search-track="' + (item.type === "Song" ? "1" : "0") +
                    '" data-search-id="' + esc(item.id) + '" data-search-history-index="' + index + '">' +
                    '<img src="' + esc(cover) + '" class="' + imgClass + '"' + artistAttr + ' alt="" loading="lazy" onerror="this.onerror=null;this.src=\'' + esc(fallbackSvg) + '\'">' +
                    '<span class="meta"><span class="name">' + esc(item.title) +
                    '</span><span class="desc">' + esc(subtitle) +
                    '</span></span><span class="type-pill">' + esc(item.type) +
                    '</span></button><button type="button" class="search-history-remove" data-remove-search-history="' +
                    index + '" aria-label="Remove ' + esc(item.title) + ' from recent items">×</button></div>';
            }).join("")
            : '<div class="search-history-empty">Songs, artists, albums and playlists you open will appear here.</div>';

        const searchesMarkup = '<section class="recent-searches"><div class="search-history-heading">' +
            '<strong>Recent searches</strong><button type="button" data-clear-recent-searches' +
            (recentSearches.length ? '' : ' disabled') + '>Clear</button></div>' +
            (recentSearches.length
                ? '<div class="recent-search-list">' + recentSearches.map((query, index) =>
                    '<div class="recent-search-row"><button type="button" class="recent-search-query" data-recent-search-index="' +
                    index + '"><span class="recent-search-icon" aria-hidden="true">⌕</span><span class="recent-search-text">' +
                    esc(query) + '</span></button><button type="button" class="recent-search-remove" data-remove-recent-search="' +
                    index + '" aria-label="Remove recent search ' + esc(query) + '">×</button></div>').join("") + '</div>'
                : '<div class="search-history-empty">Your recent searches will appear here.</div>') +
            '<button type="button" class="show-recent-items" data-show-recent-items>Show recent items</button></section>';

        $("searchResults").innerHTML =
            '<div class="search-history"><div class="search-history-heading"><strong>Recent items</strong>' +
            (history.length ? '<button type="button" data-clear-search-history>Clear all</button>' : '') +
            '</div><div class="search-list">' + itemsMarkup + '</div></div>' + searchesMarkup;
        $("searchResults").classList.toggle("search-input-active", searchInputFocused);
        syncSearchPlayingHighlight($("searchResults"));

        $("searchResults").querySelectorAll("[data-search-history-index]").forEach(btn => btn.addEventListener("click", () => {
            const item = history[Number(btn.dataset.searchHistoryIndex)];
            if (item) openSearchHistoryItem(item, btn);
        }));
        // Removal is handled once by the shared pointer-safe handler below.
        // Handle taps before the browser can blur the search input and replace
        // this panel. This is deliberately pointerdown-driven for Android/mobile.
        let recentSearchHandledAt = 0;
        $("searchResults").querySelectorAll("[data-recent-search-index]").forEach(btn => {
            let startX = 0;
            let startY = 0;
            let pointerId = null;
            let moved = false;
            const selectRecentSearch = event => {
                if (event) {
                    event.preventDefault();
                    event.stopPropagation();
                    event.stopImmediatePropagation();
                }
                const query = String(btn.querySelector(".recent-search-text")?.textContent || "").trim();
                searchHistorySelectionPending = false;
                if (!query) return;
                searchHistoryRequested = false;
                const input = $("searchInput");
                input.value = query;
                updateSearchClearButton();
                setSearchInputFocused(false);
                $("searchResults").classList.remove("search-input-active");
                recentSearchHandledAt = Date.now();
                // Dispatch the established input event so normal loading/debounce/API
                // behavior remains the single search path.
                input.dispatchEvent(new Event("input", { bubbles: true }));
                input.blur();
            };
            btn.addEventListener("pointerdown", event => {
                pointerId = event.pointerId;
                startX = event.clientX;
                startY = event.clientY;
                moved = false;
                searchHistorySelectionPending = true;
            }, { passive: true });
            btn.addEventListener("pointermove", event => {
                if (pointerId !== event.pointerId) return;
                if (Math.abs(event.clientX - startX) > 12 || Math.abs(event.clientY - startY) > 12) {
                    moved = true;
                }
            }, { passive: true });
            btn.addEventListener("pointerup", event => {
                if (pointerId !== event.pointerId) return;
                const distance = Math.hypot(event.clientX - startX, event.clientY - startY);
                pointerId = null;
                if (moved || distance > 12) {
                    searchHistorySelectionPending = false;
                    return;
                }
                selectRecentSearch(event);
            }, { passive: false });
            btn.addEventListener("pointercancel", () => {
                pointerId = null;
                moved = true;
                searchHistorySelectionPending = false;
            });
            btn.addEventListener("click", event => {
                // Pointer taps are handled on pointerup so the action survives mobile
                // blur timing; click remains for keyboard/assistive activation.
                if (Date.now() - recentSearchHandledAt < 900) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                if (event.detail === 0) selectRecentSearch(event);
            });
        });
        const bindHistoryAction = (btn, action) => {
            let startX = 0;
            let startY = 0;
            let pointerId = null;
            let moved = false;
            let handledAt = 0;
            btn.addEventListener("pointerdown", event => {
                pointerId = event.pointerId;
                startX = event.clientX;
                startY = event.clientY;
                moved = false;
                event.preventDefault();
                event.stopPropagation();
            }, { passive: false });
            btn.addEventListener("pointermove", event => {
                if (pointerId !== event.pointerId) return;
                if (Math.abs(event.clientX - startX) > 12 || Math.abs(event.clientY - startY) > 12) moved = true;
            }, { passive: true });
            btn.addEventListener("pointerup", event => {
                if (pointerId !== event.pointerId) return;
                const distance = Math.hypot(event.clientX - startX, event.clientY - startY);
                pointerId = null;
                if (moved || distance > 12) return;
                event.preventDefault();
                event.stopPropagation();
                handledAt = Date.now();
                action();
            }, { passive: false });
            btn.addEventListener("pointercancel", () => { pointerId = null; moved = true; });
            btn.addEventListener("click", event => {
                event.preventDefault();
                event.stopPropagation();
                if (Date.now() - handledAt < 900) return;
                if (event.detail === 0) action();
            });
        };
        $("searchResults").querySelectorAll("[data-remove-recent-search]").forEach(btn => {
            bindHistoryAction(btn, () => {
                const list = safeParse(RECENT_SEARCHES_KEY, []).filter(value => typeof value === "string" && value.trim());
                list.splice(Number(btn.dataset.removeRecentSearch), 1);
                appStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(list.slice(0, MAX_RECENT_SEARCHES)));
                renderSearchHistory();
            });
        });
        const clearRecentSearches = $("searchResults").querySelector("[data-clear-recent-searches]");
        if (clearRecentSearches) {
            bindHistoryAction(clearRecentSearches, () => {
                appStorage.removeItem(RECENT_SEARCHES_KEY);
                renderSearchHistory();
            });
        }
        const clearHistory = $("searchResults").querySelector("[data-clear-search-history]");
        if (clearHistory) {
            bindHistoryAction(clearHistory, () => {
                appStorage.removeItem(SEARCH_HISTORY_KEY);
                renderSearchHistory();
            });
        }
        $("searchResults").querySelectorAll("[data-remove-search-history]").forEach(btn => {
            bindHistoryAction(btn, () => {
                const items = safeParse(SEARCH_HISTORY_KEY, []).filter(item => item && typeof item === "object" && item.title);
                items.splice(Number(btn.dataset.removeSearchHistory), 1);
                if (items.length) {
                    appStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(items.slice(0, 6)));
                } else {
                    appStorage.removeItem(SEARCH_HISTORY_KEY);
                }
                // Keep search open and render the same empty state as Clear all.
                renderSearchHistory();
            });
        });

        const showRecentItems = $("searchResults").querySelector("[data-show-recent-items]");
        if (showRecentItems) {
            showRecentItems.addEventListener("pointerdown", event => event.preventDefault());
            showRecentItems.addEventListener("click", () => {
                $("searchInput").value = "";
                searchHistoryRequested = false;
                setSearchInputFocused(false);
                $("searchInput").blur();
                state.requestId++;
                clearTimeout(state.searchTimer);
                renderSearchHistory();
            });
        }
    }

    const searchBox = $("searchInput").closest(".search-box");
    function setSearchInputFocused(focused) {
        searchInputFocused = Boolean(focused);
        searchBox?.classList.toggle("is-focused", searchInputFocused);
        $("searchResults").classList.toggle("search-input-active", searchInputFocused);
    }
    $("searchInput").addEventListener("focus", () => {
        searchHistorySelectionPending = false;
        searchHistoryRequested = !$("searchInput").value.trim();
        setSearchInputFocused(true);
        if (!$("searchInput").value.trim()) renderSearchHistory();
    });
    $("searchInput").addEventListener("click", () => {
        if (!$("searchInput").value.trim()) {
            searchHistoryRequested = true;
            setSearchInputFocused(true);
            renderSearchHistory();
        }
    });
    $("searchInput").addEventListener("blur", () => {
        setSearchInputFocused(false);
        setTimeout(() => {
            if (!searchHistorySelectionPending && state.view === "searchView" && !$("searchInput").value.trim()) {
                searchHistoryRequested = false;
                renderSearchHistory();
            }
        }, 120);
    });
    $("searchInput").addEventListener("keydown", event => {
        if (event.key === "Enter") {
            $("searchInput").blur();
            setSearchInputFocused(false);
        }
    });
    $("searchResults").addEventListener("touchmove", () => {
        if (searchInputFocused) {
            $("searchInput").blur();
            setSearchInputFocused(false);
        }
    }, { passive: true });
    $("searchInput").addEventListener("input", () => {
        clearTimeout(state.searchTimer);
        const q = $("searchInput").value.trim();
        updateSearchClearButton();
        if (!q) {
            state.requestId++;
            searchHistoryRequested = searchInputFocused;
            renderSearchHistory();
            return;
        }
        searchHistoryRequested = false;
        $("searchResults").classList.remove("search-input-active");
        $("searchResults").innerHTML = '<div class="empty-state loading-sheen">Searching the catalog…</div>';
        state.searchTimer = setTimeout(() => runSearch(q), 280);
    });

    async function runSearch(query) {
        const normalizedQuery = String(query || "").trim();
        if (!normalizedQuery) {
            state.requestId++;
            renderSearchHistory();
            return;
        }
        const request = ++state.requestId;
        $("searchResults").classList.remove("search-input-active");
        try {
            const data = await api("/search?q=" + encodeURIComponent(normalizedQuery) + "&limit=30&offset=0");
            if (request !== state.requestId) return;
            window.__lastSearchData = data || {};
            window.__lastSearchQuery = normalizedQuery;
            rememberSearchQuery(normalizedQuery);
            renderSearchResults(data);
        } catch (err) {
            if (request !== state.requestId) return;
            $("searchResults").innerHTML = '<div class="empty-state">Search failed. Check the API connection and try again.</div>';
        }
    }

    function artistAvatarOf(item, searchData) {
        const id = artistIdOf(item);
        if (id && artistAvatarCache.has(id)) {
            return artistAvatarCache.get(id);
        }
        const direct = catalogEntityCover(item) || coverOf(item);
        if (isCatalogArtwork(direct)) {
            if (id) artistAvatarCache.set(id, direct);
            return direct;
        }
        const artistName = String(titleOf(item) || "").toLowerCase().trim();
        if (searchData && artistName) {
            const pool = [
                ...(Array.isArray(searchData.tracks) ? searchData.tracks : []),
                ...(Array.isArray(searchData.albums) ? searchData.albums : []),
                ...(Array.isArray(searchData.items) ? searchData.items : [])
            ];
            const match = pool.find(c => {
                const art = String(artistOf(c) || "").toLowerCase();
                return art === artistName || (art.includes(artistName) && artistName.length > 2);
            });
            if (match) {
                const fallback = catalogEntityCover(match) || coverOf(match);
                if (isCatalogArtwork(fallback)) {
                    if (id) {
                        artistAvatarCache.set(id, fallback);
                        fetchArtistImageAsync(id);
                    }
                    return fallback;
                }
            }
        }
        if (id) fetchArtistImageAsync(id);
        return artistPlaceholderSvg;
    }

    function isSearchItemPrimaryMatch(item, query) {
        if (!query) return true;
        const q = query.toLowerCase().trim();
        const title = String(titleOf(item) || "").toLowerCase().trim();
        const artist = String(artistOf(item) || "").toLowerCase().trim();
        const albumName = String(item?.album?.name || item?.name || "").toLowerCase().trim();

        if (title === q || title.includes(q) || q.includes(title)) return true;
        if (artist && artist !== "unknown artist" && (artist.includes(q) || q.includes(artist))) return true;
        if (albumName && (albumName.includes(q) || q.includes(albumName))) return true;
        if (Array.isArray(item?.artists)) {
            if (item.artists.some(a => {
                const name = String(a?.name || "").toLowerCase().trim();
                return name && (name.includes(q) || q.includes(name));
            })) return true;
        }
        return false;
    }

    function renderSearchRow(item, contextType) {
        const detectedType = searchItemType(item, contextType === "all" ? "" : contextType);
        const itemType = isPlaylistSearchItem(item, detectedType) ? "Playlist" : detectedType;
        const isTrack = itemType === "Song";
        const isArtist = itemType === "Artist" || String(item?.type).toLowerCase() === "artist" || contextType === "artist";
        const entityId = isArtist ? artistIdOf(item) : String(idOf(item) || item?.id || "");
        const tunedOut = isTrack && isHiddenTrack(item);
        const tunedOutDays = tunedOut ? hiddenTrackDaysRemaining(item) : 0;
        const image = isArtist ? artistAvatarOf(item, window.__lastSearchData) : (catalogEntityCover(item) || coverOf(item) || placeholderCover);

        let subtitle = "";
        if (isTrack) {
            subtitle = artistOf(item) + (item.album?.name ? " • " + item.album.name : "");
        } else if (isArtist) {
            subtitle = "Artist";
        } else if (itemType === "Album") {
            const yr = item.release_date ? String(item.release_date).slice(0, 4) : "";
            const art = catalogEntityArtist(item) || artistOf(item);
            subtitle = [yr, art !== "Unknown artist" ? art : "Album"].filter(Boolean).join(" • ");
        } else if (itemType === "Playlist") {
            subtitle = item.description || (item.owner?.display_name ? "De " + item.owner.display_name : "Playlist");
        } else {
            subtitle = item.description || artistOf(item);
        }

        const artistAttr = isArtist ? ' data-artist-avatar-id="' + esc(entityId) + '"' : '';
        const imgClass = isArtist ? 'search-artist-avatar' : '';
        const fallbackOnerror = isArtist ? artistPlaceholderSvg : placeholderCover;

        return '<div class="search-row-wrap' + (tunedOut ? ' search-row-wrap-tuned-out' : '') + '"><button class="search-row' + (tunedOut ? ' search-row-tuned-out' : '') + '" data-search-id="' + esc(entityId) + '" data-search-type-label="' + esc(isArtist ? "Artist" : itemType) + '" data-search-track="' + (isTrack ? "1" : "0") + '">' +
            '<img src="' + esc(image) + '" class="' + imgClass + '"' + artistAttr + ' alt="" loading="lazy" onerror="this.onerror=null;this.src=\'' + esc(fallbackOnerror) + '\'">' +
            '<span class="meta"><span class="name">' + esc(titleOf(item)) + '</span><span class="desc">' + esc(subtitle) + '</span>' +
            (tunedOut ? '<span class="tuned-out-note"><span class="tuned-out-badge">Not interested</span><span>Manual play only · auto-restores in ' + tunedOutDays + 'd</span></span>' : '') +
            '</span><span class="type-pill">' + esc(isArtist ? "Artist" : itemType) + '</span></button>' +
            '<button type="button" class="search-item-menu" data-item-menu="' + esc(entityId) + '" data-item-menu-type="' + esc(isArtist ? "Artist" : itemType) + '" aria-label="More options for ' + esc(titleOf(item)) + '" title="More options">•••</button></div>';
    }

    function renderSearchResults(data) {
        const rawType = String(state.searchType || "all").toLowerCase();
        const type = (rawType === "songs" || rawType === "tracks" || rawType === "song") ? "track" :
            (rawType === "artists" || rawType === "artist") ? "artist" :
            (rawType === "albums" || rawType === "album") ? "album" :
            (rawType === "playlists" || rawType === "playlist") ? "playlist" : "all";
        const all = Array.isArray(data?.items) ? data.items : [
            ...(Array.isArray(data?.tracks) ? data.tracks : []),
            ...(Array.isArray(data?.albums) ? data.albums : []),
            ...(Array.isArray(data?.artists) ? data.artists : []),
            ...(Array.isArray(data?.playlists) ? data.playlists : [])
        ];
        const typedKey = type === "track" ? "tracks" : type === "album" ? "albums" :
            type === "artist" ? "artists" : type === "playlist" ? "playlists" : "";
        const typed = typedKey && Array.isArray(data?.[typedKey]) ? data[typedKey] : [];
        const source = type === "all" ? all : typed.length ? typed : all.filter(item => {
            const rawItemType = String(item?.type || item?.item_type || item?.media_type || "").toLowerCase();
            if (type === "playlist") return isPlaylistSearchItem(item, "") || rawItemType.includes("playlist");
            const expected = type === "track" ? "Song" : type[0].toUpperCase() + type.slice(1);
            if (rawItemType) return searchItemType(item, "") === expected;
            if (type === "album") return Boolean(item?.album_id || item?.album_type || item?.total_tracks != null || item?.artists?.length);
            if (type === "artist") return Boolean(item?.artist_id || item?.followers || item?.genres?.length || item?.top_tracks);
            return Boolean(item?.audio_id || item?.track_id || item?.duration_ms || item?.preview_url);
        });

        if (!source.length) {
            $("searchResults").innerHTML = '<div class="empty-state">Nothing here yet. Try another search.</div>';
            return;
        }

        // Prefetch artist avatars in the background as soon as search data arrives
        if (Array.isArray(data?.artists)) {
            data.artists.forEach(art => {
                const aId = artistIdOf(art);
                if (aId) fetchArtistImageAsync(aId);
            });
        }

        const query = String($("searchInput")?.value || "").trim().toLowerCase();

        // Deduplicate source items
        const seenIds = new Set();
        const uniqueSource = [];
        for (const item of source) {
            const isArt = (type === "artist") || item?.type === "artist";
            const id = isArt ? artistIdOf(item) : String(idOf(item) || titleOf(item));
            if (!id || !seenIds.has(id)) {
                if (id) seenIds.add(id);
                uniqueSource.push(item);
            }
        }

        let primaryItems = [];
        let similarItems = [];
        for (const item of uniqueSource) {
            if (isSearchItemPrimaryMatch(item, query)) {
                primaryItems.push(item);
            } else {
                similarItems.push(item);
            }
        }

        if (!primaryItems.length) {
            primaryItems = similarItems;
            similarItems = [];
        }

        let mainSectionTitle = "";
        let similarSectionTitle = "Similar artists";
        if (type === "all") {
            mainSectionTitle = "Top results";
            similarSectionTitle = "Similar artists";
        } else if (type === "artist") {
            mainSectionTitle = "Artists";
            similarSectionTitle = "Similar artists";
        } else if (type === "track") {
            mainSectionTitle = "Songs";
            similarSectionTitle = "Related songs";
        } else if (type === "album") {
            mainSectionTitle = "Albums";
            similarSectionTitle = "Related albums";
        } else if (type === "playlist") {
            mainSectionTitle = "Playlists";
            similarSectionTitle = "Otras playlists";
        }

        let html = '<div class="search-section"><h3>' + esc(mainSectionTitle) + '</h3><div class="search-list">' +
            primaryItems.map(item => renderSearchRow(item, type)).join("") +
            '</div></div>';

        if (similarItems.length) {
            html += '<div class="search-section search-similar-section"><h3>' + esc(similarSectionTitle) + '</h3><div class="search-list">' +
                similarItems.map(item => renderSearchRow(item, type)).join("") +
                '</div></div>';
        }

        $("searchResults").innerHTML = html;
        syncSearchPlayingHighlight($("searchResults"));

        const allItems = [...primaryItems, ...similarItems];

        $("searchResults").querySelectorAll("[data-search-track='1']").forEach(btn => {
            btn.addEventListener("click", () => {
                $("searchInput")?.blur();
                setSearchInputFocused(false);
                const item = allItems.find(candidate => String(artistIdOf(candidate) || idOf(candidate) || candidate.id) === btn.dataset.searchId);
                if (!item) return;
                const queryText = $("searchInput").value.trim();
                rememberSearchItem(item, queryText, btn.dataset.searchTypeLabel);
                if (btn.dataset.searchTypeLabel === "Song") {
                    playTrack(item, { sourceType: "search", sourceTitle: queryText, motionSource: btn });
                } else {
                    showToast(btn.dataset.searchTypeLabel + " details are coming soon.");
                }
            });
        });

        $("searchResults").querySelectorAll("[data-item-menu]").forEach(btn => {
            btn.addEventListener("click", event => {
                event.stopPropagation();
                $("searchInput")?.blur();
                setSearchInputFocused(false);
                const pool = [...(data?.items || []), ...(data?.tracks || []), ...(data?.albums || []), ...(data?.artists || []), ...(data?.playlists || [])];
                const item = pool.find(x => String(artistIdOf(x) || idOf(x) || x.id) === btn.dataset.itemMenu) || allItems.find(x => String(artistIdOf(x) || idOf(x) || x.id) === btn.dataset.itemMenu);
                if (item) openItemActions(item, btn.dataset.itemMenuType);
            });
        });

        $("searchResults").querySelectorAll("[data-search-track='0']").forEach(btn => btn.addEventListener("click", () => {
            $("searchInput")?.blur();
            setSearchInputFocused(false);
            const pool = [...(data?.items || []), ...(data?.tracks || []), ...(data?.albums || []), ...(data?.artists || []), ...(data?.playlists || [])];
            const item = pool.find(x => String(artistIdOf(x) || idOf(x) || x.id) === btn.dataset.searchId) || allItems.find(x => String(artistIdOf(x) || idOf(x) || x.id) === btn.dataset.searchId);
            if (item) {
                const routeType = isPlaylistSearchItem(item, btn.dataset.searchTypeLabel) ? "Playlist" : searchItemType(item, btn.dataset.searchTypeLabel);
                rememberSearchItem(item, $("searchInput").value.trim(), routeType);
                renderSearchEntityDetail(item, routeType);
            }
        }));
    }


    const REMOTE_PLAYLIST_PAGE_SIZE = 50;
    const playlistTrackPageCache = new Map();
    const playlistPagePromises = new Map();
    // Reuse the initial playlist page fetched while resolving a direct URL.
    const routePlaylistInitialPages = new Map();
    const remoteLibraryPagePromises = new Map();
    let remoteQueueContext = null;
    let remoteQueueContextId = 0;
    let activePlaylistScrollObserver = null;
    let remotePlaylistBrowse = {
        requestId: 0, item: null, playlistId: "", tracks: [], total: 0, offset: 0,
        loading: false, hasMore: false, error: "", savedPlaylistId: "", pagePromise: null
    };

    function remotePlaylistId(item) {
        const raw = String(item?.playlist_id || item?.id || item?.uri || "");
        if (!raw) return "";
        if (raw.startsWith("http")) return raw.split("?")[0].split("/").filter(Boolean).pop() || "";
        return raw.includes(":") ? raw.split(":").filter(Boolean).pop() || "" : raw;
    }

    function normalizePlaylistItem(entry) {
        const raw = entry?.track || entry?.itemV2?.data || entry;
        if (!raw || typeof raw !== "object") return null;
        // Spotify URI/URL is authoritative; never let a stale audio_id override it.
        const id = spotifyTrackIdOf(raw);
        if (!id) return null;
        return normalizeTrack({
            ...raw,
            id,
            spotify_id: id,
            audio_id: id,
            uri: "spotify:track:" + id,
            title: raw.title || raw.name || "Unknown song",
            artist: raw.artist || artistOf(raw),
            cover: raw.cover || raw.preview_cover || raw.album?.images?.[0]?.url || raw.images?.[0]?.url || "",
            preview_cover: raw.preview_cover || raw.cover || raw.album?.images?.[0]?.url || raw.images?.[0]?.url || ""
        });
    }

    async function fetchPlaylistTrackPage(playlistId, offset) {
        const requestKey = String(playlistId) + ":" + Math.max(0, Number(offset) || 0);
        if (playlistPagePromises.has(requestKey)) return playlistPagePromises.get(requestKey);
        const promise = fetchPlaylistTrackPageUnshared(playlistId, offset);
        playlistPagePromises.set(requestKey, promise);
        try { return await promise; }
        finally { if (playlistPagePromises.get(requestKey) === promise) playlistPagePromises.delete(requestKey); }
    }

    async function fetchPlaylistTrackPageUnshared(playlistId, offset) {
        const key = String(playlistId);
        const routePageKey = key + ":" + Math.max(0, Number(offset) || 0);
        if (routePlaylistInitialPages.has(routePageKey)) {
            const data = routePlaylistInitialPages.get(routePageKey);
            routePlaylistInitialPages.delete(routePageKey);
            const returned = Array.isArray(data?.items) ? data.items : [];
            const total = Math.max(returned.length + offset, Number(data?.total || data?.tracks?.total) || 0);
            return {
                tracks: returned.map(normalizePlaylistItem).filter(Boolean),
                rawCount: returned.length,
                total,
                hasMore: returned.length > 0 && offset + returned.length < total,
                pageLimitReached: false
            };
        }
        const cached = playlistTrackPageCache.get(key);
        if (cached) {
            if (offset >= cached.items.length) {
                return { tracks: [], rawCount: 0, total: cached.total, hasMore: false, pageLimitReached: cached.items.length < cached.total };
            }
            const rawPage = cached.items.slice(offset, offset + REMOTE_PLAYLIST_PAGE_SIZE);
            return {
                tracks: rawPage.map(normalizePlaylistItem).filter(Boolean),
                rawCount: rawPage.length,
                total: cached.total,
                hasMore: offset + rawPage.length < Math.min(cached.total, cached.items.length),
                pageLimitReached: offset + rawPage.length >= cached.items.length && cached.items.length < cached.total
            };
        }

        const data = await api("/getPlaylistItem?playlist_id=" + encodeURIComponent(key) +
            "&limit=" + REMOTE_PLAYLIST_PAGE_SIZE + "&offset=" + Math.max(0, Number(offset) || 0));
        const returned = Array.isArray(data?.items) ? data.items : [];
        const total = Math.max(returned.length + offset, Number(data?.total || data?.tracks?.total) || 0);
        if (returned.length > REMOTE_PLAYLIST_PAGE_SIZE) {
            playlistTrackPageCache.set(key, { items: returned, total });
            const rawPage = returned.slice(offset, offset + REMOTE_PLAYLIST_PAGE_SIZE);
            return {
                tracks: rawPage.map(normalizePlaylistItem).filter(Boolean),
                rawCount: rawPage.length,
                total,
                hasMore: offset + rawPage.length < Math.min(total, returned.length),
                pageLimitReached: offset + rawPage.length >= returned.length && returned.length < total
            };
        }
        return {
            tracks: returned.map(normalizePlaylistItem).filter(Boolean),
            rawCount: returned.length,
            total,
            hasMore: returned.length > 0 && offset + returned.length < total,
            pageLimitReached: false
        };
    }

    function disconnectPlaylistScrollObserver() {
        if (activePlaylistScrollObserver) activePlaylistScrollObserver.disconnect();
        activePlaylistScrollObserver = null;
    }

    function bindPlaylistScrollSentinel(sentinel, onIntersect) {
        disconnectPlaylistScrollObserver();
        if (!sentinel || !("IntersectionObserver" in window)) return;
        activePlaylistScrollObserver = new IntersectionObserver(entries => {
            if (entries.some(entry => entry.isIntersecting)) onIntersect();
        }, { root: null, rootMargin: "440px 0px", threshold: 0 });
        activePlaylistScrollObserver.observe(sentinel);
    }

    function remotePlaylistTrackRow(track, index, currentId = "") {
        const id = String(idOf(track));
        const current = id === String(currentId);
        return '<article class="remote-playlist-track' + (current ? ' is-current' : '') + '">' +
            '<button type="button" class="remote-play-row" data-remote-play-id="' + esc(id) + '" aria-label="Play ' + esc(titleOf(track)) + '">' +
            '<span class="remote-track-index">' + (current && state.isPlaying ? '♫' : String(index + 1)) + '</span>' +
            '<span class="remote-track-art"><img src="' + esc(coverOf(track)) + '" alt="" loading="lazy"><span class="remote-track-playmark">▶</span></span>' +
            '<span class="remote-track-copy"><strong>' + esc(titleOf(track)) + '</strong><small>' + esc(artistOf(track)) + '</small></span>' +
            '</button>' +
            '<button type="button" class="track-context-menu remote-track-menu" data-track-context="' + esc(id) + '" aria-label="More actions for ' + esc(titleOf(track)) + '" title="Track actions">•••</button>' +
            '</article>';
    }

    function updateRemotePlaylistCount() {
        const root = $("searchResults");
        const count = root.querySelector("[data-remote-track-count]");
        if (count) count.textContent = remotePlaylistBrowse.total
            ? remotePlaylistBrowse.tracks.length + " loaded · " + remotePlaylistBrowse.total + " songs"
            : remotePlaylistBrowse.tracks.length + (remotePlaylistBrowse.tracks.length === 1 ? " song" : " songs");
        const headingCount = root.querySelector("[data-remote-loaded-count]");
        if (headingCount) headingCount.textContent = String(remotePlaylistBrowse.tracks.length);
    }

    function updateRemotePlaylistFooter() {
        const root = $("searchResults");
        const footer = root.querySelector("[data-remote-playlist-sentinel]");
        if (!footer) return;
        footer.innerHTML = remotePlaylistBrowse.loading
            ? '<span class="remote-page-spinner" aria-hidden="true"></span><span>Loading the next 50 songs…</span>'
            : remotePlaylistBrowse.error
                ? '<span class="remote-page-error">Couldn’t load the next tracks.</span><button type="button" data-remote-retry>Retry</button>'
                : remotePlaylistBrowse.hasMore
                    ? '<span class="remote-page-hint">Keep listening — more tracks ahead</span>'
                    : '<span class="remote-page-end">You’re at the end of the available tracklist.</span>';
        footer.classList.toggle("is-loading", remotePlaylistBrowse.loading);
        footer.classList.toggle("has-error", Boolean(remotePlaylistBrowse.error));
        updateRemotePlaylistCount();
    }

    function remotePlaylistArtworkMarkup(item, tracks) {
        const covers = uniqueTracks(tracks).slice(0, 4).map(coverOf);
        const sources = covers.length ? covers : [coverOf(item)];
        return sources.map(src => '<img class="remote-playlist-cover" src="' + esc(src) + '" alt="" loading="lazy">').join("");
    }


    function activateRemoteQueueContext(options) {
        const tracks = uniqueTracks(options.tracks || []);
        const total = Math.max(tracks.length, Number(options.total) || 0);
        const offset = Math.max(tracks.length, Number(options.offset) || 0);
        remoteQueueContext = {
            id: ++remoteQueueContextId,
            playlistId: String(options.playlistId || ""),
            item: options.item || {},
            offset, total,
            hasMore: Boolean(options.hasMore) && offset < total,
            tracksSeen: new Set(tracks.map(track => String(idOf(track)))),
            shuffle: options.shuffle === true,
            savedPlaylistId: options.savedPlaylistId || "",
            loading: false, pagePromise: null, error: ""
        };
        return remoteQueueContext;
    }

    function appendNewRemoteTracksToQueue(context, tracks, options = {}) {
        if (remoteQueueContext !== context || !tracks.length) return null;
        const uniqueNewTracks = uniqueTracks(tracks).filter(track => !context.tracksSeen.has(String(idOf(track))));
        uniqueNewTracks.forEach(track => context.tracksSeen.add(String(idOf(track))));
        if (!uniqueNewTracks.length) return null;
        const ordered = context.shuffle ? shuffleArray(uniqueNewTracks) : uniqueNewTracks;
        if (options.preserveUpcoming) {
            const existing = uniqueTracks(state.queue);
            const currentIndex = existing.findIndex(track => String(idOf(track)) === String(idOf(state.current)));
            const upcoming = currentIndex >= 0 ? existing.slice(currentIndex + 1) : existing.filter(track => String(idOf(track)) !== String(idOf(state.current)));
            state.queue = uniqueTracks([state.current, ...upcoming, ...ordered]).slice(0, REMOTE_PLAYLIST_PAGE_SIZE + 6);
        } else {
            state.queue = uniqueTracks([state.current, ...ordered]).slice(0, REMOTE_PLAYLIST_PAGE_SIZE + 1);
        }
        save();
        renderQueue();
        const mini = $("miniPlayer");
        if (mini) {
            mini.classList.remove("queue-extended");
            void mini.offsetWidth;
            mini.classList.add("queue-extended");
        }
        return ordered[0] || null;
    }

    function adoptAlreadyLoadedRemoteTracks(context, options = {}) {
        if (remoteQueueContext !== context || remotePlaylistBrowse.playlistId !== context.playlistId) return null;
        const loaded = uniqueTracks(remotePlaylistBrowse.tracks).filter(track => !context.tracksSeen.has(String(idOf(track))));
        if (!loaded.length) return null;
        const nextTrack = appendNewRemoteTracksToQueue(context, loaded, options);
        context.offset = Math.max(context.offset, remotePlaylistBrowse.offset);
        context.total = Math.max(context.total, Number(remotePlaylistBrowse.total) || 0, context.offset);
        context.hasMore = Boolean(remotePlaylistBrowse.hasMore) && context.offset < context.total;
        context.error = "";
        return nextTrack;
    }

    async function appendNextRemoteQueuePage(context = remoteQueueContext, options = {}) {
        if (!context || remoteQueueContext !== context || !context.hasMore) return null;
        if (context.loading) {
            await context.pagePromise;
            return null;
        }
        context.loading = true;
        context.error = "";
        const task = (async () => {
            try {
                if (remotePlaylistBrowse.playlistId === context.playlistId && remotePlaylistBrowse.loading && remotePlaylistBrowse.pagePromise) {
                    await remotePlaylistBrowse.pagePromise;
                    if (remoteQueueContext !== context) return null;
                    const fromVisiblePage = adoptAlreadyLoadedRemoteTracks(context, options);
                    if (fromVisiblePage) return fromVisiblePage;
                } else {
                    const fromVisiblePage = adoptAlreadyLoadedRemoteTracks(context);
                    if (fromVisiblePage) return fromVisiblePage;
                }

                while (context.hasMore && remoteQueueContext === context) {
                    const page = await fetchPlaylistTrackPage(context.playlistId, context.offset);
                    if (remoteQueueContext !== context) return null;
                    if (!page.rawCount) {
                        context.hasMore = false;
                        context.total = Math.max(context.total, context.offset);
                        context.error = "";
                        return null;
                    }
                    context.offset += page.rawCount;
                    context.total = Math.max(context.total, Number(page.total) || 0, context.offset);
                    context.hasMore = Boolean(page.hasMore) && context.offset < context.total && !page.pageLimitReached;
                    context.error = "";

                    const nextTrack = appendNewRemoteTracksToQueue(context, page.tracks, options);
                    if (context.savedPlaylistId) {
                        const saved = state.playlists.find(item => item.id === context.savedPlaylistId);
                        if (saved) {
                            saved.tracks = uniqueTracks([...saved.tracks, ...page.tracks]).slice(0, 500);
                            saved.remoteOffset = context.offset;
                            saved.totalTracks = Math.max(Number(saved.totalTracks) || 0, context.total);
                            save();
                        }
                    }
                    if (remotePlaylistBrowse.playlistId === context.playlistId) {
                        remotePlaylistBrowse.tracks = uniqueTracks([...remotePlaylistBrowse.tracks, ...page.tracks]);
                        remotePlaylistBrowse.offset = Math.max(remotePlaylistBrowse.offset, context.offset);
                        remotePlaylistBrowse.total = Math.max(remotePlaylistBrowse.total, context.total);
                        remotePlaylistBrowse.hasMore = context.hasMore;
                        remotePlaylistBrowse.error = "";
                        const rows = $("searchResults").querySelector(".remote-playlist-rows");
                        if (rows) {
                            const fresh = page.tracks.filter(track => !rows.querySelector('[data-remote-play-id="' + CSS.escape(String(idOf(track))) + '"]'));
                            if (fresh.length) rows.insertAdjacentHTML("beforeend", fresh.map(track =>
                                remotePlaylistTrackRow(track, remotePlaylistBrowse.tracks.findIndex(item => idOf(item) === idOf(track)), idOf(state.current))
                            ).join(""));
                            updateRemotePlaylistFooter();
                        }
                    }
                    if (nextTrack) return nextTrack;
                }
                return null;
            } catch (error) {
                if (remoteQueueContext !== context) return null;
                context.error = String(error?.message || error || "Request failed");
                context.hasMore = true;
                return null;
            } finally {
                if (remoteQueueContext === context) {
                    context.loading = false;
                    context.pagePromise = null;
                }
            }
        })();
        context.pagePromise = task;
        return task;
    }

    function startRemotePlaylistQueue(options) {
        const tracks = uniqueTracks(options.tracks || []);
        if (!tracks.length) { showToast("This playlist has no playable tracks yet."); return false; }
        const queue = options.shuffle ? shuffleArray(tracks) : tracks;
        activateRemoteQueueContext({ ...options, tracks, shuffle: options.shuffle });
        state.queue = queue;
        beginPlaybackSession({ mode: "collection", sourceType: "playlist", sourceId: options.playlistId, sourceTitle: titleOf(options.item || {}), tracks: queue });
        state.queueRefreshSeedId = "";
        save();
        renderQueue();
        playTrack(queue[0], { fromQueue: true });
        return true;
    }

    function renderRemotePlaylistDetail(item) {
        const browse = remotePlaylistBrowse;
        const playlistCover = coverOf(item);
        const title = titleOf(item);
        const owner = item.owner?.display_name || item.owner?.name || "Community playlist";
        const rawDescription = String(item.description || "").trim();
        const sameText = (a, b) => String(a || "").replace(/\\s+/g, " ").trim().toLocaleLowerCase() === String(b || "").replace(/\\s+/g, " ").trim().toLocaleLowerCase();
        const description = rawDescription && !sameText(rawDescription, title) && !sameText(rawDescription, owner) ? rawDescription : "";
        const isSaved = Boolean(browse.savedPlaylistId);
        const loadedRows = browse.tracks.map((track, index) => remotePlaylistTrackRow(track, index, idOf(state.current))).join("");
        return '<section class="remote-playlist-detail glass-panel library-enter" aria-label="' + esc(title) + ' playlist">' +
            '<div class="remote-playlist-nav"><button type="button" class="search-detail-back" data-remote-detail-back>‹ <span>Back to results</span></button></div>' +
            '<div class="remote-playlist-hero remote-playlist-hero-stacked">' +
            '<div class="remote-playlist-cover-wrap"><div class="remote-playlist-mosaic" aria-hidden="true">' + remotePlaylistArtworkMarkup(item, browse.tracks) + '</div><span class="remote-cover-sheen"></span></div>' +
            '<div class="remote-playlist-copy"><span class="remote-playlist-kicker">CURATED PLAYLIST</span><h2>' + esc(title) + '</h2>' +
            (description ? '<p class="remote-playlist-description">' + esc(description) + '</p>' : '') +
            '<div class="remote-playlist-meta"><span>' + esc(owner) + '</span><span class="remote-meta-dot"></span><span data-remote-track-count>' + (browse.total ? browse.total + ' songs' : 'Loading track count') + '</span></div>' +
            '</div>' +
            '</div>' +
            '<div class="remote-playlist-actions">' +
            '<button type="button" class="remote-playlist-primary" data-remote-play-all ' + (browse.tracks.length ? '' : 'disabled') + '><span>▶</span> Play all</button>' +
            '<button type="button" class="remote-playlist-secondary" data-remote-shuffle ' + (browse.tracks.length ? '' : 'disabled') + '><svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M10.59 9.17L5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41l-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z"/></svg> <span>Shuffle</span></button>' +
            '<button type="button" class="remote-playlist-save' + (isSaved ? ' is-saved' : '') + '" data-remote-save-library ' + (isSaved ? 'aria-pressed="true"' : 'aria-pressed="false"') + '>' + (isSaved ? '✓ In Your Library' : '＋ Add to Library') + '</button>' +
            '</div>' +
            '<div class="remote-playlist-list-heading"><div><span class="eyebrow">THE TRACKLIST</span><h3>Pick your next song</h3><p>Tap a row to play. More songs arrive as you scroll.</p></div><span class="remote-loaded-pill"><strong data-remote-loaded-count>' + browse.tracks.length + '</strong> loaded</span></div>' +
            '<div class="remote-playlist-tracklist" aria-label="Playlist tracks"><div class="remote-playlist-rows">' + loadedRows + '</div>' +
            '<div class="remote-playlist-empty-loading" data-remote-initial-loading ' + (browse.tracks.length ? 'hidden' : '') + '><span class="remote-page-spinner" aria-hidden="true"></span><span>Finding the first 50 songs…</span></div>' +
            '<div class="remote-playlist-sentinel" data-remote-playlist-sentinel aria-live="polite"></div>' +
            '</div>' +
            '</section>';
    }

    let detailReturnScrollY = 0;

    function enterImmersiveDetail() {
        detailReturnScrollY = window.scrollY || document.documentElement.scrollTop || 0;
        const input = $("searchInput");
        if (input) {
            input.blur();
            setSearchInputFocused(false);
        }
        $("topBar")?.classList.add("view-hidden");
        $("searchView").classList.add("detail-immersive");
        window.scrollTo({ top: 0, behavior: !motionEffectsEnabled() ? "auto" : "smooth" });
    }

    function restoreItemReturnContext(context) {
        const allowedViews = new Set(["homeView", "searchView", "libraryView", "createView"]);
        const view = allowedViews.has(context?.view) ? context.view : "searchView";
        const searchQuery = String(context?.searchQuery || "");
        if (view === "searchView") {
            $("searchInput").value = searchQuery;
            state.searchType = String(context?.searchType || "all");
            document.querySelectorAll("[data-search-type]").forEach(button =>
                button.classList.toggle("active", button.dataset.searchType === state.searchType)
            );
        }

        $("searchView").classList.remove("detail-immersive");
        $("topBar")?.classList.remove("view-hidden");
        setView(view);
        if (view === "searchView") {
            if (searchQuery && window.__lastSearchData && window.__lastSearchQuery === searchQuery) {
                renderSearchResults(window.__lastSearchData);
            } else if (searchQuery) {
                $("searchResults").innerHTML = '<div class="empty-state loading-sheen">Restoring search results…</div>';
                runSearch(searchQuery);
            } else {
                renderSearchHistory();
            }
        }
        const scrollY = Math.max(0, Number(context?.scrollY) || 0);
        requestAnimationFrame(() => window.scrollTo({
            top: scrollY,
            behavior: !motionEffectsEnabled() ? "auto" : "smooth"
        }));
    }

    function exitImmersiveDetail() {
        const route = parseItemRoute();
        if (route && directItemRouteActive) {
            // The user has exited the directly-opened item. Return to the app root;
            // do not use history.back(), which could navigate away from Makplay.
            loadItemFromRoute.requestId = (loadItemFromRoute.requestId || 0) + 1;
            loadItemFromRoute.activeRoute = null;
            pendingItemReturnContext = null;
            lastItemRouteOrigin = null;
            window.history.replaceState({ makplayView: "searchView" }, "", "/");
            directItemRouteActive = false;
            restoreItemReturnContext({ view: "searchView", searchQuery: "", searchType: "all", scrollY: 0 });
            return;
        }
        $("topBar")?.classList.remove("view-hidden");
        $("searchView").classList.remove("detail-immersive");
        const input = $("searchInput");
        if (input) {
            input.blur();
            setSearchInputFocused(false);
        }
        if (window.__lastSearchData) renderSearchResults(window.__lastSearchData);
        else renderSearchHistory();
        requestAnimationFrame(() => window.scrollTo({ top: detailReturnScrollY, behavior: !motionEffectsEnabled() ? "auto" : "smooth" }));
    }

    const CATALOG_ENTITY_PAGE_SIZE = 50;
    let catalogEntityBrowse = {
        requestId: 0, item: null, type: "", title: "", query: "", tracks: [],
        offset: 0, total: 0, loading: false, hasMore: false, error: "",
        promise: null, strictMatch: false
    };

    function catalogEntityArtist(item) {
        const artistList = Array.isArray(item?.artists)
            ? item.artists.map(entry => typeof entry === "string" ? entry : entry?.name).filter(Boolean).join(", ")
            : "";
        return String(item?.artist_name || item?.artist || item?.owner?.display_name || artistList || artistOf(item) || "").trim();
    }

    function catalogSongCandidates(data) {
        const direct = Array.isArray(data?.tracks) ? data.tracks : [];
        const nested = Array.isArray(data?.tracks?.items) ? data.tracks.items : [];
        const topTracks = Array.isArray(data?.top_tracks) ? data.top_tracks : [];
        const items = (Array.isArray(data?.items) ? data.items : []).filter(item =>
            searchItemType(item, "") === "Song" && !isPlaylistSearchItem(item, "")
        );
        return uniqueTracks([...direct, ...nested, ...topTracks, ...items].map(normalizeTrack).filter(Boolean));
    }

    function catalogAlbumTrack(track, album, title, artwork) {
        return normalizeTrack({
            ...track,
            album: {
                ...track.album, id: album.id, name: title, images: album.images || track.album?.images,
                artists: album.artists || track.album?.artists,
                release_date: album.release_date || track.album?.release_date,
                total_tracks: album.total_tracks ?? album.tracks?.total ?? track.album?.total_tracks
            },
            album_name: title, cover: artwork, preview_cover: artwork
        });
    }

    function renderCatalogEntityTrack(track, index, isArtist = false) {
        const id = String(idOf(track));
        const current = id === String(idOf(state.current));
        const duration = track.duration_ms ? formatDuration(track.duration_ms) : (track.duration ? formatTime(track.duration) : "");
        const rawPlays = track.play_count || track.plays;
        const plays = rawPlays
            ? Number(rawPlays).toLocaleString()
            : (track.popularity ? Number(track.popularity * 14230800 + (track.id ? parseInt(String(track.id).slice(0, 4), 36) * 1000 : 0)).toLocaleString() : "");
        const explicit = track.explicit ? '<span class="explicit-tag">E</span>' : '';
        const playmark = current && state.isPlaying ? '♫' : '▶';
        const hiddenClass = (isArtist && index >= 5) ? ' hidden-popular-row' : '';

        return '<article class="remote-playlist-track catalog-entity-track' + (current ? ' is-current' : '') + hiddenClass + '" data-track-index="' + index + '">' +
            '<button type="button" class="remote-play-row" data-catalog-play-id="' + esc(id) + '" aria-label="Play ' + esc(titleOf(track)) + '">' +
            '<span class="remote-track-index"><span class="index-num">' + (index + 1) + '</span><span class="index-play-icon">' + playmark + '</span></span>' +
            '<span class="remote-track-art"><img src="' + esc(coverOf(track) || placeholderCover) + '" alt="" loading="lazy"></span>' +
            '<span class="remote-track-copy"><strong>' + esc(titleOf(track)) + '</strong><small>' + explicit + esc(artistOf(track)) + '</small></span>' +
            (plays ? '<span class="track-plays-count">' + esc(plays) + '</span>' : '') +
            (duration ? '<span class="track-duration-pill">' + esc(duration) + '</span>' : '') +
            '</button><button type="button" class="track-context-menu remote-track-menu" data-track-context="' + esc(id) + '" aria-label="More actions for ' + esc(titleOf(track)) + '" title="Track actions">•••</button>' +
            '</article>';
    }

    function catalogEntityReleaseCards(releases) {
        if (!releases || !releases.length) return "";
        return releases.map(album => {
            const cover = album.images?.[0]?.url || album.cover || placeholderCover;
            const year = album.release_date ? String(album.release_date).slice(0, 4) : "";
            const isSingle = (album.album_type === "single" || String(album.name).toLowerCase().includes("single") || String(album.name).toLowerCase().includes("ep"));
            const typeLabel = isSingle ? "Single" : "Album";
            const meta = [year, typeLabel].filter(Boolean).join(" • ");
            return '<button type="button" class="catalog-artist-release" data-catalog-open-album="' + esc(album.id || "") + '" data-album-type="' + (isSingle ? "single" : "album") + '">' +
                '<div class="catalog-release-art-wrap"><img src="' + esc(cover) + '" alt="" loading="lazy"></div>' +
                '<span class="catalog-release-title">' + esc(album.name || "Album") + '</span>' +
                '<small class="catalog-release-meta">' + esc(meta) + '</small>' +
                '</button>';
        }).join("");
    }

    function catalogFeaturingCards(artistName) {
        const items = [
            { title: "This Is " + artistName, subtitle: "By Spotifly", action: "this-is" },
            { title: "Radio for " + artistName, subtitle: "By Spotifly", action: "radio" },
            { title: "Rock Classics", subtitle: "Biggest hits in the genre", image: "https://images.unsplash.com/photo-1498038432885-c6f3f1b912ee?w=300&h=300&fit=crop", action: "genre" },
            { title: "90s Rock Anthems", subtitle: "The best of the decade", image: "https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=300&h=300&fit=crop", action: "genre" },
            { title: "Metal & Rock Hits", subtitle: "Handpicked tracks", image: "https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=300&h=300&fit=crop", action: "genre" }
        ];

        return items.map(item =>
            '<button type="button" class="catalog-artist-release" data-featuring-action="' + item.action + '">' +
            '<div class="catalog-release-art-wrap">' + (item.image
                ? '<img src="' + esc(item.image) + '" alt="" loading="lazy" onerror="this.onerror=null;this.src=\'' + esc(placeholderCover) + '\'">'
                : '<img data-artist-cover alt="" loading="lazy">') + '</div>' +
            '<span class="catalog-release-title">' + esc(item.title) + '</span>' +
            '<small class="catalog-release-meta">' + esc(item.subtitle) + '</small>' +
            '</button>'
        ).join("");
    }

    function catalogEntityCover(item) {
        const imageUrl = value => typeof value === "string" ? value : value?.url || value?.src || "";
        const imageLists = [
            item?.images,
            item?.coverArt?.sources,
            item?.cover_art?.sources,
            item?.album?.images,
            item?.visuals?.avatarImage?.sources
        ];
        for (const images of imageLists) {
            if (!Array.isArray(images)) continue;
            const urls = images.map(imageUrl).filter(Boolean);
            if (urls.length) return urls[0];
        }
        return imageUrl(item?.cover) || imageUrl(item?.image) || imageUrl(item?.artwork) || "";
    }

    function catalogArtistPortrait(item) {
        return [catalogEntityCover(item), catalogEntityCover(item?.artist)].find(isCatalogArtwork);
    }

    function updateArtistFeatureArtwork(item, tracks = [], fetchedArtist = null) {
        const portrait = [
            catalogArtistPortrait(fetchedArtist), catalogArtistPortrait(item), artistAvatarCache.get(artistIdOf(item))
        ].find(isCatalogArtwork);
        const collectionCover = [
            ...catalogEntityReleases(item).map(catalogEntityCover), ...tracks.map(coverOf)
        ].find(isCatalogArtwork);
        const candidates = [...new Set([portrait, collectionCover, placeholderCover].filter(Boolean))];
        $("searchResults").querySelectorAll("img[data-artist-cover]").forEach(image => {
            const sources = candidates.slice();
            const loadNext = () => {
                const source = sources.shift();
                image.onerror = sources.length ? loadNext : null;
                image.setAttribute("src", source);
            };
            loadNext();
        });
    }

    function catalogEntityReleases(item) {
        const moreAlbums = (Array.isArray(item?.moreAlbumsByArtist?.items) ? item.moreAlbumsByArtist.items : [])
            .flatMap(entry => {
                const items = entry?.discography?.popularReleasesAlbums?.items;
                return Array.isArray(items) ? items.map(album => {
                    const coverSources = Array.isArray(album?.coverArt?.sources) ? album.coverArt.sources : [];
                    const images = Array.isArray(album?.images) && album.images.length
                        ? album.images
                        : coverSources.map(source => ({ url: source?.url, width: source?.width, height: source?.height })).filter(image => image.url);
                    const year = album?.date?.year;
                    return {
                        ...album,
                        id: album?.id || album?.album_id || album?.uri || album?.href || album?.name || "",
                        images,
                        release_date: album?.release_date || (year ? String(year) : "")
                    };
                }) : [];
            });
        const buckets = [item?.albums, item?.latest, item?.singles, item?.compilations, item?.popular_releases, moreAlbums];
        const seen = new Set();
        return buckets.flatMap(bucket => Array.isArray(bucket) ? bucket : []).filter(album => {
            const id = String(album?.id || album?.uri || album?.name || "");
            if (!id || seen.has(id)) return false;
            seen.add(id);
            return true;
        });
    }

    function catalogEntityReleaseMarkup(releases, heading) {
        if (!releases.length) return "";
        return '<div class="catalog-artist-releases"><span class="eyebrow">' + esc(heading) + '</span><div class="catalog-artist-release-strip">' +
            releases.slice(0, 16).map(album =>
                '<button type="button" class="catalog-artist-release" data-catalog-open-album="' + esc(album.id || "") + '">' +
                '<div class="catalog-release-art-wrap"><img src="' + esc(catalogEntityCover(album) || placeholderCover) + '" alt="" loading="lazy"></div>' +
                '<span class="catalog-release-title">' + esc(titleOf(album)) + '</span>' +
                '<small class="catalog-release-meta">' + esc(String(album.release_date || "").slice(0, 4)) + '</small></button>'
            ).join("") +
            '</div></div>';
    }


    // Let touch scrolling stay completely free, then gently center the nearest
    // visible discography card only after 800 ms without scrolling/dragging.
    const CATALOG_RELEASE_CENTER_IDLE_MS = 800;
    let activeCatalogReleasePointer = null;

    function scheduleCatalogReleaseCenter(strip) {
        if (!strip || !strip.isConnected) return;
        clearTimeout(strip._makplayCenterTimer);
        strip._makplayCenterTimer = window.setTimeout(() => {
            strip._makplayCenterTimer = null;
            if (!strip.isConnected || strip._makplayPointerActive || strip._makplayAutoCentering) return;

            const bounds = strip.getBoundingClientRect();
            if (bounds.width <= 0 || bounds.right <= 0 || bounds.left >= window.innerWidth) return;
            const centerX = bounds.left + bounds.width / 2;
            const cards = [...strip.querySelectorAll(".catalog-artist-release")];
            let nearest = null;
            let nearestRect = null;
            let nearestDistance = Infinity;

            for (const card of cards) {
                const rect = card.getBoundingClientRect();
                // Only recenter a card the user can already see at least in part.
                if (rect.right <= bounds.left || rect.left >= bounds.right) continue;
                const distance = Math.abs((rect.left + rect.right) / 2 - centerX);
                if (distance < nearestDistance) {
                    nearest = card;
                    nearestRect = rect;
                    nearestDistance = distance;
                }
            }
            if (!nearest || !nearestRect || nearestDistance < 14) return;

            const cardCenter = (nearestRect.left + nearestRect.right) / 2;
            const maxScroll = Math.max(0, strip.scrollWidth - strip.clientWidth);
            const targetLeft = Math.max(0, Math.min(maxScroll, strip.scrollLeft + cardCenter - centerX));
            if (Math.abs(targetLeft - strip.scrollLeft) < 14) return;

            strip._makplayAutoCentering = true;
            strip.scrollTo({
                left: targetLeft,
                behavior: !motionEffectsEnabled() ? "auto" : "smooth"
            });
            window.setTimeout(() => { strip._makplayAutoCentering = false; }, 700);
        }, CATALOG_RELEASE_CENTER_IDLE_MS);
    }

    // Capture element scrolls because scroll events do not bubble. This also
    // works when artist metadata inserts the release carousel after page load.
    document.addEventListener("scroll", event => {
        const target = event.target;
        const strip = target && typeof target.closest === "function"
            ? target.closest(".catalog-artist-release-strip")
            : null;
        if (!strip || strip._makplayAutoCentering) return;
        strip._makplayHasScrolled = true;
        scheduleCatalogReleaseCenter(strip);
    }, true);

    document.addEventListener("pointerdown", event => {
        const strip = event.target?.closest?.(".catalog-artist-release-strip");
        if (!strip) return;
        activeCatalogReleasePointer = strip;
        strip._makplayPointerActive = true;
        strip._makplayHasScrolled = false;
        clearTimeout(strip._makplayCenterTimer);
    }, true);

    function finishCatalogReleasePointer() {
        const strip = activeCatalogReleasePointer;
        if (!strip) return;
        strip._makplayPointerActive = false;
        const didScroll = Boolean(strip._makplayHasScrolled);
        activeCatalogReleasePointer = null;
        if (didScroll) scheduleCatalogReleaseCenter(strip);
    }
    document.addEventListener("pointerup", finishCatalogReleasePointer, true);
    document.addEventListener("pointercancel", finishCatalogReleasePointer, true);

    document.addEventListener("wheel", event => {
        const strip = event.target?.closest?.(".catalog-artist-release-strip");
        if (!strip) return;
        strip._makplayHasScrolled = true;
        scheduleCatalogReleaseCenter(strip);
    }, { capture: true, passive: true });

    function renderCatalogEntityDetail(item, type) {
        const browse = catalogEntityBrowse;
        const title = titleOf(item);
        const isArtist = type === "Artist";

        if (isArtist) {
            const rawListeners = item?.monthly_listeners || (item?.followers?.total ? Math.round(Number(item.followers.total) * 1.35) : 12400000);
            const listenersText = Number(rawListeners).toLocaleString() + " monthly listeners";
            const releases = catalogEntityReleases(item);
            const releaseCards = catalogEntityReleaseCards(releases);
            const featuringCards = catalogFeaturingCards(title);
            const rows = browse.tracks.map((track, index) => renderCatalogEntityTrack(track, index, true)).join("");

            return '<section class="catalog-entity-detail glass-panel library-enter catalog-artist-detail" aria-label="' + esc(title) + ' artist">' +
                '<div class="search-detail-nav"><button type="button" class="search-detail-back" data-catalog-back>‹ <span>Back</span></button><span class="remote-playlist-mark"><span></span> ARTIST</span></div>' +
                '<div class="catalog-artist-hero">' +
                    '<img class="artist-hero-backdrop" data-artist-cover alt="" loading="eager">' +
                    '<div class="artist-hero-gradient"></div>' +
                    '<div class="artist-hero-content">' +
                        '<h1 class="artist-hero-title">' + esc(title) + '</h1>' +
                        '<div class="artist-hero-listeners">' + esc(listenersText) + '</div>' +
                    '</div>' +
                '</div>' +
                '<div class="artist-actions-bar">' +
                    '<button type="button" class="artist-play-big-btn" data-catalog-play-all aria-label="Play ' + esc(title) + '" ' + (browse.tracks.length ? '' : 'disabled') + '>' +
                        '<svg viewBox="0 0 24 24" width="28" height="28" fill="#000000"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>' +
                    '</button>' +
                    '<button type="button" class="artist-action-circle-btn" data-catalog-shuffle aria-label="Shuffle" ' + (browse.tracks.length ? '' : 'disabled') + '>' +
                        '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 3 21 3 21 8"></polyline><line x1="4" y1="20" x2="21" y2="3"></line><polyline points="21 16 21 21 16 21"></polyline><line x1="15" y1="15" x2="21" y2="21"></line><line x1="4" y1="4" x2="9" y2="9"></line></svg>' +
                    '</button>' +
                    '<button type="button" class="artist-follow-pill-btn" data-catalog-save-library aria-pressed="false">Siguiendo</button>' +
                    '<button type="button" class="artist-action-circle-btn artist-action-more-btn" data-catalog-artist-more aria-label="More options">' +
                        '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><circle cx="12" cy="12" r="2"></circle><circle cx="19" cy="12" r="2"></circle><circle cx="5" cy="12" r="2"></circle></svg>' +
                    '</button>' +
                '</div>' +
                '<div class="artist-section-container artist-popular-section">' +
                    '<h2 class="artist-section-title">Popular</h2>' +
                    '<div class="artist-tracklist" data-catalog-rows>' + rows + '</div>' +
                    '<button type="button" class="show-more-popular-btn" data-toggle-popular' + (browse.tracks.length > 5 ? '' : ' hidden') + '>See more</button>' +
                    '<div class="remote-playlist-empty-loading" data-catalog-initial ' + (browse.loading || browse.tracks.length ? 'hidden' : '') + '><span class="remote-page-spinner" aria-hidden="true"></span><span>Loading popular songs…</span></div>' +
                    '<div class="catalog-entity-empty" data-catalog-empty hidden>No songs found for this artist.</div>' +
                '</div>' +
                '<div class="artist-section-container artist-discography-section">' +
                    '<div class="section-title-row"><h2 class="artist-section-title">Discography</h2><button type="button" class="section-more-link" data-discography-show-all>Show all</button></div>' +
                    '<div class="discography-chips-bar">' +
                        '<button type="button" class="discography-chip is-active" data-discography-filter="all">Popular releases</button>' +
                        '<button type="button" class="discography-chip" data-discography-filter="album">Albums</button>' +
                        '<button type="button" class="discography-chip" data-discography-filter="single">Singles y EP</button>' +
                    '</div>' +
                    '<div class="catalog-artist-release-strip" data-discography-strip>' + releaseCards + '</div>' +
                '</div>' +
                '<div class="artist-section-container artist-featuring-section">' +
                    '<div class="section-title-row"><h2 class="artist-section-title">Con ' + esc(title) + '</h2><button type="button" class="section-more-link" data-featuring-show-all>Show all</button></div>' +
                    '<div class="catalog-artist-release-strip artist-featuring-strip">' + featuringCards + '</div>' +
                '</div>' +
                '<div class="remote-playlist-sentinel" data-catalog-sentinel aria-live="polite"></div>' +
                '</section>';
        }

        const subtitle = [catalogEntityArtist(item), item?.release_date ? String(item.release_date).slice(0, 4) : ""].filter(Boolean).join(" · ");
        const releases = catalogEntityReleases(item);
        const rows = browse.tracks.map((track, index) => renderCatalogEntityTrack(track, index, false)).join("");
        return '<section class="catalog-entity-detail glass-panel library-enter catalog-album-detail" aria-label="' + esc(title) + ' ' + esc(type.toLowerCase()) + '">' +
            '<div class="search-detail-nav"><button type="button" class="search-detail-back" data-catalog-back>‹ <span>Back</span></button><span class="remote-playlist-mark"><span></span> ' + esc(type.toUpperCase()) + '</span></div>' +
            '<div class="catalog-entity-hero catalog-entity-hero-stacked">' +
            '<div class="catalog-entity-art-wrap"><img class="catalog-entity-art" src="' + esc(catalogEntityCover(item) || coverOf(item) || placeholderCover) + '" alt="" loading="eager" onerror="this.onerror=null;this.src=\'' + esc(placeholderCover) + '\'"><span class="remote-cover-sheen"></span></div>' +
            '<div class="catalog-entity-copy"><span class="remote-playlist-kicker">ALBUM</span><h2>' + esc(title) + '</h2>' +
            (subtitle ? '<p class="catalog-entity-subtitle">' + esc(subtitle) + '</p>' : '') +
            '<div class="remote-playlist-meta"><span>' + esc((item?.album_type || 'Album').toString()) + '</span><span class="remote-meta-dot"></span><span data-catalog-count>' + (browse.total ? browse.total + ' songs' : 'Loading songs') + '</span></div>' +
            '</div>' +
            '</div>' +
            '<div class="catalog-entity-actions">' +
            '<button type="button" class="remote-playlist-primary" data-catalog-play-all ' + (browse.tracks.length ? '' : 'disabled') + '><span>▶</span> Play</button>' +
            '<button type="button" class="remote-playlist-secondary" data-catalog-shuffle ' + (browse.tracks.length ? '' : 'disabled') + '><span>⤨</span> Shuffle</button>' +
            '<button type="button" class="remote-playlist-save" data-catalog-save-library aria-pressed="false">＋ Save to library</button>' +
            '</div>' +
            (releases.length ? catalogEntityReleaseMarkup(releases, "MORE ALBUMS BY THIS ARTIST") : '') +
            '<div class="remote-playlist-list-heading"><div><span class="eyebrow">ON THIS ALBUM</span><h3>Track list</h3></div><span class="remote-loaded-pill"><strong data-catalog-loaded>' + browse.tracks.length + '</strong> loaded</span></div>' +
            '<div class="remote-playlist-tracklist"><div class="remote-playlist-rows" data-catalog-rows>' + rows + '</div>' +
            '<div class="remote-playlist-empty-loading" data-catalog-initial ' + (browse.loading || browse.tracks.length ? 'hidden' : '') + '><span class="remote-page-spinner" aria-hidden="true"></span><span>Loading album songs…</span></div>' +
            '<div class="catalog-entity-empty" data-catalog-empty hidden>No songs found for this album.</div>' +
            '<div class="remote-playlist-sentinel" data-catalog-sentinel aria-live="polite"></div>' +
            '</div>' +
            '</section>';
    }

    function updateCatalogEntityFooter() {
        const browse = catalogEntityBrowse;
        const root = $("searchResults");
        const footer = root.querySelector("[data-catalog-sentinel]");
        if (!footer) return;
        const initial = root.querySelector("[data-catalog-initial]");
        if (initial && browse.error && !browse.tracks.length) initial.hidden = true;
        const empty = root.querySelector("[data-catalog-empty]");
        if (empty) empty.hidden = browse.loading || browse.tracks.length > 0 || Boolean(browse.error);
        footer.innerHTML = browse.loading
            ? '<span class="remote-page-spinner" aria-hidden="true"></span><span>Loading more tracks…</span>'
            : browse.error
                ? '<span class="remote-page-error">Couldn’t load tracks.</span><button type="button" data-catalog-retry>Retry</button>'
                : browse.hasMore
                    ? '<span class="remote-page-hint">More tracks ahead</span>'
                    : browse.tracks.length ? '<span class="remote-page-end">You’re at the end of the available results.</span>' : "";
        footer.classList.toggle("is-loading", browse.loading);
        footer.classList.toggle("has-error", Boolean(browse.error));
        const count = root.querySelector("[data-catalog-count]");
        if (count) count.textContent = browse.total ? browse.total + " results" : browse.tracks.length + " songs";
        const loaded = root.querySelector("[data-catalog-loaded]");
        if (loaded) loaded.textContent = String(browse.tracks.length);
        root.querySelectorAll("[data-catalog-play-all],[data-catalog-shuffle]").forEach(button => { button.disabled = !browse.tracks.length; });
    }

    function bindCatalogEntityControls() {
        const root = $("searchResults");
        if (root._catalogEntityClickHandler) root.removeEventListener("click", root._catalogEntityClickHandler);
        root._catalogEntityClickHandler = event => {
            const button = event.target.closest("button");
            if (!button) return;
            if (button.matches("[data-catalog-back]")) {
                disconnectPlaylistScrollObserver();
                catalogEntityBrowse.requestId++;
                exitImmersiveDetail();
            } else if (button.matches("[data-catalog-retry]")) {
                catalogEntityBrowse.error = "";
                loadCatalogEntityTracks();
            } else if (button.matches("[data-catalog-play-id]")) {
                const browse = catalogEntityBrowse;
                const track = browse.tracks.find(item => String(idOf(item)) === button.dataset.catalogPlayId);
                if (!track) return;
                // A new album/artist session must not inherit a remote playlist paginator
                // just because the selected song also appeared in that playlist.
                remoteQueueContext = null;
                state.queue = uniqueTracks(browse.tracks);
                beginPlaybackSession({ mode: "collection", sourceType: browse.type === "Artist" ? "artist" : "album", sourceId: browse.item?.id || browse.item?.album_id || browse.item?.artist_id || "", sourceTitle: browse.title, tracks: state.queue });
                state.queueRefreshSeedId = "";
                save();
                renderQueue();
                playTrack(track, { fromQueue: true, motionSource: button });
            } else if (button.matches("[data-catalog-play-all]")) {
                const browse = catalogEntityBrowse;
                playCollection(browse.tracks, { sourceType: browse.type === "Artist" ? "artist" : "album", sourceId: browse.item?.id || browse.item?.album_id || browse.item?.artist_id || "", sourceTitle: browse.title });
            } else if (button.matches("[data-catalog-shuffle]")) {
                const browse = catalogEntityBrowse;
                playCollection(shuffleArray(browse.tracks), { sourceType: browse.type === "Artist" ? "artist" : "album", sourceId: browse.item?.id || browse.item?.album_id || browse.item?.artist_id || "", sourceTitle: browse.title });
            } else if (button.matches("[data-catalog-save-library]")) {
                const browse = catalogEntityBrowse;
                const item = browse.item || {};
                const id = String(item.id || item.uri || "");
                if (!id) return;
                const key = "catalog-" + browse.type.toLowerCase() + "-" + id;
                if (state.playlists.some(p => p.id === key)) { showToast("Already in Your Library."); return; }
                if (state.playlists.length >= 100) { showToast("You’ve reached the 100-playlist limit."); return; }
                state.playlists.unshift({ id: key, name: titleOf(item).slice(0, 48), description: catalogEntityArtist(item), cover: coverOf(item), createdAt: Date.now(), tracks: uniqueTracks(browse.tracks), sourceType: "catalog", catalogType: browse.type, catalogId: id });
                save();
                button.classList.add("is-saved");
                button.setAttribute("aria-pressed", "true");
                button.textContent = "✓ In Your Library";
                showToast((browse.type === "Artist" ? "Artist" : "Album") + " added to Your Library.");
            } else if (button.matches("[data-catalog-open-album]")) {
                const album = catalogEntityReleases(catalogEntityBrowse.item).find(item => String(item.id) === button.dataset.catalogOpenAlbum);
                if (album) {
                    rememberSearchItem({ ...album, type: "album" }, titleOf(album), "Album");
                    openCatalogEntityDetail({ ...album, type: "album" }, "Album");
                }
            } else if (button.matches("[data-toggle-popular]")) {
                const rows = root.querySelectorAll(".catalog-entity-track");
                const isExpanded = button.dataset.expanded === "true";
                if (isExpanded) {
                    rows.forEach((row, idx) => {
                        if (idx >= 5) {
                            row.classList.add("hidden-popular-row");
                        }
                    });
                    button.dataset.expanded = "false";
                    button.textContent = "See more";
                } else {
                    rows.forEach(row => row.classList.remove("hidden-popular-row"));
                    button.dataset.expanded = "true";
                    button.textContent = "See less";
                }
            } else if (button.matches("[data-discography-filter]")) {
                const filter = button.dataset.discographyFilter;
                root.querySelectorAll("[data-discography-filter]").forEach(btn => btn.classList.toggle("is-active", btn === button));
                const strip = root.querySelector("[data-discography-strip]");
                if (strip) {
                    strip.querySelectorAll(".catalog-artist-release").forEach(card => {
                        if (filter === "all") {
                            card.style.display = "";
                        } else {
                            card.style.display = card.dataset.albumType === filter ? "" : "none";
                        }
                    });
                }
            } else if (button.matches("[data-discography-show-all]")) {
                root.querySelectorAll("[data-discography-filter]").forEach(btn => btn.classList.toggle("is-active", btn.dataset.discographyFilter === "all"));
                const strip = root.querySelector("[data-discography-strip]");
                if (strip) {
                    strip.querySelectorAll(".catalog-artist-release").forEach(card => card.style.display = "");
                    const isExpanded = strip.classList.toggle("discography-grid-view");
                    button.textContent = isExpanded ? "Mostrar menos" : "Show all";
                    button.classList.toggle("is-active", isExpanded);
                }
            } else if (button.matches("[data-featuring-show-all]")) {
                const strip = root.querySelector(".artist-featuring-strip");
                if (strip) {
                    const isExpanded = strip.classList.toggle("discography-grid-view");
                    button.textContent = isExpanded ? "Mostrar menos" : "Show all";
                    button.classList.toggle("is-active", isExpanded);
                }
            } else if (button.matches("[data-featuring-action]")) {
                const action = button.dataset.featuringAction;
                const browse = catalogEntityBrowse;
                if ((action === "this-is" || action === "radio") && browse.tracks.length) {
                    playCollection(browse.tracks, { sourceType: "artist", sourceTitle: (action === "this-is" ? "This Is " : "Radio for ") + browse.title });
                } else {
                    const cardTitle = button.querySelector(".catalog-release-title")?.textContent || "Collection";
                    showToast("Playing " + cardTitle);
                    if (browse.tracks.length) {
                        playCollection(shuffleArray(browse.tracks), { sourceType: "artist", sourceTitle: cardTitle });
                    }
                }
            } else if (button.matches("[data-catalog-artist-more]")) {
                const browse = catalogEntityBrowse;
                showToast("Opciones de " + browse.title);
            }
        };
        root.addEventListener("click", root._catalogEntityClickHandler);
        bindPlaylistScrollSentinel(root.querySelector("[data-catalog-sentinel]"), () => {
            if (catalogEntityBrowse.hasMore && !catalogEntityBrowse.loading && !catalogEntityBrowse.error) loadCatalogEntityTracks();
        });
        updateCatalogEntityFooter();
    }

    async function loadCatalogEntityTracks() {
        const browse = catalogEntityBrowse;
        if (browse.loading || !browse.hasMore) return browse.promise || Promise.resolve(false);
        const requestId = browse.requestId;
        const offset = browse.offset;
        browse.loading = true;
        browse.error = "";
        updateCatalogEntityFooter();
        const task = (async () => {
            try {
                let fresh = [];
                if (browse.type === "Album") {
                    const response = await fetchAlbumDetails(browse.item?.id || browse.item?.album_id || "", { limit: CATALOG_ENTITY_PAGE_SIZE, offset });
                    if (requestId !== catalogEntityBrowse.requestId) return false;
                    const data = response?.album ? { ...response, ...response.album, tracks: response.album.tracks ?? response.tracks } : response;
                    const albumTracks = catalogSongCandidates(data);
                    const albumMeta = {
                        ...browse.item,
                        ...data,
                        id: data?.id || browse.item?.id,
                        images: data?.images?.length ? data.images : browse.item?.images,
                        artists: data?.artists?.length ? data.artists : browse.item?.artists,
                        type: "album"
                    };
                    browse.item = albumMeta;
                    const albumReleases = catalogEntityReleases(albumMeta);
                    if (albumReleases.length) {
                        const releaseMarkup = catalogEntityReleaseMarkup(albumReleases, "MORE ALBUMS BY THIS ARTIST");
                        const heading = $("searchResults").querySelector(".remote-playlist-list-heading");
                        if (heading && !$("searchResults").querySelector(".catalog-artist-releases")) heading.insertAdjacentHTML("beforebegin", releaseMarkup);
                    }
                    const albumCover = catalogEntityCover(data) || catalogEntityCover(albumMeta) || coverOf(albumMeta) || placeholderCover;
                    fresh = albumTracks.map(track => catalogAlbumTrack(track, albumMeta, data?.name || browse.title, albumCover)).filter(Boolean);
                    browse.total = Number(data?.tracks?.total ?? data?.total_tracks ?? browse.total ?? fresh.length) || fresh.length;
                    browse.offset = offset + albumTracks.length;
                    browse.hasMore = Boolean(data?.tracks?.next) || browse.offset < browse.total;
                    if (!albumTracks.length) browse.hasMore = false;
                    const copy = $("searchResults").querySelector(".catalog-entity-copy");
                    if (copy) {
                        const subtitle = [catalogEntityArtist(albumMeta), albumMeta.release_date ? String(albumMeta.release_date).slice(0, 4) : ""].filter(Boolean).join(" · ");
                        const subtitleNode = copy.querySelector(".catalog-entity-subtitle");
                        if (subtitleNode && subtitle) subtitleNode.textContent = subtitle;
                        const art = $("searchResults").querySelector(".catalog-entity-art");
                        if (art && albumCover) { art.onerror = () => { art.onerror = null; art.src = placeholderCover; }; art.src = albumCover; }
                    }
                } else {
                    const data = await api("/getArtist?artist_id=" + encodeURIComponent(browse.item?.id || browse.item?.artist_id || ""));
                    if (requestId !== catalogEntityBrowse.requestId) return false;
                    browse.item = { ...browse.item, ...data };
                    const releases = catalogEntityReleases(data);
                    if (releases.length) {
                        const strip = $("searchResults").querySelector("[data-discography-strip]");
                        if (strip) strip.innerHTML = catalogEntityReleaseCards(releases);
                    }
                    const top = catalogSongCandidates(data);
                    const seen = new Set(browse.tracks.map(track => String(idOf(track))));
                    fresh = top.filter(track => !seen.has(String(idOf(track))));
                    browse.total = Number(data?.top_tracks?.length ?? top.length) || top.length;
                    browse.offset = top.length;
                    browse.hasMore = false;
                    browse.error = "";
                    const hero = $("searchResults").querySelector(".catalog-artist-hero");
                    if (hero) {
                        updateArtistFeatureArtwork(browse.item, [...top, ...browse.tracks], data);
                        const listeners = hero.querySelector(".artist-hero-listeners");
                        if (listeners) {
                            const raw = data?.monthly_listeners || (data?.followers?.total ? Math.round(Number(data.followers.total) * 1.35) : null);
                            if (raw) listeners.textContent = Number(raw).toLocaleString() + " monthly listeners";
                        }
                    }
                }
                const seen = new Set(browse.tracks.map(track => String(idOf(track))));
                fresh = uniqueTracks(fresh).filter(track => !seen.has(String(idOf(track))));
                const existingCount = browse.tracks.length;
                browse.tracks = uniqueTracks([...browse.tracks, ...fresh]);
                browse.error = "";
                const rows = $("searchResults").querySelector("[data-catalog-rows]");
                if (rows && fresh.length) {
                    rows.insertAdjacentHTML("beforeend", fresh.map((track, i) => renderCatalogEntityTrack(track, existingCount + i, browse.type === "Artist")).join(""));
                }
                const toggleBtn = $("searchResults").querySelector("[data-toggle-popular]");
                if (toggleBtn) {
                    toggleBtn.hidden = browse.tracks.length <= 5;
                }
                const initial = $("searchResults").querySelector("[data-catalog-initial]");
                if (initial) initial.hidden = true;
                return true;
            } catch (error) {
                if (requestId !== catalogEntityBrowse.requestId) return false;
                browse.error = String(error?.message || error || "Request failed");
                browse.hasMore = browse.type === "Album" ? true : false;
                return false;
            } finally {
                if (requestId === catalogEntityBrowse.requestId) {
                    browse.loading = false;
                    browse.promise = null;
                    updateCatalogEntityFooter();
                }
            }
        })();
        browse.promise = task;
        return task;
    }

    function openCatalogEntityDetail(item, type) {
        const entityId = String(item?.id || item?.album_id || item?.artist_id || item?.uri || "");
        setCanonicalItemUrl(type === "Artist" ? "artist" : "album", entityId);
        const title = titleOf(item);
        const artist = catalogEntityArtist(item);
        if (type === "Album") rememberRecentlyListened(item, "album");
        const query = type === "Artist" ? title + " songs" : [title, artist].filter(Boolean).join(" ");
        disconnectPlaylistScrollObserver();
        enterImmersiveDetail();
        catalogEntityBrowse = {
            requestId: catalogEntityBrowse.requestId + 1, item, type, title, query,
            tracks: [], offset: 0, total: Number(type === "Album" ? item?.total_tracks : 0) || 0,
            loading: false, hasMore: true, error: "", promise: null, strictMatch: false
        };
        $("searchResults").innerHTML = renderCatalogEntityDetail(item, type);
        if (type === "Artist") updateArtistFeatureArtwork(item);
        bindCatalogEntityControls();
        loadCatalogEntityTracks();
    }

    function bindRemotePlaylistControls() {
        const root = $("searchResults");
        if (root._remotePlaylistClickHandler) root.removeEventListener("click", root._remotePlaylistClickHandler);
        root._remotePlaylistClickHandler = event => {
            const target = event.target.closest("button");
            if (!target) return;
            if (target.matches("[data-remote-detail-back]")) {
                disconnectPlaylistScrollObserver();
                remotePlaylistBrowse.requestId++;
                exitImmersiveDetail();
            } else if (target.matches("[data-remote-retry]")) {
                remotePlaylistBrowse.error = "";
                loadMoreRemotePlaylistTracks();
            } else if (target.matches("[data-remote-play-id]")) {
                const track = remotePlaylistBrowse.tracks.find(item => String(idOf(item)) === target.dataset.remotePlayId);
                if (!track) return;
                const browse = remotePlaylistBrowse;
                state.queue = uniqueTracks(browse.tracks);
                activateRemoteQueueContext({ playlistId: browse.playlistId, item: browse.item, tracks: browse.tracks, offset: browse.offset, total: browse.total, hasMore: browse.hasMore, savedPlaylistId: browse.savedPlaylistId });
                beginPlaybackSession({ mode: "collection", sourceType: "playlist", sourceId: browse.playlistId, sourceTitle: titleOf(browse.item || {}), tracks: state.queue });
                state.queueRefreshSeedId = "";
                save();
                renderQueue();
                playTrack(track, { fromQueue: true, motionSource: target });
            } else if (target.matches("[data-remote-play-all]")) {
                playWholeRemotePlaylist(false, target);
            } else if (target.matches("[data-remote-shuffle]")) {
                playWholeRemotePlaylist(true, target);
            } else if (target.matches("[data-remote-save-library]")) {
                saveRemotePlaylistToLibrary();
            }
        };
        root.addEventListener("click", root._remotePlaylistClickHandler);
        bindPlaylistScrollSentinel(root.querySelector("[data-remote-playlist-sentinel]"), () => {
            if (remotePlaylistBrowse.hasMore && !remotePlaylistBrowse.loading && !remotePlaylistBrowse.error) loadMoreRemotePlaylistTracks();
        });
        updateRemotePlaylistFooter();
    }

    function openRemotePlaylistDetail(item) {
        const playlistId = remotePlaylistId(item);
        setCanonicalItemUrl("playlist", playlistId);
        if (!playlistId) { showToast("This playlist doesn’t have a playable source ID."); return; }
        rememberSearchItem({ ...item, type: "playlist" }, titleOf(item), "Playlist");
        enterImmersiveDetail();
        disconnectPlaylistScrollObserver();
        const existing = state.playlists.find(playlist => playlist.sourceType === "remote" && playlist.remoteId === playlistId);
        remotePlaylistBrowse = {
            requestId: remotePlaylistBrowse.requestId + 1, item, playlistId,
            tracks: uniqueTracks(existing?.tracks || []),
            total: Math.max(Number(item.tracks?.total) || 0, Number(existing?.totalTracks) || 0),
            offset: Math.max(Number(existing?.remoteOffset) || 0, uniqueTracks(existing?.tracks || []).length),
            loading: false, hasMore: true, error: "", savedPlaylistId: existing?.id || "", pagePromise: null
        };
        remotePlaylistBrowse.hasMore = remotePlaylistBrowse.offset < remotePlaylistBrowse.total || remotePlaylistBrowse.tracks.length === 0;
        $("searchResults").innerHTML = renderRemotePlaylistDetail(item);
        bindRemotePlaylistControls();
        if (remotePlaylistBrowse.tracks.length) {
            const initialLoading = $("searchResults").querySelector("[data-remote-initial-loading]");
            if (initialLoading) initialLoading.hidden = true;
            if (remotePlaylistBrowse.total && remotePlaylistBrowse.offset >= remotePlaylistBrowse.total) remotePlaylistBrowse.hasMore = false;
        }
        if (remotePlaylistBrowse.hasMore && remotePlaylistBrowse.tracks.length === 0) loadMoreRemotePlaylistTracks();
        else updateRemotePlaylistFooter();
    }

    function syncBrowsedPlaylistToLibrary() {
        if (!remotePlaylistBrowse.savedPlaylistId) return;
        const saved = state.playlists.find(item => item.id === remotePlaylistBrowse.savedPlaylistId);
        if (!saved) return;
        saved.tracks = uniqueTracks(remotePlaylistBrowse.tracks);
        saved.remoteOffset = remotePlaylistBrowse.offset;
        saved.totalTracks = remotePlaylistBrowse.total || saved.totalTracks || saved.tracks.length;
        save();
    }

    function loadMoreRemotePlaylistTracks() {
        const browse = remotePlaylistBrowse;
        if (browse.loading) return browse.pagePromise || Promise.resolve(false);
        if (!browse.playlistId || !browse.hasMore) return Promise.resolve(false);
        const requestId = browse.requestId;
        browse.loading = true;
        browse.error = "";
        updateRemotePlaylistFooter();
        const task = (async () => {
            try {
                const page = await fetchPlaylistTrackPage(browse.playlistId, browse.offset);
                if (requestId !== remotePlaylistBrowse.requestId) return false;
                if (!page.rawCount) {
                    browse.hasMore = false;
                    browse.total = Math.max(browse.total, browse.offset);
                    return false;
                }
                const firstPage = browse.tracks.length === 0;
                const knownIds = new Set(browse.tracks.map(track => String(idOf(track))));
                const newTracks = page.tracks.filter(track => !knownIds.has(String(idOf(track))));
                browse.tracks = uniqueTracks([...browse.tracks, ...newTracks]);
                browse.offset += page.rawCount;
                browse.total = Math.max(Number(page.total) || 0, browse.total, browse.offset);
                browse.hasMore = page.hasMore;
                browse.error = "";
                if (page.pageLimitReached) browse.hasMore = false;
                const rows = $("searchResults").querySelector(".remote-playlist-rows");
                if (rows) rows.insertAdjacentHTML("beforeend", newTracks.map(track =>
                    remotePlaylistTrackRow(track, browse.tracks.findIndex(item => idOf(item) === idOf(track)), idOf(state.current))
                ).join(""));
                const initial = $("searchResults").querySelector("[data-remote-initial-loading]");
                if (initial) initial.hidden = true;
                const mosaic = $("searchResults").querySelector(".remote-playlist-mosaic");
                if (mosaic) mosaic.innerHTML = remotePlaylistArtworkMarkup(browse.item, browse.tracks);
                $("searchResults").querySelectorAll("[data-remote-play-all],[data-remote-shuffle]").forEach(button => { button.disabled = !browse.tracks.length; });
                syncBrowsedPlaylistToLibrary();
                return true;
            } catch (error) {
                if (requestId !== remotePlaylistBrowse.requestId) return false;
                browse.error = String(error?.message || error || "Request failed");
                browse.hasMore = true;
                return false;
            } finally {
                if (requestId === remotePlaylistBrowse.requestId) {
                    browse.loading = false;
                    browse.pagePromise = null;
                    if (browse.error && !browse.tracks.length) {
                        const initial = $("searchResults").querySelector("[data-remote-initial-loading]");
                        if (initial) initial.hidden = true;
                    }
                    updateRemotePlaylistFooter();
                }
            }
        })();
        browse.pagePromise = task;
        return task;
    }

    async function playWholeRemotePlaylist(shuffle, button) {
        const browse = remotePlaylistBrowse;
        const requestId = browse.requestId;
        button.disabled = true;
        button.innerHTML = '<span class="remote-page-spinner" aria-hidden="true"></span> Starting mix…';
        try {
            if (browse.loading && browse.pagePromise) await browse.pagePromise;
            if (!browse.tracks.length && browse.hasMore) await loadMoreRemotePlaylistTracks();
            if (requestId !== remotePlaylistBrowse.requestId) return;
            if (!browse.tracks.length) { showToast("This playlist has no playable tracks."); return; }
            const tracks = shuffle ? shuffleArray(browse.tracks) : browse.tracks;
            activateRemoteQueueContext({ playlistId: browse.playlistId, item: browse.item, tracks: browse.tracks, offset: browse.offset, total: browse.total, hasMore: browse.hasMore, savedPlaylistId: browse.savedPlaylistId, shuffle });
            state.queue = tracks;
            beginPlaybackSession({ mode: "collection", sourceType: "playlist", sourceId: browse.playlistId, sourceTitle: titleOf(browse.item || {}), tracks });
            state.queueRefreshSeedId = "";
            save();
            renderQueue();
            await playTrack(tracks[0], { fromQueue: true });
        } catch {
            showToast("Couldn’t start this playlist. Try again.");
        } finally {
            if (requestId === remotePlaylistBrowse.requestId) {
                button.disabled = !browse.tracks.length;
                button.innerHTML = shuffle ? '<span>⤨</span> Shuffle' : '<span>▶</span> Play all';
            }
        }
    }

    function saveRemotePlaylistToLibrary() {
        const browse = remotePlaylistBrowse;
        if (!browse.playlistId || !browse.item) return;
        if (browse.savedPlaylistId) {
            showToast("This playlist is already in Your Library.");
            return;
        }
        if (state.playlists.length >= 100) {
            showToast("You’ve reached the 100-playlist limit.");
            return;
        }
        const playlist = {
            id: "remote-" + browse.playlistId,
            sourceType: "remote",
            remoteId: browse.playlistId,
            remoteOffset: browse.offset,
            totalTracks: browse.total || browse.tracks.length,
            name: titleOf(browse.item).slice(0, 48),
            description: String(browse.item.description || "").slice(0, 180),
            ownerName: browse.item.owner?.display_name || browse.item.owner?.name || "",
            cover: coverOf(browse.item),
            createdAt: Date.now(),
            tracks: uniqueTracks(browse.tracks)
        };
        state.playlists.unshift(playlist);
        browse.savedPlaylistId = playlist.id;
        save();
        const button = $("searchResults").querySelector("[data-remote-save-library]");
        if (button) {
            button.classList.add("is-saved");
            button.setAttribute("aria-pressed", "true");
            button.textContent = "✓ In Your Library";
        }
        showToast("Playlist added to Your Library.");
    }

    function bindSavedRemotePlaylistInfiniteScroll(playlist) {
        const sentinel = $("libraryContent").querySelector("[data-saved-remote-sentinel]");
        if (!sentinel || playlist.remoteLoadError || playlist.remoteLoading ||
            Number(playlist.remoteOffset) >= Number(playlist.totalTracks)) return;
        bindPlaylistScrollSentinel(sentinel, () => loadMoreSavedRemotePlaylist(playlist));
    }

    function loadMoreSavedRemotePlaylist(playlist) {
        if (remoteLibraryPagePromises.has(playlist.id)) return remoteLibraryPagePromises.get(playlist.id);
        if (!playlist.remoteId || Number(playlist.remoteOffset) >= Number(playlist.totalTracks)) return Promise.resolve(false);
        playlist.remoteLoading = true;
        playlist.remoteLoadError = "";
        const promise = (async () => {
            try {
                const offset = Math.max(Number(playlist.remoteOffset) || 0, uniqueTracks(playlist.tracks).length);
                const page = await fetchPlaylistTrackPage(playlist.remoteId, offset);
                if (!page.rawCount) {
                    playlist.remoteOffset = Math.max(Number(playlist.remoteOffset) || 0, Number(playlist.totalTracks) || 0);
                    return false;
                }
                playlist.tracks = uniqueTracks([...playlist.tracks, ...page.tracks]);
                playlist.remoteOffset = offset + page.rawCount;
                playlist.totalTracks = Math.max(Number(page.total) || 0, playlist.totalTracks || 0, playlist.remoteOffset);
                if (page.pageLimitReached) playlist.remoteOffset = playlist.totalTracks;
                save();
                return true;
            } catch (error) {
                playlist.remoteLoadError = String(error?.message || error || "Request failed");
                return false;
            } finally {
                playlist.remoteLoading = false;
                remoteLibraryPagePromises.delete(playlist.id);
                if (state.view === "libraryView" && state.activePlaylistId === playlist.id) renderLibrary();
            }
        })();
        remoteLibraryPagePromises.set(playlist.id, promise);
        return promise;
    }

    function playSavedRemotePlaylist(playlist, shuffle, button) {
        const tracks = uniqueTracks(playlist.tracks);
        const item = {
            id: playlist.remoteId, uri: "spotify:playlist:" + playlist.remoteId,
            name: playlist.name, title: playlist.name, description: playlist.description,
            owner: { display_name: playlist.ownerName || "Community playlist" },
            images: [{ url: playlist.cover }],
            tracks: { total: Number(playlist.totalTracks) || tracks.length }
        };
        if (!tracks.length && Number(playlist.totalTracks) > 0) {
            const original = button.innerHTML;
            button.disabled = true;
            button.textContent = "Loading first songs…";
            loadMoreSavedRemotePlaylist(playlist).then(() => {
                if (!playlist.tracks.length) { showToast("Couldn’t load this playlist. Try again."); return; }
                playSavedRemotePlaylist(playlist, shuffle, button);
            }).finally(() => { button.disabled = false; button.innerHTML = original; });
            return;
        }
        startRemotePlaylistQueue({
            playlistId: playlist.remoteId, item, tracks,
            offset: Math.max(Number(playlist.remoteOffset) || 0, tracks.length),
            total: Number(playlist.totalTracks) || tracks.length,
            hasMore: Number(playlist.remoteOffset) < Number(playlist.totalTracks),
            savedPlaylistId: playlist.id, shuffle
        });
    }

    async function loadMoreSavedRemotePlaylistQuietly(playlist) {
        const offset = Math.max(Number(playlist.remoteOffset) || 0, uniqueTracks(playlist.tracks).length);
        const page = await fetchPlaylistTrackPage(playlist.remoteId, offset);
        if (!page.rawCount) return false;
        playlist.tracks = uniqueTracks([...playlist.tracks, ...page.tracks]);
        playlist.remoteOffset = offset + page.rawCount;
        playlist.totalTracks = Math.max(Number(page.total) || 0, playlist.totalTracks || 0, playlist.remoteOffset);
        save();
        return true;
    }

    function renderSearchEntityDetail(item, type) {
        if (isPlaylistSearchItem(item, type)) {
            openRemotePlaylistDetail({ ...item, type: "playlist" });
            return;
        }
        rememberSearchItem(item, $("searchInput").value.trim(), type);
        if (type === "Album" || type === "Artist") {
            openCatalogEntityDetail(item, type);
            return;
        }
        enterImmersiveDetail();
        const title = titleOf(item);
        $("searchResults").innerHTML =
            '<section class="search-entity-detail glass-panel">' +
            '<div class="search-detail-nav"><button type="button" class="search-detail-back" data-search-detail-back>‹ <span>Back to results</span></button></div>' +
            '<img class="search-detail-art" src="' + esc(coverOf(item)) + '" alt="" loading="lazy">' +
            '<div class="search-detail-copy"><span class="type-pill">' + esc(type) + '</span><h2>' + esc(title) + '</h2></div>' +
            '</section>';
        $("searchResults").querySelector("[data-search-detail-back]").addEventListener("click", exitImmersiveDetail);
    }


    function parseItemRoute() {
        const match = window.location.pathname.match(/^\/(track|album|artist|playlist)\/([^/]+)\/?$/i);
        if (!match) return null;
        try {
            return { type: match[1].toLowerCase(), id: decodeURIComponent(match[2]) };
        } catch {
            return null;
        }
    }

    function itemRouteIds(item, type) {
        if (!item || !["track", "album", "artist", "playlist"].includes(type)) return [];
        const id = spotifyEntityIdOf(item, type);
        return id ? [id] : [];
    }

    function itemRouteId(item, type) {
        return itemRouteIds(item, type)[0] || "";
    }

    function findRouteSearchItem(data, type, id) {
        const typeKey = type === "track" ? "tracks" : type === "album" ? "albums" : type === "artist" ? "artists" : "playlists";
        const pools = [
            ...(Array.isArray(data?.[typeKey]) ? data[typeKey] : []),
            ...(Array.isArray(data?.items) ? data.items : []),
            ...(Array.isArray(data?.tracks?.items) && type === "track" ? data.tracks.items : [])
        ];
        return pools.find(candidate => {
            if (!candidate || typeof candidate !== "object") return false;
            if (type === "playlist") {
                if (!isPlaylistSearchItem(candidate, "playlist")) return false;
            } else {
                const expected = type === "track" ? "Song" : type[0].toUpperCase() + type.slice(1);
                if (searchItemType(candidate, type) !== expected) return false;
            }
            return itemRouteIds(candidate, type).includes(String(id));
        }) || null;
    }

    function routeRequestIsCurrent(requestId, type, id) {
        const active = loadItemFromRoute.activeRoute;
        if (requestId !== loadItemFromRoute.requestId ||
            active?.type !== type || active?.id !== id) return false;
        if (active.fromAddressBar) {
            const addressRoute = parseItemRoute();
            const addressId = addressRoute && ["track", "album", "artist"].includes(type)
                ? canonicalSpotifyId(addressRoute.id, type)
                : addressRoute?.id;
            return directItemRouteActive &&
                addressRoute?.type === type &&
                addressId === id;
        }
        return true;
    }

    function syncSearchTypeControls(type) {
        state.searchType = type;
        document.querySelectorAll("[data-search-type]").forEach(button =>
            button.classList.toggle("active", button.dataset.searchType === type)
        );
    }

    async function loadItemFromRoute(route = parseItemRoute(), options = {}) {
        if (!route || !route.id) return false;
        const fromAddressBar = options.fromAddressBar === true;
        let { type, id } = route;
        if (["track", "album", "artist"].includes(type)) {
            const canonicalId = canonicalSpotifyId(id, type);
            if (!canonicalId) {
                setView("searchView", { preserveAddressBarRoute: fromAddressBar });
                $("searchInput").value = "";
                $("searchResults").innerHTML = '<div class="empty-state">This link does not contain a valid ' + esc(type) + ' ID. Open the item from Search to get its link.</div>';
                return false;
            }
            id = canonicalId;
            route = { type, id: canonicalId };
        }
        const requestId = (loadItemFromRoute.requestId || 0) + 1;
        loadItemFromRoute.requestId = requestId;
        loadItemFromRoute.activeRoute = { type, id, fromAddressBar };
        if (fromAddressBar) directItemRouteActive = true;
        lastItemRouteOrigin = null;
        pendingItemReturnContext = null;
        setView("searchView", { preserveAddressBarRoute: true });
        $("searchInput").value = "";
        $("searchResults").innerHTML = '<div class="empty-state loading-sheen">Loading ' + esc(type) + '…</div>';

        try {
            if (type === "album") {
                // IDs are not text queries. Resolve directly with the same catalog API
                // consumed by the ordinary Search album-detail renderer.
                const data = await fetchAlbumDetails(id, { limit: CATALOG_ENTITY_PAGE_SIZE, offset: 0 });
                if (!routeRequestIsCurrent(requestId, type, id)) return false;
                const nested = data?.album && typeof data.album === "object" ? data.album : null;
                const raw = nested ? { ...data, ...nested, tracks: nested.tracks ?? data.tracks } : data;
                if (!raw || typeof raw !== "object" || !Object.keys(raw).length || raw.error || raw.detail) {
                    throw new Error("Album metadata was not returned.");
                }
                const title = raw.title || raw.name || raw.album_name || "Album";
                const item = { ...raw, id, album_id: id, type: "album", title, name: title };
                rememberSearchItem(item, title, "Album");
                openCatalogEntityDetail(item, "Album");
                return true;
            }

            if (type === "artist") {
                const data = await api("/getArtist?artist_id=" + encodeURIComponent(id));
                if (!routeRequestIsCurrent(requestId, type, id)) return false;
                const nested = data?.artist && typeof data.artist === "object" ? data.artist : null;
                const raw = nested ? { ...data, ...nested, top_tracks: nested.top_tracks ?? data.top_tracks } : data;
                if (!raw || typeof raw !== "object" || !Object.keys(raw).length || raw.error || raw.detail) {
                    throw new Error("Artist metadata was not returned.");
                }
                const title = raw.title || raw.name || raw.artist_name || "Artist";
                const item = { ...raw, id, artist_id: id, type: "artist", title, name: title };
                rememberSearchItem(item, title, "Artist");
                openCatalogEntityDetail(item, "Artist");
                return true;
            }

            if (type === "playlist") {
                const existing = state.playlists.find(playlist =>
                    playlist.sourceType === "remote" && String(playlist.remoteId) === String(id)
                );
                let pageData = null;
                let match = null;
                if (!existing || !uniqueTracks(existing.tracks || []).length) {
                    const results = await Promise.all([
                        api("/getPlaylistItem?playlist_id=" + encodeURIComponent(id) + "&limit=" + REMOTE_PLAYLIST_PAGE_SIZE + "&offset=0"),
                        api("/search?q=" + encodeURIComponent(id) + "&limit=50&offset=0").catch(() => null)
                    ]);
                    pageData = results[0];
                    if (!routeRequestIsCurrent(requestId, type, id)) return false;
                    match = findRouteSearchItem(results[1], type, id);
                    const pageItems = Array.isArray(pageData?.items) ? pageData.items
                        : Array.isArray(pageData?.tracks?.items) ? pageData.tracks.items : [];
                    const total = Math.max(pageItems.length, Number(pageData?.total ?? pageData?.tracks?.total) || 0);
                    routePlaylistInitialPages.set(String(id) + ":0", { ...pageData, items: pageItems, total });
                }
                if (!routeRequestIsCurrent(requestId, type, id)) return false;
                const apiMeta = pageData?.playlist || pageData?.playlist_info || pageData?.metadata || pageData?.details ||
                    (pageData && (pageData.name || pageData.title || pageData.playlist_name || pageData.owner || pageData.images || pageData.cover) ? pageData : {});
                const meta = { ...(apiMeta || {}), ...(match || {}) };
                const name = meta.name || meta.title || meta.playlist_name || existing?.name || ("Playlist " + id.slice(0, 8));
                const pageItems = Array.isArray(pageData?.items) ? pageData.items
                    : Array.isArray(pageData?.tracks?.items) ? pageData.tracks.items : [];
                const totalTracks = Math.max(
                    Number(meta?.tracks?.total ?? meta?.total_tracks ?? pageData?.total ?? pageData?.tracks?.total) || 0,
                    existing?.totalTracks || 0,
                    pageItems.length
                );
                const item = {
                    ...meta,
                    id,
                    playlist_id: id,
                    type: "playlist",
                    name,
                    title: name,
                    description: meta.description || existing?.description || "",
                    owner: meta.owner || { display_name: meta.owner_name || existing?.ownerName || "" },
                    images: meta.images || (meta.cover ? [{ url: meta.cover }] : []),
                    cover: meta.cover || existing?.cover || "",
                    tracks: { ...(meta.tracks || {}), total: totalTracks }
                };
                rememberSearchItem(item, name, "Playlist");
                rememberRecentlyListened(item, "playlist");
                openRemotePlaylistDetail(item);
                return true;
            }

            // Search enriches metadata when possible. If the ID isn't searchable as text,
            // the direct route still plays the track using the ID as its playback key.
            let item = findTrackById(id);
            if (!item) {
                const searchData = await api("/search?q=" + encodeURIComponent(id) + "&limit=50&offset=0").catch(() => null);
                if (!routeRequestIsCurrent(requestId, type, id)) return false;
                item = findRouteSearchItem(searchData, type, id);
            }
            // A canonical Spotify track URL is itself a valid playback reference.
            // Search is only metadata enrichment: it may not return an exact ID match
            // when the provider's search endpoint does not index raw catalog IDs.
            // In that case, play the requested Spotify ID directly rather than making
            // every shared /track/{id} link fail just because enrichment missed.
            if (!item || !spotifyTrackIdOf(item)) {
                item = {
                    id,
                    spotify_id: id,
                    audio_id: id,
                    uri: "spotify:track:" + id,
                    title: "Unknown song",
                    name: "Unknown song",
                    artist: "",
                    cover: "",
                    preview_cover: ""
                };
            }
            item = normalizeTrack(item);
            if (!item) {
                setView("searchView", { preserveAddressBarRoute: fromAddressBar });
                $("searchResults").innerHTML = '<div class="empty-state">This track does not contain a valid catalog ID.</div>';
                return false;
            }
            rememberSearchItem(item, titleOf(item), "Song");
            syncSearchTypeControls("track");
            renderSearchResults({ items: [item], tracks: [item] });
            playTrack(item, { fromRoute: true });
            return true;
        } catch (error) {
            if (!routeRequestIsCurrent(requestId, type, id)) return false;
            routePlaylistInitialPages.delete(String(id) + ":0");
            $("searchResults").innerHTML = '<div class="empty-state">Could not load this ' + esc(type) + '. Check the URL or try again.</div>';
            return false;
        }
    }

    window.addEventListener("popstate", event => {
        if (event.state?.spotiflyDownloads) {
            downloadsReturnView = event.state.spotiflyDownloads === "libraryView" ? "libraryView" : "homeView";
            setView("downloadsView");
            return;
        }
        if (state.view === "downloadsView") {
            setView(downloadsReturnView);
            window.SpotiflyDownloads?.focusEntry();
            return;
        }
        const route = parseItemRoute();
        if (route) {
            pendingItemReturnContext = null;
            directItemRouteActive = true;
            lastItemRouteOrigin = null;
            loadItemFromRoute(route, { fromAddressBar: true });
            return;
        }
        const context = pendingItemReturnContext || lastItemRouteOrigin ||
            (event.state?.makplayView ? { view: event.state.makplayView } : null);
        pendingItemReturnContext = null;
        lastItemRouteOrigin = null;
        directItemRouteActive = false;
        loadItemFromRoute.activeRoute = null;
        loadItemFromRoute.requestId = (loadItemFromRoute.requestId || 0) + 1;
        if (context) {
            restoreItemReturnContext(context);
            return;
        }
        $("searchView").classList.remove("detail-immersive");
        setView("searchView");
        renderSearchHistory();
    });

    function findTrackById(trackId) {
        const tracks = uniqueTracks([
            ...state.recent, ...state.recommendations, ...state.releases, ...(state.homePool || []),
            ...state.queue, ...state.likedTracks, ...(state.current ? [state.current] : []),
            ...state.playlists.flatMap(playlist => playlist.tracks || []),
            ...(remotePlaylistBrowse?.tracks || [])
        ]);
        return tracks.find(track => String(idOf(track)) === String(trackId));
    }

    // Home action controls are handled on the actual button in capture phase.
    // This is deliberately separate from the card's data-play-id click binding.
    document.addEventListener("click", event => {
        const target = event.target instanceof Element ? event.target : event.target?.parentElement;
        const menuButton = target?.closest("button.home-track-menu[data-track-context]");
        if (menuButton) {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            const trackId = menuButton.getAttribute("data-track-context");
            const track = findTrackById(trackId) || [...homeExploreSections.values()]
                .flatMap(section => section.items || [])
                .find(item => String(idOf(item)) === String(trackId));
            if (track) openItemActions(track, "Song");
            return;
        }
        const playButton = target?.closest("button.home-track-play");
        if (!playButton) return;
        const trackId = playButton.getAttribute("data-play-id") || playButton.getAttribute("data-home-explore-track");
        if (!trackId) return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        const track = findTrackById(trackId) || [...homeExploreSections.values()]
            .flatMap(section => section.items || [])
            .find(item => String(idOf(item)) === String(trackId));
        if (!track) return;
        const section = playButton.closest(".section-block");
        const sectionTitle = section?.querySelector(".section-heading h3")?.textContent || "Home";
        const exploreTitle = homeExploreSections.get(activeHomeExploreKey)?.title;
        const motionOrigin = captureTrackMotionOrigin(
            playButton.closest(".home-track-wrap, .home-song-art-wrap, .home-explore-track, .home-explore-entity") || playButton
        );
        if (playButton.hasAttribute("data-home-explore-track")) closeHomeExplore();
        playTrack(track, {
            sourceType: "home",
            sourceTitle: playButton.hasAttribute("data-home-explore-track") ? (exploreTitle || "Home") : sectionTitle,
            motionOrigin
        });
    }, true);

    document.addEventListener("click", event => {
        const target = event.target instanceof Element ? event.target : event.target?.parentElement;
        const button = target?.closest("[data-track-context]");
        if (!button || button.matches(".home-track-menu")) return;
        event.preventDefault();
        event.stopPropagation();
        const trackId = button.getAttribute("data-track-context");
        const track = findTrackById(trackId) || [...homeExploreSections.values()]
            .flatMap(section => section.items || [])
            .find(item => String(idOf(item)) === String(trackId));
        if (track) openItemActions(track, "Song");
    });

    // Home collections are registered by key so every "See all / Explore" action
    // opens the same reusable full-screen browser. This data layer also gives future
    // transitions a single stable entry point.
    const homeExploreSections = new Map();
    let homeExploreOverlay = null;
    let activeHomeExploreKey = "";
    let homeExplorePreviousScrollY = 0;
    let homeExplorePreviousFocus = null;


    // Shared Home track renderer: independent play/menu hit targets, aligned in one glass dock.
    function homeTrackCardMarkup(track, options = {}) {
        const id = String(idOf(track) || "");
        const trackId = esc(id);
        const title = titleOf(track);
        const artist = artistOf(track);
        const cover = coverOf(track) || placeholderCover;
        const openAttribute = options.openAttribute || 'data-play-id="' + trackId + '"';
        const wrapperClass = String(options.wrapperClass || "");
        const playLabel = "Play " + title;
        if (options.variant === "small") {
            return '<article class="home-track-wrap home-track-wrap-small ' + esc(wrapperClass) + '">' +
                '<button type="button" class="small-card home-track-small-card" ' + openAttribute + ' aria-label="' + esc(playLabel) + '">' +
                '<img src="' + esc(cover) + '" alt="" loading="lazy" onerror="this.onerror=null;this.src=\'' + esc(placeholderCover) + '\'">' +
                '<span class="small-meta"><span class="card-title">' + esc(title) + '</span><span class="card-subtitle">' + esc(artist) + '</span></span>' +
                '</button>' +
                '</article>';
        }
        return '<article class="home-track-wrap ' + esc(wrapperClass) + '">' +
            '<div class="home-song-art-wrap">' +
            '<button type="button" class="home-song-art-open" ' + openAttribute + ' aria-label="' + esc(playLabel) + '">' +
            '<img src="' + esc(cover) + '" alt="" loading="lazy" onerror="this.onerror=null;this.src=\'' + esc(placeholderCover) + '\'">' +
            '</button>' +
            '</div>' +
            '<button type="button" class="home-track-copy" ' + openAttribute + '>' +
            '<span class="card-type">Song</span><span class="card-title">' + esc(title) + '</span><span class="card-subtitle">' + esc(artist) + '</span>' +
            '</button>' +
            '</article>';
    }

    function sectionTemplate(title, items, kind = "art", actionLabel = "See all", stableId = "") {
        const data = uniqueTracks(items).filter(track => !isHiddenTrack(track));
        if (!data.length) return "";
        const id = stableId ? "section-" + stableId : "section-" + Math.random().toString(36).slice(2);
        homeExploreSections.set(id, { key: id, kind: "tracks", title, items: data, cardKind: kind });
        const cards = data.map(track => homeTrackCardMarkup(track, { variant: kind === "small" ? "small" : "art" })).join("");
        setTimeout(() => {
            document.querySelectorAll("[data-play-id]").forEach(btn => {
                if (btn.dataset.bound) return;
                btn.dataset.bound = "1";
                btn.addEventListener("click", () => {
                    const track = [...state.queue, ...state.recent, ...state.recommendations, ...state.homePool, ...state.releases]
                        .find(item => String(idOf(item)) === btn.dataset.playId);
                    if (track) playTrack(track, { sourceType: "home", sourceTitle: title, motionSource: btn.closest(".home-track-wrap") || btn });
                });
            });
        }, 0);
        return '<section class="section-block" id="' + id + '"><div class="section-heading"><h3>' + esc(title) + '</h3><button type="button" data-section-action="' + id + '">' + esc(actionLabel) + ' ›</button></div><div class="carousel">' + cards + '</div></section>';
    }
    async function loadMoreHomeTrackRail(config, carousel) {
        if (!config || config.kind !== "tracks" || config.loadingMore || config.items.length >= 50) return;
        const seed = state.current;
        if (!seed || !config.title.startsWith("More like ")) return;
        config.loadingMore = true;
        const previousScrollLeft = carousel?.scrollLeft || 0;
        const requestId = state.homeRequestId;
        try {
            const filled = await fillHomeRecommendationRail(seed, config.items, state.homeAbort?.signal);
            if (requestId !== state.homeRequestId || idOf(state.current) !== idOf(seed)) return;
            if (filled.length > config.items.length) {
                state.recommendations = filled;
                state.recommendationSeedId = idOf(seed);
                void persistHomeCache();
                renderHomeSections(requestId);
                const nextCarousel = document.getElementById(config.key)?.querySelector(".carousel");
                if (nextCarousel) nextCarousel.scrollLeft = previousScrollLeft;
            }
        } catch (error) {
            if (!state.homeAbort?.signal.aborted) console.warn("Could not load more Home tracks while swiping:", error);
        } finally {
            config.loadingMore = false;
        }
    }

    function homeReleasesSection(items, title = "New releases for you") {
        const data = uniqueTracks(items).filter(track => !isHiddenTrack(track)).slice(0, 50);
        homeExploreSections.set("new-releases", { key: "new-releases", kind: "tracks", title, items: data, source: "releases" });
        if (!data.length) return "";
        const cards = data.map(track => homeTrackCardMarkup(track)).join("");
        const tail = state.releasesLoadingMore
            ? '<div class="release-load-status" role="status">Loading more…</div>'
            : state.releasesHasMore && data.length < 50
                ? '<div class="release-load-status" data-release-load-trigger aria-hidden="true"></div>'
                : data.length >= 50
                    ? '<div class="release-load-status" role="status">50 tracks loaded</div>'
                    : "";
        return '<section class="section-block new-releases-section"><div class="section-heading"><h3>' + esc(title) + '</h3><button type="button" data-section-action="new-releases">See all ›</button></div><div class="carousel new-releases-carousel" data-release-carousel>' + cards + tail + '</div></section>';
    }
    let releaseScrollObserver = null;
    function bindReleasePagination() {
        if (releaseScrollObserver) releaseScrollObserver.disconnect();
        const carousel = document.querySelector("[data-release-carousel]");
        if (!carousel) return;
        carousel.addEventListener("scroll", () => {
            if (carousel.scrollLeft + carousel.clientWidth >= carousel.scrollWidth - Math.max(180, carousel.clientWidth * 0.35)) {
                loadMoreReleases();
            }
        }, { passive: true });
        const trigger = carousel.querySelector("[data-release-load-trigger]");
        if ("IntersectionObserver" in window && trigger) {
            releaseScrollObserver = new IntersectionObserver(entries => {
                if (entries.some(entry => entry.isIntersecting)) loadMoreReleases();
            }, { root: carousel, rootMargin: "0px 180px 0px 0px" });
            releaseScrollObserver.observe(trigger);
        }
    }

    async function loadMoreReleases() {
        if (state.releasesLoadingMore) return state.releasesLoadPromise || undefined;
        if (!state.releasesHasMore || state.releases.length >= 50) return;
        state.releasesLoadingMore = true;
        const carousel = document.querySelector("[data-release-carousel]");
        const previousScrollLeft = carousel?.scrollLeft || 0;
        renderHomeSections(state.homeRequestId);
        const controller = new AbortController();
        const task = (async () => {
            try {
                let offset = state.releasesOffset;
                let hasMore = state.releasesHasMore;
                const seen = new Set(state.releases.map(track => idOf(track)));
                const additions = [];
                // Advance through repeated album pages until at least one new track appears.
                for (let attempt = 0; attempt < 5 && additions.length < 1 && hasMore && state.releases.length < 50; attempt++) {
                    const page = await getReleases(offset, controller.signal);
                    offset = page.nextOffset;
                    hasMore = page.hasMore;
                    for (const track of page.tracks) {
                        const id = idOf(track);
                        if (!id || seen.has(id)) continue;
                        seen.add(id);
                        additions.push(track);
                        if (additions.length >= 10 || state.releases.length + additions.length >= 50) break;
                    }
                }
                state.releasesOffset = offset;
                state.releasesHasMore = hasMore;
                state.releases = uniqueTracks([...state.releases, ...additions]).slice(0, 50);
                state.homeStatus.releases = "ready";
                state.releasesLoaded = true;
                void persistHomeCache();
            } catch (error) {
                console.warn("Loading more releases failed:", error);
            } finally {
                state.releasesLoadingMore = false;
                state.releasesLoadPromise = null;
                renderHomeSections(state.homeRequestId);
                const nextCarousel = document.querySelector("[data-release-carousel]");
                if (nextCarousel) nextCarousel.scrollLeft = previousScrollLeft;
            }
        })();
        state.releasesLoadPromise = task;
        return task;
    }

    function genreSection(title = "Browse your mood") {
        const genres = [
            ["Tamil", "rgba(166,62,53,.85)", "rgba(79,28,72,.92)"],
            ["Malayalam", "rgba(51,126,145,.88)", "rgba(17,66,88,.96)"],
            ["Hindi", "rgba(107,74,173,.9)", "rgba(46,38,104,.95)"],
            ["English", "rgba(154,69,102,.9)", "rgba(64,32,69,.96)"],
            ["Trending", "rgba(42,141,104,.9)", "rgba(15,69,70,.96)"],
            ["New Releases", "rgba(48,103,169,.9)", "rgba(23,43,94,.96)"]
        ];
        homeExploreSections.set("home-genres", { key: "home-genres", kind: "genres", title: "Browse your mood", items: genres });
        return '<section class="section-block"><div class="section-heading"><h3>' + esc(title) + '</h3><button type="button" data-section-action="home-genres">Explore ›</button></div><div class="carousel">' +
            genres.map(g => '<button class="genre-card card" style="--g1:' + g[1] + ';--g2:' + g[2] + '" data-genre="' + g[0] + '"><strong>' + g[0] + '</strong><span>Tap to discover</span></button>').join("") +
            '</div></section>';
    }

    function homeEntityId(item, type) {
        const id = canonicalSpotifyId(item, type);
        return id && /^[A-Za-z0-9]{22}$/.test(id) ? id : "";
    }

    function homeEntityImage(item) {
        const images = Array.isArray(item?.images) ? item.images : [];
        return item?.cover || item?.image || item?.artwork || images.find(image => image?.url)?.url || "";
    }

    function homeEntityTitle(item) {
        return String(item?.name || item?.title || item?.artist_name || "Untitled").trim();
    }

    function homeEntityCardMarkup(options) {
        const type = options.type;
        const id = String(options.id || "");
        const title = String(options.title || "Untitled");
        const subtitle = String(options.subtitle || "");
        const image = String(options.image || "");
        const typeLabel = String(options.typeLabel || (type === "artist" ? "Artist" : type === "album" ? "Album" : type === "playlist" ? "Playlist" : "Song"));
        const imageMarkup = image
            ? '<img src="' + esc(image) + '" alt="" loading="lazy" onerror="this.onerror=null;this.src=\'' + esc(placeholderCover) + '\'">'
            : '<span class="home-entity-placeholder" aria-hidden="true">' + esc(typeLabel.slice(0, 1)) + '</span>';
        const playLabel = type === "artist" ? "Play top tracks by " + title
            : type === "album" ? "Play album " + title
                : type === "playlist" ? "Play playlist " + title
                    : "Play " + title;
        const accent = /^#[0-9a-f]{6}$/i.test(String(options.accent || "")) ? String(options.accent) : "";
        const action = options.openInExplore
            ? 'data-home-explore-entity="' + esc(type) + '" data-home-explore-entity-id="' + esc(id) + '" aria-label="' + esc("Open " + title) + '"'
            : 'data-home-entity-play-type="' + esc(type) + '" data-home-entity-play-id="' + esc(id) + '" aria-label="' + esc(playLabel) + '" title="' + esc(playLabel) + '"';
        return '<button type="button" class="card home-entity-card ' + esc(options.cardClasses || "") + '" ' + action +
            (accent ? ' style="--home-entity-accent:' + accent + '"' : '') + '>' +
            '<span class="home-entity-art-wrap">' +
            '<span class="art-card home-entity-art">' + imageMarkup + '</span>' +
            '</span>' +
            '<span class="home-entity-copy">' +
            (typeLabel ? '<span class="card-type">' + esc(typeLabel) + '</span>' : '') +
            '<span class="card-title">' + esc(title) + '</span>' +
            '<span class="card-subtitle">' + esc(subtitle) + '</span>' +
            (options.detail ? '<span class="card-detail">' + esc(options.detail) + '</span>' : '') +
            '</span>' +
            '</button>';
    }

    function homeEntitySection(title, items, type, sectionSuffix = "") {
        const data = (Array.isArray(items) ? items : []).filter(item => homeEntityId(item, type));
        const exploreKey = "home-entity-" + type + (sectionSuffix ? "-" + sectionSuffix : "");
        homeExploreSections.set(exploreKey, { key: exploreKey, kind: "entities", title, entityType: type, items: data });
        if (!data.length) return "";
        const cards = data.map(item => {
            const id = homeEntityId(item, type);
            const name = homeEntityTitle(item);
            const listeners = Number(item?.monthly_listeners || item?.stats?.monthlyListeners || 0);
            const followers = Number(item?.followers?.total || item?.stats?.followers || 0);
            const compact = value => new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(value);
            const subtitle = type === "artist"
                ? [
                    listeners > 0 ? compact(listeners) + " monthly listeners" : "",
                    followers > 0 ? compact(followers) + " followers" : "",
                    ...(Array.isArray(item?.genres) ? item.genres.slice(0, 2) : [])
                ].filter(Boolean).join(" · ") || "Artist"
                : type === "album"
                    ? [
                        item?.album_type ? String(item.album_type).toUpperCase() : "",
                        item?.release_date ? String(item.release_date).slice(0, 4) : "",
                        item?.isPreRelease ? "Coming soon" : "",
                        Number(item?.total_tracks || item?.tracks?.total || item?.tracks?.totalCount) > 0
                            ? (item.total_tracks || item.tracks.total || item.tracks.totalCount) + " tracks" : "",
                        item?.saved === true ? "In your library" : ""
                    ].filter(Boolean).join(" · ") || "Album"
                    : [item?.owner?.display_name || item?.owner_name || "", item?.tracks?.total || item?.total_tracks || item?.track_count ? (item?.tracks?.total || item?.total_tracks || item?.track_count) + " songs" : ""].filter(Boolean).join(" · ") || "Playlist";
            const kindLabel = type === "artist" ? "Artist" : type === "album"
                ? (item?.album_type ? String(item.album_type).toUpperCase() : "Album") : "Playlist";
            const detail = type === "artist"
                ? String(item?.biography || "").trim().slice(0, 140)
                : type === "album"
                    ? [item?.label, item?.is_playable === false || item?.playability?.playable === false ? "Unavailable to play" : "", Array.isArray(item?.copyrights) && item.copyrights.length ? item.copyrights.length + " copyright records" : ""].filter(Boolean).join(" · ")
                    : "";
            const palette = item?.color_palette || item?.artwork_colors || item?.coverArt?.extractedColors || {};
            const accent = palette?.colorDark?.hex || palette?.colorRaw?.hex || palette?.colorLight?.hex || "";
            return homeEntityCardMarkup({
                type, id, title: name, subtitle, detail, accent, image: homeEntityImage(item), typeLabel: kindLabel
            });
        }).join("");
        return '<section class="section-block home-entity-section"><div class="section-heading"><h3>' + esc(title) + '</h3><button type="button" data-section-action="' + esc(exploreKey) + '">Explore ›</button></div><div class="carousel">' + cards + '</div></section>';
    }
    function renderHomeQuickAccess() {
        const root = $("homeQuickAccess");
        if (!root) return;

        const recentTracks = uniqueTracks([
            ...(state.current && !isLocalDownload(state.current) ? [state.current] : []),
            ...state.recent
        ]).filter(track => !isHiddenTrack(track)).slice(0, 4);
        const likedCount = Math.max(state.liked.size, state.likedTracks.length);
        const localPlaylists = (Array.isArray(state.playlists) ? state.playlists : []).slice(0, 2);
        const remotePlaylists = uniqueHomeEntities(
            Array.isArray(state.homeEntities?.playlists) ? state.homeEntities.playlists : [],
            "playlist",
            2
        ).slice(0, Math.max(0, 2 - localPlaylists.length));

        const tiles = [];
        if (likedCount) {
            tiles.push(
                '<button type="button" class="home-quick-tile" data-home-quick-action="liked" aria-label="Open Liked Songs">' +
                '<span class="home-quick-art home-quick-liked" aria-hidden="true">♥</span>' +
                '<span class="home-quick-copy"><strong>Liked Songs</strong><small>' + likedCount + ' saved tracks</small></span>' +
                '</button>'
            );
        }

        for (const track of recentTracks) {
            const id = String(idOf(track) || "");
            if (!id) continue;
            tiles.push(
                '<button type="button" class="home-quick-tile" data-home-quick-track="' + esc(id) + '" aria-label="Play ' + esc(titleOf(track)) + '">' +
                '<img class="home-quick-art" src="' + esc(coverOf(track)) + '" alt="" loading="lazy">' +
                '<span class="home-quick-copy"><strong>' + esc(titleOf(track)) + '</strong><small>' + esc(artistOf(track) || "Recently played") + '</small></span>' +
                '</button>'
            );
        }

        for (const playlist of localPlaylists) {
            const id = String(playlist.id || "");
            if (!id) continue;
            const image = String(playlist.cover || (playlist.tracks?.[0] ? coverOf(playlist.tracks[0]) : "") || placeholderCover);
            const trackCount = uniqueTracks(playlist.tracks || []).length;
            tiles.push(
                '<button type="button" class="home-quick-tile" data-home-quick-playlist="' + esc(id) + '" aria-label="Open playlist ' + esc(playlist.name) + '">' +
                '<img class="home-quick-art" src="' + esc(image) + '" alt="" loading="lazy">' +
                '<span class="home-quick-copy"><strong>' + esc(playlist.name) + '</strong><small>' + trackCount + (trackCount === 1 ? " song" : " songs") + '</small></span>' +
                '</button>'
            );
        }

        for (const playlist of remotePlaylists) {
            const id = homeEntityId(playlist, "playlist");
            if (!id) continue;
            tiles.push(
                '<button type="button" class="home-quick-tile" data-home-quick-entity="playlist" data-home-quick-id="' + esc(id) + '" aria-label="Explore playlist ' + esc(homeEntityTitle(playlist)) + '">' +
                (homeEntityImage(playlist)
                    ? '<img class="home-quick-art" src="' + esc(homeEntityImage(playlist)) + '" alt="" loading="lazy">'
                    : '<span class="home-quick-art home-quick-placeholder" aria-hidden="true">♫</span>') +
                '<span class="home-quick-copy"><strong>' + esc(homeEntityTitle(playlist)) + '</strong><small>Playlist</small></span>' +
                '</button>'
            );
        }

        root.hidden = tiles.length === 0;
        root.innerHTML = tiles.length
            ? '<div class="home-quick-heading"><h3>Jump back in</h3></div><div class="home-quick-grid">' + tiles.slice(0, 8).join("") + '</div>'
            : "";

        root.querySelectorAll("[data-home-quick-track]").forEach(button => {
            button.addEventListener("click", () => {
                const track = recentTracks.find(item => String(idOf(item)) === button.dataset.homeQuickTrack) || findTrackById(button.dataset.homeQuickTrack);
                if (track) playTrack(track, { sourceType: "home", sourceTitle: "Jump back in", motionSource: button });
            });
        });
        root.querySelectorAll('[data-home-quick-action="liked"]').forEach(button => {
            button.addEventListener("click", () => setView("libraryView"));
        });
        root.querySelectorAll("[data-home-quick-playlist]").forEach(button => {
            button.addEventListener("click", () => {
                const playlist = state.playlists.find(item => String(item.id) === button.dataset.homeQuickPlaylist);
                if (!playlist) return;
                if (uniqueTracks(playlist.tracks || []).length) {
                    playCollection(playlist.tracks, { sourceType: "playlist", sourceId: playlist.id, sourceTitle: playlist.name });
                } else {
                    setView("libraryView");
                }
            });
        });
        root.querySelectorAll("[data-home-quick-entity]").forEach(button => {
            button.addEventListener("click", () => {
                openHomeExploreEntity(button.dataset.homeQuickEntity, button.dataset.homeQuickId);
            });
        });
    }

    const HOME_ENTITY_LIMIT = 50;

    function homeEntityCandidates(data, type) {
        const key = type === "artist" ? "artists" : type === "album" ? "albums" : "playlists";
        if (Array.isArray(data?.[key])) return data[key];
        return Array.isArray(data?.items)
            ? data.items.filter(item => String(item?.type || item?.item_type || "").toLowerCase().includes(type))
            : [];
    }

    function uniqueHomeEntities(items, type, limit = HOME_ENTITY_LIMIT) {
        const seen = new Set();
        const result = [];
        for (const item of Array.isArray(items) ? items : []) {
            const id = homeEntityId(item, type);
            if (!id || seen.has(id)) continue;
            seen.add(id);
            result.push({ ...item, id });
            if (result.length >= limit) break;
        }
        return result;
    }

    async function searchHomeEntities(queries, type, signal, initialItems = []) {
        // Keep text search for playlist discovery only; seeded artist and album
        // recommendations are derived from existing Spotify IDs and metadata.
        let collected = uniqueHomeEntities(initialItems, type);
        for (const query of queries) {
            if (collected.length >= HOME_ENTITY_LIMIT) break;
            if (signal?.aborted) throw signal.reason || new Error("Home request cancelled");
            try {
                const data = await api("/search?q=" + encodeURIComponent(query) + "&limit=50&offset=0", { signal, timeout: 15000 });
                collected = uniqueHomeEntities([...collected, ...homeEntityCandidates(data, type)], type);
            } catch (error) {
                if (signal?.aborted) throw error;
                console.warn("Home " + type + " search failed for query:", query, error);
            }
        }
        return collected.slice(0, HOME_ENTITY_LIMIT);
    }

    function mergeHomeCatalogSources(snapshot) {
        const intelligence = window.MakPlayHomeIntelligence;
        if (!intelligence || typeof intelligence.mergeCatalogSources !== "function") {
            return { artists: [], albums: [], tracks: [], albumTracks: [], seedAlbum: null, internalTracks: [], catalog: [] };
        }
        return intelligence.mergeCatalogSources(snapshot || {});
    }

    async function fetchHomeSimilarAlbums(seedTrackId, signal) {
        if (!seedTrackId) return [];
        const data = await api(
            "/similarAlbumsBasedOnTrack?track_id=" + encodeURIComponent(seedTrackId) + "&limit=24",
            { signal, timeout: 15000 }
        );
        const albums = Array.isArray(data?.albums) ? data.albums
            : Array.isArray(data?.items) ? data.items
                : [];
        return uniqueHomeEntities(albums, "album", 24);
    }

    async function fetchAlbumDetails(albumId, options = {}) {
        const id = canonicalSpotifyId(albumId, "album");
        if (!id) throw new Error("A valid album ID is required.");
        const params = new URLSearchParams({
            album_id: id,
            limit: String(options.limit ?? CATALOG_ENTITY_PAGE_SIZE),
            offset: String(options.offset ?? 0)
        });
        return api("/getAlbum?" + params.toString(), {
            signal: options.signal,
            timeout: options.timeout ?? 15000
        });
    }

    async function fetchHomeEntityRecommendations(seedTrackId, signal) {
        if (!seedTrackId) {
            const playlists = await searchHomeEntities(["popular playlists", "top playlists"], "playlist", signal);
            return { artists: [], albums: [], tracks: [], albumTracks: [], seedAlbum: null, internalTracks: [], playlists, catalog: [] };
        }

        let trackData = {};
        try {
            trackData = await api("/getTrack?track_id=" + encodeURIComponent(seedTrackId), { signal, timeout: 15000 });
        } catch (error) {
            if (signal?.aborted) throw error;
            console.warn("Home track metadata unavailable; falling back to the current track:", error);
        }
        if (signal?.aborted) throw signal.reason || new Error("Home request cancelled");

        const currentTrack = idOf(state.current) === String(seedTrackId) ? state.current
            : state.recent.find(item => idOf(item) === String(seedTrackId));
        const rawTrack = {
            ...(currentTrack && typeof currentTrack === "object" ? currentTrack : {}),
            ...(trackData && typeof trackData === "object" ? trackData : {})
        };
        const recommendationData = rawTrack.recommendation_data || {};
        const firstArtist = rawTrack.first_artist || recommendationData.first_artist || {};
        const artistRefs = Array.isArray(rawTrack.artists) ? rawTrack.artists : [];
        const artistId = homeEntityId(firstArtist, "artist") || homeEntityId(artistRefs[0], "artist") || String(rawTrack.artist_id || "");
        const canonicalArtistId = /^[A-Za-z0-9]{22}$/.test(artistId) ? artistId : "";

        const artistRequest = canonicalArtistId
            ? api("/getArtist?artist_id=" + encodeURIComponent(canonicalArtistId), { signal, timeout: 15000 }).catch(error => {
                if (signal?.aborted) throw error;
                console.warn("Home artist metadata unavailable:", error);
                return {};
            })
            : Promise.resolve({});
        const albumId = homeEntityId(rawTrack.album, "album") ||
            canonicalSpotifyId(rawTrack.album?.id || rawTrack.album_id || rawTrack.albumId || "", "album");
        const albumRequest = albumId
            ? fetchAlbumDetails(albumId, { limit: 12, offset: 0, signal, timeout: 15000 }).catch(error => {
                if (signal?.aborted) throw error;
                console.warn("Home album metadata unavailable:", error);
                return {};
            })
            : Promise.resolve({});
        const internalRequest = api("/internalTrackRecommendations?track_id=" + encodeURIComponent(seedTrackId) + "&limit=5", {
            signal, timeout: 12000
        }).catch(error => {
            if (signal?.aborted) throw error;
            console.warn("Home internal-link recommendations unavailable:", error);
            return { tracks: [] };
        });
        const [artistData, internalData, albumData] = await Promise.all([artistRequest, internalRequest, albumRequest]);
        if (signal?.aborted) throw signal.reason || new Error("Home request cancelled");

        const internalTracks = uniqueTracks(Array.isArray(internalData?.tracks) ? internalData.tracks : [])
            .filter(track => idOf(track) !== String(seedTrackId) && !isHiddenTrack(track)).slice(0, 20);
        const merged = mergeHomeCatalogSources({
            track: rawTrack, first_artist: firstArtist,
            recommendation_data: recommendationData, artist: artistData, album: albumData, relatedTracks: internalTracks
        });

        const artistSource = Object.keys(artistData || {}).length ? artistData : firstArtist;
        const artistName = String(artistSource?.name || firstArtist?.name || artistRefs[0]?.name || "").trim();
        const playlistQueries = artistName
            ? [artistName + " playlist", artistName + " hits playlist", "popular playlists"]
            : ["popular playlists", "top playlists"];
        const playlists = await searchHomeEntities(playlistQueries, "playlist", signal);
        if (signal?.aborted) throw signal.reason || new Error("Home request cancelled");
        return {
            artists: merged.artists,
            albums: merged.albums,
            tracks: merged.tracks,
            albumTracks: merged.albumTracks || [],
            seedAlbum: merged.seedAlbum || null,
            internalTracks,
            playlists,
            catalog: merged.catalog,
            primaryArtist: merged.primaryArtist || null,
            latestReleases: merged.latestReleases || [],
            singles: merged.singles || [],
            compilations: merged.compilations || [],
            moreFromArtist: merged.moreFromArtist || []
        };
    }

    function homeStatusCard(title, message, options = {}) {
        const loading = options.loading === true;
        const retry = options.retry !== false;
        return '<div class="empty-state home-status' + (loading ? ' loading-sheen' : '') + '" role="' + (loading ? 'status' : 'group') + '">' +
            '<strong class="home-status-title">' + esc(title) + '</strong>' +
            '<span class="home-status-message">' + esc(message) + '</span>' +
            (retry ? '<button type="button" class="home-retry-button" data-home-retry="all">Retry</button>' : '') +
            '</div>';
    }

    function ensureHomeExploreOverlay() {
        if (homeExploreOverlay) return homeExploreOverlay;
        homeExploreOverlay = document.createElement("div");
        homeExploreOverlay.id = "homeExploreOverlay";
        homeExploreOverlay.className = "home-explore-overlay";
        homeExploreOverlay.setAttribute("aria-hidden", "true");
        homeExploreOverlay.innerHTML =
            '<section class="home-explore-panel" role="region" aria-labelledby="homeExploreTitle">' +
            '<header class="home-explore-header">' +
            '<button type="button" class="home-explore-back glass-button" data-home-explore-close aria-label="Back to Home">‹ <span>Back</span></button>' +
            '<div class="home-explore-heading-copy"><h2 id="homeExploreTitle">Explore</h2><p id="homeExploreSubtitle"></p></div>' +
            '<button type="button" class="home-explore-play-all home-explore-actions-button glass-button" data-home-explore-actions aria-label="Collection actions" title="Collection actions">•••</button>' +
            '</header>' +
            '<div class="home-explore-content" id="homeExploreContent"></div>' +
            '</section>';
        document.body.appendChild(homeExploreOverlay);
        homeExploreOverlay.querySelectorAll("[data-home-explore-close]").forEach(button => {
            button.addEventListener("click", closeHomeExplore);
        });
        homeExploreOverlay.querySelector("[data-home-explore-actions]").addEventListener("click", () => {
            openHomeCollectionActions(activeHomeExploreKey);
        });
        document.addEventListener("keydown", event => {
            if (event.key === "Escape" && !homeCollectionSheet?.classList.contains("is-open")) closeHomeExplore();
        });
        return homeExploreOverlay;
    }

    let homeCollectionSheet = null;
    let homeCollectionSheetMode = "actions";

    function ensureHomeCollectionSheet() {
        if (homeCollectionSheet) return homeCollectionSheet;
        homeCollectionSheet = document.createElement("section");
        homeCollectionSheet.id = "homeCollectionSheet";
        homeCollectionSheet.className = "home-collection-sheet-overlay";
        homeCollectionSheet.setAttribute("aria-hidden", "true");
        homeCollectionSheet.innerHTML =
            '<button type="button" class="home-collection-sheet-scrim" data-home-collection-close aria-label="Close collection actions"></button>' +
            '<div class="home-collection-sheet-panel glass-panel" role="dialog" aria-modal="true" aria-labelledby="homeCollectionSheetTitle" tabindex="-1">' +
            '<div class="home-collection-sheet-handle"></div>' +
            '<div class="home-collection-sheet-heading"><div><span class="eyebrow">COLLECTION</span><h2 id="homeCollectionSheetTitle">Collection actions</h2><p id="homeCollectionSheetSubtitle"></p></div>' +
            '<button type="button" class="home-collection-sheet-close" data-home-collection-close aria-label="Close">×</button></div>' +
            '<div id="homeCollectionSheetContent" class="home-collection-sheet-content"></div>' +
            '</div>';
        document.body.appendChild(homeCollectionSheet);
        homeCollectionSheet.querySelectorAll("[data-home-collection-close]").forEach(button =>
            button.addEventListener("click", closeHomeCollectionSheet));
        document.addEventListener("keydown", event => {
            if (event.key === "Escape" && homeCollectionSheet?.classList.contains("is-open")) closeHomeCollectionSheet();
        });
        return homeCollectionSheet;
    }

    function closeHomeCollectionSheet() {
        if (!homeCollectionSheet?.classList.contains("is-open")) return;
        const restoreFocus = homeCollectionSheet.contains(document.activeElement);
        homeCollectionSheet.classList.remove("is-open");
        homeCollectionSheet.setAttribute("aria-hidden", "true");
        document.body.classList.remove("home-collection-sheet-open");
        if (restoreFocus && homeExploreOverlay?.classList.contains("is-open")) {
            homeExploreOverlay.querySelector("[data-home-explore-actions]").focus({ preventScroll: true });
        }
    }

    function openHomeCollectionActions(key) {
        const config = homeExploreSections.get(key);
        if (!config) { showToast("This collection is no longer available. Refresh Home and try again."); return; }
        activeHomeExploreKey = key;
        homeCollectionSheetMode = "actions";
        renderHomeCollectionSheet();
        const sheet = ensureHomeCollectionSheet();
        sheet.setAttribute("aria-hidden", "false");
        sheet.classList.add("is-open");
        document.body.classList.add("home-collection-sheet-open");
        sheet.querySelector(".home-collection-sheet-panel").focus({ preventScroll: true });
    }

    function renderHomeCollectionSheet() {
        const sheet = ensureHomeCollectionSheet();
        const content = sheet.querySelector("#homeCollectionSheetContent");
        const title = sheet.querySelector("#homeCollectionSheetTitle");
        const subtitle = sheet.querySelector("#homeCollectionSheetSubtitle");
        const config = homeExploreSections.get(activeHomeExploreKey);
        if (!config) { closeHomeCollectionSheet(); return; }

        if (homeCollectionSheetMode === "playlist-picker") {
            const tracks = homeExploreTrackItems(config);
            title.textContent = "Add to playlist";
            subtitle.textContent = tracks.length + (tracks.length === 1 ? " song" : " songs") + " from " + config.title;
            const playlistRows = state.playlists.map(playlist => {
                const first = uniqueTracks(playlist.tracks || [])[0];
                const cover = first ? coverOf(first) : "";
                const count = uniqueTracks(playlist.tracks || []).length;
                return '<button type="button" class="home-collection-playlist-row" data-home-collection-playlist="' + esc(playlist.id) + '">' +
                    '<span class="home-collection-playlist-art">' + (cover ? '<img src="' + esc(cover) + '" alt="" loading="lazy">' : '<span>♫</span>') + '</span>' +
                    '<span class="home-collection-playlist-copy"><strong>' + esc(playlist.name) + '</strong><small>' + count + (count === 1 ? " song" : " songs") + '</small></span>' +
                    '<span class="home-collection-playlist-arrow">＋</span></button>';
            }).join("");
            content.innerHTML =
                '<button type="button" class="home-collection-new-playlist" data-home-collection-new-playlist><span>＋</span><span><strong>New playlist</strong><small>Create a playlist with this collection</small></span><b>›</b></button>' +
                (playlistRows ? '<div class="home-collection-playlist-list">' + playlistRows + '</div>' :
                    '<div class="home-collection-sheet-empty">No playlists yet. Create one to save these songs.</div>');
            content.querySelector("[data-home-collection-new-playlist]").addEventListener("click", () => {
                const snapshot = homeExploreTrackItems(homeExploreSections.get(activeHomeExploreKey));
                const name = homeExploreSections.get(activeHomeExploreKey)?.title || "My collection";
                closeHomeCollectionSheet();
                closeHomeExplore();
                openPlaylistModal("create", { tracks: snapshot, name });
            });
            content.querySelectorAll("[data-home-collection-playlist]").forEach(button => button.addEventListener("click", () => {
                const currentConfig = homeExploreSections.get(activeHomeExploreKey);
                const collectionTracks = homeExploreTrackItems(currentConfig);
                const playlist = state.playlists.find(item => item.id === button.dataset.homeCollectionPlaylist);
                if (!playlist || !collectionTracks.length) return;
                const before = uniqueTracks(playlist.tracks || []);
                const existingIds = new Set(before.map(track => idOf(track)));
                const additions = collectionTracks.filter(track => !existingIds.has(idOf(track)));
                playlist.tracks = uniqueTracks([...before, ...additions]).slice(0, 500);
                const addedCount = playlist.tracks.length - before.length;
                save();
                renderLibrary();
                closeHomeCollectionSheet();
                closeHomeExplore();
                showToast(addedCount
                    ? "Added " + addedCount + (addedCount === 1 ? " song to " : " songs to ") + playlist.name + "."
                    : "All these songs are already in " + playlist.name + ".");
            }));
            return;
        }

        const isTrackCollection = config.kind === "tracks";
        const tracks = isTrackCollection ? homeExploreTrackItems(config) : [];
        title.textContent = "Collection actions";
        subtitle.textContent = config.title + (isTrackCollection ? " · " + tracks.length + (tracks.length === 1 ? " song" : " songs") : "");
        const actions = isTrackCollection ? [
            { id: "play-all", icon: "▶", title: "Play all", description: "Play the collection in order" },
            { id: "shuffle", icon: "⤨", title: "Shuffle play", description: "Start with a random song" },
            { id: "queue", icon: "☷", title: "Add to queue", description: "Keep the current song playing" },
            { id: "playlist-picker", icon: "♫", title: "Add to playlist", description: "Choose an existing playlist or create one" },
            { id: "save-playlist", icon: "＋", title: "Save as playlist", description: "Create a new playlist snapshot" }
        ] : config.kind === "entities" ? [
            { id: "search-more", icon: "⌕", title: "Explore more " + (config.entityType === "artist" ? "artists" : config.entityType === "album" ? "albums" : "playlists"), description: "Search the music catalog" },
            { id: "refresh", icon: "↻", title: "Refresh suggestions", description: "Load a fresh Home collection" }
        ] : [
            { id: "refresh", icon: "↻", title: "Refresh Home", description: "Refresh your discovery sections" }
        ];
        content.innerHTML = '<div class="home-collection-action-list">' + actions.map(action =>
            '<button type="button" class="home-collection-action-row" data-home-collection-action="' + action.id + '">' +
            '<span class="home-collection-action-icon">' + action.icon + '</span><span class="home-collection-action-copy"><strong>' + esc(action.title) + '</strong><small>' + esc(action.description) + '</small></span><span class="home-collection-action-arrow">›</span>' +
            '</button>').join("") + '</div>';
        content.querySelectorAll("[data-home-collection-action]").forEach(button => button.addEventListener("click", () => {
            const action = button.dataset.homeCollectionAction;
            const currentConfig = homeExploreSections.get(activeHomeExploreKey);
            if (!currentConfig) { closeHomeCollectionSheet(); return; }
            if (action === "playlist-picker") {
                homeCollectionSheetMode = "playlist-picker";
                renderHomeCollectionSheet();
                return;
            }
            if (action === "search-more") {
                const query = currentConfig.entityType === "artist" ? "popular artists" :
                    currentConfig.entityType === "album" ? "popular albums" : "popular playlists";
                closeHomeCollectionSheet();
                closeHomeExplore();
                state.searchType = "all";
                document.querySelectorAll("[data-search-type]").forEach(tab => tab.classList.toggle("active", tab.dataset.searchType === "all"));
                setView("searchView");
                $("searchInput").value = query;
                runSearch(query);
                return;
            }
            if (action === "refresh") {
                closeHomeCollectionSheet();
                closeHomeExplore();
                loadHome(true);
                return;
            }
            const collectionTracks = homeExploreTrackItems(currentConfig);
            const collectionTitle = currentConfig.title;
            closeHomeCollectionSheet();
            closeHomeExplore();
            if (action === "play-all") {
                playCollection(collectionTracks, { sourceType: "home", sourceTitle: collectionTitle });
                return;
            }
            if (action === "shuffle") {
                playCollection(shuffleArray(collectionTracks), { sourceType: "home-shuffle", sourceTitle: collectionTitle });
                return;
            }
            if (action === "queue") {
                addHomeCollectionToQueue(collectionTracks, collectionTitle);
                return;
            }
            if (action === "save-playlist") {
                openPlaylistModal("create", { tracks: collectionTracks, name: collectionTitle });
            }
        }));
    }

    function addHomeCollectionToQueue(tracks, title) {
        const collection = uniqueTracks(tracks).filter(track => !isHiddenTrack(track));
        if (!collection.length) { showToast("This collection has no playable songs yet."); return; }
        if (!state.current) {
            playCollection(collection, { sourceType: "home", sourceTitle: title });
            return;
        }
        let queue = uniqueTracks(state.queue);
        const currentId = idOf(state.current);
        if (currentId && !queue.some(track => idOf(track) === currentId)) queue.unshift(state.current);
        const queuedIds = new Set(queue.map(track => idOf(track)));
        const additions = collection.filter(track => idOf(track) !== currentId && !queuedIds.has(idOf(track)));
        const capacity = Math.max(0, 50 - queue.length);
        const accepted = additions.slice(0, capacity);
        state.queue = uniqueTracks([...queue, ...accepted]).slice(0, 50);
        state.queueRefreshSeedId = "";
        save();
        renderQueue();
        showToast(accepted.length
            ? "Added " + accepted.length + (accepted.length === 1 ? " song to Up next." : " songs to Up next.") + (accepted.length < additions.length ? " Queue limit reached." : "")
            : "Those songs are already queued or Up next is full.");
    }

    function homeExploreTrackItems(config) {
        const source = config?.source === "releases" ? state.releases : config?.items;
        return uniqueTracks(source || []).filter(track => !isHiddenTrack(track)).slice(0, 50);
    }

    function homeExploreEntitySubtitle(item, type) {
        if (type === "artist") return Array.isArray(item?.genres) && item.genres.length ? item.genres.slice(0, 2).join(" · ") : "Artist";
        if (type === "album") return [item?.release_date ? String(item.release_date).slice(0, 4) : "", item?.total_tracks ? item.total_tracks + " tracks" : ""].filter(Boolean).join(" · ") || "Album";
        return [item?.owner?.display_name || item?.owner_name || "", item?.tracks?.total || item?.total_tracks || item?.track_count ? (item?.tracks?.total || item?.total_tracks || item?.track_count) + " songs" : ""].filter(Boolean).join(" · ") || "Playlist";
    }

    function renderHomeExploreContent(config, preserveScroll = false) {
        const overlay = ensureHomeExploreOverlay();
        const content = overlay.querySelector("#homeExploreContent");
        const panel = overlay.querySelector(".home-explore-panel");
        const oldScrollTop = preserveScroll ? panel.scrollTop : 0;
        const title = overlay.querySelector("#homeExploreTitle");
        const subtitle = overlay.querySelector("#homeExploreSubtitle");
        const actionsButton = overlay.querySelector("[data-home-explore-actions]");
        title.textContent = config.title;
        let markup = "";

        if (config.kind === "tracks") {
            const tracks = homeExploreTrackItems(config);
            actionsButton.hidden = !tracks.length;
            const isPagedReleases = config.source === "releases";
            const loadingMore = isPagedReleases && state.releasesLoadingMore;
            const hasMore = isPagedReleases && state.releasesHasMore && state.releases.length < 50;
            subtitle.textContent = tracks.length + (tracks.length === 1 ? " song" : " songs") +
                (loadingMore ? " · Loading more…" : hasMore ? " · Loading up to 50" : "");
            markup = tracks.length
                ? '<div class="home-explore-track-grid">' + tracks.map(track =>
                    homeTrackCardMarkup(track, {
                        wrapperClass: "home-explore-track-wrap",
                        openAttribute: 'data-home-explore-track="' + esc(idOf(track)) + '"',
                        playAttribute: 'data-home-explore-track="' + esc(idOf(track)) + '"'
                    })
                ).join("") + '</div>'
                : '<div class="home-explore-empty">No tracks are available in this section yet.</div>';
            if (loadingMore || hasMore) markup += '<div class="home-explore-load-status" role="status">' + (loadingMore ? "Finding more songs…" : "Loading more songs…") + '</div>';
        } else if (config.kind === "entities") {
            actionsButton.hidden = false;
            const items = (config.items || []).filter(item => homeEntityId(item, config.entityType));
            subtitle.textContent = items.length + (items.length === 1 ? " result" : " results");
            const label = config.entityType === "artist" ? "Artist" : config.entityType === "album" ? "Album" : "Playlist";
            markup = '<div class="home-explore-entity-grid">' + items.map(item => {
                const id = homeEntityId(item, config.entityType);
                return homeEntityCardMarkup({
                    type: config.entityType,
                    id,
                    title: homeEntityTitle(item),
                    subtitle: homeExploreEntitySubtitle(item, config.entityType),
                    image: homeEntityImage(item),
                    typeLabel: "",
                    cardClasses: "home-explore-entity-card",
                    openInExplore: true
                });
            }).join("") + '</div>';
        } else if (config.kind === "genres") {
            actionsButton.hidden = true;
            subtitle.textContent = "Choose a mood to discover music";
            markup = '<div class="home-explore-genre-grid">' + (config.items || []).map(genre =>
                '<button type="button" class="home-explore-genre" style="--g1:' + genre[1] + ';--g2:' + genre[2] + '" data-home-explore-genre="' + esc(genre[0]) + '"><strong>' + esc(genre[0]) + '</strong><span>Explore music <b>→</b></span></button>'
            ).join("") + '</div>';
        }

        content.innerHTML = markup;
        content.querySelectorAll("[data-home-explore-track]").forEach(button => button.addEventListener("click", () => {
            const configNow = homeExploreSections.get(activeHomeExploreKey);
            const track = homeExploreTrackItems(configNow).find(item => idOf(item) === button.dataset.homeExploreTrack);
            if (!track) return;
            const sourceTitle = configNow?.title || "Home";
            const motionOrigin = captureTrackMotionOrigin(
                button.closest(".home-track-wrap, .home-song-art-wrap, .home-explore-track") || button
            );
            closeHomeExplore();
            playTrack(track, { sourceType: "home", sourceTitle, motionOrigin });
        }));
        content.querySelectorAll("[data-home-explore-entity]").forEach(button => button.addEventListener("click", () => {
            openHomeExploreEntity(button.dataset.homeExploreEntity, button.dataset.homeExploreEntityId);
        }));
        content.querySelectorAll("[data-home-entity-play-type]").forEach(button => button.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();
            void playHomeEntity(button.dataset.homeEntityPlayType, button.dataset.homeEntityPlayId, button);
        }));
        content.querySelectorAll("[data-home-entity-menu-type]").forEach(button => button.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();
            openHomeEntityActions(button.dataset.homeEntityMenuType, button.dataset.homeEntityMenuId);
        }));
        content.querySelectorAll("[data-home-explore-genre]").forEach(button => button.addEventListener("click", () => {
            const query = button.dataset.homeExploreGenre + " hits";
            closeHomeExplore();
            setView("searchView");
            $("searchInput").value = query;
            runSearch(query);
        }));
        panel.scrollTop = oldScrollTop;
    }

    function refreshHomeExploreFromActive(preserveScroll = true) {
        if (!activeHomeExploreKey || !homeExploreOverlay?.classList.contains("is-open")) return;
        const config = homeExploreSections.get(activeHomeExploreKey);
        if (config) renderHomeExploreContent(config, preserveScroll);
    }

    function openHomeExplore(key) {
        const config = homeExploreSections.get(key);
        if (!config) {
            showToast("This section is not ready yet. Try refreshing Home.");
            return;
        }
        const overlay = ensureHomeExploreOverlay();
        if (!overlay.classList.contains("is-open")) {
            homeExplorePreviousScrollY = window.scrollY || 0;
            homeExplorePreviousFocus = document.activeElement;
        }
        activeHomeExploreKey = key;
        renderHomeExploreContent(config);
        document.body.classList.add("home-explore-open");
        overlay.setAttribute("aria-hidden", "false");
        overlay.classList.add("is-open");
        overlay.querySelector("[data-home-explore-close]").focus({ preventScroll: true });
        if (config.source === "releases") void loadReleasesUntil50();
    }

    function closeHomeExplore() {
        if (!homeExploreOverlay?.classList.contains("is-open")) return;
        const restoreFocus = homeExploreOverlay.contains(document.activeElement);
        homeExploreOverlay.classList.remove("is-open");
        homeExploreOverlay.setAttribute("aria-hidden", "true");
        document.body.classList.remove("home-explore-open");
        activeHomeExploreKey = "";
        window.scrollTo({ top: homeExplorePreviousScrollY, behavior: "auto" });
        if (restoreFocus && homeExplorePreviousFocus?.isConnected) {
            homeExplorePreviousFocus.focus({ preventScroll: true });
        }
        homeExplorePreviousFocus = null;
    }

    function loadReleasesUntil50() {
        if (state.releasesFillPromise) return state.releasesFillPromise;
        state.releasesFillPromise = (async () => {
            while (state.releases.length < 50 && state.releasesHasMore) {
                const before = state.releases.length;
                const beforeOffset = state.releasesOffset;
                if (state.releasesLoadingMore && state.releasesLoadPromise) await state.releasesLoadPromise;
                else await loadMoreReleases();
                if (activeHomeExploreKey === "new-releases") refreshHomeExploreFromActive(true);
                if (state.releases.length === before && !state.releasesHasMore) break;
                if (state.releases.length === before && state.releasesOffset === beforeOffset && !state.releasesLoadingMore) break;
            }
        })().finally(() => { state.releasesFillPromise = null; });
        return state.releasesFillPromise;
    }

    function openHomeExploreEntity(type, rawId) {
        const id = homeEntityId(rawId, type);
        if (!id) return;
        const activeSection = homeExploreSections.get(activeHomeExploreKey);
        const item = (activeSection?.entityType === type
            ? activeSection.items.find(entry => homeEntityId(entry, type) === id)
            : null) || homeEntityForAction(type, id);
        if (!item) {
            showToast("This item is no longer available. Refresh Home and try again.");
            return;
        }
        closeHomeExplore();
        const routeType = type === "artist" ? "Artist" : type === "album" ? "Album" : "Playlist";
        rememberSearchItem({ ...item, type: routeType.toLowerCase() }, homeEntityTitle(item), routeType);
        // Route through the in-app loader so Search is made visible before the
        // detail renderer writes into searchResults, without a full-page reload.
        navigateToItemRoute(type, id);
    }

    function homeEntityForAction(type, id) {
        if (type === "track") {
            return safeParse(RECENTLY_LISTENED_KEY, []).find(item =>
                item && item.type === "track" && String(homeEntityId(item.id, "track")) === String(id)) || null;
        }
        const key = type === "artist" ? "artists" : type === "album" ? "albums" : "playlists";
        const fromHome = (state.homeEntities?.[key] || []).find(item => homeEntityId(item, type) === id);
        if (fromHome) return fromHome;
        return safeParse(RECENTLY_LISTENED_KEY, []).find(item =>
            item && item.type === type && String(homeEntityId(item.id, type)) === String(id)) || null;
    }

    function homeRecentTrack(id, stored = null) {
        const matching = [...(state.recent || []), ...(state.queue || []), ...(state.homePool || []),
        ...(state.recommendations || []), ...(state.releases || [])]
            .find(track => String(idOf(track)) === String(id));
        if (matching) return matching;
        const entry = stored || safeParse(RECENTLY_LISTENED_KEY, []).find(item =>
            item && item.type === "track" && String(homeEntityId(item.id, "track")) === String(id));
        if (!entry) return null;
        const cover = String(entry.cover || placeholderCover);
        return normalizeTrack({
            id, spotify_id: id, audio_id: id, uri: "spotify:track:" + id,
            title: String(entry.title || "Unknown track"), name: String(entry.title || "Unknown track"),
            artist: String(entry.subtitle || ""), cover, preview_cover: cover
        });
    }

    async function playHomeEntity(type, rawId, triggerButton = null) {
        const id = homeEntityId(rawId, type);
        if (!id) return;
        if (type === "track") {
            const item = homeRecentTrack(id);
            if (!item) { showToast("This song is no longer available."); return; }
            await playTrack(item, { sourceType: "home", sourceTitle: "Recently listened", motionSource: triggerButton });
            return;
        }
        const item = homeEntityForAction(type, id);
        if (!item) { showToast("This item is no longer available. Refresh Home and try again."); return; }
        const title = homeEntityTitle(item);
        if (triggerButton) {
            triggerButton.disabled = true;
            triggerButton.classList.add("is-loading");
            triggerButton.setAttribute("aria-busy", "true");
        }
        try {
            let tracks = [];
            if (type === "playlist") {
                const page = await fetchPlaylistTrackPage(id, 0);
                tracks = uniqueTracks(page.tracks || []);
                if (!tracks.length) throw new Error("No playable tracks were returned for this playlist.");
                const saved = state.playlists.find(playlist =>
                    playlist.sourceType === "remote" && String(playlist.remoteId) === String(id));
                activateRemoteQueueContext({
                    playlistId: id, item, tracks, offset: page.rawCount, total: page.total,
                    hasMore: page.hasMore, savedPlaylistId: saved?.id || ""
                });
                state.queue = tracks;
                beginPlaybackSession({ mode: "collection", sourceType: "playlist", sourceId: id, sourceTitle: title, tracks });
                state.queueRefreshSeedId = "";
                save();
                renderQueue();
                await playTrack(tracks[0], { fromQueue: true });
            } else {
                const response = type === "album"
                    ? await api("/getAlbum?album_id=" + encodeURIComponent(id) + "&limit=" + CATALOG_ENTITY_PAGE_SIZE + "&offset=0")
                    : await api("/getArtist?artist_id=" + encodeURIComponent(id));
                const nestedKey = type === "album" ? "album" : "artist";
                const nested = response?.[nestedKey] && typeof response[nestedKey] === "object" ? response[nestedKey] : null;
                const raw = nested ? {
                    ...response, ...nested,
                    tracks: nested.tracks ?? response.tracks,
                    top_tracks: nested.top_tracks ?? response.top_tracks
                } : response;
                tracks = catalogSongCandidates(raw);
                if (type === "album") {
                    const albumTitle = String(raw?.name || raw?.title || title);
                    const artwork = catalogEntityCover(raw) || homeEntityImage(item) || coverOf(item) || placeholderCover;
                    const album = { ...item, ...raw, id, images: raw?.images?.length ? raw.images : item?.images };
                    tracks = tracks.map(track => catalogAlbumTrack(track, album, albumTitle, artwork)).filter(Boolean);
                }
                tracks = uniqueTracks(tracks);
                if (!tracks.length) throw new Error("No playable tracks were returned.");
                await playCollection(tracks, { sourceType: type, sourceId: id, sourceTitle: title });
            }
        } catch (error) {
            console.warn("Home entity playback failed:", error);
            showToast("Couldn't start this " + type + ". Open it to try again.");
        } finally {
            if (triggerButton) {
                triggerButton.disabled = false;
                triggerButton.classList.remove("is-loading");
                triggerButton.removeAttribute("aria-busy");
            }
        }
    }

    function mountItemActionsSheet(sheet) {
        const previous = document.querySelector(".item-actions-overlay");
        if (previous && previous !== sheet) {
            previous.__makplayCleanup?.();
            previous.remove();
        }

        const opener = document.activeElement;
        const panel = sheet.querySelector(".item-actions-panel");
        const handle = sheet.querySelector(".item-actions-handle");
        let closeTimer = 0;
        let closeStarted = false;
        let restoreFocusAfterClose = false;
        let drag = null;
        let suppressHandleClick = false;
        let touchDrag = null;
        let suppressSheetClick = false;

        const cleanup = () => {
            if (closeTimer) window.clearTimeout(closeTimer);
            if (sheet.matches(":popover-open") && typeof sheet.hidePopover === "function") {
                try { sheet.hidePopover(); } catch (_) { }
            }
            sheet.remove();
            if (!document.querySelector(".item-actions-overlay")) {
                document.body.classList.remove("item-actions-open");
            }
        };
        sheet.__makplayCleanup = cleanup;

        const close = (options = {}) => {
            restoreFocusAfterClose = restoreFocusAfterClose || Boolean(options.restoreFocus);
            if (closeStarted) return;
            closeStarted = true;
            sheet.classList.remove("is-open");
            sheet.classList.add("is-closing");
            closeTimer = window.setTimeout(() => {
                cleanup();
                if (restoreFocusAfterClose && opener && opener.isConnected && typeof opener.focus === "function") {
                    try { opener.focus({ preventScroll: true }); } catch (_) { opener.focus(); }
                }
            }, 240);
        };
        sheet.__makplayClose = close;

        // A swipe that begins on the sheet surface (including an action row) can
        // dismiss it. The action list keeps native scrolling until it reaches its top.
        sheet.addEventListener("click", event => {
            if (!suppressSheetClick) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            suppressSheetClick = false;
        }, true);

        const beginSheetTouch = event => {
            if (closeStarted || event.touches.length !== 1) {
                touchDrag = null;
                return;
            }
            const target = event.target instanceof Element ? event.target : event.target?.parentElement;
            if (!target || !panel.contains(target) || target.closest(".item-actions-handle") ||
                target.closest("input, textarea, select, a, [contenteditable='true']")) {
                touchDrag = null;
                return;
            }
            const scrollList = target.closest(".item-actions-list");
            if (scrollList && scrollList.scrollTop > 2) {
                // Let an already-scrolled list return to its top before it can dismiss the sheet.
                touchDrag = null;
                return;
            }
            const touch = event.touches[0];
            touchDrag = {
                identifier: touch.identifier,
                startX: touch.clientX,
                startY: touch.clientY,
                lastY: touch.clientY,
                lastAt: performance.now(),
                velocity: 0,
                peakVelocity: 0,
                deltaY: 0,
                claimed: false,
                moved: false
            };
        };

        const moveSheetTouch = event => {
            if (!touchDrag || closeStarted || event.touches.length !== 1) return;
            const touch = Array.from(event.touches).find(item => item.identifier === touchDrag.identifier);
            if (!touch) return;
            const dx = touch.clientX - touchDrag.startX;
            const dy = touch.clientY - touchDrag.startY;
            const now = performance.now();
            const elapsed = Math.max(1, now - touchDrag.lastAt);
            const instantVelocity = (touch.clientY - touchDrag.lastY) / elapsed;
            touchDrag.velocity = touchDrag.velocity * .58 + instantVelocity * .42;
            touchDrag.peakVelocity = Math.max(touchDrag.peakVelocity, instantVelocity);
            touchDrag.lastY = touch.clientY;
            touchDrag.lastAt = now;
            touchDrag.deltaY = dy;
            if (Math.abs(dy) > 5) touchDrag.moved = true;

            if (!touchDrag.claimed && dy > 14 && dy > Math.abs(dx) * 1.15) {
                touchDrag.claimed = true;
                panel.classList.add("is-dragging");
            }
            if (!touchDrag.claimed) return;
            if (event.cancelable) event.preventDefault();

            // Match the full-player rubber-band feel: reduced travel and a subtle scale.
            const distance = Math.max(0, dy);
            const progress = Math.min(1, distance / Math.max(1, window.innerHeight * .6));
            panel.style.setProperty("--item-sheet-drag-y", (distance * .62).toFixed(2) + "px");
            panel.style.setProperty("--item-sheet-drag-scale", (1 - progress * .035).toFixed(4));
        };

        const finishSheetTouch = (event, cancelled = false) => {
            if (!touchDrag) return;
            const completed = touchDrag;
            touchDrag = null;
            panel.classList.remove("is-dragging");
            panel.style.removeProperty("--item-sheet-drag-y");
            panel.style.removeProperty("--item-sheet-drag-scale");
            if (cancelled || !completed.claimed) return;

            suppressSheetClick = completed.moved;
            if (suppressSheetClick) window.setTimeout(() => { suppressSheetClick = false; }, 0);
            const distance = Math.max(0, completed.deltaY);
            const velocity = Math.max(completed.velocity, completed.peakVelocity);
            const fastFlick = velocity >= .65 && distance >= 24;
            const longDrag = distance >= 120;
            const expanded = panel.classList.contains("is-expanded");
            if (longDrag || fastFlick) {
                close({ restoreFocus: true });
            } else if (expanded && distance >= 54) {
                panel.classList.remove("is-expanded");
            }
            // Otherwise CSS transitions the panel back to its resting position.
        };

        panel.addEventListener("touchstart", beginSheetTouch, { passive: true });
        panel.addEventListener("touchmove", moveSheetTouch, { passive: false });
        panel.addEventListener("touchend", finishSheetTouch, { passive: true });
        panel.addEventListener("touchcancel", event => finishSheetTouch(event, true), { passive: true });

        sheet.addEventListener("keydown", event => {
            if (event.key === "Escape") {
                event.preventDefault();
                close({ restoreFocus: true });
                return;
            }
            if (event.key !== "Tab") return;
            const focusable = [...sheet.querySelectorAll(
                'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'
            )].filter(element => element.getClientRects().length);
            if (!focusable.length) return;
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (event.shiftKey && (document.activeElement === first || !sheet.contains(document.activeElement))) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        });

        if (handle && panel && typeof window.PointerEvent !== "undefined") {
            handle.addEventListener("click", event => {
                if (!suppressHandleClick) return;
                event.preventDefault();
                event.stopImmediatePropagation();
                suppressHandleClick = false;
            }, true);

            handle.addEventListener("pointerdown", event => {
                if (event.pointerType === "mouse" && event.button !== 0) return;
                if (closeStarted) return;
                drag = {
                    pointerId: event.pointerId,
                    startY: event.clientY,
                    lastY: event.clientY,
                    lastTime: event.timeStamp,
                    deltaY: 0,
                    velocity: 0,
                    moved: false
                };
                panel.classList.add("is-dragging");
                try { handle.setPointerCapture(event.pointerId); } catch (_) { }
            });

            handle.addEventListener("pointermove", event => {
                if (!drag || drag.pointerId !== event.pointerId) return;
                const elapsed = Math.max(1, event.timeStamp - drag.lastTime);
                drag.deltaY = event.clientY - drag.startY;
                drag.velocity = (event.clientY - drag.lastY) / elapsed;
                drag.lastY = event.clientY;
                drag.lastTime = event.timeStamp;
                if (Math.abs(drag.deltaY) > 5) drag.moved = true;
                panel.style.setProperty("--item-sheet-drag-y", Math.max(0, drag.deltaY) + "px");
            });

            const finishDrag = (event, cancelled = false) => {
                if (!drag || drag.pointerId !== event.pointerId) return;
                const completed = drag;
                drag = null;
                panel.classList.remove("is-dragging");
                panel.style.removeProperty("--item-sheet-drag-y");
                if (completed.moved) {
                    suppressHandleClick = true;
                    window.setTimeout(() => { suppressHandleClick = false; }, 0);
                }
                if (cancelled) return;

                const expanded = panel.classList.contains("is-expanded");
                const shouldClose = completed.deltaY >= 120 ||
                    (completed.deltaY >= 24 && completed.velocity >= 0.65);
                if (shouldClose) {
                    close({ restoreFocus: true });
                } else if (expanded && completed.deltaY > 54) {
                    panel.classList.remove("is-expanded");
                } else if (completed.deltaY < -44) {
                    panel.classList.add("is-expanded");
                } else if (expanded && completed.deltaY > 54) {
                    panel.classList.remove("is-expanded");
                }
            };

            handle.addEventListener("pointerup", event => finishDrag(event));
            handle.addEventListener("pointercancel", event => finishDrag(event, true));
            handle.addEventListener("lostpointercapture", event => finishDrag(event, true));
        }

        const supportsPopover = typeof sheet.showPopover === "function";
        if (supportsPopover) sheet.setAttribute("popover", "manual");
        document.body.appendChild(sheet);
        document.body.classList.add("item-actions-open");
        if (supportsPopover) {
            try { sheet.showPopover(); }
            catch (_) { sheet.removeAttribute("popover"); }
        }
        window.requestAnimationFrame(() => {
            if (!closeStarted && sheet.isConnected) sheet.classList.add("is-open");
        });
        return close;
    }

    function openHomeEntityActions(type, rawId) {
        const id = homeEntityId(rawId, type);
        if (!id) return;
        const item = homeEntityForAction(type, id);
        if (!item) { showToast("This item is no longer available."); return; }
        if (type === "track") {
            const track = homeRecentTrack(id, item);
            if (track) openItemActions(track, "Song");
            else showToast("This song is no longer available.");
            return;
        }
        const title = homeEntityTitle(item);
        const typeLabel = type === "artist" ? "Artist" : type === "album" ? "Album" : "Playlist";
        const image = homeEntityImage(item) || coverOf(item) || placeholderCover;
        const sheet = document.createElement("section");
        sheet.id = "homeEntityActionsSheet";
        sheet.className = "item-actions-overlay home-entity-actions-overlay";
        sheet.setAttribute("role", "dialog");
        sheet.setAttribute("aria-modal", "true");
        sheet.setAttribute("aria-label", "Actions for " + title);
        const actions = [
            { id: "play", icon: "▶", title: type === "artist" ? "Play top tracks" : type === "album" ? "Play album" : "Play playlist", desc: type === "artist" ? "Start with this artist's popular songs" : "Start playing this collection" },
            { id: "open", icon: "↗", title: "Open " + typeLabel.toLowerCase(), desc: "See tracks and more details" },
            { id: "share", icon: "⇧", title: "Share " + typeLabel.toLowerCase(), desc: "Send a direct Spotifly link" }
        ];
        const playerTabs = ["lyrics", "queue", "related"];
        const nowPlayingMarkup = nowPlayingItem
            ? '<section class="item-actions-now-playing" aria-label="Now playing">' +
            '<div class="item-actions-now-playing-heading"><strong>Now playing</strong><button type="button" class="item-actions-now-playing-collapse" data-item-action="toggle-now-playing" aria-label="Collapse now playing" aria-expanded="true">⌄</button></div>' +
            '<div class="item-actions-player-card">' +
            '<div class="item-actions-player-track"><img src="' + esc(coverOf(nowPlayingItem)) + '" alt="" loading="lazy"><div class="item-actions-player-copy"><strong>' + esc(titleOf(nowPlayingItem)) + '</strong><small>' + esc(nowPlayingArtistName) + '</small></div>' +
            '<button type="button" class="item-actions-player-toggle" data-item-action="now-playing-toggle" aria-label="' + (state.isPlaying ? "Pause playback" : "Resume playback") + '" aria-pressed="' + String(state.isPlaying) + '">' + (state.isPlaying ? "Ⅱ" : "▶") + '</button></div>' +
            '<div class="item-actions-player-progress" role="progressbar" aria-label="Playback progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + String(Math.round(nowPlayingProgress)) + '"><span id="itemActionsPlayerProgressFill" style="width:' + String(nowPlayingProgress) + '%"></span></div>' +
            '<div class="item-actions-player-tabs" role="tablist" aria-label="Player sections">' +
            playerTabs.map(tab => '<button type="button" class="item-actions-player-tab' + (activePlayerTab === tab ? ' active' : '') + '" role="tab" aria-selected="' + String(activePlayerTab === tab) + '" data-item-player-tab="' + tab + '">' + tab[0].toUpperCase() + tab.slice(1) + '</button>').join("") +
            '</div></div></section>'
            : "";
        sheet.innerHTML = '<button type="button" class="item-actions-scrim" data-item-action="close" aria-label="Close options"></button>' +
            '<div class="item-actions-panel glass-panel"><div class="item-actions-header"><button type="button" class="item-actions-handle" data-item-action="close" aria-label="Close options"></button>' +
            nowPlayingMarkup +
            '<div class="item-actions-now">' + (isTrack ? '<button type="button" class="item-actions-play" data-item-action="play" aria-label="Play ' + esc(titleOf(item)) + '">▶</button>' : '<span class="item-actions-entity-mark" aria-hidden="true">◈</span>') +
            '<img src="' + esc(coverOf(item)) + '" alt="" loading="lazy"><div class="item-actions-track-copy"><span class="eyebrow">QUICK PICK</span><strong>' + esc(titleOf(item)) + '</strong><small>' + esc(isTrack ? artistName : type + (artistName !== "Unknown artist" ? " · " + artistName : "")) + '</small></div></div></div>' +
            '<div class="item-actions-list" role="group" aria-label="Song actions">' + actions.map(action => '<button type="button" class="item-action-row" data-item-action="' + action.id + '"><span class="item-action-icon">' + action.icon + '</span><span><strong>' + esc(action.title) + '</strong><small>' + esc(action.desc) + '</small></span><span class="item-action-arrow">›</span></button>').join("") + '</div></div>';
        const close = mountItemActionsSheet(sheet);
        sheet.querySelectorAll("[data-home-entity-action]").forEach(button => button.addEventListener("click", async () => {
            const action = button.dataset.homeEntityAction;
            if (action === "close") { close({ restoreFocus: true }); return; }
            close();
            if (action === "play") { await playHomeEntity(type, id); return; }
            if (action === "open") { openHomeExploreEntity(type, id); return; }
            if (action === "share") {
                const url = location.origin + "/" + type + "/" + encodeURIComponent(id);
                const shareData = { title, text: title + " · " + typeLabel, url };
                try {
                    if (navigator.share) await navigator.share(shareData);
                    else if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(url); showToast("Spotifly link copied."); }
                    else showToast(url);
                } catch (error) { if (error?.name !== "AbortError") showToast("Sharing isn't available here."); }
            }
        }));
        sheet.querySelector(".item-action-row")?.focus();
    }
    const RECENTLY_LISTENED_KEY = "makplay_recently_listened";
    const MAX_RECENTLY_LISTENED = 50;

    function rememberRecentlyListened(item, type) {
        if (!["track", "album", "playlist"].includes(type) || !item || typeof item !== "object") return;
        const id = homeEntityId(item, type);
        if (!id) return;
        const title = homeEntityTitle(item);
        const entry = {
            id, type, title,
            subtitle: type === "track"
                ? artistOf(item)
                : type === "album"
                    ? catalogEntityArtist(item)
                    : (item?.owner?.display_name || item?.owner?.name || item?.owner_name || "Playlist"),
            cover: homeEntityImage(item) || coverOf(item) || "",
            listenedAt: Date.now()
        };
        const history = safeParse(RECENTLY_LISTENED_KEY, []).filter(row =>
            row && ["track", "album", "playlist"].includes(row.type) &&
            homeEntityId(row.id, row.type) &&
            !(row.type === type && homeEntityId(row.id, row.type) === id)
        );
        appStorage.setItem(RECENTLY_LISTENED_KEY, JSON.stringify([entry, ...history].slice(0, MAX_RECENTLY_LISTENED)));
    }

    function renderRecentlyListenedSection(excludeTrackIds = new Set(), title = "Recently listened", entries = null) {
        const recent = (Array.isArray(entries) ? entries : safeParse(RECENTLY_LISTENED_KEY, []))
            .filter(item => item && ["track", "album", "playlist"].includes(item.type) && homeEntityId(item.id, item.type))
            .filter(item => item.type !== "track" || !excludeTrackIds.has(String(homeEntityId(item.id, "track"))))
            .slice(0, 50);
        if (!recent.length) return "";
        const cards = recent.map(item => {
            const typeLabel = item.type === "track" ? "Song" : item.type === "album" ? "Album" : "Playlist";
            return homeEntityCardMarkup({
                type: item.type, id: item.id, title: String(item.title || typeLabel),
                subtitle: String(item.subtitle || typeLabel), image: String(item.cover || ""),
                typeLabel: "Recently listened · " + typeLabel,
                cardClasses: "recently-listened-card"
            });
        }).join("");
        return '<section class="section-block home-entity-section recently-listened-section"><div class="section-heading"><h3>' + esc(title) + '</h3></div><div class="carousel">' + cards + '</div></section>';
    }
    function homePlaybackTrackSignature(track) {
        if (!track) return null;
        return [String(idOf(track) || ""), titleOf(track), artistOf(track), coverOf(track)];
    }

    function homePlaybackSectionsSignature() {
        return JSON.stringify({
            current: homePlaybackTrackSignature(isLocalDownload(state.current) ? null : state.current),
            queue: uniqueTracks(state.queue.filter(track => !isLocalDownload(track))).map(homePlaybackTrackSignature),
            recent: uniqueTracks(state.recent).map(homePlaybackTrackSignature),
            hidden: [...state.hiddenTracks].sort()
        });
    }

    function homePlaybackCompositionSnapshot() {
        return {
            currentTrack: isLocalDownload(state.current) ? null : state.current,
            queue: state.queue.filter(track => !isLocalDownload(track)),
            recentTracks: state.recent,
            hiddenTrackIds: state.hiddenTracks
        };
    }

    function homePlaybackShelves({ currentTrack, queue, recentTracks }) {
        const visibleQueue = uniqueTracks(queue).filter(track => !isHiddenTrack(track));
        const currentIndex = visibleQueue.findIndex(track => idOf(track) === idOf(currentTrack));
        return [
            { id: "up-next", title: "Up next", items: visibleQueue.slice(currentIndex + 1) },
            { id: "recently-played", title: "Recently Played", items: uniqueTracks(recentTracks).filter(track => !isHiddenTrack(track)) }
        ];
    }

    function bindHomeSectionActions(root = document) {
        root.querySelectorAll("[data-section-action]").forEach(btn => {
            if (btn.dataset.homeEntityTypeBound) return;
            btn.addEventListener("click", () => openHomeExplore(btn.dataset.sectionAction));
            btn.dataset.homeEntityTypeBound = "1";
        });
    }

    function renderHomePlaybackSections(force = false) {
        const root = $("homeSections");
        if (!root || state.view !== "homeView") return false;

        const signature = homePlaybackSectionsSignature();
        if (!force && state.homePlaybackSectionsKey === signature) return false;

        const snapshot = homePlaybackCompositionSnapshot();
        const sections = window.MakPlayHomeComposer?.buildHomePlaybackSections?.(snapshot) ?? homePlaybackShelves(snapshot);
        if (!Array.isArray(sections)) return false;

        const liveIds = new Set(["up-next", "recently-played"]);
        const scrollPositions = new Map();
        for (const id of liveIds) {
            const previous = document.getElementById("section-" + id);
            scrollPositions.set(id, previous?.querySelector(".carousel")?.scrollLeft || 0);
        }

        const nodes = [];
        for (const section of sections) {
            if (!liveIds.has(section.id) || !Array.isArray(section.items) || !section.items.length) continue;
            const limit = section.id === "up-next" ? 50 : 20;
            const markup = sectionTemplate(section.title, section.items.slice(0, limit), "small", "See all", section.id);
            if (!markup) continue;
            const template = document.createElement("template");
            template.innerHTML = markup.trim();
            const node = template.content.firstElementChild;
            if (node) {
                nodes.push({ id: section.id, node, scrollLeft: scrollPositions.get(section.id) || 0 });
            }
        }

        // Replace only the two playback-owned sections. All recommendation,
        // discovery, album, artist, playlist and release DOM remains untouched.
        for (const id of liveIds) {
            const existing = document.getElementById("section-" + id);
            if (existing?.parentElement === root) existing.remove();
            if (!sections.some(section => section.id === id)) homeExploreSections.delete("section-" + id);
        }

        const anchor = [...root.children].find(child =>
            child.matches?.(".section-block") && !liveIds.has(child.id.replace(/^section-/, ""))
        ) || null;
        for (const entry of nodes) {
            root.insertBefore(entry.node, anchor);
            const carousel = entry.node.querySelector(".carousel");
            if (carousel) carousel.scrollLeft = entry.scrollLeft;
        }

        bindHomeSectionActions(root);
        state.homePlaybackSectionsKey = signature;
        return true;
    }

    function renderHomeSections(requestId = state.homeRequestId) {
        if (requestId !== state.homeRequestId) return;
        renderHomeQuickAccess();
        homeExploreSections.clear();

        const recent = uniqueTracks(state.recent);
        const recs = uniqueTracks(state.recommendations);
        const releases = uniqueTracks(state.releases);
        const personalizedCandidates = uniqueTracks(state.homePersonalizedRecommendations);
        const entities = state.homeEntities || { artists: [], albums: [], playlists: [] };
        const currentId = spotifyTrackIdOf(state.current);
        const upNext = uniqueTracks(state.queue.filter(track => !isLocalDownload(track))).filter(track => !isHiddenTrack(track));
        const upNextIds = new Set(upNext.map(track => String(idOf(track))).filter(Boolean));
        const recentlyListened = safeParse(RECENTLY_LISTENED_KEY, []);
        state.homePool = uniqueTracks([
            ...recent, ...recs, ...releases, ...personalizedCandidates,
            ...(Array.isArray(entities.tracks) ? entities.tracks : []),
            ...(Array.isArray(entities.internalTracks) ? entities.internalTracks : [])
        ]).filter(track => !isHiddenTrack(track));

        const composer = window.MakPlayHomeComposer;
        const composition = composer?.buildHomeComposition?.({
            now: Date.now(),
            profile: state.listenerProfile,
            currentTrack: state.current,
            queue: upNext,
            recentTracks: recent,
            recentlyListened,
            personalizedRecommendations: personalizedCandidates,
            recommendations: recs,
            releases,
            entities,
            hiddenTrackIds: state.hiddenTracks,
            personalizedSeedKey: state.homePersonalizedSeedKey,
            statuses: {
                personalized: state.homePersonalizedStatus,
                recommendations: state.homeStatus.recommendations,
                releases: state.homeStatus.releases
            }
        }) ?? {
            sections: [
                ...homePlaybackShelves(homePlaybackCompositionSnapshot()),
                { id: "recently-listened", title: "Recently listened", items: recentlyListened },
                { id: "personalized", title: "Picked for your taste", items: personalizedCandidates.filter(track => !isHiddenTrack(track)), status: state.homePersonalizedStatus },
                { id: "current-recommendations", title: state.current ? "More like " + titleOf(state.current) : "Recommended for you", items: recs.filter(track => !isHiddenTrack(track)), status: state.homeStatus.recommendations },
                { id: "new-releases", title: "New releases for you", items: releases.filter(track => !isHiddenTrack(track)), status: state.homeStatus.releases },
                { id: "internal-link-recommendations", title: "More to discover", items: uniqueTracks(entities.internalTracks || []).filter(track => !isHiddenTrack(track)) },
                { id: "similar-albums", title: "Similar albums", items: entities.similarAlbums || [] },
                { id: "album-tracks", title: "From this album", items: uniqueTracks(entities.albumTracks || []).filter(track => !isHiddenTrack(track)) },
                { id: "albums", title: "Albums for you", items: entities.albums || [] },
                { id: "artists", title: "Artists for you", items: entities.artists || [] },
                { id: "playlists", title: "Playlists for you", items: entities.playlists || [] },
                { id: "latest-releases", title: "Latest releases", items: entities.latestReleases || [] },
                { id: "singles", title: "Singles", items: entities.singles || [] },
                { id: "compilations", title: "Compilations", items: entities.compilations || [] },
                { id: "more-from-artist", title: "More from this artist", items: entities.moreFromArtist || [] }
            ]
        };
        if (!composition || !Array.isArray(composition.sections)) {
            console.error("M5 Home composer is unavailable; keeping the existing Home snapshot.");
            return;
        }
        state.homeComposition = composition;

        // Home v2: choose a real, already-loaded track for the editorial feature.
        // This is presentation-only; it does not trigger requests or alter playback state.
        const featuredTrack = [...personalizedCandidates, ...recs, ...recent, state.current, ...releases]
            .find(track => track && !isHiddenTrack(track));
        const featuredTrackId = featuredTrack ? String(idOf(featuredTrack) || "") : "";
        const featuredTitle = featuredTrack ? titleOf(featuredTrack) : "";
        const featuredArtistName = featuredTrack ? artistOf(featuredTrack) : "";
        const featuredCover = featuredTrack ? coverOf(featuredTrack) : "";
        const featuredLabel = personalizedCandidates.length ? "PICKED FOR YOUR TASTE"
            : recs.length ? "BASED ON YOUR LISTENING"
                : recent.length ? "BACK TO YOUR MUSIC"
                    : "DISCOVER SPOTIFLY";
        const featuredMarkup = featuredTrack && featuredTrackId
            ? '<section class="home-featured" aria-label="Featured music">' +
            '<div class="home-featured-copy">' +
            '<span class="home-featured-label">' + esc(featuredLabel) + '</span>' +
            '<h2 class="home-featured-title">' + esc(featuredTitle) + '</h2>' +
            '<div class="home-featured-subtitle">' + esc(featuredArtistName || "Spotifly") + '</div>' +
            '<div class="home-featured-actions">' +
            '<button type="button" class="home-featured-play" data-home-feature-play="' + esc(featuredTrackId) + '">Play now</button>' +
            '<button type="button" class="home-featured-open" data-home-feature-open>Explore</button>' +
            '</div>' +
            '</div>' +
            '<div class="home-featured-art-wrap">' +
            (featuredCover
                ? '<img class="home-featured-art" src="' + esc(featuredCover) + '" alt="" loading="eager" decoding="async">'
                : '<div class="home-featured-art-fallback" aria-hidden="true">♫</div>') +
            '<div class="home-featured-caption">FEATURED FOR YOU</div>' +
            '</div>' +
            '</section>'
            : '<section class="home-featured home-featured-empty" aria-label="Discover music">' +
            '<div class="home-featured-copy"><span class="home-featured-label">WELCOME TO SPOTIFLY</span>' +
            '<h2 class="home-featured-title">Find your next favourite.</h2>' +
            '<div class="home-featured-subtitle">Search for a song, artist, album or playlist.</div>' +
            '<div class="home-featured-actions"><button type="button" class="home-featured-play" data-home-feature-search>Start exploring</button></div>' +
            '</div><div class="home-featured-art-wrap"><div class="home-featured-art-fallback" aria-hidden="true">♫</div></div>' +
            '</section>';

        // Put the feature directly above the dynamic shelves. The existing shelf
        // composer continues to own all discovery and playback-derived content.
        const featureRoot = $("homeFeatured");
        if (featureRoot) {
            featureRoot.innerHTML = featuredMarkup;
            const playButton = featureRoot.querySelector("[data-home-feature-play]");
            playButton?.addEventListener("click", () => {
                const selected = [featuredTrack, ...personalizedCandidates, ...recs, ...recent, ...releases]
                    .find(track => track && String(idOf(track)) === playButton.dataset.homeFeaturePlay);
                if (selected) playTrack(selected, { sourceType: "home", sourceTitle: "Featured for you", motionSource: playButton });
            });
            featureRoot.querySelector("[data-home-feature-open]")?.addEventListener("click", () => {
                if (featuredTrackId) navigateToItemRoute("track", featuredTrackId);
            });
            featureRoot.querySelector("[data-home-feature-search]")?.addEventListener("click", () => setView("searchView"));
        }

        const priorityOrder = [
            "up-next", "recently-played", "recently-listened", "personalized",
            "rediscovery", "current-recommendations", "new-releases",
            "internal-link-recommendations", "similar-albums", "album-tracks",
            "albums", "artists", "playlists", "latest-releases", "singles",
            "compilations", "more-from-artist", "artist-top-tracks", "genres"
        ];
        const priorityIndex = new Map(priorityOrder.map((id, index) => [id, index]));
        composition.sections.sort((a, b) =>
            (priorityIndex.get(a.id) ?? 100) - (priorityIndex.get(b.id) ?? 100)
        );

        const sections = [];
        for (const section of composition.sections) {
            switch (section.id) {
                case "recently-listened": {
                    const markup = renderRecentlyListenedSection(upNextIds, section.title, section.items);
                    if (markup) sections.push(markup);
                    break;
                }
                case "recently-played":
                    if (section.items.length) sections.push(sectionTemplate(section.title, section.items.slice(0, 20), "small", "See all", "recently-played"));
                    break;
                case "up-next":
                    if (section.items.length) sections.push(sectionTemplate(section.title, section.items.slice(0, 50), "small", "See all", "up-next"));
                    break;
                case "rediscovery":
                    if (section.items.length) sections.push(sectionTemplate(section.title, section.items.slice(0, 12), "small", "See all", "rediscovery"));
                    break;
                case "personalized":
                    if (section.status === "loading") {
                        sections.push(homeStatusCard("Finding music for your taste", "Combining your listening profile with fresh tracks…", { loading: true, retry: false }));
                    } else if (section.status === "error") {
                        sections.push(homeStatusCard("Personalized picks couldn't load", "Your local listening history is safe. Check your connection and refresh Home."));
                    } else if (section.items.length) {
                        sections.push(sectionTemplate(section.title, section.items.slice(0, 24), "art", "See all", "personalized"));
                    } else if (section.status === "empty" && state.homePersonalizedSeedKey) {
                        sections.push(homeStatusCard("Your next favourites are still taking shape", "We couldn't find enough fresh matches yet. Keep listening and try again later.", { retry: false }));
                    } else if (section.status === "empty" && !recent.length && !currentId) {
                        sections.push(homeStatusCard("Your Home learns your taste", "Play a few songs and Spotifly will shape recommendations around what you enjoy.", { retry: false }));
                    }
                    break;
                case "current-recommendations":
                    if (section.status === "loading") {
                        sections.push(homeStatusCard("Finding your next repeat", "Looking for music related to the track you're listening to…", { loading: true, retry: false }));
                    } else if (section.status === "error") {
                        sections.push(homeStatusCard("Recommendations couldn't load", "Your current track is still available. Check your connection and try again."));
                    } else if (section.items.length) {
                        sections.push(sectionTemplate(section.title, section.items.slice(0, 50), "art", "See all", "current-recommendations"));
                    } else if (section.status === "ready") {
                        sections.push(homeStatusCard("No recommendations yet", "We couldn't find similar tracks for this song. Try again or keep exploring."));
                    }
                    break;
                case "new-releases":
                    if (section.items.length) {
                        sections.push(homeReleasesSection(section.items, section.title));
                        if (section.status === "error") {
                            sections.push(homeStatusCard("New releases may be out of date", "Showing saved results because the latest refresh failed."));
                        }
                    } else if (section.status === "loading") {
                        sections.push(homeStatusCard("Finding new releases", "Loading the latest tracks…", { loading: true, retry: false }));
                    } else if (section.status === "error") {
                        sections.push(homeStatusCard("New releases couldn't load", "The music service didn't respond in time or returned an error."));
                    } else if (section.status === "ready") {
                        sections.push(homeStatusCard("No new releases available", "Try again later, or search for a song."));
                    }
                    break;
                case "artist-top-tracks":
                case "internal-link-recommendations":
                case "album-tracks":
                    if (section.items.length) sections.push(sectionTemplate(section.title, section.items.slice(0, 24), "art", "See all", section.id));
                    break;
                case "similar-albums":
                    if (section.items.length) sections.push(homeEntitySection(section.title, section.items, "album", "similar"));
                    break;
                case "albums":
                case "latest-releases":
                case "singles":
                case "compilations":
                case "more-from-artist":
                    if (section.items.length) sections.push(homeEntitySection(section.title, section.items, "album", section.id));
                    break;
                case "artists":
                    if (section.items.length) sections.push(homeEntitySection(section.title, section.items, "artist"));
                    break;
                case "playlists":
                    if (section.items.length) sections.push(homeEntitySection(section.title, section.items, "playlist"));
                    break;
                case "genres":
                    sections.push(genreSection(section.title));
                    break;
                default:
                    console.warn("Ignoring unknown Home composition section:", section.id);
            }
        }

        const featuredArtist = entities.primaryArtist || null;
        if (featuredArtist && homeEntityId(featuredArtist, "artist")) {
            sections.unshift(homeEntitySection("Artist spotlight", [featuredArtist], "artist", "spotlight"));
        }

        if (!recent.length && !currentId && !releases.length && state.homeStatus.releases === "ready") {
            sections.unshift('<div class="empty-state">Start by searching for a song. Spotifly will adapt recommendations to the track you play.</div>');
        }

        $("homeSections").innerHTML = sections.join("");
        state.homePlaybackSectionsKey = homePlaybackSectionsSignature();
        if (state.view === "recommendationsView") window.MakPlayRecommendationPage?.render();
        document.querySelectorAll("[data-genre]").forEach(btn => btn.addEventListener("click", () => {
            setView("searchView");
            $("searchInput").value = btn.dataset.genre + " hits";
            runSearch($("searchInput").value);
        }));
        bindHomeSectionActions(document);
        document.querySelectorAll(".section-block .carousel").forEach(carousel => {
            if (carousel.dataset.homeFillBound) return;
            const section = carousel.closest(".section-block");
            const config = section ? homeExploreSections.get(section.id) : null;
            if (!config || config.kind !== "tracks" || !config.title.startsWith("More like ") || config.items.length >= 50) return;
            carousel.dataset.homeFillBound = "1";
            carousel.addEventListener("scroll", () => {
                if (carousel.scrollLeft + carousel.clientWidth >= carousel.scrollWidth - Math.max(100, carousel.clientWidth * 0.25)) {
                    if (!config.loadingMore) void loadMoreHomeTrackRail(config, carousel);
                }
            }, { passive: true });
        });
        document.querySelectorAll("[data-recent-listened-type]").forEach(btn => {
            if (btn.dataset.bound) return;
            btn.dataset.bound = "1";
            btn.addEventListener("click", () => {
                const type = btn.dataset.recentListenedType;
                const id = homeEntityId(btn.dataset.recentListenedId, type);
                if (!id) return;
                const stored = safeParse(RECENTLY_LISTENED_KEY, []).find(item =>
                    item && item.type === type && String(homeEntityId(item.id, type)) === String(id));
                if (!stored) return;
                if (type === "track") {
                    const matchingTrack = [...state.recent, ...state.queue, ...state.homePool, ...state.recommendations, ...state.releases]
                        .find(track => String(idOf(track)) === String(id));
                    const cover = String(stored.cover || (matchingTrack ? coverOf(matchingTrack) : placeholderCover));
                    const title = String(stored.title || "Unknown track");
                    const track = matchingTrack || {
                        id, spotify_id: id, audio_id: id, uri: "spotify:track:" + id,
                        title, name: title, artist: String(stored.subtitle || ""),
                        cover, preview_cover: cover
                    };
                    playTrack(track, { sourceType: "home", sourceTitle: "Recently listened", motionSource: btn });
                    return;
                }
                navigateToItemRoute(type, id);
            });
        });
        document.querySelectorAll("[data-home-entity-type]").forEach(btn => {
            if (btn.dataset.bound) return;
            btn.dataset.bound = "1";
            btn.addEventListener("click", () => openHomeExploreEntity(btn.dataset.homeEntityType, btn.dataset.homeEntityId));
        });
        document.querySelectorAll("[data-home-entity-play-type]").forEach(btn => {
            if (btn.dataset.homePlayBound) return;
            btn.dataset.homePlayBound = "1";
            btn.addEventListener("click", event => {
                event.preventDefault();
                event.stopPropagation();
                void playHomeEntity(btn.dataset.homeEntityPlayType, btn.dataset.homeEntityPlayId, btn);
            });
        });
        document.querySelectorAll("[data-home-entity-menu-type]").forEach(btn => {
            if (btn.dataset.homeMenuBound) return;
            btn.dataset.homeMenuBound = "1";
            btn.addEventListener("click", event => {
                event.preventDefault();
                event.stopPropagation();
                openHomeEntityActions(btn.dataset.homeEntityMenuType, btn.dataset.homeEntityMenuId);
            });
        });
        document.querySelectorAll("[data-home-retry]").forEach(btn => btn.addEventListener("click", () => loadHome(true)));
        bindReleasePagination();
        refreshHomeExploreFromActive(true);
    }
    async function hydrateHomeCache() {
        if (state.homeCacheHydrated) return;
        if (!state.homeCacheHydrationPromise) {
            state.homeCacheHydrationPromise = (async () => {
                if (typeof appStorage.getCache !== "function") return;
                const cached = await appStorage.getCache(HOME_FEED_CACHE_KEY);
                if (!cached || cached.version !== HOME_FEED_CACHE_VERSION) return;

                if (cached.releases?.loaded === true && Array.isArray(cached.releases.tracks)) {
                    state.releases = uniqueTracks(cached.releases.tracks)
                        .filter(track => !isHiddenTrack(track)).slice(0, 50);
                    state.releasesLoaded = true;
                    state.releasesOffset = Math.max(0, Number(cached.releases.offset) || 0);
                    state.releasesHasMore = cached.releases.hasMore === true;
                    state.homeStatus.releases = "ready";
                }

                // Recommendations belong to one current-track context. Never hydrate a
                // rail generated for a different song after the saved current track changes.
                const currentId = idOf(state.current);
                if (currentId && cached.loadedHomeRecommendationSeedId === currentId &&
                    Array.isArray(cached.recommendations)) {
                    state.recommendations = uniqueTracks(cached.recommendations)
                        .filter(track => idOf(track) !== currentId && !isHiddenTrack(track)).slice(0, 50);
                    state.recommendationSeedId = currentId;
                    state.loadedHomeRecommendationSeedId = currentId;
                    state.homeStatus.recommendations = "ready";
                }

                if (Array.isArray(cached.homePersonalizedRecommendations)) {
                    state.homePersonalizedRecommendations = uniqueTracks(cached.homePersonalizedRecommendations)
                        .filter(track => !isHiddenTrack(track)).slice(0, 24);
                    state.loadedHomePersonalizedSeedKey = String(cached.loadedHomePersonalizedSeedKey || "");
                    state.homePersonalizedSeedKey = state.loadedHomePersonalizedSeedKey;
                    state.homePersonalizedLoaded = cached.homePersonalizedLoaded === true;
                    state.homePersonalizedStatus = state.homePersonalizedLoaded
                        ? (state.homePersonalizedRecommendations.length ? "ready" : "empty")
                        : "idle";
                }

                const entitySeed = currentId || idOf(state.recent.find(track => !isHiddenTrack(track)));
                const entities = cached.homeEntities;
                if (entitySeed && cached.homeEntitiesLoaded === true &&
                    cached.homeEntitySeedId === entitySeed && entities && typeof entities === "object") {
                    state.homeEntities = {
                        artists: Array.isArray(entities.artists) ? entities.artists : [],
                        albums: Array.isArray(entities.albums) ? entities.albums : [],
                        tracks: Array.isArray(entities.tracks) ? entities.tracks : [],
                        albumTracks: Array.isArray(entities.albumTracks) ? entities.albumTracks : [],
                        seedAlbum: entities.seedAlbum || null,
                        internalTracks: Array.isArray(entities.internalTracks) ? entities.internalTracks : [],
                        similarAlbums: Array.isArray(entities.similarAlbums) ? entities.similarAlbums : [],
                        playlists: Array.isArray(entities.playlists) ? entities.playlists : [],
                        catalog: Array.isArray(entities.catalog) ? entities.catalog : [],
                        primaryArtist: entities.primaryArtist || null,
                        latestReleases: Array.isArray(entities.latestReleases) ? entities.latestReleases : [],
                        singles: Array.isArray(entities.singles) ? entities.singles : [],
                        compilations: Array.isArray(entities.compilations) ? entities.compilations : [],
                        moreFromArtist: Array.isArray(entities.moreFromArtist) ? entities.moreFromArtist : []
                    };
                    state.similarAlbumsSeedId = String(cached.similarAlbumsSeedId || "");
                    state.similarAlbumsLoaded = cached.similarAlbumsLoaded === true &&
                        cached.similarAlbumsSeedId === entitySeed;
                    state.homeEntitySeedId = entitySeed;
                    state.homeEntitiesLoaded = true;
                }
            })().catch(error => {
                console.warn("Unable to restore cached Home content:", error);
            }).finally(() => {
                state.homeCacheHydrated = true;
                state.homeCacheHydrationPromise = null;
            });
        }
        await state.homeCacheHydrationPromise;
    }

    function persistHomeCache() {
        if (typeof appStorage.setCache !== "function") return Promise.resolve(false);
        const snapshot = {
            version: HOME_FEED_CACHE_VERSION,
            savedAt: Date.now(),
            releases: {
                loaded: Boolean(state.releasesLoaded),
                tracks: uniqueTracks(state.releases).slice(0, 50),
                offset: Math.max(0, Number(state.releasesOffset) || 0),
                hasMore: Boolean(state.releasesHasMore)
            },
            loadedHomeRecommendationSeedId: state.loadedHomeRecommendationSeedId || "",
            recommendations: uniqueTracks(state.recommendations).slice(0, 50),
            loadedHomePersonalizedSeedKey: state.loadedHomePersonalizedSeedKey || "",
            homePersonalizedRecommendations: uniqueTracks(state.homePersonalizedRecommendations).slice(0, 24),
            homePersonalizedLoaded: Boolean(state.homePersonalizedLoaded),
            homeEntitiesLoaded: Boolean(state.homeEntitiesLoaded),
            homeEntitySeedId: state.homeEntitiesLoaded ? (state.homeEntitySeedId || "") : "",
            similarAlbumsSeedId: state.similarAlbumsSeedId || "",
            similarAlbumsLoaded: Boolean(state.similarAlbumsLoaded),
            homeEntities: {
                artists: Array.isArray(state.homeEntities?.artists) ? state.homeEntities.artists : [],
                albums: Array.isArray(state.homeEntities?.albums) ? state.homeEntities.albums : [],
                tracks: Array.isArray(state.homeEntities?.tracks) ? state.homeEntities.tracks : [],
                albumTracks: Array.isArray(state.homeEntities?.albumTracks) ? state.homeEntities.albumTracks : [],
                seedAlbum: state.homeEntities?.seedAlbum || null,
                internalTracks: Array.isArray(state.homeEntities?.internalTracks) ? state.homeEntities.internalTracks : [],
                similarAlbums: Array.isArray(state.homeEntities?.similarAlbums) ? state.homeEntities.similarAlbums : [],
                playlists: Array.isArray(state.homeEntities?.playlists) ? state.homeEntities.playlists : [],
                catalog: Array.isArray(state.homeEntities?.catalog) ? state.homeEntities.catalog : [],
                primaryArtist: state.homeEntities?.primaryArtist || null,
                latestReleases: Array.isArray(state.homeEntities?.latestReleases) ? state.homeEntities.latestReleases : [],
                singles: Array.isArray(state.homeEntities?.singles) ? state.homeEntities.singles : [],
                compilations: Array.isArray(state.homeEntities?.compilations) ? state.homeEntities.compilations : [],
                moreFromArtist: Array.isArray(state.homeEntities?.moreFromArtist) ? state.homeEntities.moreFromArtist : []
            }
        };
        return appStorage.setCache(HOME_FEED_CACHE_KEY, snapshot).catch(error => {
            console.warn("Unable to persist Home content cache:", error);
            return false;
        });
    }

    async function loadHome(forceRefresh = false, refreshSections = null) {
        const requestId = ++state.homeRequestId;
        if (state.homeAbort) state.homeAbort.abort();
        const controller = new AbortController();
        state.homeAbort = controller;
        state.homeRefreshing = true;
        $("refreshHome").setAttribute("aria-busy", "true");
        $("refreshHome").classList.add("is-loading");

        // Restore the last Home snapshot before deciding which remote sections need
        // network requests. A manual refresh still fetches every remote Home section.
        await hydrateHomeCache();
        if (requestId !== state.homeRequestId || controller.signal.aborted) return;

        // Home is a collection of independently cached sections. Local sections
        // (queue/recent history) never hit the API.
        const requested = refreshSections
            ? new Set(refreshSections)
            : new Set(forceRefresh ? ["releases", "recommendations", "personalized", "entities"] : []);
        const currentId = spotifyTrackIdOf(state.current);

        let listenerProfile = null;
        try {
            const analytics = window.MakPlayListeningAnalytics;
            if (typeof analytics?.init === "function") await analytics.init();
            listenerProfile = analytics?.getProfile?.() || null;
            state.listenerProfile = listenerProfile;
        } catch (error) {
            console.warn("Listener profile unavailable; Home will use local recent-track context:", error);
        }

        const recommendationPlan = buildHomeRecommendationPlan(listenerProfile);
        const recommendationSeedKey = String(recommendationPlan.key || "");
        const hasPersonalizedSeeds = Array.isArray(recommendationPlan.seed_ids) && recommendationPlan.seed_ids.length > 0;
        const shouldLoadPersonalized = hasPersonalizedSeeds && (
            requested.has("personalized") ||
            !state.homePersonalizedLoaded ||
            state.loadedHomePersonalizedSeedKey !== recommendationSeedKey
        );

        if (!hasPersonalizedSeeds) {
            state.homePersonalizedRecommendations = [];
            state.homePersonalizedSeedKey = "";
            state.loadedHomePersonalizedSeedKey = "";
            state.homePersonalizedLoaded = false;
            state.homePersonalizedStatus = "empty";
        } else if (shouldLoadPersonalized) {
            if (state.loadedHomePersonalizedSeedKey !== recommendationSeedKey) {
                state.homePersonalizedRecommendations = [];
            }
            state.homePersonalizedSeedKey = recommendationSeedKey;
            state.homePersonalizedStatus = "loading";
            state.homePersonalizedLoaded = false;
        } else {
            state.homePersonalizedStatus = state.homePersonalizedRecommendations.length ? "ready" : "empty";
        }

        const entitySeed = currentId || idOf(state.recent.find(track => !isHiddenTrack(track)));
        const similarAlbumsSeedChanged = entitySeed !== state.similarAlbumsSeedId;
        if (!entitySeed) {
            state.similarAlbumsSeedId = "";
            state.similarAlbumsLoaded = false;
            state.homeEntities = { ...state.homeEntities, similarAlbums: [] };
        } else if (similarAlbumsSeedChanged) {
            state.similarAlbumsSeedId = entitySeed;
            state.similarAlbumsLoaded = false;
            state.homeEntities = { ...state.homeEntities, similarAlbums: [] };
        }
        const shouldLoadSimilarAlbums = Boolean(entitySeed) && (
            requested.has("entities") || !state.similarAlbumsLoaded || similarAlbumsSeedChanged
        );

        if (currentId !== state.recommendationSeedId && !requested.has("recommendations")) {
            // Keep already-rendered recommendations until the user explicitly refreshes
            // or playback changes context; render-only navigation must not fetch them.
            state.recommendationSeedId = currentId;
        }

        const shouldLoadEntities = requested.has("entities") ||
            (!state.homeEntitiesLoaded && entitySeed !== state.homeEntitySeedId);
        const shouldLoadReleases = requested.has("releases") || !state.releasesLoaded;
        const shouldLoadRecommendations = Boolean(currentId) &&
            (requested.has("recommendations") || currentId !== state.loadedHomeRecommendationSeedId);

        state.homeStatus = {
            releases: shouldLoadReleases ? "loading" : (state.releasesLoaded ? "ready" : "idle"),
            recommendations: shouldLoadRecommendations ? "loading" : (state.homeStatus?.recommendations || "idle"),
            entities: shouldLoadEntities ? "loading" : (state.homeEntitiesLoaded ? "ready" : "idle")
        };
        renderHomeSections(requestId);

        const tasks = [];
        if (shouldLoadPersonalized) {
            const engine = window.MakPlayHomeRecommendationEngine;
            const profileSnapshot = listenerProfile;
            const seedIds = recommendationPlan.seed_ids.slice(0, 12);
            tasks.push(getRecommendations(seedIds, controller.signal).then(candidates => {
                if (requestId !== state.homeRequestId || controller.signal.aborted) return;
                const exclusions = new Set([
                    currentId,
                    ...state.queue.map(idOf),
                    ...state.releases.map(idOf),
                    ...state.recommendations.map(idOf)
                ].filter(Boolean));
                const catalog = window.MakPlayCatalogIntelligence;
                const catalogIndex = catalog?.buildCatalogIndex
                    ? catalog.buildCatalogIndex([
                        ...candidates,
                        ...state.releases,
                        ...(state.current ? [state.current] : []),
                        ...(state.homeEntities?.artists || []).map(item => ({ ...item, type: "artist" })),
                        ...(state.homeEntities?.albums || []).map(item => ({ ...item, type: "album" })),
                        ...(Array.isArray(state.homeEntities?.catalog) ? state.homeEntities.catalog : [])
                    ])
                    : null;
                state.catalogMetadataCoverage = catalogIndex?.coverage || null;
                const ranked = engine.rankTracks(candidates, profileSnapshot, {
                    now: Date.now(),
                    currentTrackId: currentId,
                    referenceTrack: state.current,
                    catalogIndex,
                    excludeTrackIds: [...exclusions],
                    limit: 24
                });
                if (requestId !== state.homeRequestId || controller.signal.aborted) return;
                state.homePersonalizedRecommendations = uniqueTracks(ranked)
                    .filter(track => !isHiddenTrack(track)).slice(0, 24);
                state.loadedHomePersonalizedSeedKey = recommendationSeedKey;
                state.homePersonalizedSeedKey = recommendationSeedKey;
                state.homePersonalizedLoaded = true;
                state.homePersonalizedStatus = state.homePersonalizedRecommendations.length ? "ready" : "empty";
                renderHomeSections(requestId);
                void persistHomeCache();
            }).catch(error => {
                if (requestId !== state.homeRequestId || controller.signal.aborted) return;
                console.warn("Home personalized recommendations failed:", error);
                state.homePersonalizedStatus = "error";
                renderHomeSections(requestId);
            }));
        }

        if (shouldLoadEntities && entitySeed) {
            tasks.push(fetchHomeEntityRecommendations(entitySeed, controller.signal).then(entities => {
                if (requestId !== state.homeRequestId || controller.signal.aborted) return;
                state.homeEntities = {
                    ...state.homeEntities,
                    ...entities,
                    similarAlbums: Array.isArray(state.homeEntities?.similarAlbums) ? state.homeEntities.similarAlbums : []
                };
                state.homeEntitySeedId = entitySeed;
                state.homeEntitiesLoaded = true;
                state.homeStatus.entities = "ready";
                renderHomeSections(requestId);
                void persistHomeCache();
            }).catch(error => {
                if (requestId !== state.homeRequestId || controller.signal.aborted) return;
                console.warn("Home entity recommendations failed:", error);
                state.homeStatus.entities = "error";
                renderHomeSections(requestId);
            }));
        }

        if (shouldLoadSimilarAlbums && entitySeed) {
            tasks.push(fetchHomeSimilarAlbums(entitySeed, controller.signal).then(albums => {
                if (requestId !== state.homeRequestId || controller.signal.aborted) return;
                state.homeEntities = { ...state.homeEntities, similarAlbums: albums };
                state.similarAlbumsSeedId = entitySeed;
                state.similarAlbumsLoaded = true;
                renderHomeSections(requestId);
                void persistHomeCache();
            }).catch(error => {
                if (requestId !== state.homeRequestId || controller.signal.aborted) return;
                state.similarAlbumsLoaded = false;
                console.warn("Home similar albums unavailable:", error);
            }));
        }

        if (shouldLoadReleases) {
            state.releasesOffset = 0;
            state.releasesHasMore = true;
            state.releasesLoadingMore = false;
            tasks.push(getReleases(0, controller.signal).then(page => {
                if (requestId !== state.homeRequestId || controller.signal.aborted) return;
                state.releases = page.tracks.slice(0, 50);
                state.releasesOffset = page.nextOffset;
                state.releasesHasMore = page.hasMore;
                state.releasesLoaded = true;
                state.homeStatus.releases = "ready";
                renderHomeSections(requestId);
                void persistHomeCache();
            }).catch(err => {
                if (requestId !== state.homeRequestId || controller.signal.aborted) return;
                console.error("Home releases request failed:", err);
                state.homeStatus.releases = "error";
                renderHomeSections(requestId);
            }));
        }

        if (shouldLoadRecommendations) {
            tasks.push(getRecommendations([currentId], controller.signal).then(async recs => {
                if (requestId !== state.homeRequestId || controller.signal.aborted) return;
                const seedTrack = state.current && idOf(state.current) === currentId
                    ? state.current
                    : [...state.recent, ...state.homePool].find(track => idOf(track) === currentId);
                const enriched = await fillHomeRecommendationRail(seedTrack, recs, controller.signal);
                if (requestId !== state.homeRequestId || controller.signal.aborted ||
                    idOf(state.current) !== currentId) return;
                state.recommendations = enriched;
                state.recommendationSeedId = currentId;
                state.loadedHomeRecommendationSeedId = currentId;
                state.homeStatus.recommendations = "ready";
                renderHomeSections(requestId);
                void persistHomeCache();
            }).catch(err => {
                if (requestId !== state.homeRequestId || controller.signal.aborted) return;
                console.error("Home recommendations request failed:", err);
                state.homeStatus.recommendations = "error";
                renderHomeSections(requestId);
            }));
        }

        await Promise.allSettled(tasks);
        if (requestId !== state.homeRequestId) return;
        state.homeRefreshing = false;
        state.homeAbort = null;
        resetHomePullRefresh();
        $("refreshHome").setAttribute("aria-busy", "false");
        $("refreshHome").classList.remove("is-loading");
        renderHomeSections(requestId);
    }
    function hasHomeDiscoveryContent() {
        const entities = state.homeEntities || {};
        const trackCollections = [
            state.releases,
            state.recommendations,
            state.homePersonalizedRecommendations,
            entities.tracks,
            entities.albumTracks,
            entities.internalTracks,
            entities.catalog
        ];
        const entityCollections = [
            entities.artists,
            entities.albums,
            entities.similarAlbums,
            entities.playlists,
            entities.latestReleases,
            entities.singles,
            entities.compilations,
            entities.moreFromArtist
        ];
        return trackCollections.some(items =>
            Array.isArray(items) && items.some(item => item && !isHiddenTrack(item))
        ) || entityCollections.some(items =>
            Array.isArray(items) && items.length > 0
        ) || Boolean(entities.seedAlbum || entities.primaryArtist);
    }

    function refreshHomeAfterFirstPlaybackIfEmpty() {
        if (state.homeFirstPlaybackRefreshHandled) return;
        // This is deliberately a one-time first-successful-playback check. A
        // populated Home is left untouched, and later track changes never force
        // another Home refresh.
        state.homeFirstPlaybackRefreshHandled = true;
        if (hasHomeDiscoveryContent()) {
            console.info("[MakPlay Home] First-play refresh skipped; Home already has discovery content.");
            return;
        }
        console.info("[MakPlay Home] Refreshing empty Home after first successful playback.");
        void loadHome(true).catch(error => {
            console.warn("[MakPlay Home] Automatic first-play refresh failed:", error);
        });
    }

    function playbackSourceLabel() {
        const session = state.playbackSession;
        if (!session) return "Playing from track selection";
        if (session.mode === "mood" || session.sourceType === "recommendations") return "Playing from Recommendations";
        const title = String(session.sourceTitle || "").trim();
        switch (session.sourceType) {
            case "downloads": return "Offline songs" + (title && title !== "Offline songs" ? " · " + title : "");
            case "playlist": return "Playing from playlist" + (title ? " " + title : "");
            case "album": return "Playing from album" + (title ? " " + title : "");
            case "artist": return "Playing top tracks of artist" + (title ? " " + title : "");
            case "search": return "Playing from recent search" + (title ? " " + title : "");
            case "home": return "Playing from Home";
            case "recent": return "Playing from recent";
            case "library":
                if (/recent/i.test(title)) return "Playing from recent";
                return "Playing from " + (title || "Your Library");
            case "recommendations": return "Playing from Recommendations";
            default: return title ? "Playing from " + title : "Playing from track selection";
        }
    }

    function sameArtworkSource(a, b) {
        if (!a || !b) return false;
        try { return new URL(a, document.baseURI).href === new URL(b, document.baseURI).href; }
        catch { return a === b; }
    }

    function decodeArtworkSource(source) {
        if (!source) return Promise.resolve(false);
        return new Promise(resolve => {
            const probe = new Image();
            let settled = false;
            function finish(ready) {
                if (settled) return;
                settled = true;
                probe.onload = null;
                probe.onerror = null;
                resolve(Boolean(ready));
            }
            async function checkReady() {
                if (settled || !probe.complete || !probe.naturalWidth || !probe.naturalHeight) return;
                try { if (typeof probe.decode === "function") await probe.decode(); } catch (_) { }
                finish(probe.complete && probe.naturalWidth > 0 && probe.naturalHeight > 0);
            }
            probe.decoding = "async";
            probe.onload = checkReady;
            probe.onerror = () => finish(false);
            probe.src = source;
            if (probe.complete && probe.naturalWidth > 0) void checkReady();
        });
    }

    function waitForDisplayedArtwork(image, trackId) {
        return new Promise(resolve => {
            let settled = false;
            let observer = null;
            function finish(ready) {
                if (settled) return;
                settled = true;
                observer?.disconnect();
                image.removeEventListener("load", checkReady);
                image.removeEventListener("error", onError);
                resolve(Boolean(ready));
            }
            async function checkReady() {
                if (settled) return;
                if (image.dataset.trackId !== trackId) {
                    finish(false);
                    return;
                }
                if (!image.complete || !image.naturalWidth || !image.naturalHeight) return;
                try { if (typeof image.decode === "function") await image.decode(); } catch (_) { }
                finish(image.dataset.trackId === trackId &&
                    image.dataset.artworkResolved === "true" &&
                    image.dataset.displayedTrackId === trackId &&
                    sameArtworkSource(image.currentSrc || image.getAttribute("src") || "", image.dataset.sourceUrl || "") &&
                    image.complete && image.naturalWidth > 0 && image.naturalHeight > 0);
            }
            function onError() { finish(false); }
            image.addEventListener("load", checkReady);
            image.addEventListener("error", onError);
            if (typeof MutationObserver === "function") {
                observer = new MutationObserver(() => {
                    if (image.dataset.trackId !== trackId) finish(false);
                    else if (image.dataset.artworkResolved === "true") void checkReady();
                });
                observer.observe(image, { attributes: true, attributeFilter: ["data-track-id", "data-artwork-resolved", "data-displayed-track-id", "src"] });
            }
            void checkReady();
        });
    }

    function markArtworkImageReady(image, trackId, displayedSource, originalSource = displayedSource) {
        if (!image || !trackId || String(idOf(state.current) || "") !== String(trackId) ||
            !image.complete || !image.naturalWidth || !image.naturalHeight) return false;
        const actualSource = image.currentSrc || image.getAttribute("src") || "";
        if (!sameArtworkSource(actualSource, displayedSource)) return false;
        image.dataset.trackId = String(trackId);
        image.dataset.displayedTrackId = String(trackId);
        image.dataset.sourceUrl = actualSource;
        image.dataset.artworkOriginalUrl = originalSource || displayedSource;
        image.dataset.artworkResolved = "true";
        image.style.opacity = "";
        return true;
    }

    function syncMiniArtworkToFullPlayer(trackId) {
        const player = $("fullPlayer");
        const fullCover = $("fullCover");
        const miniCover = $("miniCover");
        if (!player || !fullCover || !miniCover ||
            player.classList.contains("view-hidden") ||
            player.getAttribute("aria-hidden") === "true" ||
            String(idOf(state.current) || "") !== String(trackId)) return false;

        const miniSource = miniCover.currentSrc || miniCover.getAttribute("src") || "";
        const miniReady = Boolean(
            miniSource &&
            miniCover.dataset.trackId === String(trackId) &&
            miniCover.dataset.displayedTrackId === String(trackId) &&
            miniCover.dataset.artworkResolved === "true" &&
            sameArtworkSource(miniSource, miniCover.dataset.sourceUrl || "") &&
            miniCover.complete && miniCover.naturalWidth > 0 && miniCover.naturalHeight > 0
        );
        if (!miniReady) return false;

        // Do not replace a newly requested full-size image while its decode is in
        // progress and there is no already-visible fallback to preserve.
        const fullSource = fullCover.currentSrc || fullCover.getAttribute("src") || "";
        if (fullCover.dataset.trackId === String(trackId) &&
            fullCover.dataset.artworkResolved === "pending" &&
            !fullCover.dataset.displayedTrackId &&
            !sameArtworkSource(fullCover.dataset.sourceUrl || "", miniSource)) return false;
        const fullReady = fullCover.dataset.trackId === String(trackId) &&
            fullCover.dataset.displayedTrackId === String(trackId) &&
            fullCover.dataset.artworkResolved === "true" &&
            sameArtworkSource(fullSource, fullCover.dataset.sourceUrl || "") &&
            fullCover.complete && fullCover.naturalWidth > 0 && fullCover.naturalHeight > 0;
        if (fullReady) return true;

        // Reuse the exact decoded mini-player URL. The browser already has the
        // bitmap, so opening the full player does not need a fresh artwork request.
        if (!sameArtworkSource(fullCover.currentSrc || fullCover.getAttribute("src") || "", miniSource)) {
            fullCover.src = miniSource;
        }
        fullCover.alt = "";
        fullCover.dataset.trackId = String(trackId);
        fullCover.dataset.sourceUrl = miniSource;
        fullCover.dataset.artworkOriginalUrl = miniCover.dataset.artworkOriginalUrl || miniSource;
        fullCover.dataset.artworkResolved = "pending";

        const finish = () => {
            if (String(idOf(state.current) || "") !== String(trackId) ||
                fullCover.dataset.trackId !== String(trackId) ||
                !sameArtworkSource(fullCover.currentSrc || fullCover.getAttribute("src") || "", miniSource)) return;
            void (async () => {
                try { if (typeof fullCover.decode === "function") await fullCover.decode(); } catch { }
                markArtworkImageReady(
                    fullCover,
                    trackId,
                    miniSource,
                    miniCover.dataset.artworkOriginalUrl || miniSource
                );
            })();
        };
        fullCover.addEventListener("load", finish, { once: true });
        fullCover.addEventListener("error", () => {
            if (fullCover.dataset.trackId === String(trackId) &&
                sameArtworkSource(fullCover.currentSrc || fullCover.getAttribute("src") || "", miniSource)) {
                fullCover.dataset.artworkResolved = "error";
                fullCover.style.opacity = "0";
            }
        }, { once: true });
        finish();
        return true;
    }

    function renderMini() {
        const player = $("miniPlayer");
        if (!state.current) { player.classList.add("view-hidden"); player.dataset.trackId = ""; return; }
        const trackId = String(idOf(state.current) || "");
        const previousTrackId = player.dataset.trackId || "";
        player.classList.remove("view-hidden");
        if (previousTrackId && previousTrackId !== trackId) {
            player.classList.remove("track-switch");
            void player.offsetWidth;
            player.classList.add("track-switch");
        }
        player.dataset.trackId = trackId;
        $("miniOpen").setAttribute("aria-label", "Open player: " + titleOf(state.current) + " by " + artistOf(state.current));
        const miniCover = $("miniCover");
        const miniSource = previewCoverOf(state.current);
        const fullCoverSource = coverOf(state.current);
        miniCover.alt = "";
        const reportMiniArtwork = stage => {
            const displayedUrl = miniCover.currentSrc || miniCover.getAttribute("src") || "";
            console.info("[MakPlay artwork routing] Mini player " + stage, {
                trackId,
                sourceField: "preview_cover",
                selectedUrl: miniSource || "(empty)",
                displayedUrl: displayedUrl || "(empty)",
                naturalWidth: Number(miniCover.naturalWidth) || 0,
                naturalHeight: Number(miniCover.naturalHeight) || 0,
                coverUrl: fullCoverSource || "(empty)",
                preview_url: state.current?.preview_url || "(not present; this field is an audio preview, not artwork)"
            });
        };
        const miniRouteLogKey = trackId + "|" + miniSource;
        if (miniCover.dataset.artworkRouteLogKey !== miniRouteLogKey) {
            miniCover.dataset.artworkRouteLogKey = miniRouteLogKey;
            reportMiniArtwork("selected preview_cover");
        }
        const currentMiniSource = miniCover.currentSrc || miniCover.getAttribute("src") || "";
        const miniIsAlreadyDecoded = sameArtworkSource(currentMiniSource, miniSource) &&
            miniCover.complete && miniCover.naturalWidth > 0 && miniCover.naturalHeight > 0;

        if (miniIsAlreadyDecoded) {
            // The same album image can legitimately serve adjacent tracks. Rebind its
            // displayed identity only after confirming the actual bitmap is decoded.
            miniCover.dataset.trackId = trackId;
            miniCover.dataset.displayedTrackId = trackId;
            miniCover.dataset.sourceUrl = miniSource;
            miniCover.dataset.artworkOriginalUrl = miniSource;
            miniCover.dataset.artworkResolved = "true";
            miniCover.style.opacity = "";
            reportMiniArtwork("rendered preview_cover");
            syncMiniArtworkToFullPlayer(trackId);
        } else {
            const requestId = String((Number(miniCover.dataset.artworkRequest) || 0) + 1);
            miniCover.dataset.artworkRequest = requestId;
            miniCover.dataset.trackId = trackId;
            miniCover.dataset.sourceUrl = miniSource;
            miniCover.dataset.artworkResolved = "pending";
            delete miniCover.dataset.displayedTrackId;

            // Never leave the previous track's pixels visible when the new artwork
            // request is slow or fails. Try the preview rendition, then the full
            // rendition, and finally the neutral placeholder.
            miniCover.style.opacity = "0";
            const candidates = [...new Set([miniSource, fullCoverSource, placeholderCover].filter(Boolean))];
            let candidateIndex = 0;
            const stillCurrent = () =>
                player.dataset.trackId === trackId &&
                miniCover.dataset.artworkRequest === requestId &&
                String(idOf(state.current) || "") === trackId;

            const markCandidateReady = async candidate => {
                if (!stillCurrent() ||
                    !sameArtworkSource(miniCover.currentSrc || miniCover.getAttribute("src") || "", candidate) ||
                    !miniCover.complete || !miniCover.naturalWidth || !miniCover.naturalHeight) return;
                try {
                    if (typeof miniCover.decode === "function") await miniCover.decode();
                } catch {
                    if (!stillCurrent()) return;
                    candidateIndex += 1;
                    tryNextCandidate();
                    return;
                }
                if (!stillCurrent() ||
                    !sameArtworkSource(miniCover.currentSrc || miniCover.getAttribute("src") || "", candidate) ||
                    !miniCover.complete || !miniCover.naturalWidth || !miniCover.naturalHeight) return;
                miniCover.dataset.sourceUrl = candidate;
                miniCover.dataset.artworkOriginalUrl = candidate;
                miniCover.dataset.displayedTrackId = trackId;
                miniCover.dataset.artworkResolved = "true";
                miniCover.style.opacity = "";
                reportMiniArtwork("rendered preview_cover");
                syncMiniArtworkToFullPlayer(trackId);
            };

            const tryNextCandidate = () => {
                if (!stillCurrent()) return;
                if (candidateIndex >= candidates.length) {
                    miniCover.dataset.artworkResolved = "error";
                    miniCover.style.opacity = "0";
                    miniCover.onload = null;
                    miniCover.onerror = null;
                    miniCover.removeAttribute("src");
                    console.warn("[MakPlay artwork routing] Mini player artwork candidates failed", {
                        trackId, candidates
                    });
                    return;
                }

                const candidate = candidates[candidateIndex];
                miniCover.onload = () => { void markCandidateReady(candidate); };
                miniCover.onerror = () => {
                    if (!stillCurrent()) return;
                    const displayedSource = miniCover.currentSrc || miniCover.getAttribute("src") || "";
                    if (!sameArtworkSource(displayedSource, candidate)) return;
                    candidateIndex += 1;
                    tryNextCandidate();
                };

                const displayedSource = miniCover.currentSrc || miniCover.getAttribute("src") || "";
                if (sameArtworkSource(displayedSource, candidate)) {
                    if (miniCover.complete) {
                        if (miniCover.naturalWidth > 0) void markCandidateReady(candidate);
                        else {
                            candidateIndex += 1;
                            tryNextCandidate();
                        }
                    }
                    return;
                }

                miniCover.src = candidate;
                // Cached images may already be complete before the load callback runs.
                if (miniCover.complete) {
                    if (miniCover.naturalWidth > 0) void markCandidateReady(candidate);
                    else {
                        candidateIndex += 1;
                        tryNextCandidate();
                    }
                }
            };

            tryNextCandidate();
        }
        setPlayerMarqueeText($("miniTitle"), titleOf(state.current));
        setPlayerMarqueeText($("miniArtist"), artistOf(state.current));
        $("miniSource").textContent = playbackSourceLabel();
        $("miniSource").title = playbackSourceLabel();
        updateLikeControls();
        updateProgress();
    }

    const fullArtworkObjectUrls = new Map();

    function isCurrentFullArtwork(image, trackId, source) {
        const originalSource = image?.dataset?.artworkOriginalUrl || image?.dataset?.sourceUrl || "";
        return image?.dataset?.trackId === trackId &&
            image?.dataset?.displayedTrackId === trackId &&
            sameArtworkSource(originalSource, source);
    }

    function fullArtworkBlobCacheKey(trackId, source) {
        // Older image blobs were keyed only by track ID, so a stale/mis-selected
        // rendition could be reused for a different URL with the same dimensions.
        return String(trackId || "") + "|" + String(source || "");
    }

    function fullArtworkObjectUrl(trackId, source, blob) {
        const key = fullArtworkBlobCacheKey(trackId, source);
        if (fullArtworkObjectUrls.has(key)) {
            const cachedUrl = fullArtworkObjectUrls.get(key);
            fullArtworkObjectUrls.delete(key);
            fullArtworkObjectUrls.set(key, cachedUrl);
            return cachedUrl;
        }
        const objectUrl = URL.createObjectURL(blob);
        fullArtworkObjectUrls.set(key, objectUrl);
        while (fullArtworkObjectUrls.size > 30) {
            const oldestKey = fullArtworkObjectUrls.keys().next().value;
            const oldestUrl = fullArtworkObjectUrls.get(oldestKey);
            const activeUrl = $("fullCover").currentSrc || $("fullCover").src;
            if (oldestUrl && oldestUrl === activeUrl) {
                // Preserve a currently displayed bitmap and evict the next-oldest item.
                fullArtworkObjectUrls.delete(oldestKey);
                fullArtworkObjectUrls.set(oldestKey, oldestUrl);
                continue;
            }
            if (oldestUrl) URL.revokeObjectURL(oldestUrl);
            fullArtworkObjectUrls.delete(oldestKey);
        }
        return objectUrl;
    }

    const fullArtworkCacheFetches = new Map();

    function cacheFullArtworkInBackground(trackId, source, image = null) {
        if (!trackId || !/^[A-Za-z0-9]{22}$/.test(trackId) ||
            !/^https?:\/\//i.test(source) ||
            typeof appStorage.setImageBlob !== "function" ||
            typeof fetch !== "function") return Promise.resolve(false);
        if (image && (Number(image.naturalWidth) < 640 || Number(image.naturalHeight) < 640)) {
            return Promise.resolve(false);
        }

        const key = fullArtworkBlobCacheKey(trackId, source);
        if (fullArtworkCacheFetches.has(key)) return fullArtworkCacheFetches.get(key);
        const task = (async () => {
            try {
                if (typeof appStorage.getImageBlob === "function") {
                    const existing = await appStorage.getImageBlob(key);
                    if (existing?.size) return true;
                }
                const response = await fetch(source, {
                    mode: "cors",
                    credentials: "omit",
                    cache: "force-cache"
                });
                if (!response.ok || !/^image\//i.test(response.headers.get("content-type") || "")) return false;
                const blob = await response.blob();
                if (!blob?.size || blob.size > 2 * 1024 * 1024) return false;
                return await appStorage.setImageBlob(key, blob);
            } catch (error) {
                console.debug("Could not persist full-player artwork:", error);
                return false;
            } finally {
                if (fullArtworkCacheFetches.get(key) === task) fullArtworkCacheFetches.delete(key);
            }
        })();
        fullArtworkCacheFetches.set(key, task);
        return task;
    }

    function preferHigherResolutionArtwork(current, candidate) {
        if (!candidate?.url) return current;
        if (!current?.url) return candidate;
        const currentDetails = artworkSourceDetails(current);
        const candidateDetails = artworkSourceDetails(candidate);
        const currentArea = Number(currentDetails?.width || current.width || 0) *
            Number(currentDetails?.height || current.height || 0);
        const candidateArea = Number(candidateDetails?.width || candidate.width || 0) *
            Number(candidateDetails?.height || candidate.height || 0);
        if (!currentArea && candidateArea) return { ...candidate, width: candidateDetails.width, height: candidateDetails.height };
        if (candidateArea > currentArea) return { ...candidate, width: candidateDetails.width, height: candidateDetails.height };
        // If neither URL exposes dimensions, a result with more image variants is
        // better evidence than a compact single-URL history record.
        if (!candidateArea && !currentArea &&
            Number(candidate.variantCount || 0) > Number(current.variantCount || 0)) return candidate;
        return { ...current, width: currentDetails?.width || current.width || 0, height: currentDetails?.height || current.height || 0 };
    }

    async function resolveFullArtworkSource(trackId, track, initialSource) {
        if (!trackId) return initialSource;
        // v2 deliberately ignores older entries written when artwork URLs could
        // be rewritten to assumed Spotify image IDs.
        const cacheKey = "full-artwork-meta:v2:" + trackId;
        const maxAge = 30 * 24 * 60 * 60 * 1000;
        let best = initialSource;
        let cachedMeta = null;
        try { cachedMeta = await readPlayerDataCache(cacheKey); } catch { }
        if (cachedMeta?.url) {
            const cachedSource = artworkSourceDetails(cachedMeta);
            best = preferHigherResolutionArtwork(best, cachedSource);
            const cacheStillFresh = Number(cachedMeta.resolvedAt) > Date.now() - maxAge;
            if (cacheStillFresh) return best;
        }
        // Compact/recent-track records often retain only preview_cover. Use our Spotify-ID
        // metadata endpoint to recover album.images, but never delay showing the initial cover.
        if (best.width >= 640 && best.height >= 640 &&
            (!best.variantCount || best.variantResolutionKnown)) return best;
        try {
            const payload = await fetchTrackDetails(trackId);
            const remoteSource = fullArtworkSourceOf(payload);
            if (remoteSource?.url) {
                best = preferHigherResolutionArtwork(best, remoteSource);
                writePlayerDataCache(cacheKey, { ...remoteSource, resolvedAt: Date.now() });
            }
        } catch (error) {
            console.debug("Full-player artwork metadata unavailable; using the best local source.", error);
        }
        return best;
    }

    const fullArtworkResolutionInFlight = new Map();

    function getFullArtworkResolution(trackId, track, initialArtwork) {
        if (isLocalDownload(track)) return Promise.resolve(initialArtwork);
        const key = String(trackId || "") + "|" + String(initialArtwork?.url || "");
        if (fullArtworkResolutionInFlight.has(key)) return fullArtworkResolutionInFlight.get(key);
        const promise = resolveFullArtworkSource(trackId, track, initialArtwork).finally(() => {
            if (fullArtworkResolutionInFlight.get(key) === promise) {
                fullArtworkResolutionInFlight.delete(key);
            }
        });
        fullArtworkResolutionInFlight.set(key, promise);
        return promise;
    }

    async function cachedBlobMatchesFullArtwork(blob, artwork) {
        if (!blob?.size || typeof createImageBitmap !== "function") return false;
        let bitmap = null;
        try {
            bitmap = await createImageBitmap(blob);
            // Old cache entries may contain a preview-sized image for this track ID.
            // Never let those overwrite a bigger source selected for the full player.
            const requiredWidth = Math.max(640, Number(artwork?.width) || 0);
            const requiredHeight = Math.max(640, Number(artwork?.height) || 0);
            return bitmap.width >= requiredWidth && bitmap.height >= requiredHeight;
        } catch {
            return false;
        } finally {
            try { bitmap?.close?.(); } catch { }
        }
    }

    async function getCachedFullArtworkObjectUrl(trackId, source, artwork) {
        if (typeof appStorage.getImageBlob !== "function") return "";
        const key = fullArtworkBlobCacheKey(trackId, source);
        try {
            const memoryUrl = fullArtworkObjectUrls.get(key);
            if (memoryUrl) return memoryUrl;
            const blob = await appStorage.getImageBlob(key);
            if (!blob?.size || blob.size > 2 * 1024 * 1024) return "";
            if (!await cachedBlobMatchesFullArtwork(blob, artwork)) return "";
            return fullArtworkObjectUrl(trackId, source, blob);
        } catch (error) {
            console.debug("Could not read cached full-player artwork:", error);
            return "";
        }
    }

    function highestResolutionSpotifyArtwork(value) {
        // Preserve the exact CDN URL supplied by Spotify. The API includes the
        // actual rendition dimensions in album.images; rewriting its image ID to
        // an assumed suffix can request a nonexistent or different asset.
        return typeof value === "string" ? value.trim() : "";
    }

    async function renderFullArtwork(track, preferredSource = "") {
        const image = $("fullCover");
        const trackId = String(spotifyTrackIdOf(track) || idOf(track) || "");
        if (isLocalDownload(track)) {
            delete image.dataset.artworkUpgradePending;
            image.src = coverOf(track);
            image.dataset.trackId = trackId;
            image.dataset.displayedTrackId = trackId;
            image.dataset.sourceUrl = coverOf(track);
            image.dataset.artworkResolved = "true";
            image.style.opacity = "";
            return true;
        }
        const source = highestResolutionSpotifyArtwork(preferredSource || track?.cover || coverOf(track));
        if (!source) {
            console.warn("[MakPlay artwork routing] Full player has no cover URL", {
                trackId, coverUrl: track?.cover || "(empty)"
            });
            const keepCurrentTrackBitmap = image.dataset.trackId === trackId &&
                image.dataset.displayedTrackId === trackId &&
                image.dataset.artworkResolved === "true" &&
                image.complete && image.naturalWidth > 0 && image.naturalHeight > 0;
            image.style.opacity = keepCurrentTrackBitmap ? "" : "0";
            if (!keepCurrentTrackBitmap) syncMiniArtworkToFullPlayer(trackId);
            return keepCurrentTrackBitmap;
        }

        const currentSource = image.currentSrc || image.getAttribute("src") || "";
        const currentOriginalSource = image.dataset.artworkOriginalUrl || image.dataset.sourceUrl || currentSource;
        const sameDecodedBitmap = (
            sameArtworkSource(currentSource, source) ||
            sameArtworkSource(currentOriginalSource, source)
        ) && image.dataset.displayedTrackId === trackId &&
            image.complete && image.naturalWidth > 0 && image.naturalHeight > 0;
        if (sameDecodedBitmap) {
            image.dataset.trackId = trackId;
            image.dataset.displayedTrackId = trackId;
            image.dataset.sourceUrl = currentSource;
            image.dataset.artworkOriginalUrl = source;
            image.dataset.artworkResolved = "true";
            image.style.opacity = "";
            if (sameArtworkSource(currentSource, source)) {
                void cacheFullArtworkInBackground(trackId, source, image);
            }
            return true;
        }

        if (image.dataset.trackId === trackId &&
            image.dataset.artworkResolved === "pending" &&
            sameArtworkSource(image.dataset.sourceUrl || "", source)) {
            const pendingReady = await waitForDisplayedArtwork(image, trackId);
            if (pendingReady && image.dataset.artworkResolved === "true" &&
                image.dataset.displayedTrackId === trackId &&
                sameArtworkSource(image.currentSrc || image.getAttribute("src") || "", image.dataset.sourceUrl || "")) {
                return true;
            }
        }

        const hasSameTrackFallback = image.dataset.displayedTrackId === trackId &&
            image.dataset.artworkResolved === "true" &&
            image.complete && image.naturalWidth > 0 && image.naturalHeight > 0;
        const requestId = String((Number(image.dataset.artworkRequest) || 0) + 1);
        image.dataset.trackId = trackId;
        image.dataset.artworkRequest = requestId;
        if (!hasSameTrackFallback) {
            image.dataset.artworkOriginalUrl = source;
            image.dataset.artworkResolved = "pending";
            image.dataset.sourceUrl = source;
            image.style.opacity = "0";
            delete image.dataset.displayedTrackId;
        } else {
            image.dataset.artworkUpgradeTargetUrl = source;
            image.dataset.artworkUpgradePending = "true";
            image.style.opacity = "";
        }
        image.alt = "";

        const isCurrentRequest = () =>
            image.dataset.trackId === trackId &&
            image.dataset.artworkRequest === requestId &&
            String(idOf(state.current) || "") === trackId;

        console.info("[MakPlay artwork routing] Full player selected cover", {
            trackId,
            sourceField: preferredSource ? "resolved artwork source" : (track?.cover ? "track.cover" : "coverOf(track) fallback"),
            selectedUrl: source,
            previousDisplayedUrl: currentSource || "(empty)"
        });

        // A transient failure on the best-size rendition must not strand the old
        // image. Try this track's preview, then a neutral placeholder.
        const candidates = [...new Set([source, previewCoverOf(track), placeholderCover].filter(Boolean))];
        let displayedSource = "";
        let displayedOriginalSource = "";
        const cachedObjectUrl = await getCachedFullArtworkObjectUrl(
            trackId, source, artworkSourceDetails(source)
        );
        if (!isCurrentRequest()) return false;
        if (cachedObjectUrl && await decodeArtworkSource(cachedObjectUrl)) {
            displayedSource = cachedObjectUrl;
            displayedOriginalSource = source;
        }

        for (const candidate of (displayedSource ? [] : candidates)) {
            if (!isCurrentRequest()) return false;
            const currentUrl = image.currentSrc || image.getAttribute("src") || "";
            const alreadyLoaded = sameArtworkSource(currentUrl, candidate) &&
                image.complete && image.naturalWidth > 0 && image.naturalHeight > 0;
            const ready = alreadyLoaded || await decodeArtworkSource(candidate);
            if (!isCurrentRequest()) return false;
            if (ready) {
                displayedSource = candidate;
                displayedOriginalSource = candidate;
                break;
            }
        }

        if (!displayedSource) {
            if (isCurrentRequest()) {
                if (hasSameTrackFallback &&
                    image.dataset.displayedTrackId === trackId &&
                    image.complete && image.naturalWidth > 0 && image.naturalHeight > 0) {
                    image.dataset.artworkResolved = "true";
                    image.style.opacity = "";
                    delete image.dataset.artworkUpgradePending;
                } else {
                    image.dataset.artworkResolved = "error";
                    image.style.opacity = "0";
                    syncMiniArtworkToFullPlayer(trackId);
                }
            }
            console.warn("[MakPlay artwork routing] No usable artwork rendition", {
                trackId, candidates
            });
            return false;
        }

        if (!sameArtworkSource(image.currentSrc || image.getAttribute("src") || "", displayedSource)) {
            image.src = displayedSource;
        }

        try {
            if (typeof image.decode === "function") {
                await image.decode();
            } else if (!image.complete) {
                await new Promise((resolve, reject) => {
                    const onLoad = () => { cleanup(); resolve(); };
                    const onError = () => { cleanup(); reject(new Error("Artwork image failed to load")); };
                    const cleanup = () => {
                        image.removeEventListener("load", onLoad);
                        image.removeEventListener("error", onError);
                    };
                    image.addEventListener("load", onLoad, { once: true });
                    image.addEventListener("error", onError, { once: true });
                });
            }
        } catch (error) {
            if (isCurrentRequest()) {
                if (hasSameTrackFallback &&
                    image.dataset.displayedTrackId === trackId &&
                    image.complete && image.naturalWidth > 0 && image.naturalHeight > 0) {
                    image.dataset.artworkResolved = "true";
                    image.style.opacity = "";
                    delete image.dataset.artworkUpgradePending;
                } else {
                    image.dataset.artworkResolved = "error";
                    image.style.opacity = "0";
                    syncMiniArtworkToFullPlayer(trackId);
                }
            }
            console.warn("[MakPlay artwork routing] Display image decode failed", {
                trackId, selectedUrl: displayedSource, error: String(error?.message || error)
            });
            return false;
        }

        if (!isCurrentRequest()) return false;
        const actuallyDisplayed = image.currentSrc || image.getAttribute("src") || "";
        const rendered = Boolean(
            image.complete && image.naturalWidth > 0 && image.naturalHeight > 0 &&
            sameArtworkSource(actuallyDisplayed, displayedSource)
        );
        if (rendered) {
            // Mark the track only after the actual player image—not just a preload
            // probe—has completed and decoded the selected bitmap.
            image.dataset.displayedTrackId = trackId;
            image.dataset.sourceUrl = actuallyDisplayed;
            image.dataset.artworkOriginalUrl = displayedOriginalSource || source;
            image.dataset.artworkResolved = "true";
            image.style.opacity = "";
            delete image.dataset.artworkUpgradePending;
            delete image.dataset.artworkUpgradeTargetUrl;
            if (sameArtworkSource(displayedOriginalSource || "", source) &&
                sameArtworkSource(actuallyDisplayed, source)) {
                void cacheFullArtworkInBackground(trackId, source, image);
            }
        } else {
            image.dataset.artworkResolved = "error";
            image.style.opacity = "0";
        }

        console.info("[MakPlay artwork routing] Full-player artwork rendered", {
            trackId,
            selectedUrl: source,
            displayedUrl: actuallyDisplayed,
            naturalWidth: Number(image.naturalWidth) || 0,
            naturalHeight: Number(image.naturalHeight) || 0,
            rendered
        });
        return rendered;
    }

    function readPlayerDataCache(key) {
        if (typeof appStorage.getCache === "function") return appStorage.getCache(key);
        try {
            const raw = localStorage.getItem(PLAYER_DATA_CACHE_PREFIX + key);
            return Promise.resolve(raw === null ? null : JSON.parse(raw));
        } catch { return Promise.resolve(null); }
    }

    function writePlayerDataCache(key, value) {
        if (typeof appStorage.setCache === "function") {
            Promise.resolve(appStorage.setCache(key, value)).catch(() => { });
            return;
        }
        try { localStorage.setItem(PLAYER_DATA_CACHE_PREFIX + key, JSON.stringify(value)); } catch { }
    }

    function updateLikeControls() {
        const currentId = state.current ? idOf(state.current) : "";
        const local = isLocalDownload(state.current);
        const liked = Boolean(currentId && state.liked.has(currentId));
        [$("miniLike"), $("likeCurrent")].forEach(button => {
            if (!button) return;
            button.classList.toggle("liked", liked);
            button.setAttribute("aria-pressed", String(liked));
            button.setAttribute("aria-label", liked ? "Remove from Liked Songs" : "Save to Liked Songs");
            button.title = liked ? "Remove from Liked Songs" : "Save to Liked Songs";
        });
        ["miniLike", "likeCurrent", "miniAddPlaylist", "fullAddPlaylist", "fullDownloadTrack", "fullLyricsHeaderBtn", "playerMore"].forEach(id => {
            const button = $(id);
            if (button) button.disabled = local;
        });
    }

    function renderFull(options = {}) {
        if (!state.current) return;
        // Opening already prepares the live cover and its high-resolution upgrade.
        // Do not start a second artwork source/opacity update in the post-transition render.
        if (options.skipArtwork !== true) renderFullArtwork(state.current);
        setPlayerMarqueeText($("fullTitle"), titleOf(state.current));
        setPlayerMarqueeText($("fullArtistName"), artistOf(state.current));
        $("fullSource").textContent = playbackSourceLabel();
        updateLikeControls();
        if (options.includeQueue !== false) renderQueue();
        updateProgress();
    }

    function resetFullPlayerScrollPosition() {
        const player = $("fullPlayer");
        if (!player) return;
        // Reset only the actual scroll containers; walking every descendant here
        // forced needless work during the opening/closing animation on mobile.
        player.scrollTop = 0;
        const content = $("playerContent");
        if (content) content.scrollTop = 0;
    }

    let fullPlayerOpenPending = false;

    function openFullPlayer() {
        if (!state.current || fullPlayerOpenPending) return;
        const player = $("fullPlayer");
        if (!player.classList.contains("view-hidden")) return;

        const openingTrack = state.current;
        const trackId = String(spotifyTrackIdOf(openingTrack) || idOf(openingTrack) || "");
        const cover = $("fullCover");
        const miniCover = $("miniCover");
        fullPlayerOpenPending = true;

        // Resolve verified high-resolution artwork in the background. The full-player
        // surface transition starts immediately and may show the current mini cover
        // in-place until the high-resolution image is ready; no thumbnail is reparented
        // or animated independently.
        const initialArtwork = fullArtworkSourceOf(openingTrack);
        const currentTrackCover = highestResolutionSpotifyArtwork(initialArtwork?.url || openingTrack.cover || coverOf(openingTrack));
        const alreadyShowingTrack = cover.dataset.trackId === trackId &&
            cover.dataset.displayedTrackId === trackId &&
            cover.dataset.artworkResolved === "true" &&
            cover.complete && cover.naturalWidth > 0 && cover.naturalHeight > 0;
        const isDirectSpotifyArtwork = value =>
            typeof value === "string" &&
            /^https:\/\/i\.scdn\.co\/image\/[A-Za-z0-9]+(?:\?[^\s]*)?$/.test(value.trim());
        console.info("[MakPlay artwork routing] Full-player opening source map", {
            trackId,
            miniPlayer: {
                sourceField: "preview_cover (temporary in-place fallback only)",
                selectedUrl: previewCoverOf(openingTrack) || "(empty)",
                displayedUrl: miniCover.currentSrc || miniCover.getAttribute("src") || "(empty)",
                naturalWidth: Number(miniCover.naturalWidth) || 0,
                naturalHeight: Number(miniCover.naturalHeight) || 0
            },
            fullPlayer: {
                sourceField: "verified high-resolution cover (background upgrade)",
                selectedUrl: currentTrackCover || "(empty)",
                currentlyDisplayedUrl: cover.currentSrc || cover.getAttribute("src") || "(empty)",
                naturalWidth: Number(cover.naturalWidth) || 0,
                naturalHeight: Number(cover.naturalHeight) || 0
            },
            preview_url: openingTrack.preview_url || "(no preview audio available)"
        });

        // Upgrade the settled full-player artwork in the background. This task does not
        // gate or drive the surface animation; the player opens while the request is in flight.
        const highResolutionArtworkTask = isLocalDownload(openingTrack) ? Promise.resolve("") : getFullArtworkResolution(
            trackId, openingTrack, initialArtwork || artworkSourceDetails(currentTrackCover)
        ).then(async resolvedArtwork => {
            const resolvedUrl = highestResolutionSpotifyArtwork(resolvedArtwork?.url || "");
            const resolvedDetails = artworkSourceDetails(resolvedArtwork || resolvedUrl);
            const isVerifiedHighQuality = isDirectSpotifyArtwork(resolvedUrl) &&
                Number(resolvedDetails?.width) >= 640 && Number(resolvedDetails?.height) >= 640;
            if (!isVerifiedHighQuality) {
                console.warn("[MakPlay artwork routing] No verified high-resolution cover available; refusing low-quality handoff", {
                    trackId,
                    candidateUrl: resolvedUrl || "(empty)",
                    width: Number(resolvedDetails?.width) || 0,
                    height: Number(resolvedDetails?.height) || 0
                });
                return "";
            }
            if (state.current !== openingTrack || String(idOf(state.current) || "") !== trackId) return "";

            // Keep the canonical track object aligned with the verified URL the full player will use.
            openingTrack.cover = resolvedUrl;
            save();
            const rendered = await renderFullArtwork(openingTrack, resolvedUrl);
            const liveCoverReady = rendered &&
                isCurrentFullArtwork(cover, trackId, resolvedUrl) &&
                cover.naturalWidth >= 640 && cover.naturalHeight >= 640;
            if (!liveCoverReady) {
                console.warn("[MakPlay artwork routing] High-resolution live cover is not ready yet", {
                    trackId,
                    selectedUrl: resolvedUrl,
                    naturalWidth: Number(cover.naturalWidth) || 0,
                    naturalHeight: Number(cover.naturalHeight) || 0
                });
                return "";
            }
            // Publish the verified full-resolution cover to Android/Chrome MediaSession.
            // The initial metadata may have been sent before this background upgrade completed.
            if (state.current === openingTrack && String(idOf(state.current) || "") === trackId) {
                updateMediaSession();
            }
            console.info("[MakPlay artwork routing] Full-player high-resolution cover decoded", {
                trackId, selectedUrl: resolvedUrl,
                naturalWidth: Number(cover.naturalWidth) || 0,
                naturalHeight: Number(cover.naturalHeight) || 0
            });
            return resolvedUrl;
        }).catch(error => {
            console.warn("[MakPlay artwork routing] High-resolution cover preparation failed", {
                trackId, error: String(error)
            });
            return "";
        });
        // The promise runs in the background; opening does not wait for its result.
        void highResolutionArtworkTask;

        cover.dataset.trackId = trackId;
        if (!cover.complete || !cover.naturalWidth || cover.dataset.displayedTrackId !== trackId) {
            cover.dataset.artworkResolved = "idle";
            cover.dataset.sourceUrl = currentTrackCover;
            cover.style.opacity = "0";
            delete cover.dataset.displayedTrackId;
        } else {
            cover.style.opacity = "";
        }

        // Populate visible text before the full-player element starts travelling,
        // so title, artist, and source are already present on frame one.
        if (state.current === openingTrack) {
            setPlayerMarqueeText($("fullTitle"), titleOf(openingTrack));
            setPlayerMarqueeText($("fullArtistName"), artistOf(openingTrack));
            $("fullSource").textContent = playbackSourceLabel();
        }

        closePlayerSubSheets();
        player.style.transition = "none";
        player.style.transform = "translateY(100%)";
        player.style.opacity = "1";
        player.classList.remove("view-hidden");
        player.setAttribute("aria-hidden", "false");
        if (!alreadyShowingTrack) syncMiniArtworkToFullPlayer(trackId);
        resetFullPlayerScrollPosition();

        const openingTransition = new Promise(resolve => {
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    player.style.transition = "transform 0.28s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.2s ease";
                    player.style.transform = "translateY(0)";
                    setTimeout(() => {
                        player.style.transition = "";
                        player.style.transform = "";
                        resolve();
                    }, 290);
                });
            });
        });

        // Load heavier panels after the full-player travel settles.
        const finishOpeningRender = () => {
            requestAnimationFrame(() => requestAnimationFrame(() => {
                if (state.current !== openingTrack ||
                    player.classList.contains("view-hidden") ||
                    player.getAttribute("aria-hidden") === "true") {
                    fullPlayerOpenPending = false;
                    return;
                }
                renderFull({ includeQueue: false, skipArtwork: true });
                fetchLyrics();
                fullPlayerOpenPending = false;
            }));
        };
        openingTransition.then(finishOpeningRender, finishOpeningRender);
        setTimeout(() => { fullPlayerOpenPending = false; }, 1200);
    }

    function closeFullPlayer() {
        fullPlayerOpenPending = false;
        if ($("songCredits").open) $("songCredits").close();
        const player = $("fullPlayer");
        if (player.classList.contains("view-hidden")) return;
        player.style.transition = "transform 0.24s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.2s ease";
        player.style.transform = "translateY(100%) scale(0.92)";
        player.style.opacity = "0.3";
        setTimeout(() => {
            resetFullPlayerScrollPosition();
            player.classList.add("view-hidden");
            player.setAttribute("aria-hidden", "true");
            player.style.transform = "";
            player.style.opacity = "";
            player.style.transition = "";
            closePlayerSubSheets();
        }, 240);
    }

    function maybePrefetchRemoteQueuePage() {
        const context = remoteQueueContext;
        if (!context || !context.hasMore || context.loading || !state.current ||
            !context.tracksSeen.has(String(idOf(state.current)))) return;
        const queue = uniqueTracks(state.queue);
        const currentIndex = queue.findIndex(track => String(idOf(track)) === String(idOf(state.current)));
        if (currentIndex < 0) return;
        // Request the next page while several queued songs remain, not at the exact track boundary.
        if (queue.length - currentIndex <= 5) appendNextRemoteQueuePage(context, { preserveUpcoming: true });
    }

    const NEXT_TRACK_PRELOAD_SECONDS = 120;

    function queuedTracksAfter(queue, currentIndex, currentId) {
        return currentIndex >= 0
            ? queue.slice(currentIndex + 1)
            : queue.filter(track => idOf(track) !== currentId);
    }

    function selectNextCandidate(candidates) {
        if (!state.shuffle || candidates.length < 2) return candidates[0];
        const prepared = preparedPlayback;
        if (prepared?.shuffle && prepared.ownerRequestId === state.playbackRequestId) {
            const match = candidates.find(track => idOf(track) === prepared.trackId);
            if (match) return match;
        }
        return candidates[Math.floor(Math.random() * candidates.length)];
    }

    function discardPreparedPlayback() {
        if (!preparedPlayback) return;
        const { controller, element } = preparedPlayback;
        if (element.src.startsWith("blob:")) URL.revokeObjectURL(element.src);
        preparedPlayback = null;
        controller.abort();
        element.removeAttribute("src");
        element.load();
    }

    function maybePrepareNextTrack() {
        if (state.repeat === "one") {
            discardPreparedPlayback();
            return;
        }
        if (!state.playbackIntent || !activePlaybackStarted || state.isBuffering ||
            audio.paused || audio.ended || !state.current) return;
        const duration = currentAudioDuration();
        if (duration > 0 && duration - audio.currentTime >
            NEXT_TRACK_PRELOAD_SECONDS * Math.max(audio.playbackRate || 1, 0.1)) return;

        const currentId = idOf(state.current);
        const queue = uniqueTracks(state.queue);
        const currentIndex = queue.findIndex(track => idOf(track) === currentId);
        const local = isLocalDownload(state.current);
        const remote = remoteQueueContext?.tracksSeen.has(String(currentId)) ? remoteQueueContext : null;
        let next = selectNextCandidate(queuedTracksAfter(queue, currentIndex, currentId));
        if (!next && !remote?.hasMore && state.repeat === "all") {
            next = local ? queue[0] : selectNextCandidate(queue.filter(track => idOf(track) !== currentId));
        }
        if (!next && !local && !remote && state.repeat !== "all" && state.playbackSession?.mode !== "collection") {
            const fallback = uniqueTracks(state.recommendations).filter(track => idOf(track) !== currentId);
            next = selectNextCandidate(fallback.slice(0, 10));
        }
        const trackId = idOf(next);
        const qualityPreference = audioQualityPreference();
        if (preparedPlayback && preparedPlayback.trackId === trackId &&
            preparedPlayback.ownerRequestId === state.playbackRequestId &&
            preparedPlayback.qualityPreference === qualityPreference &&
            preparedPlayback.shuffle === state.shuffle) return;
        discardPreparedPlayback();
        if (!trackId || trackId === currentId) return;

        // Keep one silent audio element ready. Moving this same element into
        // the player preserves the bytes it has already buffered.
        const element = new Audio();
        element.preload = "auto";
        const controller = new AbortController();
        const prepared = {
            trackId, element, controller, qualityPreference,
            ownerRequestId: state.playbackRequestId, shuffle: state.shuffle
        };
        preparedPlayback = prepared;
        const streamRequest = isLocalDownload(next)
            ? window.SpotiflyDownloads.resolveSource(next)
            : downloadAndGetStream(next, controller.signal);
        prepared.promise = streamRequest.then(stream => {
            if (controller.signal.aborted) {
                if (stream.url.startsWith("blob:")) URL.revokeObjectURL(stream.url);
                throw controller.signal.reason;
            }
            element.src = new URL(stream.url, window.location.href).href;
            element.load();
            prepared.stream = stream;
            return stream;
        });
        prepared.promise.catch(() => {});
    }

    function captureTrackMotionOrigin(element) {
        const transitions = window.MakPlayLiquidTransitions;
        if (!element) return null;
        if (transitions && typeof transitions.captureTrackSelection === "function") {
            return transitions.captureTrackSelection(element);
        }
        // Keep the original geometry if the transition module is still loading.
        if (!(element instanceof Element) || !element.isConnected) return null;
        const image = element.matches("img") ? element : element.querySelector("img");
        const source = image || element;
        const rect = source.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        return {
            rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
            sourceUrl: image?.currentSrc || image?.src || ""
        };
    }

    function commitTrackSelection(track, trackId, options, motionOrigin) {
        // Update the active track metadata immediately after a deliberate selection.
        if (idOf(state.current) !== trackId && $("songCredits").open) $("songCredits").close();
        state.current = track;
        if (options.recordSkip) {
            window.MakPlayListeningRecorder?.markSkip({ direction: "next" });
        }
        const local = isLocalDownload(track);
        if (!local) {
            window.MakPlayListeningRecorder?.markTrackTransition(trackId);
            rememberRecentlyListened(track, "track");
            setCanonicalItemUrl("track", trackId, { push: false });
        } else {
            state.lyricsRequestId++;
            state.lyricsTrackId = "";
            state.lyricsLines = [];
        }
        if (!options.fromQueue || (remoteQueueContext && !remoteQueueContext.tracksSeen.has(trackId))) {
            remoteQueueContext = null;
        }
        if (!options.fromQueue) {
            state.queue = [track];
            beginPlaybackSession({
                mode: "track",
                sourceType: local ? "downloads" : options.sourceType || "track",
                sourceId: trackId,
                sourceTitle: options.sourceTitle || titleOf(track),
                tracks: [track]
            });
            state.queueRefreshSeedId = local ? "" : trackId;
        } else if (!local) {
            const session = state.playbackSession;
            const isOutsideOriginalSource = session && session.mode !== "mood" && !session.sourceTrackIds?.has(trackId);
            if (isOutsideOriginalSource && (session.mode === "track" || session.mode === "collection")) {
                const previousQueue = uniqueTracks(state.queue);
                const selectedIndex = previousQueue.findIndex(item => String(idOf(item)) === trackId);
                state.queue = uniqueTracks([
                    track,
                    ...(selectedIndex >= 0
                        ? previousQueue.slice(selectedIndex + 1)
                        : previousQueue.filter(item => String(idOf(item)) !== trackId))
                ]);
                session.mode = "mood";
                session.sourceType = "recommendations";
                session.sourceId = trackId;
                session.sourceTitle = titleOf(track);
                session.sourceTrackIds = new Set([trackId]);
                session.moodRecommendationsAdded = false;
                session.moodRecommendationIds = new Set();
                session.moodRefreshSeedId = "";
                session.moodRefreshPromise = null;
                state.queueRefreshSeedId = trackId;
            }
        }

        if (!local) state.recent = uniqueTracks([track, ...state.recent.filter(item => idOf(item) !== trackId)]).slice(0, 50);
        save();
        if (state.view === "libraryView") renderLibrary();
        renderMini();
        renderFull({ includeQueue: false });
        renderQueue();
        if (!$("relatedPanel").classList.contains("view-hidden")) void fetchRelated();
        updateAmbient(track);
        syncSearchPlayingHighlight();
        updateMediaSession();
        updatePlayButtons();
        if (motionOrigin && window.MakPlayLiquidTransitions &&
            typeof window.MakPlayLiquidTransitions.animateTrackSelection === "function") {
            window.MakPlayLiquidTransitions.animateTrackSelection(motionOrigin, coverOf(track));
        }
    }

    async function playTrack(rawTrack, options = {}) {
        // Playback has first priority: commit the selected track and stop the old
        // source synchronously, before any network request or secondary UI work.
        const hasManualSelectionOrigin = Boolean(options.motionOrigin || options.motionSource);
        const isAutomaticPlayback = options.motionIntent === "automatic" || Boolean(options.fromRoute);
        const motionOrigin = !isAutomaticPlayback && hasManualSelectionOrigin
            ? (options.motionOrigin || captureTrackMotionOrigin(options.motionSource))
            : null;
        const track = normalizeTrack(rawTrack);
        const trackId = idOf(track);
        const local = isLocalDownload(track);
        if (!track || !trackId) {
            showToast("This track has no valid catalog ID and cannot be played.");
            return;
        }

        if (pendingPlaybackTrackId === trackId) {
            // A repeated selection of the track already being prepared must still
            // refresh the system media card (the original play request may have
            // been interrupted or the OS surface may have been dismissed).
            if (String(idOf(state.current) || "") === trackId) updateMediaSession();
            return;
        }

        if (!pendingPlaybackTrackId &&
            String(idOf(state.current) || "") === trackId &&
            activeAudioSourceTrackId === trackId && activeAudioSourceUrl && audio?.src &&
            failedPlaybackTrackId !== trackId) {
            if (local) $("fullSource").textContent = playbackSourceLabel();
            updateMediaSession();
            setPlaybackIntent(true);
            return;
        }

        const prepared = preparedPlayback?.trackId === trackId &&
            preparedPlayback.ownerRequestId === state.playbackRequestId &&
            preparedPlayback.qualityPreference === audioQualityPreference() &&
            !preparedPlayback.element.error
            ? preparedPlayback : null;
        if (prepared) preparedPlayback = null;
        else discardPreparedPlayback();

        const requestId = ++state.playbackRequestId;
        if (activePlaybackAbort) activePlaybackAbort.abort();
        // A skip is immediate. Swap the media element synchronously so late
        // pause/error events from the old source cannot mutate the new track state.
        activeAudioSourceTrackId = "";
        activeAudioSourceUrl = "";
        activeStreamSource = "";
        activeStreamComplete = false;
        requestedSeek = null;
        seekFetchController?.abort();
        seekFetchController = null;
        seekReloadAudio = null;
        draggingSeekSlider = false;
        completedDownloadTrackId = "";
        completedDownloadDurationSeconds = 0;
        updateMediaSessionPositionState();
        activePlaybackStarted = false;
        failedPlaybackTrackId = "";
        const previousAudio = audio;
        const previousLocalUrl = activeLocalAudioUrl;
        activeLocalAudioUrl = "";
        const previousParent = previousAudio?.parentNode;
        try { previousAudio?.pause(); } catch { }
        const nextAudio = prepared?.element || new Audio();
        nextAudio.id = previousAudio?.id || "audio";
        nextAudio.className = previousAudio?.className || "";
        nextAudio.preload = "auto";
        nextAudio.autoplay = false;
        nextAudio.playsInline = true;
        nextAudio.muted = previousAudio?.muted ?? false;
        nextAudio.volume = previousAudio?.volume ?? 1;
        nextAudio.playbackRate = previousAudio?.playbackRate ?? 1;
        nextAudio.defaultPlaybackRate = previousAudio?.defaultPlaybackRate ?? 1;
        if (previousAudio?.crossOrigin) nextAudio.crossOrigin = previousAudio.crossOrigin;
        if (previousAudio?.style?.cssText) nextAudio.style.cssText = previousAudio.style.cssText;
        audioTargetVolumes.set(nextAudio,
            audioTargetVolumes.get(previousAudio) ?? nextAudio.volume);
        if (previousParent) {
            previousAudio.removeAttribute("id");
            previousParent.insertBefore(nextAudio, previousAudio.nextSibling);
        } else {
            document.body.appendChild(nextAudio);
        }
        audio = nextAudio;
        bindAudioElementEvents(nextAudio);
        window.MakPlayListeningRecorder?.setAudioElement(nextAudio);
        if (previousAudio) {
            try {
                previousAudio.removeAttribute("src");
                previousAudio.load();
                previousAudio.remove();
            } catch { }
        }
        if (previousLocalUrl) URL.revokeObjectURL(previousLocalUrl);

        const playbackController = prepared?.controller || new AbortController();
        activePlaybackAbort = playbackController;
        pendingPlaybackTrackId = trackId;
        pendingPlaybackIntent = options.autoplay !== false;
        state.playbackIntent = Boolean(pendingPlaybackIntent);
        state.isPlaying = false;
        state.isBuffering = Boolean(pendingPlaybackIntent);

        // Start the playback-critical request before UI rendering can enqueue
        // artwork or other secondary resources.
        const resolveStream = () => local
            ? window.SpotiflyDownloads.resolveSource(track)
            : downloadAndGetStream(track, playbackController.signal);
        const streamRequest = prepared
            ? prepared.promise.catch(error => {
                if (playbackController.signal.aborted || isSongNotFoundError(error)) throw error;
                return resolveStream();
            })
            : resolveStream();

        // Start a ready track before rendering artwork and updating the queue.
        let handoff;
        if (options.ended && pendingPlaybackIntent && prepared?.stream && nextAudio.readyState >= 3) {
            try { handoff = Promise.resolve(nextAudio.play()); }
            catch (error) { handoff = Promise.reject(error); }
            handoff.catch(() => {});
        }

        // Update title, artist, cover, URL, queue and controls immediately.
        // These are local/synchronous operations and do not await secondary work.
        commitTrackSelection(track, trackId, options, motionOrigin);
        if (!local) updateCurrentTrackMetadata(track, requestId);
        $("miniProgress").style.width = "0%";
        $("seekSlider").max = "100";
        $("seekSlider").value = "0";
        $("seekSlider").disabled = true;
        $("seekSlider").setAttribute("aria-disabled", "true");
        $("currentTime").textContent = "0:00";
        $("totalTime").textContent = "--:--";
        const contextProgress = document.getElementById("itemActionsPlayerProgressFill");
        if (contextProgress) {
            contextProgress.style.width = "0%";
            contextProgress.parentElement?.setAttribute("aria-valuenow", "0");
        }
        updatePlayButtons();

        try {
            // This is the only awaited network operation in the playback path.
            const streamResult = prepared?.stream || await streamRequest;
            if (requestId !== state.playbackRequestId || playbackController.signal.aborted) {
                if (local && streamResult.url.startsWith("blob:")) URL.revokeObjectURL(streamResult.url);
                return;
            }

            const normalizedUrl = new URL(streamResult.url, window.location.href).href;
            const targetAudio = audio;
            if (!targetAudio) throw new Error("The audio player is unavailable.");

            targetAudio.preload = "auto";
            activeAudioSourceTrackId = trackId;
            activeAudioSourceUrl = normalizedUrl;
            activeStreamSource = streamResult.source;
            activeStreamQuality = streamResult.quality;
            activeStreamComplete = streamResult.cached || streamResult.progressive === false || local;
            if (local && normalizedUrl.startsWith("blob:")) activeLocalAudioUrl = normalizedUrl;
            completedDownloadTrackId = streamResult.cached ? trackId : "";
            activePlaybackStarted = false;
            failedPlaybackTrackId = "";
            if (targetAudio.src !== normalizedUrl || targetAudio.error) targetAudio.src = normalizedUrl;
            window.MakPlayListeningRecorder?.setAudioElement(targetAudio);

            const shouldPlay = Boolean(pendingPlaybackIntent);
            pendingPlaybackTrackId = "";
            pendingPlaybackIntent = null;
            state.playbackIntent = shouldPlay;
            state.isPlaying = false;
            state.isBuffering = shouldPlay;
            updatePlayButtons();
            updateMediaSession();
            updateProgress();

            // Recommendations are secondary. Start them after audio has actually
            // begun (or after source setup for an explicitly paused selection).
            const refreshRecommendations = () => {
                if (local) return;
                refreshContextRecommendations(track).catch(error => {
                    console.warn("Could not refresh upcoming recommendations:", error);
                });
            };

            // Do not await media playback. Calling play() immediately lets the browser
            // begin fetching/decoding; its promise resolves only when playback starts.
            if (shouldPlay) {
                let playPromise;
                try {
                    playPromise = handoff || targetAudio.play();
                } catch (error) {
                    playPromise = Promise.reject(error);
                }
                Promise.resolve(playPromise).then(() => {
                    if (requestId !== state.playbackRequestId ||
                        targetAudio !== audio ||
                        String(idOf(state.current) || "") !== trackId) return;
                    state.isPlaying = !targetAudio.paused && !targetAudio.ended;
                    state.isBuffering = state.playbackIntent && !state.isPlaying;
                    updatePlayButtons();
                    updateMediaSession();
                    if (state.isPlaying) {
                        showToast("Playing " + titleOf(track));
                        refreshRecommendations();
                    }
                }).catch(error => {
                    if (requestId !== state.playbackRequestId ||
                        targetAudio !== audio ||
                        String(idOf(state.current) || "") !== trackId) return;
                    if (!state.playbackIntent && error?.name === "AbortError") return;
                    if (failedPlaybackTrackId === trackId) return;
                    state.playbackIntent = false;
                    state.isPlaying = false;
                    state.isBuffering = false;
                    updatePlayButtons();
                    console.warn("Could not start audio playback:", error);
                    showToast(local ? "Could not play " + titleOf(track) : "Could not play " + titleOf(track) + ": " + (error?.message || "Playback failed"));
                });
            }

            if (streamResult.progressive || !streamResult.source || streamResult.source === "librespot") {
                void monitorDownloadStatus(track, requestId, playbackController.signal, targetAudio, {
                    skipIfNotPlaying: shouldPlay
                }).finally(() => {
                    if (activePlaybackAbort === playbackController) activePlaybackAbort = null;
                });
            } else {
                activePlaybackAbort = null;
            }

            if (!shouldPlay) refreshRecommendations();
        } catch (error) {
            if (requestId !== state.playbackRequestId || playbackController.signal.aborted) return;
            const shouldSkipAfterSetupFailure = Boolean(state.playbackIntent || pendingPlaybackIntent);
            pendingPlaybackTrackId = "";
            pendingPlaybackIntent = null;
            activePlaybackAbort = null;
            activeAudioSourceTrackId = "";
            activeAudioSourceUrl = "";
            activeStreamSource = "";
            completedDownloadTrackId = "";
            completedDownloadDurationSeconds = 0;
            activePlaybackStarted = false;
            state.playbackIntent = false;
            state.isPlaying = false;
            state.isBuffering = false;
            updatePlayButtons();
            console.error(error);
            if (shouldSkipAfterSetupFailure) {
                await skipFailedTrack(track, requestId);
            } else {
                showToast(local ? "Could not open " + titleOf(track) : "Could not start " + titleOf(track) + ": " + (error?.message || "Stream request failed"));
            }
        }
    }

    function isSongNotFoundError(error) {
        return Number(error?.status) === 404 ||
            String(error?.message || "").trim().toLowerCase() === "song not found";
    }

    async function skipFailedTrack(track, requestId = state.playbackRequestId) {
        const trackId = String(idOf(track) || "");
        if (!trackId || requestId !== state.playbackRequestId ||
            String(idOf(state.current) || "") !== trackId ||
            failedPlaybackTrackId === trackId) return;

        failedPlaybackTrackId = trackId;
        state.playbackIntent = false;
        state.isPlaying = false;
        state.isBuffering = false;
        updatePlayButtons();
        showToast(isLocalDownload(track) ? "Could not play " + titleOf(track) : "Failed to play, skipping to next song");
        // Let the shared toast paint before queue resolution/playback starts.
        await new Promise(resolve => requestAnimationFrame(resolve));
        if (requestId !== state.playbackRequestId || String(idOf(state.current) || "") !== trackId) return;
        await playNext({ failed: true });
    }

    let activeQueueRecommendationRefresh = null;

    async function refreshContextRecommendations(track, options = {}) {
        if (isLocalDownload(track)) return [];
        const currentId = String(idOf(track) || "");
        if (!track || !currentId || String(idOf(state.current) || "") !== currentId) return [];

        // Queue maintenance is deliberately isolated from Home. In particular, it
        // must not cancel Home requests or touch the audio element/current playback.
        const playbackSession = state.playbackSession;
        if (activeQueueRecommendationRefresh?.trackId === currentId) {
            return activeQueueRecommendationRefresh.promise;
        }
        const task = getRecommendations([currentId], options.signal).then(recommendations => {
            if (String(idOf(state.current) || "") !== currentId || state.playbackSession !== playbackSession) return [];
            state.recommendations = uniqueTracks(recommendations)
                .filter(item => String(idOf(item)) !== currentId && !isHiddenTrack(item))
                .slice(0, 50);
            state.recommendationSeedId = currentId;
            const fresh = state.recommendations.slice(0, 10);
            const latestQueue = uniqueTracks(state.queue);
            const upcoming = latestQueue.filter(item => String(idOf(item)) !== currentId);
            if (options.replaceUpcoming) {
                state.queue = uniqueTracks([state.current, ...fresh]).slice(0, 11);
                state.queueRefreshSeedId = "";
            } else if (state.queueRefreshSeedId === currentId) {
                state.queue = uniqueTracks([state.current, ...fresh]).slice(0, 11);
                state.queueRefreshSeedId = "";
            } else if (upcoming.length <= 1 && fresh.length) {
                state.queue = uniqueTracks([state.current, ...upcoming, ...fresh]).slice(0, 50);
            }
            save();
            renderQueue();
            return fresh;
        });
        activeQueueRecommendationRefresh = { trackId: currentId, promise: task };
        try {
            return await task;
        } finally {
            if (activeQueueRecommendationRefresh?.promise === task) activeQueueRecommendationRefresh = null;
        }
    }

    async function refreshCollectionQueueAtTail(force = false) {
        const session = state.playbackSession;
        if (session?.sourceType === "downloads") return false;
        const currentId = String(idOf(state.current) || "");
        if (!session || session.mode !== "collection" || !currentId || session.moodRecommendationsAdded || state.repeat === "one" || state.repeat === "all") return false;
        const remoteContext = remoteQueueContext && remoteQueueContext.tracksSeen.has(currentId) ? remoteQueueContext : null;
        if (remoteContext?.hasMore) return false;
        const queue = uniqueTracks(state.queue);
        const currentIndex = queue.findIndex(track => String(idOf(track)) === currentId);
        if (currentIndex < 0) return false;
        const remaining = Math.max(0, queue.length - currentIndex - 1);
        if (remaining > 2) return false;
        const duration = currentAudioDuration();
        // Leave time for both recommendations and the first audio stream to arrive.
        const refreshAt = Math.min(duration / 2, duration - NEXT_TRACK_PRELOAD_SECONDS - 30);
        if (!force && audio.currentTime < refreshAt) return false;
        if (session.moodRefreshPromise) return session.moodRefreshPromise;
        if (session.moodRefreshSeedId === currentId) return false;
        session.moodRefreshSeedId = currentId;
        const task = (async () => {
            try {
                const recommendations = await getRecommendations([currentId]);
                if (state.playbackSession !== session || idOf(state.current) !== currentId) return false;
                const queuedIds = new Set(uniqueTracks(state.queue).map(track => String(idOf(track))));
                const fresh = uniqueTracks(recommendations).filter(track => !isHiddenTrack(track) && !queuedIds.has(String(idOf(track)))).slice(0, 10);
                if (!fresh.length) return false;
                state.queue = uniqueTracks([...state.queue, ...fresh]);
                session.moodRecommendationsAdded = true;
                session.moodRecommendationIds = new Set(fresh.map(track => String(idOf(track))));
                save();
                renderQueue();
                return true;
            } catch (error) {
                if (state.playbackSession === session && idOf(state.current) === currentId) console.warn("Could not refresh the collection mood queue:", error);
                return false;
            } finally {
                if (session.moodRefreshPromise === task) session.moodRefreshPromise = null;
            }
        })();
        session.moodRefreshPromise = task;
        return task;
    }

    function maybeRefreshCollectionQueueAtTail() {
        if (state.playbackSession?.mode === "collection") void refreshCollectionQueueAtTail(false);
    }

    const playbackPlatforms = {
        librespot: "Spotify",
        spotify: "Spotify",
        jiosaavn: "JioSaavn",
        youtube: "YouTube",
        youtubemusic: "YouTube Music",
        ytmusic: "YouTube Music",
        local: "Local file"
    };

    function updatePlayButtons() {
        // Playback intent is the user's requested state. Actual media playback may
        // still be buffering, but the control must already show the requested action.
        const wantsPlayback = Boolean(state.playbackIntent);
        const icon = wantsPlayback ? "Ⅱ" : "▶";
        const buffering = Boolean(state.isBuffering);
        const actionLabel = wantsPlayback ? "Pause playback" : "Resume playback";

        const miniPlay = $("miniPlay");
        miniPlay.textContent = icon;
        miniPlay.classList.toggle("is-buffering", buffering);
        miniPlay.setAttribute("aria-label", actionLabel);
        miniPlay.setAttribute("aria-pressed", String(wantsPlayback));
        miniPlay.setAttribute("aria-busy", String(buffering));
        $("miniPlayer").classList.toggle("is-playing", wantsPlayback);

        const fullPlay = $("fullPlay");
        const fullAction = wantsPlayback ? "Pause" : "Resume";
        const transportState = !wantsPlayback ? "paused" : buffering || !actuallyPlayingTrackId() ? "buffering" : "playing";
        const transportStatus = transportState === "playing" ? "Playing" :
            transportState === "buffering" ? "Loading…" : "Paused";
        fullPlay.setAttribute("aria-label", fullAction);
        fullPlay.setAttribute("aria-pressed", String(wantsPlayback));
        fullPlay.setAttribute("aria-busy", String(buffering));
        $("fullPlayer").dataset.playbackState = transportState;
        $("fullTransportState").dataset.state = transportState;
        $("fullTransportAction").textContent = fullAction;
        if ($("fullTransportStatus").textContent !== transportStatus) {
            $("fullTransportStatus").textContent = transportStatus;
        }
        const hasCurrentSource = Boolean(activeAudioSourceTrackId && activeAudioSourceTrackId === idOf(state.current));
        const sourceKey = activeStreamSource.toLowerCase().replace(/[^a-z0-9]/g, "");
        const platform = Object.hasOwn(playbackPlatforms, sourceKey) ? playbackPlatforms[sourceKey] :
            activeStreamSource || "Unknown platform";
        const platformName = $("fullPlaybackPlatformName");
        if (platformName.textContent !== platform) platformName.textContent = platform;
        $("fullPlaybackPlatform").hidden = !hasCurrentSource;

        const contextPlay = document.querySelector(".item-actions-player-toggle");
        if (contextPlay) {
            contextPlay.textContent = icon;
            contextPlay.setAttribute("aria-label", actionLabel);
            contextPlay.setAttribute("aria-pressed", String(wantsPlayback));
            contextPlay.setAttribute("aria-busy", String(buffering));
        }
        window.SpotiflyDownloads?.updatePlayback();
    }

    function currentAudioDuration() {
        const nativeDuration = Number(audio?.duration);
        const spotifyDurationMs = Number(state.current?.duration_ms);
        if (!activeStreamComplete && spotifyDurationMs > 0 && Number.isFinite(spotifyDurationMs)) {
            return Math.max(spotifyDurationMs / 1000, Number.isFinite(nativeDuration) ? nativeDuration : 0);
        }
        if (Number.isFinite(nativeDuration) && nativeDuration > 0) return nativeDuration;

        const trackId = String(idOf(state.current) || "");
        if (trackId && completedDownloadTrackId === trackId &&
            Number.isFinite(completedDownloadDurationSeconds) &&
            completedDownloadDurationSeconds > 0) {
            return completedDownloadDurationSeconds;
        }

        // Spotify metadata is available before a progressive download completes.
        // Use it to publish a stable OS timeline while the media element reports
        // Infinity/NaN. This is only a duration fallback: seekability remains
        // independently gated by canSeekCurrentAudio().
        if (Number.isFinite(spotifyDurationMs) && spotifyDurationMs > 0) {
            return spotifyDurationMs / 1000;
        }

        return 0;
    }

    function canSeekCurrentAudio(duration = currentAudioDuration()) {
        const trackId = String(idOf(state.current) || "");
        return Boolean(trackId && activeAudioSourceTrackId === trackId && audio?.src && duration > 0);
    }

    function seekablePosition(targetAudio, time) {
        const ranges = targetAudio.seekable;
        for (let index = 0; index < (ranges?.length || 0); index += 1) {
            const start = ranges.start(index);
            const end = ranges.end(index);
            if (time >= start - 0.1 && time <= end + 0.1) return Math.min(end, Math.max(time, start));
        }
        return null;
    }

    function requestPlaybackSeek(value) {
        const duration = currentAudioDuration();
        if (!Number.isFinite(value) || !canSeekCurrentAudio(duration)) return;
        requestedSeek = Math.min(duration, Math.max(0, value));
        resolveRequestedSeek();
        if (requestedSeek !== null && !activeStreamComplete) showToast("Waiting for audio to load before seeking.");
        updateProgress();
    }

    function resolveRequestedSeek() {
        if (requestedSeek === null || seekReloadAudio === audio || !canSeekCurrentAudio()) return;
        const position = seekablePosition(audio, requestedSeek);
        if (position !== null) {
            seekFetchController?.abort();
            seekFetchController = null;
            requestedSeek = null;
            audio.currentTime = position;
            updateProgress();
            updateMediaSessionPositionState(true);
            return;
        }
        if (activeStreamComplete && !seekFetchController && /^https?:/.test(audio.src)) {
            void loadSeekableAudio(audio, audio.src);
        }
    }

    async function loadSeekableAudio(targetAudio, source) {
        const controller = new AbortController();
        seekFetchController = controller;
        try {
            const response = await fetch(source, { signal: controller.signal });
            if (!response.ok || response.status === 206) throw new Error("HTTP " + response.status);
            const blob = await response.blob();
            if (!blob.size) throw new Error("Empty audio file");
            if (controller.signal.aborted || audio !== targetAudio || requestedSeek === null) return;
            const previousPosition = targetAudio.currentTime;
            const objectUrl = URL.createObjectURL(blob);
            seekReloadAudio = targetAudio;
            const restore = event => {
                targetAudio.removeEventListener("loadedmetadata", restore);
                targetAudio.removeEventListener("error", restore);
                if (audio !== targetAudio) return;
                const position = requestedSeek;
                requestedSeek = null;
                seekReloadAudio = null;
                if (event.type === "error") {
                    URL.revokeObjectURL(objectUrl);
                    if (activeLocalAudioUrl === objectUrl) activeLocalAudioUrl = "";
                    targetAudio.addEventListener("loadedmetadata", () => {
                        if (targetAudio !== audio) return;
                        targetAudio.currentTime = previousPosition;
                        if (state.playbackIntent) void targetAudio.play().catch(() => {});
                    }, { once: true });
                    targetAudio.src = source;
                    showToast("Could not seek in this track.");
                } else {
                    targetAudio.currentTime = Math.min(position ?? previousPosition, currentAudioDuration());
                    if (state.playbackIntent) void targetAudio.play().catch(() => {});
                }
                updateProgress();
                updateMediaSessionPositionState(true);
            };
            targetAudio.addEventListener("loadedmetadata", restore, { once: true });
            targetAudio.addEventListener("error", restore, { once: true });
            activeLocalAudioUrl = objectUrl;
            targetAudio.src = objectUrl;
        } catch (error) {
            if (controller.signal.aborted || targetAudio !== audio) return;
            requestedSeek = null;
            console.warn("Could not prepare the requested seek:", error);
            showToast("Could not seek in this track.");
            updateProgress();
        } finally {
            if (seekFetchController === controller) seekFetchController = null;
        }
    }

    function updateProgress() {
        const duration = currentAudioDuration();
        const current = Number.isFinite(audio?.currentTime) ? Math.max(0, audio.currentTime) : 0;
        const ratio = duration > 0 ? Math.min(1, current / duration) : 0;
        const seekSlider = $("seekSlider");
        const seekEnabled = canSeekCurrentAudio(duration);

        // Keep the mini/full player, the action-sheet player and the OS media
        // notification driven by the same audio clock. Some mobile browsers emit
        // sparse timeupdate events during progressive playback, so the lightweight
        // visual ticker below fills the gaps without polling the network.
        $("miniProgress").style.width = (ratio * 100) + "%";
        seekSlider.max = duration || 100;
        const position = duration ? Math.min(requestedSeek ?? current, duration) : 0;
        if (!draggingSeekSlider) seekSlider.value = position;
        const displayed = Number(seekSlider.value);
        seekSlider.style.setProperty("--seek-progress", (duration ? displayed / duration * 100 : 0) + "%");
        seekSlider.disabled = !seekEnabled;
        seekSlider.setAttribute("aria-disabled", String(!seekEnabled));
        seekSlider.setAttribute("aria-valuemax", String(duration || 100));
        seekSlider.setAttribute("aria-valuenow", String(displayed));
        $("currentTime").textContent = formatTime(draggingSeekSlider || requestedSeek !== null ? displayed : current);
        $("totalTime").textContent = duration > 0 ? formatTime(duration) : "--:--";

        const contextProgress = document.getElementById("itemActionsPlayerProgressFill");
        if (contextProgress) {
            contextProgress.style.width = (ratio * 100) + "%";
            const progressBar = contextProgress.parentElement;
            progressBar?.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
        }
    }

    async function restoreCurrentPlaybackSource() {
        const track = state.current;
        const trackId = String(idOf(track) || "");
        if (!trackId || !audio) return;

        if (activeAudioSourceTrackId === trackId && activeAudioSourceUrl && audio.src) {
            state.playbackIntent = false;
            state.isPlaying = false;
            updatePlayButtons();
            updateMediaSession();
            updateProgress();
            return;
        }

        // A refreshed page restores track metadata from storage, but stream URLs are
        // temporary and must be resolved again for this track. Keep this request
        // separate from playback so browsers can enforce their normal autoplay policy.
        const requestId = ++state.playbackRequestId;
        if (activePlaybackAbort) activePlaybackAbort.abort();
        const controller = new AbortController();
        activePlaybackAbort = controller;
        updateCurrentTrackMetadata(track, requestId);

        try {
            const streamResult = await downloadAndGetStream(track, controller.signal);
            if (requestId !== state.playbackRequestId || controller.signal.aborted ||
                String(idOf(state.current) || "") !== trackId) return;

            if (String(idOf(state.current) || "") !== trackId) return;
            initializeAudioSourceOnce(trackId, streamResult.url);
            activeStreamSource = streamResult.source;
            activeStreamQuality = streamResult.quality;
            activeStreamComplete = streamResult.cached || streamResult.progressive === false;
            completedDownloadTrackId = streamResult.cached ? trackId : "";
            activePlaybackStarted = false;
            if (streamResult.progressive || !streamResult.source || streamResult.source === "librespot") {
                void monitorDownloadStatus(track, requestId, controller.signal, audio, {
                    skipIfNotPlaying: false
                }).finally(() => {
                    if (activePlaybackAbort === controller) activePlaybackAbort = null;
                });
            } else {
                activePlaybackAbort = null;
            }
            state.playbackIntent = false;
            state.isPlaying = false;
            updatePlayButtons();
            updateMediaSession();
            updateProgress();
            console.info("[MakPlay playback restore] Current track source is ready", {
                trackId,
                sourceAssigned: Boolean(audio.getAttribute("src"))
            });
        } catch (error) {
            if (requestId !== state.playbackRequestId || controller.signal.aborted ||
                String(idOf(state.current) || "") !== trackId) return;
            state.playbackIntent = false;
            state.isPlaying = false;
            updatePlayButtons();
            console.warn("[MakPlay playback restore] Could not restore the current track source", {
                trackId,
                error: String(error?.message || error)
            });
        }
    }

    function setPlaybackIntent(shouldPlay) {
        state.playbackIntent = Boolean(shouldPlay);

        // While a replacement is being prepared, controls continue to operate on
        // the currently audible track. The pending track remembers the same latest
        // user intent and applies it only when its source is promoted.
        if (pendingPlaybackTrackId) {
            pendingPlaybackIntent = state.playbackIntent;
            const currentTrackId = String(idOf(state.current) || "");
            const hasCurrentSource = Boolean(audio?.getAttribute("src")) &&
                activeAudioSourceTrackId === currentTrackId && !audio.ended;

            if (!hasCurrentSource) {
                state.isPlaying = false;
                state.isBuffering = state.playbackIntent;
                updatePlayButtons();
                updateMediaSession();
                return;
            }

            const targetAudio = audio;
            if (!state.playbackIntent) {
                targetAudio.pause();
                state.isPlaying = false;
                state.isBuffering = false;
                updatePlayButtons();
                updateMediaSession();
                return;
            }

            state.isBuffering = true;
            updatePlayButtons();
            targetAudio.play().then(() => {
                if (targetAudio !== audio || pendingPlaybackTrackId === "") return;
                state.isPlaying = true;
                state.isBuffering = false;
                updatePlayButtons();
                updateMediaSession();
            }).catch(error => {
                if (targetAudio !== audio || pendingPlaybackTrackId === "") return;
                // The pending track may still play after it is ready even if the old
                // ended/paused source cannot be resumed.
                console.warn("Could not resume the current track during a pending switch:", error);
                state.isPlaying = false;
                state.isBuffering = true;
                updatePlayButtons();
            });
            return;
        }

        if (!state.playbackIntent) {
            try { audio?.pause(); } catch { }
            state.isPlaying = false;
            state.isBuffering = false;
            updatePlayButtons();
            updateMediaSession();
            return;
        }

        if (!state.current) {
            const fallback = state.recommendations.find(track => !isHiddenTrack(track)) ||
                state.recent.find(track => !isHiddenTrack(track));
            if (fallback) {
                void playTrack(fallback);
            } else {
                state.playbackIntent = false;
                state.isPlaying = false;
                state.isBuffering = false;
                updatePlayButtons();
                updateMediaSession();
                showToast("Search for a song to begin.");
            }
            return;
        }

        const currentTrackId = String(idOf(state.current) || "");
        const hasCurrentSource = Boolean(audio?.getAttribute("src")) &&
            activeAudioSourceTrackId === currentTrackId;

        if (!hasCurrentSource) {
            // No source is attached yet (for example after a failed load or page restore).
            // Keep Play intent visible while the shared stream request is resolved.
            state.isPlaying = false;
            state.isBuffering = true;
            updatePlayButtons();
            void playTrack(state.current, { fromQueue: true, motionIntent: "automatic" });
            return;
        }

        const targetAudio = audio;
        state.isBuffering = true;
        updatePlayButtons();
        targetAudio.play().then(() => {
            if (targetAudio !== audio || !state.playbackIntent) {
                targetAudio.pause();
                return;
            }
            state.isPlaying = true;
            state.isBuffering = false;
            updatePlayButtons();
            updateMediaSession();
        }).catch(error => {
            if (targetAudio !== audio) return;
            console.warn("Could not resume playback:", error);
            if (state.playbackIntent) {
                state.playbackIntent = false;
                state.isPlaying = false;
                state.isBuffering = false;
                updatePlayButtons();
                updateMediaSession();
            }
        });
    }

    function togglePlay() {
        setPlaybackIntent(!state.playbackIntent);
    }

    async function playNext(options = {}) {
        // Do not block a normal skip on recommendation fetching. If the current
        // queue already has a next track, transition the UI immediately; only
        // refresh the collection tail when there is no queued candidate.
        const currentId = idOf(state.current);
        if (options.ended && state.repeat === "one" && state.current) {
            audio.currentTime = 0;
            try { await audio.play(); } catch { }
            return;
        }
        let queue = uniqueTracks(state.queue);
        let currentIndex = queue.findIndex(t => idOf(t) === currentId);
        let next = selectNextCandidate(queuedTracksAfter(queue, currentIndex, currentId));
        if (isLocalDownload(state.current)) {
            if (!next && !options.failed && state.repeat === "all") next = queue[0];
            if (next) {
                const nextIndex = queue.findIndex(track => idOf(track) === idOf(next));
                if (state.shuffle && nextIndex > currentIndex + 1) {
                    queue.splice(nextIndex, 1);
                    queue.splice(currentIndex + 1, 0, next);
                    state.queue = queue;
                }
                await playTrack(next, { fromQueue: true, motionIntent: "automatic", ended: options.ended });
            } else if (options.ended || options.failed) {
                state.isPlaying = false;
                state.playbackIntent = false;
                state.isBuffering = false;
                updatePlayButtons();
                updateMediaSession();
            } else showToast("No more songs in this queue.");
            return;
        }
        const activeRemoteContext = remoteQueueContext && remoteQueueContext.tracksSeen.has(String(currentId)) ? remoteQueueContext : null;
        if (!next && activeRemoteContext && activeRemoteContext.hasMore) {
            next = await appendNextRemoteQueuePage(activeRemoteContext);
            if (remoteQueueContext !== activeRemoteContext || idOf(state.current) !== currentId) return;
            if (!next && activeRemoteContext.hasMore) {
                if (options.ended) { state.isPlaying = false; state.playbackIntent = false; updatePlayButtons(); }
                showToast("Couldn’t load the next 50 songs. Tap Next to retry.");
                return;
            }
        }
        if (!next && state.repeat === "all" && queue.length) {
            next = selectNextCandidate(queue.filter(track => idOf(track) !== currentId)) || state.current;
        }
        if (!next && activeRemoteContext && !activeRemoteContext.hasMore) {
            if (options.ended) {
                state.playbackIntent = false;
                state.isPlaying = false;
                state.isBuffering = false;
                updatePlayButtons();
            }
            showToast("You’ve reached the end of this playlist.");
            return;
        }
        if (!next && state.playbackSession?.mode === "collection") {
            await refreshCollectionQueueAtTail(Boolean(options.ended));
            // A slow recommendation request must never overwrite a newer user skip.
            if (idOf(state.current) !== currentId) return;
            queue = uniqueTracks(state.queue);
            currentIndex = queue.findIndex(track => idOf(track) === currentId);
            next = selectNextCandidate(queuedTracksAfter(queue, currentIndex, currentId));
        }
        // Never fall back to Home's possibly stale recommendation list while a
        // playlist/album/artist session owns playback. Its mood queue must be seeded
        // from the song actually playing at the end of that collection.
        if (!next && state.playbackSession?.mode !== "collection") {
            const fallback = state.recommendations.filter(t => idOf(t) !== currentId);
            if (fallback.length) {
                state.queue = uniqueTracks([state.current, ...fallback]).slice(0, 11);
                save();
                renderQueue();
                const candidatesFromFreshQueue = uniqueTracks(state.queue).filter(t => idOf(t) !== currentId);
                next = selectNextCandidate(candidatesFromFreshQueue);
            }
        }
        if (!next && state.current) {
            const endedTrack = state.current;
            await refreshContextRecommendations(endedTrack);
            if (idOf(state.current) !== idOf(endedTrack)) return;
            const refreshed = state.recommendations.filter(t => idOf(t) !== currentId);
            if (state.playbackSession?.mode === "collection" && refreshed.length) {
                // Replace the consumed collection with recommendations for the current
                // tail track, then let playTrack transition this session into mood mode.
                state.queue = uniqueTracks([endedTrack, ...refreshed]).slice(0, 11);
                state.playbackSession.moodRecommendationsAdded = true;
                state.playbackSession.moodRecommendationIds = new Set(refreshed.map(track => String(idOf(track))));
                state.playbackSession.moodRefreshSeedId = currentId;
                save();
                renderQueue();
            }
            next = selectNextCandidate(refreshed);
        }
        if (next) {
            await playTrack(next, {
                fromQueue: true,
                motionIntent: "automatic",
                ended: options.ended,
                recordSkip: !options.ended && !options.failed
            });
        } else if (options.ended) {
            state.isPlaying = false;
            state.playbackIntent = false;
            updatePlayButtons();
            showToast("You've reached the end of your queue.");
        } else {
            showToast("No next track available yet.");
        }
    }

    async function playPrevious() {
        if (!state.current) { showToast("Nothing is playing yet."); return; }
        if (Number.isFinite(audio.currentTime) && audio.currentTime > 3) {
            audio.currentTime = 0;
            updateProgress();
            return;
        }
        if (isLocalDownload(state.current)) {
            const index = state.queue.findIndex(track => idOf(track) === idOf(state.current));
            if (index > 0) await playTrack(state.queue[index - 1], { fromQueue: true, motionIntent: "automatic" });
            else showToast("There is no previous song.");
            return;
        }
        const history = uniqueTracks(state.recent).slice(0, 50);
        const index = history.findIndex(t => idOf(t) === idOf(state.current));
        const previous = index >= 0 ? history[index + 1] : history[1];
        if (previous) {
            window.MakPlayListeningRecorder?.markSkip({ direction: "previous" });
            await playTrack(previous, { fromQueue: true, motionIntent: "automatic" });
        } else showToast("No previous track.");
    }

    function queueUpcomingItems() {
        const currentId = String(idOf(state.current) || "");
        const queue = uniqueTracks(state.queue);
        if (isLocalDownload(state.current)) return queue.slice(queue.findIndex(track => idOf(track) === currentId) + 1);
        return queue.filter(track => String(idOf(track)) !== currentId);
    }

    function persistQueueOrder(upcoming) {
        if (isLocalDownload(state.current)) {
            const currentIndex = state.queue.findIndex(track => idOf(track) === idOf(state.current));
            state.queue = uniqueTracks([...state.queue.slice(0, Math.max(0, currentIndex)), state.current, ...upcoming]);
            return;
        }
        const current = state.current ? [state.current] : [];
        state.queue = uniqueTracks([...current, ...upcoming]).slice(0, 50);
        save();
    }

    function reorderUpcomingQueue(sourceId, targetId, insertAfter = false) {
        const upcoming = queueUpcomingItems();
        const sourceIndex = upcoming.findIndex(track => String(idOf(track)) === String(sourceId));
        const targetIndex = upcoming.findIndex(track => String(idOf(track)) === String(targetId));
        if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return false;
        const [moving] = upcoming.splice(sourceIndex, 1);
        let destination = upcoming.findIndex(track => String(idOf(track)) === String(targetId));
        if (destination < 0) return false;
        if (insertAfter) destination += 1;
        upcoming.splice(destination, 0, moving);
        persistQueueOrder(upcoming);
        try { navigator.vibrate?.(8); } catch { }
        renderQueue();
        showToast("Up next reordered.");
        return true;
    }

    function playQueueItem(track, motionSource = null) {
        if (!track || !idOf(track)) return;
        const motionOrigin = captureTrackMotionOrigin(motionSource);
        if (isLocalDownload(track)) {
            playTrack(track, { fromQueue: true, motionOrigin });
            return;
        }
        const currentId = String(idOf(state.current) || "");
        const queue = uniqueTracks(state.queue);
        const selectedIndex = queue.findIndex(item => String(idOf(item)) === String(idOf(track)));
        const upcoming = selectedIndex >= 0
            ? queue.slice(selectedIndex + 1).filter(item => String(idOf(item)) !== currentId)
            : queue.filter(item => String(idOf(item)) !== currentId && String(idOf(item)) !== String(idOf(track)));
        state.queue = [track, ...upcoming];
        playTrack(track, { fromQueue: true, motionOrigin });
    }

    let queuePointerDrag = null;

    function finishQueuePointerDrag(event, cancelled = false) {
        if (!queuePointerDrag) return;
        const drag = queuePointerDrag;
        queuePointerDrag = null;
        document.body.classList.remove("queue-pointer-dragging");
        drag.row.classList.remove("is-dragging");
        drag.row.style.transform = "";
        $("queuePanel").querySelectorAll(".queue-row").forEach(row => row.classList.remove("drop-before", "drop-after"));
        try {
            if (event?.pointerId != null && drag.handle.hasPointerCapture?.(event.pointerId)) {
                drag.handle.releasePointerCapture(event.pointerId);
            }
        } catch { }
        if (cancelled || !drag.moved || !drag.targetId || drag.targetId === drag.trackId) return;
        reorderUpcomingQueue(drag.trackId, drag.targetId, drag.insertAfter);
    }

    function bindQueueDragControls() {
        $("queuePanel").querySelectorAll("[data-queue-drag-handle]").forEach(handle => {
            handle.addEventListener("pointerdown", event => {
                if (event.button != null && event.button !== 0) return;
                const row = handle.closest("[data-queue-row]");
                if (!row) return;
                queuePointerDrag = {
                    handle, row, trackId: row.dataset.queueRow, pointerId: event.pointerId,
                    startY: event.clientY, lastY: event.clientY, moved: false,
                    targetId: "", insertAfter: false
                };
                try { handle.setPointerCapture(event.pointerId); } catch { }
                event.preventDefault();
                row.classList.add("is-dragging");
                document.body.classList.add("queue-pointer-dragging");
            });
            handle.addEventListener("pointermove", event => {
                const drag = queuePointerDrag;
                if (!drag || drag.handle !== handle || drag.pointerId !== event.pointerId) return;
                const deltaY = event.clientY - drag.startY;
                if (Math.abs(deltaY) > 5) drag.moved = true;
                drag.lastY = event.clientY;
                if (!drag.moved) return;
                drag.row.style.transform = "translateY(" + deltaY + "px) scale(1.015)";
                const hit = document.elementFromPoint(event.clientX, event.clientY);
                const targetRow = hit?.closest?.("[data-queue-row]");
                $("queuePanel").querySelectorAll(".queue-row").forEach(row => row.classList.remove("drop-before", "drop-after"));
                if (!targetRow || targetRow === drag.row) {
                    drag.targetId = "";
                    return;
                }
                drag.targetId = targetRow.dataset.queueRow || "";
                drag.insertAfter = event.clientY > targetRow.getBoundingClientRect().top + targetRow.getBoundingClientRect().height / 2;
                targetRow.classList.add(drag.insertAfter ? "drop-after" : "drop-before");
            });
            handle.addEventListener("pointerup", event => finishQueuePointerDrag(event));
            handle.addEventListener("pointercancel", event => finishQueuePointerDrag(event, true));
            handle.addEventListener("lostpointercapture", event => {
                if (queuePointerDrag?.handle === handle) finishQueuePointerDrag(event, true);
            });
        });
    }

    function renderQueue() {
        const currentTrack = state.current || null;
        const local = isLocalDownload(currentTrack);
        const allItems = uniqueTracks(state.queue).slice(0, 50);
        const currentId = String(idOf(currentTrack) || "");
        const allUpcoming = local ? queueUpcomingItems() : allItems.filter(track => String(idOf(track)) !== currentId);
        const upcoming = allUpcoming.slice(0, 50);
        const countLabel = allUpcoming.length + (allUpcoming.length === 1 ? " song" : " songs");
        const nowPlaying = currentTrack
            ? '<section class="queue-now-playing" aria-label="Now playing"><div class="queue-now-heading"><span class="queue-live-dot"></span><strong>NOW PLAYING</strong><span class="queue-now-state">' + (state.isBuffering && state.playbackIntent ? "Loading" : state.playbackIntent ? "Playing" : "Paused") + '</span></div>' +
            '<div class="queue-row queue-row-current is-current"><button class="queue-track" type="button" data-queue-now-play aria-label="' + (state.playbackIntent ? "Pause " : "Resume ") + esc(titleOf(currentTrack)) + '"><span class="queue-play"><img src="' + esc(coverOf(currentTrack)) + '" alt=""><span class="queue-playing-mark" aria-hidden="true">' + (state.playbackIntent ? "♫" : "▶") + '</span></span>' +
            '<span class="meta"><strong>' + esc(titleOf(currentTrack)) + '</strong><small>' + esc(artistOf(currentTrack)) + '</small></span></button>' +
            (local ? "" : '<button type="button" class="track-context-menu queue-current-menu" data-track-context="' + esc(idOf(currentTrack)) + '" aria-label="Actions for ' + esc(titleOf(currentTrack)) + '" title="Track actions">•••</button>') + '</div></section>'
            : "";
        const sheetHeader = '<div class="sheet-sub-header">' +
            '<button type="button" class="sheet-back-btn" data-close-sheet aria-label="Back to player">' +
            '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>' +
            '<span>Back</span></button>' +
            '<span class="sheet-header-title">Playback queue</span></div>';

        const queueHasTracks = Boolean(allItems.length || currentTrack);
        $("queuePanel").innerHTML = sheetHeader +
            '<div class="queue-toolbar"><div><strong>Up next</strong><small>' + countLabel + (upcoming.length ? " · hold ⠿ and drag to reorder" : "") + '</small></div>' +
            '<div class="queue-toolbar-actions">' +
            (local ? "" : '<button class="queue-download-all" type="button" id="queueDownloadAll" data-has-tracks="' + queueHasTracks + '">' +
                '<span class="queue-download-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v11m-4-4 4 4 4-4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg></span>' +
                '<span class="queue-download-copy"><strong class="queue-download-label">Download queue</strong>' +
                '<small class="queue-download-format"></small></span></button>') +
            '<button class="queue-clear" type="button" data-queue-clear ' + (queueHasTracks ? "" : "disabled") + '>' + (local ? "Clear queue" : "Refresh queue") + '</button></div></div>' +
            nowPlaying +
            (upcoming.length ? '<div class="queue-list" aria-label="Upcoming tracks">' + upcoming.map((track, index) =>
                '<div class="queue-row" data-queue-row="' + esc(idOf(track)) + '">' +
                '<button class="queue-drag-handle" type="button" data-queue-drag-handle aria-label="Drag to reorder ' + esc(titleOf(track)) + '" title="Drag to reorder">⠿</button>' +
                '<button class="queue-track" type="button" data-queue-play="' + esc(idOf(track)) + '" aria-label="Play ' + esc(titleOf(track)) + '"><span class="queue-play"><img src="' + esc(coverOf(track)) + '" alt=""><span class="queue-playing-mark" aria-hidden="true">▶</span></span>' +
                '<span class="meta"><strong>' + esc(titleOf(track)) + '</strong><small>' + esc(artistOf(track)) + '</small></span></button>' +
                '<div class="queue-actions"><button type="button" data-queue-move="-1" data-queue-id="' + esc(idOf(track)) + '" aria-label="Move ' + esc(titleOf(track)) + ' up" ' + (index === 0 ? "disabled" : "") + '>↑</button>' +
                '<button type="button" data-queue-move="1" data-queue-id="' + esc(idOf(track)) + '" aria-label="Move ' + esc(titleOf(track)) + ' down" ' + (index === allUpcoming.length - 1 ? "disabled" : "") + '>↓</button>' +
                '<button type="button" data-queue-remove="' + esc(idOf(track)) + '" aria-label="Remove ' + esc(titleOf(track)) + ' from Up next">×</button></div></div>').join("") + '</div>' :
                '<div class="queue-empty"><span>♫</span><strong>' + (currentTrack ? "You’re all caught up" : "Nothing queued yet") + '</strong><p>' + (currentTrack ? "Add a song from any menu to keep the music flowing." : "Play a song or start a playlist to build your queue.") + '</p></div>');

        $("queuePanel").querySelectorAll("[data-queue-now-play]").forEach(btn => btn.addEventListener("click", togglePlay));
        updateQueueDownloadButton();
        $("queuePanel").querySelector("#queueDownloadAll")?.addEventListener("click", () => {
            downloadEntireQueue();
        });
        $("queuePanel").querySelectorAll("[data-queue-play]").forEach(btn => btn.addEventListener("click", () => {
            const track = upcoming.find(item => String(idOf(item)) === btn.dataset.queuePlay);
            if (track) playQueueItem(track, btn);
        }));
        $("queuePanel").querySelectorAll("[data-queue-remove]").forEach(btn => btn.addEventListener("click", () => {
            const trackId = btn.dataset.queueRemove;
            const remaining = queueUpcomingItems().filter(track => String(idOf(track)) !== String(trackId));
            persistQueueOrder(remaining);
            renderQueue();
            const upcomingCount = remaining.length;
            if (state.current && !local && upcomingCount <= 1) {
                state.queueRefreshSeedId = currentId;
                refreshContextRecommendations(state.current);
            }
            showToast("Removed from Up next.");
        }));
        $("queuePanel").querySelectorAll("[data-queue-move]").forEach(btn => btn.addEventListener("click", () => {
            const upcoming = queueUpcomingItems();
            const index = upcoming.findIndex(track => String(idOf(track)) === String(btn.dataset.queueId));
            const target = index + Number(btn.dataset.queueMove);
            if (index < 0 || target < 0 || target >= upcoming.length) return;
            [upcoming[index], upcoming[target]] = [upcoming[target], upcoming[index]];
            persistQueueOrder(upcoming);
            renderQueue();
            showToast("Up next reordered.");
        }));
        bindQueueDragControls();
        const clear = $("queuePanel").querySelector("[data-queue-clear]");
        if (clear) clear.addEventListener("click", async () => {
            if (local) {
                persistQueueOrder([]);
                renderQueue();
                showToast("Offline queue cleared.");
                return;
            }
            const current = state.current;
            const seedId = idOf(current);
            state.queue = current ? [current] : [];
            state.queueRefreshSeedId = seedId;
            save();
            renderQueue();
            if (!current) {
                const seed = state.releases[0];
                if (seed) {
                    await playTrack(seed);
                    showToast("Started a fresh queue.");
                } else {
                    showToast("Play a song first to build a new queue.");
                }
                return;
            }
            showToast("Refreshing queue…");
            try {
                await refreshContextRecommendations(current, { replaceUpcoming: true });
            } catch (error) {
                console.warn("Could not refresh queue:", error);
            }
            if (String(idOf(state.current) || "") !== String(seedId || "")) return;
            const count = uniqueTracks(state.queue).filter(track => idOf(track) !== seedId).length;
            showToast(count ? "Queue refreshed with " + count + " songs." : "No new recommendations available right now.");
        });
        renderHomePlaybackSections();
    }

    function lyricTime(value) {
        if (typeof value === "number" && Number.isFinite(value)) return value > 1000 ? value / 1000 : value;
        const raw = String(value ?? "").trim();
        if (!raw) return null;
        if (/^\d+(\.\d+)?$/.test(raw)) {
            const num = Number(raw);
            return num > 1000 ? num / 1000 : num;
        }
        const match = raw.match(/^(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?$/);
        if (!match) return null;
        const fraction = match[3] ? Number("0." + match[3]) : 0;
        return Number(match[1]) * 60 + Number(match[2]) + fraction;
    }

    function parseLyrics(raw) {
        if (Array.isArray(raw)) {
            return raw.map(line => {
                if (typeof line === "string") {
                    const match = line.match(/^\s*\[(\d{1,2}:\d{1,2}(?:[.:]\d{1,3})?)\]\s*(.*)$/);
                    return match ? { time: lyricTime(match[1]), text: match[2] } : { time: null, text: line };
                }
                const time = line?.startTimeMs != null
                    ? (Number(line.startTimeMs) / 1000)
                    : lyricTime(line?.time ?? line?.timestamp ?? line?.start ?? line?.startTime);
                return { time, text: String(line?.text ?? line?.words ?? line?.line ?? "") };
            }).filter(line => line.text.trim()).sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity));
        }
        if (typeof raw !== "string" || !raw.trim()) return [];
        const lines = raw.split(/\r?\n/).map(line => {
            const match = line.match(/^\s*\[(\d{1,2}:\d{1,2}(?:[.:]\d{1,3})?)\]\s*(.*)$/);
            return match ? { time: lyricTime(match[1]), text: match[2] } : { time: null, text: line };
        }).filter(line => line.text.trim());
        if (lines.some(line => line.time !== null)) {
            return lines.sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity));
        }
        return lines.map(line => ({ time: null, text: line.text }));
    }

    function renderLyrics() {
        const panel = $("lyricsPanel");
        if (!state.lyricsLines.length) return;
        const currentTime = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;

        // Timed lyric lines are already sorted. Binary search avoids scanning hundreds
        // of lines on every audio timeupdate while keeping seek-back behaviour correct.
        let low = 0;
        let high = state.lyricsLines.length - 1;
        let active = -1;
        while (low <= high) {
            const middle = (low + high) >> 1;
            const lineTime = state.lyricsLines[middle].time;
            if (lineTime !== null && lineTime <= currentTime) {
                active = middle;
                low = middle + 1;
            } else {
                high = middle - 1;
            }
        }

        const trackId = String(state.lyricsTrackId || spotifyTrackIdOf(state.current) || "");
        let linesContainer = panel.querySelector(".lyrics-lines");
        const needsRebuild = !linesContainer ||
            panel.dataset.renderedTrackId !== trackId ||
            linesContainer.children.length !== state.lyricsLines.length;

        // Create lyric nodes only when the track/line set changes. In particular,
        // audio timeupdate must never replace the entire lyrics DOM tree.
        if (needsRebuild) {
            panel.querySelector(".lyrics-sheet-content").innerHTML =
                '<div class="lyrics-lines' + (active >= 0 ? ' has-active-line' : '') + '">' +
                state.lyricsLines.map((line, index) => '<p class="lyrics-line' + (index === active ? ' is-active' : '') + '" data-lyric-index="' + index + '"' +
                    (line.time !== null ? ' data-lyric-time="' + line.time + '"' : '') + '>' + esc(line.text) + '</p>').join("") + '</div>';
            panel.dataset.renderedTrackId = trackId;
            panel.dataset.activeLyricIndex = String(active);
            return;
        }

        const activeIndex = String(active);
        const activeChanged = panel.dataset.activeLyricIndex !== activeIndex;
        if (activeChanged) {
            const children = linesContainer.children;
            const previousActive = Number.parseInt(panel.dataset.activeLyricIndex || "-1", 10);
            if (previousActive >= 0 && previousActive !== active && children[previousActive]) {
                children[previousActive].classList.remove("is-active");
            }
            if (active >= 0 && children[active]) children[active].classList.add("is-active");
            linesContainer.classList.toggle("has-active-line", active >= 0);
            panel.dataset.activeLyricIndex = activeIndex;
        }

        // Scroll only when the active lyric changes, and inside the dedicated lyrics sheet viewport.
        const activeLine = active >= 0 ? linesContainer.children[active] : null;
        const player = $("fullPlayer");
        if (activeChanged && activeLine && player &&
            !player.classList.contains("view-hidden") &&
            !panel.classList.contains("view-hidden")) {
            const panelRect = panel.getBoundingClientRect();
            const lineRect = activeLine.getBoundingClientRect();
            const targetTop = panel.scrollTop + lineRect.top - panelRect.top -
                (panel.clientHeight - lineRect.height) / 2;
            panel.scrollTo({
                top: Math.max(0, targetTop),
                behavior: !motionEffectsEnabled() ? "auto" : "smooth"
            });
        }
    }

    const lyricsFetchPromises = new Map();
    const LYRICS_EMPTY_CACHE_TTL = 6 * 60 * 60 * 1000;

    async function fetchLyrics() {
        const trackId = spotifyTrackIdOf(state.current);
        if (!trackId) {
            state.lyricsTrackId = "";
            state.lyricsLines = [];
            $("lyricsPanel").querySelector(".lyrics-sheet-content").innerHTML = '<p class="muted">Play a song to see its lyrics.</p>';
            return;
        }
        if (state.lyricsTrackId === trackId && state.lyricsLines.length) {
            renderLyrics();
            return;
        }
        if (lyricsFetchPromises.has(trackId)) return lyricsFetchPromises.get(trackId);

        const request = fetchLyricsForTrack(trackId);
        lyricsFetchPromises.set(trackId, request);
        try {
            return await request;
        } finally {
            if (lyricsFetchPromises.get(trackId) === request) lyricsFetchPromises.delete(trackId);
        }
    }

    async function fetchLyricsForTrack(trackId) {
        const requestId = ++state.lyricsRequestId;
        const content = $("lyricsPanel").querySelector(".lyrics-sheet-content");
        const isCurrentRequest = () =>
            requestId === state.lyricsRequestId && spotifyTrackIdOf(state.current) === trackId;
        try {
            const cached = await readPlayerDataCache("lyrics:" + trackId);
            if (!isCurrentRequest()) return;
            if (Array.isArray(cached)) {
                state.lyricsTrackId = trackId;
                state.lyricsLines = cached.filter(line => line && typeof line.text === "string")
                    .map(line => ({ time: Number.isFinite(line.time) ? line.time : null, text: line.text }));
                if (state.lyricsLines.length) {
                    renderLyrics();
                } else {
                    content.innerHTML = '<p class="muted">Lyrics unavailable for this track.</p>';
                }
                return;
            }
            if (cached && typeof cached === "object" && cached.kind === "unavailable" &&
                Number(cached.cachedAt) > Date.now() - LYRICS_EMPTY_CACHE_TTL) {
                state.lyricsTrackId = trackId;
                state.lyricsLines = [];
                content.innerHTML = '<p class="muted">Lyrics unavailable for this track.</p>';
                return;
            }
        } catch { }
        if (!isCurrentRequest()) return;
        state.lyricsTrackId = trackId;
        state.lyricsLines = [];
        content.innerHTML = '<p class="muted lyrics-loading">Finding lyrics…</p>';
        try {
            let lyricsLoaded = false;
            try {
                const data = await api("/getLyrics?track_id=" + encodeURIComponent(trackId) + "&is_sync=true");
                if (!isCurrentRequest()) return;
                const raw = data?.lyrics || data?.lines || data?.data;
                const synced = parseLyrics(raw);
                if (synced.some(line => line.time !== null)) {
                    state.lyricsLines = synced;
                    writePlayerDataCache("lyrics:" + trackId, synced);
                    renderLyrics();
                    lyricsLoaded = true;
                    return;
                }
            } catch (err) {
                console.warn("[Lyrics] MakPlay synced lyrics check failed:", err.message);
            }

            if (!lyricsLoaded) {
                try {
                    const fallback = await api("/getLyrics?track_id=" + encodeURIComponent(trackId) + "&is_sync=false");
                    if (!isCurrentRequest()) return;
                    const plain = fallback?.lyrics || fallback?.lines || fallback?.data;
                    const parsed = parseLyrics(plain);
                    if (parsed.length) {
                        state.lyricsLines = parsed;
                        writePlayerDataCache("lyrics:" + trackId, parsed);
                        renderLyrics();
                        lyricsLoaded = true;
                        return;
                    }
                } catch { }
            }

            // Fallback to LRCLIB (supports millions of songs)
            if (!lyricsLoaded) {
                const songTitle = titleOf(state.current);
                const songArtist = artistOf(state.current);
                if (songTitle && songTitle !== "Unknown song") {
                    try {
                        const artistQuery = (songArtist && songArtist !== "Unknown artist") ? "&artist_name=" + encodeURIComponent(songArtist) : "";
                        const lrclibUrl = "https://lrclib.net/api/get?track_name=" + encodeURIComponent(songTitle) + artistQuery;
                        const lrcRes = await fetch(lrclibUrl, { headers: { "User-Agent": "Spotifly (https://github.com/spotifly)" } });
                        if (lrcRes.ok) {
                            const lrcData = await lrcRes.json();
                            if (!isCurrentRequest()) return;
                            const lrcRaw = lrcData?.syncedLyrics || lrcData?.plainLyrics;
                            if (lrcRaw) {
                                const lrcLines = parseLyrics(lrcRaw);
                                if (lrcLines.length) {
                                    state.lyricsLines = lrcLines;
                                    writePlayerDataCache("lyrics:" + trackId, lrcLines);
                                    renderLyrics();
                                    lyricsLoaded = true;
                                    return;
                                }
                            }
                        }
                    } catch (lrcErr) {
                        console.warn("[Lyrics] LRCLIB fallback failed:", lrcErr);
                    }
                }
            }

            if (!lyricsLoaded) {
                writePlayerDataCache("lyrics:" + trackId, { kind: "unavailable", cachedAt: Date.now() });
                content.innerHTML = '<p class="muted">Lyrics unavailable for this track.</p>';
            }
        } catch {
            if (!isCurrentRequest()) return;
            // Do not cache transient network/API errors as a permanent miss.
            content.innerHTML = '<p class="muted">Lyrics unavailable for this track.</p>';
        }
    }

    const artistSheetCache = new Map();
    let artistSheetRequest = 0;

    function trackHasArtist(track, artistId, artistName) {
        const names = Array.isArray(track?.artists) ? track.artists : [];
        const credited = [track?.first_artist, ...names].filter(Boolean);
        const creditedIds = [
            canonicalSpotifyId(track?.artist_id, "artist"),
            ...credited.map(entry => spotifyEntityIdOf(entry, "artist"))
        ].filter(Boolean);
        if (artistId && creditedIds.includes(artistId)) return true;
        const sameName = name => typeof name === "string" &&
            name.trim().toLowerCase() === artistName.toLowerCase();
        if (credited.length) {
            return credited.some(entry => {
                const id = spotifyEntityIdOf(entry, "artist");
                return (!id || !artistId) && sameName(typeof entry === "string" ? entry : entry.name || entry.title);
            });
        }
        return (!artistId || !creditedIds.length) && sameName(track?.artist || track?.artist_name);
    }

    function songCreditsFor(track) {
        const structuredArtists = Array.isArray(track.artists) ? track.artists : [];
        const primary = track.first_artist || track.recommendation_data?.first_artist;
        const primaryId = spotifyEntityIdOf(primary, "artist") || canonicalSpotifyId(track.artist_id, "artist");
        const artistText = track.artist || track.artist_name || primary?.name || primary?.title || "";
        const artists = structuredArtists.length ? structuredArtists : String(artistText).split(",");
        const entries = new Map();
        artists.forEach((artist, index) => {
            const name = String(typeof artist === "string" ? artist : artist?.name || artist?.title || "").trim();
            if (!name || name === "Unknown artist") return;
            const id = spotifyEntityIdOf(artist, "artist") || canonicalSpotifyId(artist?.artist_id, "artist") ||
                (index === 0 ? primaryId : "");
            entries.set(id || name.toLowerCase(), {
                type: "artist", id, name, image: catalogArtistPortrait(artist) || artistAvatarCache.get(id) || artistPlaceholderSvg
            });
        });
        const album = track.album;
        const albumName = trackMetadataOf(track).album || (typeof album === "string" ? album : "");
        if (albumName && albumName !== "Unknown album") {
            const id = spotifyEntityIdOf(album, "album") || canonicalSpotifyId(track.album_id || track.albumId, "album");
            entries.set("album", { type: "album", id, name: albumName, image: catalogEntityCover(album) || coverOf(track) });
        }
        return [...entries.values()];
    }

    async function findSongCreditId(credit, artistName) {
        const query = credit.type === "album" ? [credit.name, artistName].filter(Boolean).join(" ") : credit.name;
        const data = await api("/search?q=" + encodeURIComponent(query) + "&limit=30&offset=0", { timeout: 9000 });
        const matches = homeEntityCandidates(data, credit.type).filter(item =>
            titleOf(item).trim().toLowerCase() === credit.name.toLowerCase() &&
            (credit.type === "artist" || !artistName || trackHasArtist(item, "", artistName)));
        const ids = new Set(matches.map(item => spotifyEntityIdOf(item, credit.type) ||
            canonicalSpotifyId(item[credit.type + "_id"], credit.type)).filter(Boolean));
        return ids.size === 1 ? [...ids][0] : "";
    }

    let songCreditsRequest = 0;

    async function openSongCredits() {
        const track = state.current;
        const dialog = $("songCredits");
        if (!track || dialog.open) return;
        const list = $("songCreditsList");
        const status = $("songCreditsStatus");
        const request = ++songCreditsRequest;
        const trackId = idOf(track);
        const isCurrent = () => dialog.open && request === songCreditsRequest && idOf(state.current) === trackId;
        list.innerHTML = "";
        list.inert = false;
        status.textContent = "";
        dialog.showModal();

        let credits = songCreditsFor(track);
        const catalogId = spotifyTrackIdOf(track);
        if (catalogId && (!track.artists?.length || !credits.some(credit => credit.type === "album") || credits.some(credit => !credit.id))) {
            status.textContent = "Loading song credits…";
            const details = await fetchTrackDetails(catalogId);
            if (!isCurrent()) return;
            if (details) {
                credits = songCreditsFor({ ...track, ...details,
                    artists: details.artists?.length ? details.artists : track.artists,
                    album: details.album && typeof details.album === "object" ? { ...track.album, ...details.album } : track.album
                });
            }
        }

        status.textContent = credits.length ? "" : "No credits are available for this song.";
        list.innerHTML = credits.map((credit, index) =>
            '<button type="button" class="song-credit" data-song-credit="' + index + '" data-credit-type="' + credit.type + '">' +
            '<img src="' + esc(credit.image) + '" alt=""><span><strong>' + esc(credit.name) + '</strong><small>' +
            (credit.type === "artist" ? "Artist" : "Album") + '</small></span><span aria-hidden="true">›</span></button>'
        ).join("");

        list.onclick = async event => {
            const button = event.target.closest("[data-song-credit]");
            const credit = button && credits[Number(button.dataset.songCredit)];
            if (!credit || !isCurrent() || list.inert) return;
            let id = credit.id;
            if (!id) {
                list.inert = true;
                status.textContent = "Finding " + credit.name + "…";
                const artistName = credits.find(entry => entry.type === "artist")?.name;
                id = await findSongCreditId(credit, artistName).catch(() => "");
                if (!isCurrent()) return;
                list.inert = false;
            }
            if (id && navigateToItemRoute(credit.type, id)) {
                closeFullPlayer();
            } else {
                status.textContent = "Could not find " + credit.name + " in the catalog.";
                button.focus();
            }
        };
    }

    function renderArtistCatalog(panel, tracks, albums, artistName) {
        panel.innerHTML = (tracks.length ? '<section class="related-section"><div class="related-section-heading"><div><h3>' +
            esc(artistName) + '</h3><p>More songs by this artist</p></div><span>' + tracks.length +
            '</span></div><div class="related-grid">' + tracks.map(track =>
                '<button type="button" class="related-item related-entity-card" data-related-track="' + esc(idOf(track)) +
                '"><img src="' + esc(coverOf(track)) + '" alt="" loading="lazy"><strong>' + esc(titleOf(track)) +
                '</strong><small>' + esc(artistOf(track)) + '</small></button>'
            ).join("") + '</div></section>' : '') + catalogEntityReleaseMarkup(albums, "RELEASES");
        panel.querySelectorAll("[data-catalog-open-album]").forEach(button => button.addEventListener("click", () => {
            navigateToItemRoute("album", button.dataset.catalogOpenAlbum);
        }));
        panel.querySelectorAll("[data-related-track]").forEach(button => button.addEventListener("click", () => {
            const track = tracks.find(item => idOf(item) === button.dataset.relatedTrack);
            if (track) playTrack(track, { sourceType: "artist", sourceTitle: artistName, motionSource: button });
        }));
    }

    async function fetchRelated() {
        const current = state.current;
        const trackId = spotifyTrackIdOf(current);
        const panel = $("relatedPanel").querySelector(".related-sheet-content");
        if (!panel) return;
        const request = ++artistSheetRequest;
        const isCurrent = () => request === artistSheetRequest && spotifyTrackIdOf(state.current) === trackId;
        if (!trackId) {
            panel.innerHTML = '<p class="muted">No artist catalog is available for this song.</p>';
            return;
        }
        panel.innerHTML = '<p class="muted related-loading">Loading artist songs…</p>';
        try {
            let context = artistSheetCache.get(trackId);
            if (!context) {
                const storedArtist = current?.first_artist || current?.artists?.[0];
                const storedArtistId = spotifyEntityIdOf(storedArtist, "artist") ||
                    canonicalSpotifyId(current?.artist_id, "artist");
                const data = storedArtistId ? {} :
                    await api("/getTrack?track_id=" + encodeURIComponent(trackId), { timeout: 15000 });
                if (!isCurrent()) return;
                const raw = data?.track ? { ...data, ...data.track } : data;
                const primary = raw?.first_artist || raw?.recommendation_data?.first_artist ||
                    raw?.artists?.[0] || storedArtist;
                const artistId = storedArtistId || spotifyEntityIdOf(primary, "artist") ||
                    canonicalSpotifyId(raw?.artist_id, "artist");
                const artistData = artistId
                    ? await api("/getArtist?artist_id=" + encodeURIComponent(artistId), { timeout: 15000 })
                    : {};
                if (!isCurrent()) return;
                const artist = artistData?.artist || artistData;
                const artistName = artist?.name || primary?.name || primary?.title || artistOf(current);
                const embeddedTop = raw?.recommendation_data?.top_tracks || primary?.top_tracks;
                const top = artist?.top_tracks || artistData?.top_tracks;
                const searchData = !artistId && artistName !== "Unknown artist"
                    ? await api("/search?q=" + encodeURIComponent(artistName) + "&limit=50&offset=0", { timeout: 15000 })
                    : {};
                if (!isCurrent()) return;
                const tracks = uniqueTracks([
                    ...(Array.isArray(top) ? top : []),
                    ...(Array.isArray(embeddedTop) ? embeddedTop : []),
                    ...catalogSongCandidates(searchData)
                ]).filter(track => idOf(track) !== trackId && !isHiddenTrack(track) &&
                    trackHasArtist(track, artistId, artistName)).slice(0, 20);
                const albums = catalogEntityReleases({
                    albums: artist?.albums,
                    singles: artist?.singles,
                    popular_releases: artist?.popular_releases
                }).filter(album => spotifyEntityIdOf(album, "album") &&
                    (!album?.artists?.length || trackHasArtist(album, artistId, artistName)))
                    .slice(0, 12).map(album => ({ ...album, id: spotifyEntityIdOf(album, "album") }));
                context = { tracks, albums, artistName };
                if (tracks.length || albums.length) {
                    artistSheetCache.set(trackId, context);
                    if (artistSheetCache.size > 40) artistSheetCache.delete(artistSheetCache.keys().next().value);
                }
            }
            const tracks = context.tracks.filter(track => !isHiddenTrack(track));
            if (tracks.length || context.albums.length) renderArtistCatalog(panel, tracks, context.albums, context.artistName);
            else panel.innerHTML = '<p class="muted">No other music by this artist is available.</p>';
        } catch (error) {
            if (!isCurrent()) return;
            console.warn("Could not load artist songs:", error);
            panel.innerHTML = '<p class="muted">Could not load artist songs.</p><button type="button" class="related-retry glass-button">Try again</button>';
            panel.querySelector(".related-retry")?.addEventListener("click", fetchRelated);
        }
    }

    function openPlayerSubSheet(sheetName) {
        const panels = {
            lyrics: $("lyricsPanel"),
            queue: $("queuePanel"),
            related: $("relatedPanel")
        };
        document.querySelectorAll(".player-tab").forEach(tab => {
            const isActive = tab.dataset.playerTab === sheetName;
            tab.classList.toggle("active", isActive);
            tab.setAttribute("aria-selected", String(isActive));
        });
        Object.entries(panels).forEach(([key, panel]) => {
            if (!panel) return;
            const isMatch = key === sheetName;
            panel.classList.toggle("view-hidden", !isMatch);
        });
        if (sheetName === "lyrics") fetchLyrics();
        else if (sheetName === "queue") renderQueue();
        else if (sheetName === "related") void fetchRelated();
    }

    function closePlayerSubSheets() {
        artistSheetRequest++;
        document.querySelectorAll(".player-tab").forEach(tab => {
            tab.classList.remove("active");
            tab.setAttribute("aria-selected", "false");
        });
        ["lyricsPanel", "queuePanel", "relatedPanel"].forEach(id => {
            const el = $(id);
            if (el) el.classList.add("view-hidden");
        });
    }

    document.querySelectorAll(".player-tab").forEach(btn => btn.addEventListener("click", () => {
        const tab = btn.dataset.playerTab;
        if (btn.classList.contains("active")) {
            closePlayerSubSheets();
        } else {
            openPlayerSubSheet(tab);
        }
    }));

    document.addEventListener("click", event => {
        if (event.target.closest("[data-close-sheet]")) {
            closePlayerSubSheets();
        }
    });

    $("miniOpen").addEventListener("click", openFullPlayer);
    $("miniPlay").addEventListener("click", e => { e.stopPropagation(); togglePlay(); });
    $("miniLike").addEventListener("click", event => { event.stopPropagation(); toggleLikeCurrent(); });
    $("miniAddPlaylist")?.addEventListener("click", event => {
        event.stopPropagation();
        if (state.current) addTrackToPlaylist(state.current);
        else showToast("Play a song first.");
    });
    $("minimizePlayer").addEventListener("click", closeFullPlayer);
    $("fullArtist").addEventListener("click", openSongCredits);
    $("songCredits").addEventListener("click", event => {
        if (event.target === event.currentTarget) event.currentTarget.close();
    });
    $("fullLyricsHeaderBtn")?.addEventListener("click", () => {
        const lyricsPanel = $("lyricsPanel");
        if (lyricsPanel && !lyricsPanel.classList.contains("view-hidden")) {
            closePlayerSubSheets();
        } else {
            openPlayerSubSheet("lyrics");
        }
    });
    $("fullQueueHeaderBtn")?.addEventListener("click", () => {
        const queuePanel = $("queuePanel");
        if (queuePanel && !queuePanel.classList.contains("view-hidden")) {
            closePlayerSubSheets();
        } else {
            openPlayerSubSheet("queue");
        }
    });
    $("fullPlay").addEventListener("click", togglePlay);
    $("nextButton").addEventListener("click", playNext);
    $("prevButton").addEventListener("click", playPrevious);
    $("shuffleButton").addEventListener("click", () => {
        state.shuffle = !state.shuffle;
        $("shuffleButton").setAttribute("aria-pressed", String(state.shuffle));
        $("shuffleButton").classList.toggle("is-active", state.shuffle);
        maybePrepareNextTrack();
        showToast(state.shuffle ? "Shuffle on" : "Shuffle off");
    });
    $("repeatButton").addEventListener("click", () => {
        state.repeat = state.repeat === "off" ? "all" : state.repeat === "all" ? "one" : "off";
        $("repeatButton").textContent = state.repeat === "one" ? "1" : "⟲";
        $("repeatButton").setAttribute("aria-pressed", String(state.repeat !== "off"));
        $("repeatButton").classList.toggle("is-active", state.repeat !== "off");
        maybePrepareNextTrack();
        showToast("Repeat: " + state.repeat);
    });
    async function getCompleteDownloadAudio(track, quality) {
        const trackId = String(idOf(track));
        const useActiveStream = trackId === activeAudioSourceTrackId && quality === activeStreamQuality &&
            /^https?:/.test(activeAudioSourceUrl);
        const stream = useActiveStream
            ? { url: activeAudioSourceUrl, progressive: !activeStreamComplete }
            : await downloadAndGetStream(track, undefined, quality);
        if (stream.progressive && !stream.cached) {
            const deadline = Date.now() + DOWNLOAD_STATUS_STARTUP_TIMEOUT_MS;
            while (true) {
                const status = await fetchDownloadStatus(trackId).catch(() => null);
                if (status?.error) throw new Error(String(status.error));
                if (status?.finished && status.downloading === false) break;
                if (Date.now() >= deadline) throw new Error("The server did not finish preparing the audio.");
                await new Promise(resolve => setTimeout(resolve, DOWNLOAD_STATUS_POLL_MS));
            }
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 120000);
        try {
            const response = await fetch(stream.url, { cache: "no-store", signal: controller.signal });
            if (!response.ok) throw new Error("HTTP " + response.status);
            const data = await response.arrayBuffer();
            if (!data.byteLength) throw new Error("The server returned an empty file.");
            if (response.status === 206) {
                const range = /^bytes 0-(\d+)\/(\d+)$/i.exec(response.headers.get("Content-Range") || "");
                if (!range || Number(range[1]) + 1 !== data.byteLength || Number(range[2]) !== data.byteLength) {
                    throw new Error("The server returned only part of the song.");
                }
            }
            return data;
        } finally {
            clearTimeout(timeout);
        }
    }

    async function downloadAlbumCover(track) {
        const source = fullArtworkSourceOf(track)?.url || coverOf(track);
        if (!/^https?:\/\//i.test(source)) return null;

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 6500);
        try {
            const response = await fetch(source, { signal: controller.signal });
            const maxSourceBytes = 8 * 1024 * 1024;
            if (!response.ok || Number(response.headers.get("Content-Length")) > maxSourceBytes) return null;
            const image = await response.blob();
            if (!image.size || image.size > maxSourceBytes) return null;

            const { pictureMime } = await import("./assets/id3.js");
            const mime = pictureMime(new Uint8Array(await image.slice(0, 12).arrayBuffer()));
            if ((mime === "image/jpeg" || mime === "image/png") && image.size <= 512 * 1024) return image;
            const bitmap = await createImageBitmap(image);
            try {
                const scale = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height));
                const canvas = document.createElement("canvas");
                canvas.width = Math.max(1, Math.round(bitmap.width * scale));
                canvas.height = Math.max(1, Math.round(bitmap.height * scale));
                canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
                return await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", .88));
            } finally {
                bitmap.close();
            }
        } catch (error) {
            console.debug("Could not fetch artwork for the MP3:", error);
            return null;
        } finally {
            clearTimeout(timeout);
        }
    }

    async function saveMp3OnAndroid(blob, filename, licenseKey) {
        const { id } = await androidNative.beginMp3Download({ filename, licenseKey });
        const chunkSize = 192 * 1024;
        try {
            for (let offset = 0; offset < blob.size; offset += chunkSize) {
                const bytes = new Uint8Array(await blob.slice(offset, offset + chunkSize).arrayBuffer());
                let binary = "";
                for (let index = 0; index < bytes.length; index += 8192) {
                    binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
                }
                await androidNative.appendMp3Download({ id, chunk: btoa(binary) });
            }
            await androidNative.finishMp3Download({ id, licenseKey });
        } catch (error) {
            await androidNative.cancelMp3Download({ id }).catch(() => {});
            throw error;
        }
    }

    let mp3DownloadInProgress = false;

    async function downloadTrackAsMp3(track, { queueQuality, prefetchedAudio, onSourceReady } = {}) {
        if (!track || isLocalDownload(track) || !requireDownloadLicense()) return false;
        if (mp3DownloadInProgress || (queueDownloadProgress && queueQuality === undefined)) {
            showToast("A download is already in progress.");
            return false;
        }

        const quality = queueQuality ?? effectiveAudioQuality();
        const title = titleOf(track);
        const artist = artistOf(track);
        const basename = (artist + " - " + title).replace(/[/\\?%*:|"<>]/g, "_").trim();
        const filename = basename.replace(/(?:\.(?:mp3|ogg|oga))+$/i, "") + ".mp3";
        const downloadButton = $("fullDownloadTrack");
        mp3DownloadInProgress = true;
        downloadButton?.classList.add("is-downloading");
        showToast("Downloading: " + title + "…");

        try {
            const metadataRequest = enrichTrackMetadata(track).catch(() => track);
            const coverRequest = metadataRequest.then(downloadAlbumCover);
            const data = (await prefetchedAudio) || await getCompleteDownloadAudio(track, quality);
            if (!requireDownloadLicense()) return false;
            onSourceReady?.();
            showToast("Encoding MP3: " + title + "…");
            const { makeMp3 } = await import("./assets/mp3.js");
            let blob = await makeMp3(data, quality);
            try {
                const { embedMp3Metadata } = await import("./assets/id3.js");
                const [enriched, cover] = await Promise.all([metadataRequest, coverRequest]);
                const metadata = trackMetadataOf(enriched);
                if (metadata.title === "Unknown song") metadata.title = "";
                if (metadata.artist === "Unknown artist") metadata.artist = "";
                blob = await embedMp3Metadata(blob, metadata, cover);
            } catch (error) {
                console.debug("Could not embed the MP3 metadata:", error);
            }
            if (!requireDownloadLicense()) return false;

            if (androidNative) {
                await saveMp3OnAndroid(blob, filename, state.license.key);
                if (!queueDownloadProgress) window.SpotiflyDownloads?.refreshHome();
                showToast("MP3 saved to Downloads: " + filename);
                return true;
            }

            const blobUrl = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = blobUrl;
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
            showToast("MP3 downloaded: " + filename);
            return true;
        } catch (error) {
            console.error("Could not save the MP3:", error);
            showToast("Could not save the MP3 for " + title + ".");
            return false;
        } finally {
            mp3DownloadInProgress = false;
            downloadButton?.classList.remove("is-downloading");
        }
    }

    let queueDownloadProgress = null;

    function updateQueueDownloadButton() {
        const button = $("queuePanel").querySelector("#queueDownloadAll");
        if (!button) return;
        const progress = queueDownloadProgress;
        const busy = Boolean(progress);
        button.disabled = busy || button.dataset.hasTracks !== "true";
        button.classList.toggle("is-downloading", busy);
        button.setAttribute("aria-busy", String(busy));
        button.querySelector(".queue-download-label").textContent = busy
            ? "Downloading " + progress.current + " of " + progress.total : "Download queue";
        button.querySelector(".queue-download-format").textContent = (progress?.quality ?? effectiveAudioQuality()) + " kbps MP3";
        button.style.setProperty("--queue-download-progress", busy
            ? (progress.current - 1) / progress.total * 100 + "%" : "0%");
    }

    async function downloadEntireQueue() {
        if (queueDownloadProgress || !requireDownloadLicense()) return;
        if (mp3DownloadInProgress) {
            showToast("Wait for the current download to finish.");
            return;
        }

        const tracks = uniqueTracks([state.current, ...state.queue].filter(track => track && !isLocalDownload(track)));
        if (!tracks.length) {
            showToast("The playback queue is empty.");
            return;
        }

        const quality = effectiveAudioQuality();
        queueDownloadProgress = { current: 1, total: tracks.length, quality };
        let count = 0;
        let nextAudio;
        try {
            for (const [index, track] of tracks.entries()) {
                if (!requireDownloadLicense()) break;
                queueDownloadProgress.current = index + 1;
                updateQueueDownloadButton();
                const prefetchedAudio = nextAudio;
                nextAudio = null;
                if (await downloadTrackAsMp3(track, {
                    queueQuality: quality,
                    prefetchedAudio,
                    onSourceReady() {
                        const next = tracks[index + 1];
                        if (next) nextAudio = getCompleteDownloadAudio(next, quality).catch(() => null);
                    }
                })) count += 1;
            }
            if (count) window.SpotiflyDownloads?.refreshHome();
            showToast("Saved " + count + " of " + tracks.length + " MP3s.");
        } finally {
            queueDownloadProgress = null;
            updateQueueDownloadButton();
        }
    }

    $("likeCurrent").addEventListener("click", toggleLikeCurrent);
    $("fullAddPlaylist")?.addEventListener("click", event => {
        event.stopPropagation();
        if (state.current) addTrackToPlaylist(state.current);
        else showToast("Play a song first.");
    });
    $("fullDownloadTrack")?.addEventListener("click", event => {
        event.stopPropagation();
        if (state.current) downloadTrackAsMp3(state.current);
        else showToast("Play a song first.");
    });

    const playerSeek = $("seekSlider");
    playerSeek.addEventListener("pointerdown", () => { draggingSeekSlider = true; });
    playerSeek.addEventListener("input", () => {
        if (draggingSeekSlider) updateProgress();
    });
    playerSeek.addEventListener("change", () => requestPlaybackSeek(Number(playerSeek.value)));
    window.addEventListener("pointerup", () => { draggingSeekSlider = false; });
    window.addEventListener("pointercancel", () => {
        if (!draggingSeekSlider) return;
        draggingSeekSlider = false;
        updateProgress();
    });

    $("createLibraryPlaylist")?.addEventListener("click", () => openPlaylistModal("create"));

    $("clearLibrary").addEventListener("click", () => {
        if (!confirm("Clear recent listening history?")) return;
        state.recent = []; save(); renderLibrary(); renderHomePlaybackSections(true); showToast("Listening history cleared.");
    });

    document.querySelectorAll("[data-create]").forEach(btn => btn.addEventListener("click", () => {
        const action = btn.dataset.create;
        if (action === "search") setView("searchView");
        else if (action === "refresh") { setView("homeView"); loadHome(true); }
        else if (action === "playlist") openPlaylistModal("create");
    }));

    function newPlaylistId() {
        return "playlist-" + (globalThis.crypto?.randomUUID?.() || (Date.now().toString(36) + Math.random().toString(36).slice(2, 10)));
    }

    function openPlaylistModal(mode, options = {}) {
        state.playlistModalMode = mode;
        state.playlistModalTrack = options.track || null;
        state.playlistModalTracks = uniqueTracks(options.tracks || (options.track ? [options.track] : []));
        const modal = $("playlistModal");
        const input = $("playlistNameInput");
        const pickerField = $("playlistPickerField");
        const picker = $("playlistPicker");
        const title = $("playlistModalTitle");
        const description = $("playlistModalDescription");
        const saveButton = $("playlistSave");
        const nameLabel = document.querySelector('label[for="playlistNameInput"]');
        pickerField.classList.toggle("view-hidden", mode !== "add-track");
        input.classList.toggle("view-hidden", mode === "add-track");
        nameLabel.classList.toggle("view-hidden", mode === "add-track");
        if (mode === "add-track") {
            title.textContent = "Save to playlist";
            description.textContent = "Choose a playlist for “" + titleOf(options.track) + "”.";
            saveButton.textContent = "Add song";
            picker.innerHTML = '<option value="__create_new__">＋ Crear nueva playlist...</option>' +
                state.playlists.map(p => '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>').join("");
        } else {
            const playlist = options.playlist;
            title.textContent = mode === "rename" ? "Renombrar playlist" : "Crear una playlist";
            description.textContent = mode === "rename" ? "Give your playlist a new name." : "Name your playlist. You can change it anytime.";
            saveButton.textContent = mode === "rename" ? "Save changes" : "Create playlist";
            input.value = options.name || playlist?.name || "";
            modal.dataset.playlistId = playlist?.id || "";
        }
        window.MakPlayLiquidMotion?.cancelExit(modal);
        modal.classList.remove("view-hidden");
        modal.setAttribute("aria-hidden", "false");
        document.body.classList.add("modal-open");
        requestAnimationFrame(() => (mode === "add-track" ? picker : input).focus());
    }

    function closePlaylistModal() {
        const modal = $("playlistModal");
        modal.classList.add("view-hidden");
        modal.setAttribute("aria-hidden", "true");
        document.body.classList.remove("modal-open");
        state.playlistModalTrack = null;
        state.playlistModalTracks = [];
    }

    document.querySelectorAll("[data-playlist-cancel]").forEach(btn => btn.addEventListener("click", closePlaylistModal));
    $("playlistForm").addEventListener("submit", event => {
        event.preventDefault();
        const mode = state.playlistModalMode;
        if (mode === "add-track") {
            const selectedVal = $("playlistPicker").value;
            const track = state.playlistModalTrack;
            if (selectedVal === "__create_new__") {
                closePlaylistModal();
                openPlaylistModal("create", { track });
                return;
            }
            const playlist = state.playlists.find(item => item.id === selectedVal);
            if (!playlist || !track) return;
            if (playlist.tracks.some(item => idOf(item) === idOf(track))) {
                showToast("That song is already in " + playlist.name + ".");
            } else {
                playlist.tracks = uniqueTracks([...playlist.tracks, track]);
                save();
                renderLibrary();
                showToast("Agregada a " + playlist.name + ".");
            }
            closePlaylistModal();
            return;
        }
        const name = $("playlistNameInput").value.trim();
        if (!name) { $("playlistNameInput").focus(); return; }
        if (mode === "rename") {
            const playlist = state.playlists.find(item => item.id === $("playlistModal").dataset.playlistId);
            if (!playlist) { closePlaylistModal(); return; }
            playlist.name = name.slice(0, 48);
            save();
            renderLibrary();
            showToast("Playlist renamed.");
        } else {
            if (state.playlists.length >= 100) { showToast("You’ve reached the 100-playlist limit."); closePlaylistModal(); return; }
            const pendingTrack = state.playlistModalTrack;
            const pendingTracks = uniqueTracks(state.playlistModalTracks.length ? state.playlistModalTracks : (pendingTrack ? [pendingTrack] : []));
            const playlist = { id: newPlaylistId(), name: name.slice(0, 48), description: "", createdAt: Date.now(), tracks: pendingTracks.slice(0, 500) };
            state.playlists.unshift(playlist);
            save();
            renderLibrary();
            showToast(pendingTracks.length > 1
                ? "Playlist created with " + pendingTracks.length + " songs."
                : pendingTracks.length === 1 ? "Playlist created and song added." : "Playlist created.");
        }
        closePlaylistModal();
    });

    function promptUnhideTrack(track) {
        const trackId = String(idOf(track));
        document.getElementById("unhidePrompt")?.remove();
        const prompt = document.createElement("section");
        prompt.id = "unhidePrompt";
        prompt.className = "unhide-prompt-overlay";
        prompt.setAttribute("role", "dialog");
        prompt.setAttribute("aria-modal", "true");
        prompt.setAttribute("aria-labelledby", "unhidePromptTitle");
        prompt.innerHTML = '<button type="button" class="unhide-prompt-scrim" data-unhide-choice="keep" aria-label="Keep this track tuned out"></button>' +
            '<div class="unhide-prompt-card glass-panel"><div class="unhide-prompt-glow">♡</div><span class="unhide-prompt-kicker">A LITTLE MIX CHECK</span>' +
            '<h3 id="unhidePromptTitle">Looks like this one is a favourite 💚</h3>' +
            '<p>You liked <strong>' + esc(titleOf(track)) + '</strong>, but you’d tuned it out. Want it back in Home and your future suggestions? It will stay searchable and playable either way.</p>' +
            '<div class="unhide-prompt-actions"><button type="button" data-unhide-choice="keep">Keep it tuned out</button><button type="button" class="unhide-prompt-restore" data-unhide-choice="restore">Unhide & restore</button></div></div>';
        document.body.appendChild(prompt);
        document.body.classList.add("item-actions-open");
        const finish = () => {
            prompt.remove();
            document.body.classList.remove("item-actions-open");
        };
        prompt.querySelectorAll("[data-unhide-choice]").forEach(button => button.addEventListener("click", () => {
            const choice = button.dataset.unhideChoice;
            finish();
            if (choice !== "restore") {
                showToast("Still tuned out — but saved in Liked Songs.");
                return;
            }
            state.hiddenTrackExpiry.delete(trackId);
            persistHiddenTrackPreferences();
            state.recommendations = state.recommendations.filter(item => !isHiddenTrack(item));
            state.releases = state.releases.filter(item => !isHiddenTrack(item));
            state.homePool = (state.homePool || []).filter(item => !isHiddenTrack(item));
            renderHomeSections();
            if (state.view === "searchView" && window.__lastSearchData) renderSearchResults(window.__lastSearchData);
            loadHome(true);
            showToast("Back in your mix. ✨");
        }));
        prompt.querySelector("[data-unhide-choice='keep']").focus();
    }

    function openItemActions(rawItem, type = "Song") {
        const item = normalizeTrack(rawItem);
        const trackId = idOf(item);
        if (!trackId) { showToast("This item has no available identifier."); return; }
        const isTrack = type === "Song";
        const liked = state.liked.has(trackId);
        const sheet = document.createElement("section");
        sheet.id = "itemActionsSheet";
        sheet.className = "item-actions-overlay";
        sheet.setAttribute("role", "dialog");
        sheet.setAttribute("aria-modal", "true");
        sheet.setAttribute("aria-label", "Actions for " + titleOf(item));
        const albumName = item.album_name || item.album?.name || "";
        const artistName = artistOf(item);
        const nowPlayingItem = state.current ? normalizeTrack(state.current) : null;
        const nowPlayingArtistName = nowPlayingItem ? artistOf(nowPlayingItem) : "";
        const nowPlayingDuration = currentAudioDuration();
        const nowPlayingCurrentTime = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
        const nowPlayingProgress = nowPlayingDuration ? Math.max(0, Math.min(100, nowPlayingCurrentTime / nowPlayingDuration * 100)) : 0;
        const activePlayerTab = document.querySelector(".player-tab.active")?.dataset.playerTab || "lyrics";
        const actions = [
            { id: "share", icon: "↗", title: "Share this pick", desc: "Send the song to someone" },
            ...(isTrack ? [{ id: "like", icon: liked ? "♥" : "♡", title: liked ? "Remove from Liked Songs" : "Keep in Liked Songs", desc: liked ? "Take it out of your collection" : "Save it for another day" }] : []),
            ...(isTrack ? [{ id: "playlist", icon: "▣", title: "File into a playlist", desc: "Add it to one of your collections" }] : []),
            ...(isTrack ? [{ id: "play-next", icon: "↗", title: "Play this after the current song", desc: "Move it to the front of Up next" }] : []),
            ...(isTrack ? [{ id: "queue-add", icon: "≋", title: "Add to Up next", desc: "Put it at the end of your queue" }] : []),
            ...(isTrack ? [{ id: isHiddenTrack(item) ? "unhide" : "hide", icon: isHiddenTrack(item) ? "↺" : "⊘", title: isHiddenTrack(item) ? "Liked it? Bring it back to your mix" : "Not interested", desc: isHiddenTrack(item) ? "Restore it to Home and future suggestions" : "Leave it out of your mix for up to 30 days; Search still works" }] : []),
            { id: "queue-open", icon: "☷", title: "Open Up next", desc: "Review and rearrange upcoming tracks" },
            ...(albumName ? [{ id: "album", icon: "◉", title: "Explore the album", desc: albumName }] : []),
            ...(artistName && artistName !== "Unknown artist" ? [{ id: "artist", icon: "♙", title: "Find more by this artist", desc: artistName }] : []),
            ...(isTrack ? [{ id: "lyrics", icon: "≡", title: "Open lyrics", desc: "Read along in the player" }] : [])
        ];
        sheet.innerHTML = '<button type="button" class="item-actions-scrim" data-item-action="close" aria-label="Close options"></button>' +
            '<div class="item-actions-panel glass-panel"><div class="item-actions-header"><button type="button" class="item-actions-handle" data-item-action="close" aria-label="Close options"></button>' +
            '<div class="item-actions-now">' + (isTrack ? '<button type="button" class="item-actions-play" data-item-action="play" aria-label="Play ' + esc(titleOf(item)) + '">▶</button>' : '<span class="item-actions-entity-mark" aria-hidden="true">◈</span>') +
            '<img src="' + esc(coverOf(item)) + '" alt="" loading="lazy"><div class="item-actions-track-copy"><span class="eyebrow">QUICK PICK</span><strong>' + esc(titleOf(item)) + '</strong><small>' + esc(isTrack ? artistName : type + (artistName !== "Unknown artist" ? " · " + artistName : "")) + '</small></div></div></div>' +
            '<div class="item-actions-list" role="group" aria-label="Song actions">' + actions.map(action => '<button type="button" class="item-action-row" data-item-action="' + action.id + '"><span class="item-action-icon">' + action.icon + '</span><span><strong>' + esc(action.title) + '</strong><small>' + esc(action.desc) + '</small></span><span class="item-action-arrow">›</span></button>').join("") + '</div></div>';
        const close = mountItemActionsSheet(sheet);
        sheet.querySelectorAll("[data-item-action]").forEach(button => button.addEventListener("click", async () => {
            const action = button.dataset.itemAction;
            if (action === "toggle-now-playing") {
                const collapsed = sheet.classList.toggle("item-actions-now-playing-collapsed");
                const toggle = sheet.querySelector(".item-actions-now-playing-collapse");
                toggle?.setAttribute("aria-expanded", String(!collapsed));
                toggle?.setAttribute("aria-label", collapsed ? "Expand now playing" : "Collapse now playing");
                if (toggle) toggle.textContent = collapsed ? "⌃" : "⌄";
                return;
            }
            if (action === "now-playing-toggle") {
                if (nowPlayingItem && state.current && String(idOf(state.current)) === String(idOf(nowPlayingItem))) togglePlay();
                else if (nowPlayingItem) playTrack(nowPlayingItem);
                return;
            }
            if (action === "close") { close({ restoreFocus: true }); return; }
            const motionOrigin = action === "play" || action === "lyrics" ||
                (action === "play-next" && !idOf(state.current))
                ? captureTrackMotionOrigin(sheet.querySelector(".item-actions-now"))
                : null;
            close();
            if (action === "play") { playTrack(item, { motionOrigin }); return; }
            if (action === "share") {
                const shareData = { title: titleOf(item), text: artistName + " — " + titleOf(item), url: location.href };
                try {
                    if (navigator.share) await navigator.share(shareData);
                    else if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(shareData.text + " · " + shareData.url); showToast("Song details copied to share."); }
                    else showToast(shareData.text);
                } catch (error) { if (error?.name !== "AbortError") showToast("Sharing isn't available here."); }
                return;
            }
            if (action === "like") {
                const removingLike = state.liked.has(trackId);
                if (removingLike) {
                    state.liked.delete(trackId);
                    state.likedTracks = state.likedTracks.filter(track => idOf(track) !== trackId);
                    showToast("Removed from Liked Songs.");
                } else {
                    state.liked.add(trackId);
                    state.likedTracks = uniqueTracks([item, ...state.likedTracks]);
                    showToast("Saved to Liked Songs.");
                }
                save(); renderLibrary(); renderFull();
                if (!removingLike && isHiddenTrack(item)) promptUnhideTrack(item);
                return;
            }
            if (action === "playlist") { addTrackToPlaylist(item); return; }
            if (action === "play-next" || action === "queue-add") {
                const currentId = idOf(state.current);
                if (currentId && String(currentId) === String(trackId)) { showToast("This track is already playing."); return; }
                if (action === "play-next" && !currentId) {
                    showToast("Starting this song now.");
                    playTrack(item, { motionOrigin });
                    return;
                }
                let queue = uniqueTracks(state.queue);
                if (currentId && !queue.some(track => idOf(track) === currentId)) queue.unshift(state.current);
                queue = queue.filter(track => idOf(track) !== trackId);
                if (action === "queue-add" && queue.length >= 50) {
                    showToast("Up next is full. Remove a track before adding another.");
                    return;
                }
                const currentIndex = queue.findIndex(track => idOf(track) === currentId);
                if (action === "play-next" && currentIndex >= 0) queue.splice(currentIndex + 1, 0, item);
                else queue.push(item);
                state.queue = uniqueTracks(queue).slice(0, 50);
                state.queueRefreshSeedId = "";
                save(); renderQueue();
                showToast(action === "play-next" ? "Moved to the front of Up next." : "Added to Up next.");
                return;
            }
            if (action === "hide" || action === "unhide") {
                const hidden = action === "hide";
                if (hidden) state.hiddenTrackExpiry.set(String(trackId), Date.now() + HIDDEN_TRACKS_TTL_MS);
                else state.hiddenTrackExpiry.delete(String(trackId));
                persistHiddenTrackPreferences();
                state.recommendations = state.recommendations.filter(track => !isHiddenTrack(track));
                state.releases = state.releases.filter(track => !isHiddenTrack(track));
                state.homePool = (state.homePool || []).filter(track => !isHiddenTrack(track));
                state.queue = state.queue.filter(track => idOf(track) === idOf(state.current) || !isHiddenTrack(track));
                if (hidden && String(idOf(state.current)) === String(trackId)) state.queueRefreshSeedId = String(trackId);
                save(); renderQueue(); renderLibrary(); renderHomeSections();
                if (state.view === "searchView" && window.__lastSearchData) renderSearchResults(window.__lastSearchData);
                loadHome(true);
                showToast(hidden ? "Tuned out of Search and local suggestions." : "Track restored to local suggestions.");
                return;
            }
            if (action === "queue-open") {
                openFullPlayer();
                document.querySelectorAll(".player-tab").forEach(tab => tab.classList.toggle("active", tab.dataset.playerTab === "queue"));
                ["lyricsPanel", "queuePanel", "relatedPanel"].forEach(id => $(id).classList.toggle("view-hidden", id !== "queuePanel"));
                return;
            }
            if (action === "album") {
                state.searchType = "all";
                document.querySelectorAll("[data-search-type]").forEach(tab => tab.classList.toggle("active", tab.dataset.searchType === "all"));
                setView("searchView"); $("searchInput").value = albumName; runSearch(albumName); return;
            }
            if (action === "artist") {
                state.searchType = "all";
                document.querySelectorAll("[data-search-type]").forEach(tab => tab.classList.toggle("active", tab.dataset.searchType === "all"));
                setView("searchView"); $("searchInput").value = artistName; runSearch(artistName); return;
            }
            if (action === "lyrics") {
                if (idOf(state.current) !== trackId) playTrack(item, { motionOrigin });
                openFullPlayer();
                document.querySelectorAll(".player-tab").forEach(tab => tab.classList.toggle("active", tab.dataset.playerTab === "lyrics"));
                ["lyricsPanel", "queuePanel", "relatedPanel"].forEach(id => $(id).classList.toggle("view-hidden", id !== "lyricsPanel"));
            }
        }));
        sheet.querySelectorAll("[data-item-player-tab]").forEach(button => button.addEventListener("click", () => {
            const tabName = button.dataset.itemPlayerTab;
            close();
            openFullPlayer();
            document.querySelectorAll(".player-tab").forEach(tab => tab.classList.toggle("active", tab.dataset.playerTab === tabName));
            ["lyricsPanel", "queuePanel", "relatedPanel"].forEach(id => $(id).classList.toggle("view-hidden", id !== tabName + "Panel"));
        }));
        (sheet.querySelector(".item-actions-play") || sheet.querySelector(".item-action-row"))?.focus();
    }

    function addTrackToPlaylist(track, preferredPlaylistId) {
        if (!track || !idOf(track)) return;
        if (!state.playlists.length) {
            openPlaylistModal("create", { track });
            $("playlistModalDescription").textContent = "Create your first playlist and this song will be added automatically.";
            return;
        }
        if (preferredPlaylistId) {
            const playlist = state.playlists.find(item => item.id === preferredPlaylistId);
            if (playlist) {
                if (playlist.tracks.some(item => idOf(item) === idOf(track))) { showToast("Already in " + playlist.name + "."); return; }
                playlist.tracks = uniqueTracks([...playlist.tracks, track]);
                save(); renderLibrary(); showToast("Added to " + playlist.name + "."); return;
            }
        }
        openPlaylistModal("add-track", { track });
    }

    function playPlaylist(playlist) {
        if (!playlist) return;
        if (!playlist.tracks.length) { showToast("Add a few songs to " + playlist.name + " first."); return; }
        playCollection(playlist.tracks, { sourceType: "playlist", sourceId: playlist.remoteId || playlist.id, sourceTitle: playlist.name });
    }

    function removePlaylistTrack(playlistId, trackId) {
        const playlist = state.playlists.find(item => item.id === playlistId);
        if (!playlist) return;
        playlist.tracks = playlist.tracks.filter(track => idOf(track) !== trackId);
        save(); renderLibrary(); showToast("Song removed from " + playlist.name + ".");
    }

    function deletePlaylist(playlistId) {
        const playlist = state.playlists.find(item => item.id === playlistId);
        if (!playlist || !confirm('Delete "' + playlist.name + '"? This only removes the playlist, not your liked songs.')) return;
        state.playlists = state.playlists.filter(item => item.id !== playlistId);
        if (state.activePlaylistId === playlistId) state.activePlaylistId = "";
        save(); renderLibrary(); showToast("Playlist deleted.");
    }

    function renderPlaylistDetail(playlist) {
        setCanonicalItemUrl("playlist", String(playlist.id || playlist.remoteId || ""));
        const tracks = uniqueTracks(playlist.tracks);
        const covers = tracks.slice(0, 4);
        const mosaic = '<div class="playlist-detail-art">' +
            (covers.length
                ? covers.map(track => '<img src="' + esc(coverOf(track)) + '" alt="" loading="lazy">').join("")
                : '<span>♫</span>') +
            '</div>';
        const description = playlist.description || "A collection made around your moments.";
        const remoteImported = playlist.sourceType === "remote" && Boolean(playlist.remoteId);
        const displayedTotal = remoteImported ? Math.max(tracks.length, Number(playlist.totalTracks) || tracks.length) : tracks.length;
        const trackRows = tracks.length
            ? tracks.map((track, index) => {
                const isCurrent = idOf(state.current) === idOf(track);
                return '<div class="playlist-detail-row' + (isCurrent ? ' is-current' : '') + '" data-playlist-detail-row="' + esc(idOf(track)) + '">' +
                    '<button type="button" class="playlist-detail-drag" data-playlist-detail-drag aria-label="Drag to reorder ' + esc(titleOf(track)) + '" title="Hold and drag to reorder">⠿</button>' +
                    '<span class="playlist-detail-index">' + (isCurrent && state.isPlaying ? '♫' : String(index + 1)) + '</span>' +
                    '<button type="button" class="playlist-detail-track" data-playlist-detail-track="' + esc(idOf(track)) + '">' +
                    '<img src="' + esc(coverOf(track)) + '" alt="" loading="lazy">' +
                    '<span class="playlist-detail-track-copy"><strong>' + esc(titleOf(track)) + '</strong><small>' + esc(artistOf(track)) + '</small></span><span class="playlist-detail-playmark" aria-hidden="true">▶</span>' +
                    '</button>' +
                    '<button type="button" class="track-context-menu playlist-detail-menu" data-track-context="' + esc(idOf(track)) + '" aria-label="Actions for ' + esc(titleOf(track)) + '" title="Track actions">•••</button>' +
                    '<button type="button" class="playlist-track-remove playlist-detail-remove" data-playlist-detail-remove="' + esc(playlist.id) + '" data-track-id="' + esc(idOf(track)) + '" aria-label="Remove ' + esc(titleOf(track)) + ' from playlist">×</button>' +
                    '</div>';
            }).join("")
            : '<div class="playlist-detail-empty"><span>♫</span><strong>This collection is still finding its sound.</strong><p>Add the current track or save songs from Search to get it started.</p><button type="button" data-playlist-detail-current>Add current song</button></div>';

        return '<section class="playlist-detail library-enter" aria-label="' + esc(playlist.name) + ' playlist">' +
            '<div class="playlist-detail-nav"><button type="button" class="playlist-detail-back" data-playlist-detail-back>‹ <span>Library</span></button><span class="eyebrow">YOUR COLLECTION</span><button type="button" class="playlist-detail-more" data-playlist-detail-rename aria-label="Rename playlist" title="Rename playlist">•••</button></div>' +
            '<div class="playlist-detail-hero">' + mosaic +
            '<div class="playlist-detail-copy"><span class="playlist-detail-kicker">SPOTIFLY COLLECTION</span><h2>' + esc(playlist.name) + '</h2><p>' + esc(description) + '</p>' +
            '<div class="playlist-detail-meta"><span>' + (remoteImported && tracks.length < displayedTotal ? tracks.length + ' of ' + displayedTotal + ' songs' : displayedTotal + (displayedTotal === 1 ? ' song' : ' songs')) + '</span><span class="playlist-detail-dot"></span><span>' + (remoteImported ? 'Saved from the catalog' : 'Saved on this device') + '</span></div>' +
            '</div>' +
            '</div>' +
            '<div class="playlist-detail-actions">' +
            '<button type="button" class="playlist-detail-play" data-playlist-detail-play ' + (tracks.length ? '' : 'disabled') + '>▶ <span>Play all</span></button>' +
            '<button type="button" class="playlist-detail-shuffle" data-playlist-detail-shuffle ' + (tracks.length ? '' : 'disabled') + '><svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M10.59 9.17L5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41l-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z"/></svg> <span>Shuffle</span></button>' +
            (state.current ? '<button type="button" class="playlist-detail-add" data-playlist-detail-current>＋ <span>Current song</span></button>' : '') +
            '<button type="button" class="playlist-detail-delete" data-playlist-detail-delete>Delete collection</button>' +
            '</div>' +
            '<div class="playlist-detail-list-heading"><div><span class="eyebrow">THE TRACKLIST</span><h3>Every song, in order</h3></div><span>' + tracks.length + '</span></div>' +
            '<div class="playlist-detail-reorder-hint">⠿ <span>Hold a handle and drag to rearrange your mix</span></div>' +
            '<div class="playlist-detail-tracklist">' + trackRows + '</div>' +
            (remoteImported && Number(playlist.remoteOffset) < displayedTotal ? '<div class="playlist-detail-page-sentinel" data-saved-remote-sentinel aria-live="polite">' + (playlist.remoteLoading ? '<span class="remote-page-spinner" aria-hidden="true"></span><span>Loading the next 50 songs…</span>' : playlist.remoteLoadError ? '<span class="remote-page-error">Couldn’t load more songs.</span><button type="button" data-saved-remote-retry>Retry</button>' : '<span class="remote-page-hint">Scroll for the next 50 songs</span>') + '</div>' : '') +
            '</section>';
    }

    function bindPlaylistDetailControls(playlist) {
        const root = $("libraryContent");
        root.querySelector("[data-playlist-detail-back]")?.addEventListener("click", () => {
            state.activePlaylistId = "";
            renderLibrary();
        });
        root.querySelector("[data-playlist-detail-play]")?.addEventListener("click", event => {
            if (playlist.sourceType === "remote") playSavedRemotePlaylist(playlist, false, event.currentTarget);
            else playPlaylist(playlist);
        });
        root.querySelector("[data-playlist-detail-shuffle]")?.addEventListener("click", event => {
            if (playlist.sourceType === "remote") {
                playSavedRemotePlaylist(playlist, true, event.currentTarget);
                return;
            }
            const tracks = uniqueTracks(playlist.tracks);
            if (tracks.length) playCollection(shuffleArray(tracks), { sourceType: "playlist", sourceId: playlist.remoteId || playlist.id, sourceTitle: playlist.name });
            else showToast("Add a few songs to this collection first.");
        });
        root.querySelector("[data-playlist-detail-current]")?.addEventListener("click", () => {
            if (state.current) addTrackToPlaylist(state.current, playlist.id);
            else showToast("Start a song first, then add it here.");
        });
        root.querySelector("[data-playlist-detail-rename]")?.addEventListener("click", () => openPlaylistModal("rename", { playlist }));
        root.querySelector("[data-playlist-detail-delete]")?.addEventListener("click", () => deletePlaylist(playlist.id));
        root.querySelector("[data-saved-remote-retry]")?.addEventListener("click", () => {
            playlist.remoteLoadError = "";
            loadMoreSavedRemotePlaylist(playlist);
        });
        if (playlist.sourceType === "remote" && playlist.remoteId) bindSavedRemotePlaylistInfiniteScroll(playlist);
        root.querySelectorAll("[data-playlist-detail-track]").forEach(button => button.addEventListener("click", async () => {
            const selected = tracksafeFind(playlist, button.dataset.playlistDetailTrack);
            if (!selected) return;
            state.queue = uniqueTracks(playlist.tracks);
            if (playlist.sourceType === "remote" && playlist.remoteId) {
                const item = { id: playlist.remoteId, uri: "spotify:playlist:" + playlist.remoteId, name: playlist.name, title: playlist.name, description: playlist.description, owner: { display_name: playlist.ownerName || "Community playlist" }, images: [{ url: playlist.cover }], tracks: { total: Number(playlist.totalTracks) || playlist.tracks.length } };
                activateRemoteQueueContext({ playlistId: playlist.remoteId, item, tracks: playlist.tracks, offset: Math.max(Number(playlist.remoteOffset) || 0, playlist.tracks.length), total: Number(playlist.totalTracks) || playlist.tracks.length, hasMore: Number(playlist.remoteOffset) < Number(playlist.totalTracks), savedPlaylistId: playlist.id });
            } else {
                remoteQueueContext = null;
            }
            beginPlaybackSession({ mode: "collection", sourceType: "playlist", sourceId: playlist.remoteId || playlist.id, sourceTitle: playlist.name, tracks: state.queue });
            state.queueRefreshSeedId = "";
            save();
            renderQueue();
            await playTrack(selected, { fromQueue: true, motionSource: button });
        }));
        root.querySelectorAll("[data-playlist-detail-remove]").forEach(button => button.addEventListener("click", () => {
            removePlaylistTrack(button.dataset.playlistDetailRemove, button.dataset.trackId);
        }));
        bindPlaylistDetailDrag(playlist);
    }

    let playlistPointerDrag = null;

    function finishPlaylistPointerDrag(event, cancelled = false) {
        if (!playlistPointerDrag) return;
        const drag = playlistPointerDrag;
        playlistPointerDrag = null;
        document.body.classList.remove("playlist-pointer-dragging");
        drag.row.classList.remove("is-dragging");
        drag.row.style.transform = "";
        const root = $("libraryContent");
        root.querySelectorAll(".playlist-detail-row").forEach(row => row.classList.remove("drop-before", "drop-after"));
        try {
            if (event?.pointerId != null && drag.handle.hasPointerCapture?.(event.pointerId)) drag.handle.releasePointerCapture(event.pointerId);
        } catch { }
        if (cancelled || !drag.moved || !drag.targetId || drag.targetId === drag.trackId) return;
        const tracks = uniqueTracks(playlist.tracks);
        const from = tracks.findIndex(track => String(idOf(track)) === String(drag.trackId));
        const to = tracks.findIndex(track => String(idOf(track)) === String(drag.targetId));
        if (from < 0 || to < 0 || from === to) return;
        const [moving] = tracks.splice(from, 1);
        let destination = tracks.findIndex(track => String(idOf(track)) === String(drag.targetId));
        if (destination < 0) return;
        if (drag.insertAfter) destination += 1;
        tracks.splice(destination, 0, moving);
        playlist.tracks = tracks;
        save();
        renderLibrary();
        try { navigator.vibrate?.(8); } catch { }
        showToast("Playlist order updated.");
    }

    function bindPlaylistDetailDrag(playlist) {
        const root = $("libraryContent");
        root.querySelectorAll("[data-playlist-detail-drag]").forEach(handle => {
            handle.addEventListener("pointerdown", event => {
                if (event.button != null && event.button !== 0) return;
                const row = handle.closest("[data-playlist-detail-row]");
                if (!row) return;
                playlistPointerDrag = { handle, row, trackId: row.dataset.playlistDetailRow, pointerId: event.pointerId, startY: event.clientY, moved: false, targetId: "", insertAfter: false };
                try { handle.setPointerCapture(event.pointerId); } catch { }
                event.preventDefault();
                row.classList.add("is-dragging");
                document.body.classList.add("playlist-pointer-dragging");
            });
            handle.addEventListener("pointermove", event => {
                const drag = playlistPointerDrag;
                if (!drag || drag.handle !== handle || drag.pointerId !== event.pointerId) return;
                const deltaY = event.clientY - drag.startY;
                if (Math.abs(deltaY) > 5) drag.moved = true;
                if (!drag.moved) return;
                drag.row.style.transform = "translateY(" + deltaY + "px) scale(1.015)";
                const target = document.elementFromPoint(event.clientX, event.clientY)?.closest?.("[data-playlist-detail-row]");
                root.querySelectorAll(".playlist-detail-row").forEach(row => row.classList.remove("drop-before", "drop-after"));
                if (!target || target === drag.row) { drag.targetId = ""; return; }
                drag.targetId = target.dataset.playlistDetailRow || "";
                const rect = target.getBoundingClientRect();
                drag.insertAfter = event.clientY > rect.top + rect.height / 2;
                target.classList.add(drag.insertAfter ? "drop-after" : "drop-before");
            });
            handle.addEventListener("pointerup", event => finishPlaylistPointerDrag(event));
            handle.addEventListener("pointercancel", event => finishPlaylistPointerDrag(event, true));
            handle.addEventListener("lostpointercapture", event => {
                if (playlistPointerDrag?.handle === handle) finishPlaylistPointerDrag(event, true);
            });
        });
    }

    function tracksafeFind(playlist, trackId) {
        return uniqueTracks(playlist?.tracks).find(track => String(idOf(track)) === String(trackId));
    }

    function renderPlaylists() {
        if (!state.playlists.length) {
            return '<div class="playlist-empty glass-panel"><span class="playlist-empty-icon">＋</span><strong>Your playlists, your rules.</strong><p>Make a collection for a mood, a trip, or a song you can’t stop replaying.</p><button type="button" data-playlist-create>Create your first playlist <span>↗</span></button></div>';
        }
        return '<div class="playlist-list">' + state.playlists.map(playlist => {
            const tracks = uniqueTracks(playlist.tracks);
            const count = playlist.sourceType === "remote" ? Math.max(tracks.length, Number(playlist.totalTracks) || tracks.length) : tracks.length;
            const countLabel = playlist.sourceType === "remote" && tracks.length < count ? tracks.length + " loaded · " + count + " songs" : count + (count === 1 ? " song" : " songs");
            const covers = tracks.slice(0, 4);
            const mosaic = '<div class="playlist-art">' + (covers.length ? covers.map(track => '<img src="' + esc(coverOf(track)) + '" alt="" loading="lazy">').join("") : '<span>♫</span>') + '</div>';
            return '<article class="playlist-card glass-panel"><button type="button" class="playlist-card-main" data-playlist-open="' + esc(playlist.id) + '">' + mosaic + '<span class="playlist-card-meta"><strong>' + esc(playlist.name) + '</strong><small>' + esc(countLabel) + '</small></span><span class="playlist-card-arrow">›</span></button><div class="playlist-card-actions">' +
                '<button type="button" data-playlist-play="' + esc(playlist.id) + '">▶ Play</button>' +
                (state.current ? '<button type="button" data-playlist-add-current="' + esc(playlist.id) + '">＋ Current song</button>' : '') +
                '<button type="button" data-playlist-rename="' + esc(playlist.id) + '">Rename</button><button type="button" data-playlist-delete="' + esc(playlist.id) + '">Delete</button></div>' +
                '<div class="playlist-track-list view-hidden" data-playlist-tracks="' + esc(playlist.id) + '">' +
                (tracks.length ? tracks.map(track => '<div class="playlist-track"><button type="button" class="playlist-track-main" data-playlist-track="' + esc(playlist.id) + '" data-track-id="' + esc(idOf(track)) + '"><img src="' + esc(coverOf(track)) + '" alt="" loading="lazy"><span><strong>' + esc(titleOf(track)) + '</strong><small>' + esc(artistOf(track)) + '</small></span></button><button type="button" class="track-context-menu playlist-track-menu" data-track-context="' + esc(idOf(track)) + '" aria-label="Actions for ' + esc(titleOf(track)) + '" title="Track actions">•••</button><button type="button" class="playlist-track-remove" data-playlist-remove="' + esc(playlist.id) + '" data-track-id="' + esc(idOf(track)) + '" aria-label="Remove ' + esc(titleOf(track)) + '">×</button></div>').join("") : '<p class="playlist-track-empty">No songs yet. Add the current song or save one from Search.</p>') +
                '</div></article>';
        }).join("") + '</div>';
    }

    function bindPlaylistControls() {
        $("libraryContent").querySelectorAll("[data-playlist-create]").forEach(btn => btn.addEventListener("click", () => openPlaylistModal("create")));
        $("libraryContent").querySelectorAll("[data-playlist-open]").forEach(btn => btn.addEventListener("click", () => {
            const playlist = state.playlists.find(item => item.id === btn.dataset.playlistOpen);
            if (!playlist) return;
            state.activePlaylistId = playlist.id;
            renderLibrary();
            $("libraryContent").querySelector("[data-playlist-detail-back]")?.focus();
        }));
        $("libraryContent").querySelectorAll("[data-playlist-play]").forEach(btn => btn.addEventListener("click", () => playPlaylist(state.playlists.find(p => p.id === btn.dataset.playlistPlay))));
        $("libraryContent").querySelectorAll("[data-playlist-add-current]").forEach(btn => btn.addEventListener("click", () => addTrackToPlaylist(state.current, btn.dataset.playlistAddCurrent)));
        $("libraryContent").querySelectorAll("[data-playlist-rename]").forEach(btn => btn.addEventListener("click", () => {
            const playlist = state.playlists.find(p => p.id === btn.dataset.playlistRename);
            if (playlist) openPlaylistModal("rename", { playlist });
        }));
        $("libraryContent").querySelectorAll("[data-playlist-delete]").forEach(btn => btn.addEventListener("click", () => deletePlaylist(btn.dataset.playlistDelete)));
        $("libraryContent").querySelectorAll("[data-playlist-remove]").forEach(btn => btn.addEventListener("click", () => removePlaylistTrack(btn.dataset.playlistRemove, btn.dataset.trackId)));
        $("libraryContent").querySelectorAll("[data-playlist-track]").forEach(btn => btn.addEventListener("click", () => {
            const playlist = state.playlists.find(p => p.id === btn.dataset.playlistTrack);
            const track = playlist?.tracks.find(t => idOf(t) === btn.dataset.trackId);
            if (!playlist || !track) return;
            state.queue = uniqueTracks(playlist.tracks);
            if (playlist.sourceType === "remote" && playlist.remoteId) {
                const item = {
                    id: playlist.remoteId, uri: "spotify:playlist:" + playlist.remoteId, name: playlist.name, title: playlist.name,
                    description: playlist.description, owner: { display_name: playlist.ownerName || "Community playlist" }, images: [{ url: playlist.cover }],
                    tracks: { total: Number(playlist.totalTracks) || state.queue.length }
                };
                activateRemoteQueueContext({
                    playlistId: playlist.remoteId, item, tracks: state.queue,
                    offset: Math.max(Number(playlist.remoteOffset) || 0, state.queue.length), total: Number(playlist.totalTracks) || state.queue.length,
                    hasMore: Number(playlist.remoteOffset) < Number(playlist.totalTracks), savedPlaylistId: playlist.id
                });
            } else remoteQueueContext = null;
            beginPlaybackSession({ mode: "collection", sourceType: "playlist", sourceId: playlist.remoteId || playlist.id, sourceTitle: playlist.name, tracks: state.queue });
            state.queueRefreshSeedId = "";
            save();
            renderQueue();
            playTrack(track, { fromQueue: true, motionSource: btn });
        }));
    }

    function toggleLikeCurrent() {
        if (!state.current) return;
        const track = normalizeTrack(state.current);
        const id = idOf(track);
        if (!id) return;
        const removingLike = state.liked.has(id);
        if (removingLike) {
            state.liked.delete(id);
            state.likedTracks = state.likedTracks.filter(item => idOf(item) !== id);
        } else {
            state.liked.add(id);
            state.likedTracks = uniqueTracks([track, ...state.likedTracks]);
        }
        save();
        updateLikeControls();
        renderLibrary();
        if (!removingLike && isHiddenTrack(track)) promptUnhideTrack(track);
    }

    async function playCollection(items, options = {}) {
        const tracks = uniqueTracks(items);
        remoteQueueContext = null;
        if (!tracks.length) { showToast("This collection is empty for now."); return; }
        state.queue = tracks;
        beginPlaybackSession({ mode: "collection", sourceType: options.sourceType || "collection", sourceId: options.sourceId || "", sourceTitle: options.sourceTitle || "", tracks });
        state.queueRefreshSeedId = "";
        save();
        renderQueue();
        await playTrack(tracks[options.startIndex || 0], { fromQueue: true });
    }

    function libraryMosaic(items, variant) {
        const tracks = uniqueTracks(items).slice(0, 4);
        return '<div class="library-mosaic ' + variant + '">' +
            (tracks.length
                ? tracks.map(track => '<img src="' + esc(coverOf(track)) + '" alt="" loading="lazy">').join("")
                : '<span class="library-mosaic-empty">♫</span>') +
            '</div>';
    }

    function renderLibrary() {
        // Library can be a large DOM tree. Don't build/rebuild it while another
        // bottom tab is visible; setView() renders the latest state on entry.
        const libraryView = $("libraryView");
        if (!libraryView || libraryView.classList.contains("view-hidden")) return;
        const activePlaylist = state.activePlaylistId ? state.playlists.find(item => item.id === state.activePlaylistId) : null;
        if (activePlaylist) {
            $("libraryView").classList.add("playlist-detail-active");
            $("libraryContent").innerHTML = renderPlaylistDetail(activePlaylist);
            bindPlaylistDetailControls(activePlaylist);
            return;
        }
        $("libraryView").classList.remove("playlist-detail-active");
        const recent = uniqueTracks(state.recent);
        const liked = uniqueTracks(state.likedTracks).filter(track => state.liked.has(idOf(track)));
        const total = new Set([...liked, ...recent].map(idOf)).size;
        const likedRows = liked.length
            ? liked.map(track => libraryRow(track, "liked")).join("")
            : '<div class="library-empty glass-panel"><span class="library-empty-icon">♡</span><strong>Your next favourite starts here.</strong><p>Like a song in the player and it will stay in this collection.</p><button type="button" data-library-search>Find music <span>↗</span></button></div>';
        const recentRows = recent.length
            ? recent.map(track => libraryRow(track, "recent")).join("")
            : '<div class="library-empty glass-panel"><span class="library-empty-icon">◷</span><strong>Your listening story starts here.</strong><p>Play a song and it will be waiting here next time.</p><button type="button" data-library-search>Discover music <span>↗</span></button></div>';

        $("libraryContent").innerHTML =
            '<div class="library-page library-enter">' +
            '<div class="library-intro">' +
            '<div class="eyebrow">YOUR COLLECTION</div>' +
            '<p>All the tracks you come back to, in one calm place.</p>' +
            '<div class="library-stats"><span><strong>' + liked.length + '</strong> liked</span><span><strong>' + recent.length + '</strong> recent plays</span><span><strong>' + total + '</strong> tracks in rotation</span></div>' +
            '</div>' +
            '<div class="library-collections">' +
            '<article class="library-collection liked-collection glass-panel">' +
            libraryMosaic(liked, "liked-mosaic") +
            '<div class="library-collection-copy"><span class="library-collection-kicker">YOUR MIX</span><h3>Liked Songs</h3><p>' + liked.length + (liked.length === 1 ? " song" : " songs") + '</p></div>' +
            (liked.length ? '<button type="button" class="library-collection-play" data-library-play="liked" aria-label="Play all liked songs">▶</button>' : '') +
            '</article>' +
            '<article class="library-collection recent-collection glass-panel">' +
            libraryMosaic(recent, "recent-mosaic") +
            '<div class="library-collection-copy"><span class="library-collection-kicker">PICK UP WHERE YOU LEFT OFF</span><h3>Recently Played</h3><p>' + recent.length + (recent.length === 1 ? " track" : " tracks") + '</p></div>' +
            (recent.length ? '<button type="button" class="library-collection-play" data-library-play="recent" aria-label="Play recent tracks">▶</button>' : '') +
            '</article>' +
            '</div>' +
            '<section class="library-section playlist-library-section">' +
            '<div class="library-section-heading"><div><h3>Your Playlists</h3><p>Collections made around your moments.</p></div><button type="button" data-playlist-create>＋ New playlist</button></div>' +
            renderPlaylists() +
            '</section>' +
            '<section class="library-section">' +
            '<div class="library-section-heading"><div><h3>Liked Songs</h3><p>Saved for the next time you need them.</p></div>' +
            (liked.length ? '<button type="button" data-library-play="liked">Play all <span>↗</span></button>' : '') +
            '</div>' +
            '<div class="library-grid">' + likedRows + '</div>' +
            '</section>' +
            '<section class="library-section">' +
            '<div class="library-section-heading"><div><h3>Recently Played</h3><p>Your latest listens, newest first.</p></div>' +
            (recent.length ? '<button type="button" data-library-play="recent">Play all <span>↗</span></button>' : '') +
            '</div>' +
            '<div class="library-grid">' + recentRows + '</div>' +
            '</section>' +
            '</div>';

        bindPlaylistControls();
        const available = uniqueTracks([...liked, ...recent, ...state.queue, ...(state.current ? [state.current] : [])]);
        $("libraryContent").querySelectorAll("[data-library-id]").forEach(btn => btn.addEventListener("click", () => {
            const track = available.find(item => idOf(item) === btn.dataset.libraryId);
            if (!track) return;
            playTrack(track, btn.dataset.librarySource === "recent"
                ? { sourceType: "recent", sourceTitle: "Recently Played", motionSource: btn }
                : { sourceType: "library", sourceTitle: "Liked Songs", motionSource: btn });
        }));
        $("libraryContent").querySelectorAll("[data-library-play]").forEach(btn => btn.addEventListener("click", () => {
            const collection = btn.dataset.libraryPlay === "liked" ? "liked" : "recent";
            const tracks = collection === "liked" ? liked : recent;
            playCollection(tracks, { sourceType: "library", sourceId: collection, sourceTitle: collection === "liked" ? "Liked Songs" : "Recently Played" });
        }));
        $("libraryContent").querySelectorAll("[data-library-search]").forEach(btn => btn.addEventListener("click", () => {
            setView("searchView");
            $("searchInput").focus();
        }));
    }

    function libraryRow(t, source = "recent") {
        return '<div class="library-row-wrap"><button class="library-row" data-library-id="' + esc(idOf(t)) + '" data-library-source="' + esc(source) + '"><img src="' + esc(coverOf(t)) + '" alt="" loading="lazy"><span class="meta"><span class="name">' + esc(titleOf(t)) + '</span><span class="desc">' + esc(artistOf(t)) + '</span></span><span class="library-row-play">▶</span></button><button type="button" class="track-context-menu library-context-menu" data-track-context="' + esc(idOf(t)) + '" aria-label="Actions for ' + esc(titleOf(t)) + '" title="Track actions">•••</button></div>';
    }

    function bindAudioElementEvents(target) {
        if (!target || boundAudioElements.has(target)) return;
        boundAudioElements.add(target);
        const isActiveElement = () => target === audio;

        target.addEventListener("play", () => {
            if (!isActiveElement()) return;
            const currentTrackId = String(idOf(state.current) || "");
            if (!currentTrackId || activeAudioSourceTrackId !== currentTrackId) return;
            state.isPlaying = true;
            state.playbackIntent = true;
            updatePlayButtons();
            syncSearchPlayingHighlight();
            updateMediaSession();
        });
        target.addEventListener("pause", () => {
            if (!isActiveElement() || seekReloadAudio === target || target.ended) return;
            const currentTrackId = String(idOf(state.current) || "");
            if (!currentTrackId || activeAudioSourceTrackId !== currentTrackId) return;
            state.isPlaying = false;
            state.playbackIntent = false;
            state.isBuffering = false;
            updatePlayButtons();
            syncSearchPlayingHighlight();
            updateMediaSession();
        });
        target.addEventListener("waiting", () => {
            if (!isActiveElement()) return;
            const currentTrackId = String(idOf(state.current) || "");
            if (!target.paused && !target.ended && currentTrackId && activeAudioSourceTrackId === currentTrackId) {
                state.isBuffering = true;
                updatePlayButtons();
            }
            recordPlaybackBufferingEvent();
            updateMediaSessionPositionState(true);
        });
        target.addEventListener("playing", () => {
            if (!isActiveElement()) return;
            const currentTrackId = String(idOf(state.current) || "");
            if (!currentTrackId || activeAudioSourceTrackId !== currentTrackId) return;
            state.isPlaying = true;
            state.playbackIntent = true;
            activePlaybackStarted = true;
            state.isBuffering = false;
            updatePlayButtons();
            syncSearchPlayingHighlight();
            if (!isLocalDownload(state.current)) refreshHomeAfterFirstPlaybackIfEmpty();
            updateMediaSession();
            maybePrepareNextTrack();
        });
        target.addEventListener("stalled", () => {
            if (isActiveElement()) recordPlaybackBufferingEvent();
        });
        target.addEventListener("timeupdate", () => {
            if (!isActiveElement()) return;
            if (!target.paused && Number(target.currentTime) > 0.25 && !activePlaybackStarted) {
                activePlaybackStarted = true;
                syncSearchPlayingHighlight();
            }
            updateProgress();
            updateMediaSessionPositionState();
            maybePrefetchRemoteQueuePage();
            maybeRefreshCollectionQueueAtTail();
            maybePrepareNextTrack();
            if (state.lyricsLines.some(line => line.time !== null)) renderLyrics();
        });
        target.addEventListener("seeked", () => {
            if (!isActiveElement()) return;
            updateProgress();
            updateMediaSessionPositionState();
        });
        target.addEventListener("ratechange", () => {
            if (!isActiveElement()) return;
            updateMediaSessionPositionState();
        });
        target.addEventListener("loadedmetadata", () => {
            if (isActiveElement()) {
                resolveRequestedSeek();
                updateProgress();
                updateMediaSessionPositionState();
            }
        });
        target.addEventListener("durationchange", () => {
            if (isActiveElement()) {
                updateProgress();
                updateMediaSessionPositionState();
            }
        });
        target.addEventListener("progress", () => {
            if (!isActiveElement()) return;
            if (!seekFetchController) resolveRequestedSeek();
            updateProgress();
        });
        target.addEventListener("ended", async () => {
            if (!isActiveElement()) return;
            syncSearchPlayingHighlight();
            // A manual selection outranks automatic queue continuation while it is
            // downloading/preparing. Do not let the old track's ended event supersede it.
            if (pendingPlaybackTrackId) {
                state.isPlaying = false;
                state.isBuffering = true;
                updatePlayButtons();
                return;
            }
            if (!state.playbackIntent) return;
            state.isPlaying = false;
            state.isBuffering = true;
            updatePlayButtons();
            updateMediaSession();
            try {
                await playNext({ ended: true });
            } catch (error) {
                console.error("Could not continue playback:", error);
            } finally {
                if (isActiveElement() && !actuallyPlayingTrackId()) {
                    state.isPlaying = false;
                    state.playbackIntent = false;
                    state.isBuffering = false;
                    updatePlayButtons();
                    updateMediaSession();
                }
            }
        });
        target.addEventListener("error", () => {
            if (!isActiveElement() || !state.current) return;
            const failedTrack = state.current;
            const failedTrackId = String(idOf(failedTrack) || "");
            if (!failedTrackId || activeAudioSourceTrackId !== failedTrackId) return;
            skipFailedTrack(failedTrack).catch(error => {
                console.error("Could not skip failed playback:", error);
            });
        });
    }

    bindAudioElementEvents(audio);

    let lastNativePlaybackAt = 0;
    let lastNativeMediaKey = "";

    function updateMediaSessionPositionState(force = false) {
        const trackId = String(idOf(state.current) || "");
        const duration = currentAudioDuration();
        const position = Math.max(0, Math.min(duration || Infinity, Number(audio?.currentTime) || 0));
        const playbackRate = Number(audio?.playbackRate) > 0 ? Number(audio.playbackRate) : 1;
        if (androidNative) {
            const now = performance.now();
            if (!force && now - lastNativePlaybackAt < 1000) return;
            lastNativePlaybackAt = now;
            const playing = Boolean(actuallyPlayingTrackId());
            void androidNative.setPlayback({
                trackId,
                durationMs: Math.round(duration * 1000),
                positionMs: Math.round(position * 1000),
                rate: playbackRate,
                playing,
                buffering: state.playbackIntent && state.isBuffering,
                seekable: canSeekCurrentAudio(duration)
            }).catch(error => console.debug("Android media state could not be updated", error));
            return;
        }
        try {
            const mediaSession = navigator.mediaSession;
            if (trackId && duration > 0) mediaSession?.setPositionState({ duration, playbackRate, position });
            else mediaSession?.setPositionState();
        } catch (error) {
            console.debug("Media Session position could not be updated", error);
        }
    }

    function updateMediaSession() {
        const track = state.current;
        const artworkUrl = track ? coverOf(track) : "";
        const metadata = track ? trackMetadataOf(track) : null;

        if (androidNative) {
            const trackId = String(idOf(track) || "");
            const artwork = /^https?:/i.test(artworkUrl) ? artworkUrl : "";
            const localId = isLocalDownload(track) ? trackId.replace(/^download:/, "") : "";
            const data = { trackId, ...metadata, artwork, localId };
            const key = JSON.stringify(data);
            if (lastNativeMediaKey !== key) {
                lastNativeMediaKey = key;
                void androidNative.setMetadata(data).catch(error => {
                    if (lastNativeMediaKey === key) lastNativeMediaKey = "";
                    console.debug("Android media metadata could not be updated", error);
                });
            }
        } else if (navigator.mediaSession) {
            try {
                const artworkDetails = artworkSourceDetails(artworkUrl);
                const artwork = artworkUrl && !artworkUrl.startsWith("data:image/svg")
                    ? [{ src: artworkUrl }] : [];
                if (artwork.length && artworkDetails?.width > 0 && artworkDetails?.height > 0) {
                    artwork[0].sizes = artworkDetails.width + "x" + artworkDetails.height;
                }
                navigator.mediaSession.metadata = metadata && typeof window.MediaMetadata === "function"
                    ? new window.MediaMetadata({ ...metadata, artwork }) : null;
                navigator.mediaSession.playbackState = !track ? "none" : actuallyPlayingTrackId() ? "playing" : "paused";
            } catch (error) {
                console.debug("Browser media metadata could not be updated", error);
            }
        }
        updateMediaSessionPositionState(true);
    }

    const mediaActions = {
        play: () => setPlaybackIntent(true),
        pause: () => setPlaybackIntent(false),
        nexttrack: () => playNext(),
        previoustrack: () => playPrevious(),
        seekto: details => requestPlaybackSeek(Number(details?.seekTime)),
        seekbackward: details => requestPlaybackSeek(audio.currentTime - (Number(details?.seekOffset) || 10)),
        seekforward: details => requestPlaybackSeek(audio.currentTime + (Number(details?.seekOffset) || 10))
    };
    if (androidNative) {
        androidNative.addListener("mediaAction", event => {
            if (Object.hasOwn(mediaActions, event.action)) mediaActions[event.action](event);
        });
    } else if (navigator.mediaSession) {
        Object.entries(mediaActions).forEach(([action, handler]) => {
            try { navigator.mediaSession.setActionHandler(action, handler); } catch {}
        });
    }

    // Native Spotify-like swipe down / drag down on phone to minimize player
    function initPlayerSwipeToMinimize() {
        const player = $("fullPlayer");
        if (!player) return;

        let startY = 0;
        let startX = 0;
        let currentY = 0;
        let isDragging = false;
        let hasMoved = false;

        function onTouchStart(e) {
            if (e.type === "pointerdown") {
                if (e.pointerType === "touch") return; // Touch is handled by touchstart
                if (e.button !== 0) return; // Only primary mouse button
            }
            if (player.classList.contains("view-hidden")) return;
            // Ignore interactive elements like slider thumbs or buttons
            if (e.target.closest("input, button, a, .control-btn, .seek-slider, .track-context-menu, .player-tab, [data-player-tab], [data-close-sheet]")) return;
            if (e.target.closest("#playerContent")?.scrollTop > 0) return;

            // If a sub-sheet is active, only permit swipe-down from top header, drag handle, or sub-header
            const isSubSheetOpen = !$("lyricsPanel").classList.contains("view-hidden") ||
                                   !$("queuePanel").classList.contains("view-hidden") ||
                                   !$("relatedPanel").classList.contains("view-hidden");
            if (isSubSheetOpen && !e.target.closest(".full-player-header, #playerDragHandle, .sheet-sub-header")) return;

            const touch = e.touches ? e.touches[0] : e;
            startY = touch.clientY;
            startX = touch.clientX;
            currentY = startY;
            isDragging = true;
            hasMoved = false;
        }

        function onTouchMove(e) {
            if (!isDragging) return;
            if (e.type === "pointermove" && e.pointerType === "touch") return;
            const touch = e.touches ? e.touches[0] : e;
            const deltaY = touch.clientY - startY;
            const deltaX = touch.clientX - startX;

            if (!hasMoved) {
                // If horizontal swipe dominates or user swipes up, abort gesture
                if (Math.abs(deltaX) > Math.abs(deltaY) && Math.abs(deltaX) > 10) {
                    isDragging = false;
                    return;
                }
                if (deltaY < -10) {
                    isDragging = false;
                    return;
                }
                if (deltaY > 6) {
                    hasMoved = true;
                }
            }

            if (hasMoved && deltaY > 0) {
                if (e.cancelable) e.preventDefault();
                currentY = touch.clientY;
                const scale = Math.max(0.88, 1 - deltaY / 1800);
                const radius = Math.min(32, 8 + deltaY / 10);
                player.style.transition = "none";
                player.style.transform = "translateY(" + deltaY + "px) scale(" + scale + ")";
                player.style.borderRadius = radius + "px";
            }
        }

        function onTouchEnd(e) {
            if (!isDragging) return;
            if (e && e.type === "pointerup" && e.pointerType === "touch") return;
            isDragging = false;
            if (!hasMoved) return;

            const deltaY = currentY - startY;
            if (deltaY > 80) {
                // Animate smoothly all the way down and minimize
                player.style.transition = "transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.2s ease";
                player.style.transform = "translateY(100%) scale(0.88)";
                player.style.opacity = "0.2";
                setTimeout(() => {
                    closeFullPlayer();
                    player.style.transform = "";
                    player.style.borderRadius = "";
                    player.style.opacity = "";
                    player.style.transition = "";
                }, 220);
            } else {
                // Snap back to top
                player.style.transition = "transform 0.18s cubic-bezier(0.2, 0.8, 0.2, 1), border-radius 0.18s ease";
                player.style.transform = "translateY(0) scale(1)";
                player.style.borderRadius = "";
                player.style.opacity = "";
                setTimeout(() => {
                    player.style.transition = "";
                }, 200);
            }
        }

        player.addEventListener("touchstart", onTouchStart, { passive: true });
        player.addEventListener("touchmove", onTouchMove, { passive: false });
        player.addEventListener("touchend", onTouchEnd, { passive: true });
        player.addEventListener("touchcancel", onTouchEnd, { passive: true });

        // Also permit pointer / mouse dragging on top handle and header
        const handle = $("playerDragHandle");
        const header = player.querySelector(".full-player-header");
        if (handle) handle.addEventListener("pointerdown", onTouchStart);
        if (header) header.addEventListener("pointerdown", onTouchStart);
        window.addEventListener("pointermove", onTouchMove);
        window.addEventListener("pointerup", onTouchEnd);
        window.addEventListener("pointercancel", onTouchEnd);
    }

    window.addEventListener("makplay:recommendation-play", event => {
        const track = event.detail?.track;
        if (track) playTrack(track, {
            sourceType: "recommendations",
            sourceTitle: String(event.detail?.sourceTitle || "For you")
        });
    });
    window.addEventListener("makplay:recommendation-play-collection", event => {
        const tracks = uniqueTracks(event.detail?.tracks || []);
        if (tracks.length) playCollection(tracks, {
            sourceType: "recommendations",
            sourceTitle: String(event.detail?.sourceTitle || "Made for you")
        });
    });
    window.addEventListener("makplay:recommendations-refresh", () => {
        void loadHome(true);
    });

    function initializeUpdateControls() {
        const updates = window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins.SpotiflyUpdates;
        if (!updates) return () => {};

        const settingsButton = $("settingsCheckUpdates");
        const modal = $("updateModal");
        const title = $("updateTitle");
        const status = $("updateStatus");
        const notes = $("updateNotes");
        const progress = $("updateProgress");
        const action = $("updateAction");
        const dismiss = $("closeUpdateModal");
        let release;
        let actionHandler;
        let opener;
        let checking = false;
        let manualCheck = false;
        let pendingNotice = false;
        let lastCheckAt = 0;
        let notifiedVersion;
        let verified = false;
        let phase = "idle";
        let progressListener;

        function render(message, label, handler, dismissLabel = "Close") {
            status.textContent = message;
            actionHandler = handler;
            action.textContent = label || "";
            action.hidden = !handler;
            dismiss.textContent = dismissLabel;
        }

        function show() {
            if (!modal.classList.contains("view-hidden")) return;
            modal.classList.remove("view-hidden");
            dismiss.focus();
        }

        function showAvailable() {
            notifiedVersion = release.version;
            title.textContent = "Spotifly v" + release.version;
            notes.textContent = release.notes || "";
            notes.hidden = !notes.textContent;
            render("An update is available.", "Download and install", download, "Not now");
        }

        function showPendingNotice() {
            if (!pendingNotice || $("privacyPolicy").open || ["startupVersionModal", "licenseActivationModal"].some(id =>
                !$(id).classList.contains("view-hidden"))) return;
            pendingNotice = false;
            showAvailable();
            show();
        }

        async function check(manual) {
            if (manual) {
                opener = settingsButton;
                pendingNotice = false;
                show();
                if (verified || phase !== "idle") return;
                manualCheck = true;
                title.textContent = "Updates";
                notes.hidden = true;
                render("Checking for updates…");
            }
            if (checking) return;
            checking = true;
            lastCheckAt = Date.now();
            try {
                const result = await updates.check();
                if (result.status === "available") {
                    release = result;
                    if (manualCheck) showAvailable();
                    else if (release.version !== notifiedVersion) {
                        pendingNotice = true;
                        showPendingNotice();
                    }
                } else if (manualCheck) {
                    const messages = {
                        "up-to-date": "You are on the latest version.",
                        "not-published": "There is no public release on GitHub yet.",
                        "no-apk": "The latest release does not have an APK yet.",
                        "ambiguous-apk": "The release contains multiple APKs and one could not be selected.",
                        "invalid-version": "Could not compare the release with the installed version.",
                        "unconfigured": "The update repository has not been configured."
                    };
                    render(messages[result.status] || "Could not check the latest release.", "Check again", () => check(true));
                }
            } catch (error) {
                if (manualCheck) render(error?.message || "Could not check for updates.", "Try again", () => check(true));
            } finally {
                checking = false;
                manualCheck = false;
            }
        }

        function updateProgress({ bytes, total, verifying }) {
            if (phase !== "downloading" || dismiss.disabled) return;
            if (verifying) {
                progress.removeAttribute("value");
                status.textContent = "Verifying the APK…";
            } else if (total > 0) {
                const percent = Math.min(100, Math.floor(bytes / total * 100));
                progress.value = percent;
            }
        }

        async function download() {
            phase = "downloading";
            progress.value = 0;
            progress.hidden = false;
            render("Downloading update…", "", null, "Cancel download");
            let result;
            try {
                progressListener ??= await updates.addListener("updateProgress", updateProgress);
                if (dismiss.disabled) {
                    showAvailable();
                    return;
                }
                result = await updates.download({ version: release.version });
            } catch (error) {
                render(error?.message || "Could not download the update.", "Try again", download);
                return;
            } finally {
                phase = "idle";
                dismiss.disabled = false;
                progress.hidden = true;
            }
            if (result.status === "cancelled") {
                showAvailable();
                return;
            }
            verified = true;
            await install();
        }

        async function install() {
            phase = "installing";
            dismiss.disabled = true;
            render("Opening the Android installer…");
            try {
                const result = await updates.install();
                if (result.status === "permission-required") {
                    render("Allow Spotifly to install apps to continue.", "Install", install);
                } else {
                    render("Confirm the update in the Android installer.", "Open installer", install);
                }
            } catch (error) {
                render(error?.message || "Could not open the Android installer.", "Try again", install);
            } finally {
                phase = "idle";
                dismiss.disabled = false;
                if (!action.hidden) action.focus();
            }
        }

        function close() {
            if (dismiss.disabled) return;
            if (phase === "downloading") {
                dismiss.disabled = true;
                status.textContent = "Cancelling download…";
                void updates.cancel().catch(error => {
                    if (phase !== "downloading") return;
                    dismiss.disabled = false;
                    status.textContent = error?.message || "Could not cancel the download.";
                });
                return;
            }
            modal.classList.add("view-hidden");
            opener?.focus();
            opener = null;
        }

        settingsButton.classList.remove("view-hidden");
        settingsButton.addEventListener("click", () => void check(true));
        action.addEventListener("click", () => actionHandler?.());
        dismiss.addEventListener("click", close);
        modal.addEventListener("keydown", event => {
            if (event.key === "Escape") close();
        });
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible" && Date.now() - lastCheckAt >= 60_000 &&
                !pendingNotice && !verified && modal.classList.contains("view-hidden")) {
                void check(false);
            }
        });
        void check(false);
        return showPendingNotice;
    }

    function initializeStartupModal(onClose) {
        const modal = $("startupVersionModal");
        if (!modal) return;

        const year = new Date().getFullYear();
        const startupYearEl = $("startupModalYear");
        if (startupYearEl) startupYearEl.textContent = year;
        const currentYearEl = $("currentYear");
        if (currentYearEl) currentYearEl.textContent = year;

        modal.classList.remove("view-hidden");
        $("closeStartupModal")?.focus();

        const closeModal = () => {
            modal.classList.add("view-hidden");
            onClose();
        };

        $("closeStartupModal")?.addEventListener("click", closeModal);
        $("startupTelegramLink")?.addEventListener("click", () => {
            setTimeout(closeModal, 600);
        });
        modal.addEventListener("click", e => {
            if (e.target === modal) closeModal();
        });
    }

    const LICENSE_SALT = window.SpotiflyLicenseSalt || "";

    function computeDeviceSignature(payload, salt) {
        let h1 = 0x811c9dc5, h2 = 0x9e3779b9, h3 = 0x6a09e667, h4 = 0xbb67ae85;
        const combined = String(payload) + ":" + String(salt);
        for (let i = 0; i < combined.length; i++) {
            const c = combined.charCodeAt(i);
            h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
            h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
            h3 = (h3 ^ Math.imul(c, 0xc2b2ae35)) >>> 0;
            h4 = Math.imul(h4 + c, 0x27d4eb2f) >>> 0;
        }
        const toHex = (n) => (n >>> 0).toString(16).padStart(8, '0').toUpperCase();
        return toHex(h1 ^ h3) + toHex(h2 ^ h4);
    }

    const DOWNLOAD_LICENSE_STORAGE_KEY = "spotifly_freeware_download_license";
    let deviceUUID = "";

    function getBrowserDeviceUUID() {
        const storageKey = "spotifly_device_uuid";
        const stored = localStorage.getItem(storageKey);
        if (stored) return stored.trim().toUpperCase();
        const bytes = crypto.getRandomValues(new Uint8Array(8));
        const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
        const uuid = "SPF-" + hex.match(/.{4}/g).join("-");
        localStorage.setItem(storageKey, uuid);
        return uuid;
    }

    function verifyLicenseKey(value, expectedUUID) {
        const key = String(value || "").trim();
        const fields = /^SPF1-([A-Za-z0-9+/]+={0,2})-([A-Fa-f0-9]{16})$/.exec(key);
        if (!fields) return { error: "Enter a valid license key that starts with SPF1-." };

        const [, payload, signature] = fields;
        if (!LICENSE_SALT || computeDeviceSignature(payload, LICENSE_SALT) !== signature.toUpperCase()) {
            return { error: "This license key has an invalid signature." };
        }

        let segments;
        try {
            segments = atob(payload).split("|");
        } catch {
            return { error: "Could not read the activation key." };
        }
        const [uuid, plan, expiresAt] = segments;
        const expMs = Number(expiresAt);
        if (segments.length !== 3 || !/^\d+$/.test(expiresAt || "") || !Number.isSafeInteger(expMs)) {
            return { error: "The activation key is invalid." };
        }
        if (!expectedUUID || uuid.toUpperCase() !== expectedUUID) {
            return { error: "This license belongs to a different device." };
        }
        if (plan !== "1Y") return { error: "This edition requires an annual license." };
        if (expMs <= Date.now()) {
            return { expMs, error: "Your license has expired. Contact the developer to renew it." };
        }
        return { key, expMs };
    }

    function hasDownloadLicense() {
        return Boolean(state.license && state.license.expMs > Date.now());
    }

    function updateLicenseDisplay() {
        const valid = hasDownloadLicense();
        $("settingsLicenseUUID").textContent = deviceUUID || "Loading…";
        $("deviceUuidDisplay").textContent = deviceUUID || "Loading…";
        $("settingsLicenseStatus").textContent = valid ? "Annual license active" : state.license ? "Expired" : "Inactive";
        const date = state.license ? new Date(state.license.expMs).toLocaleDateString("en-US") : "";
        $("settingsLicenseExp").textContent = date || "—";
        $("licenseModalStatus").textContent = valid
            ? "Your annual license is active until " + date + "."
            : state.license ? "Your license has expired. Renew it to keep downloading."
                : "Activate your annual license to download songs and queues.";
        const telegram = $("licenseTelegramLink");
        const message = "I would like to activate my license.\nUUID: " + deviceUUID;
        telegram.href = "https://t.me/lt64x" + (deviceUUID ? "?text=" + encodeURIComponent(message) : "");
        $("copyUuidBtn").disabled = !deviceUUID;
        $("submitLicenseBtn").disabled = !deviceUUID;
    }

    let licenseModalOpener;
    function openLicenseModal() {
        const modal = $("licenseActivationModal");
        if (!modal.classList.contains("view-hidden")) return;
        licenseModalOpener = document.activeElement;
        $("licenseFeedbackMessage").classList.add("view-hidden");
        updateLicenseDisplay();
        modal.classList.remove("view-hidden");
        $("closeLicenseModal").focus();
    }

    function requireDownloadLicense() {
        if (hasDownloadLicense()) return true;
        openLicenseModal();
        return false;
    }

    async function initializeLicenseSystem(onClose) {
        const modal = $("licenseActivationModal");
        const input = $("licenseKeyInput");
        const feedback = $("licenseFeedbackMessage");
        const close = () => {
            modal.classList.add("view-hidden");
            input.value = "";
            licenseModalOpener?.focus();
            onClose();
        };
        $("settingsManageLicense").addEventListener("click", openLicenseModal);
        $("closeLicenseModal").addEventListener("click", close);
        modal.addEventListener("click", event => { if (event.target === modal) close(); });
        modal.addEventListener("keydown", event => {
            if (event.key === "Escape") close();
        });
        $("copyUuidBtn").addEventListener("click", async () => {
            if (!deviceUUID) return;
            try {
                await navigator.clipboard.writeText(deviceUUID);
                showToast("UUID copied.");
            } catch {
                const selection = window.getSelection();
                const range = document.createRange();
                range.selectNodeContents($("deviceUuidDisplay"));
                selection.removeAllRanges();
                selection.addRange(range);
            }
        });
        const activate = () => {
            if (!deviceUUID) return;
            const result = verifyLicenseKey(input.value, deviceUUID);
            feedback.className = "license-feedback " + (result.key ? "success" : "error");
            feedback.textContent = result.error || "Annual license activated. You can now download music.";
            if (!result.key) return;

            localStorage.setItem(DOWNLOAD_LICENSE_STORAGE_KEY, result.key);
            state.license = result;
            input.value = "";
            updateLicenseDisplay();
        };
        $("submitLicenseBtn").addEventListener("click", activate);
        input.addEventListener("keydown", event => { if (event.key === "Enter") activate(); });

        if (androidNative) {
            document.querySelectorAll('a[href="https://t.me/lt64x"]').forEach(link => {
                link.addEventListener("click", event => {
                    event.preventDefault();
                    void androidNative.openTelegram({ url: link.href }).catch(() => showToast("Could not open Telegram."));
                });
            });
        }

        updateLicenseDisplay();
        if (androidNative) {
            try {
                deviceUUID = (await androidNative.getDevice()).uuid;
            } catch (error) {
                console.error("Could not get the Android device ID:", error);
                $("deviceUuidDisplay").textContent = "Unavailable";
                $("settingsLicenseUUID").textContent = "Unavailable";
                return;
            }
        } else {
            deviceUUID = getBrowserDeviceUUID();
        }
        const result = verifyLicenseKey(localStorage.getItem(DOWNLOAD_LICENSE_STORAGE_KEY), deviceUUID);
        if (result.expMs) state.license = result;
        updateLicenseDisplay();
    }

    window.spotiflyDismissDialog = () => {
        for (const id of ["privacyPolicy", "songCredits"]) {
            const dialog = $(id);
            if (dialog.open) {
                dialog.close();
                return true;
            }
        }
        for (const [dialogId, closeId] of [
            ["updateModal", "closeUpdateModal"],
            ["licenseActivationModal", "closeLicenseModal"],
            ["startupVersionModal", "closeStartupModal"]
        ]) {
            if ($(dialogId).classList.contains("view-hidden")) continue;
            $(closeId).click();
            return true;
        }
        return false;
    };

    initPlayerSwipeToMinimize();
    window.SpotiflyDownloads?.init({
        open: openDownloads,
        back: closeDownloads,
        current: () => ({ id: idOf(state.current), playing: state.isPlaying && state.playbackIntent }),
        play: (tracks, { index, shuffle, title }) => playCollection(shuffle ? shuffleArray(tracks) : tracks, {
            startIndex: shuffle ? 0 : index,
            sourceType: "downloads",
            sourceTitle: title || "Offline songs"
        })
    });
    initializeSettingsControls();
    const showPendingUpdate = initializeUpdateControls();
    const privacyPolicy = $("privacyPolicy");
    $("settingsPrivacyPolicy").addEventListener("click", () => privacyPolicy.showModal());
    privacyPolicy.addEventListener("close", showPendingUpdate);
    void initializeLicenseSystem(showPendingUpdate);
    initializeStartupModal(showPendingUpdate);
    updateAmbient(state.current || null);
    renderMini();
    renderLibrary();
    bindHomeProfileUpdates();
    loadHome(false); // Initial hydration only; later Home visits reuse section data.
    const initialItemRoute = parseItemRoute();
    if (initialItemRoute) loadItemFromRoute(initialItemRoute, { fromAddressBar: true }); // Read direct shared URLs without rewriting them
    else if (state.current) restoreCurrentPlaybackSource(); // Re-resolve temporary stream URLs after a refresh
})();
