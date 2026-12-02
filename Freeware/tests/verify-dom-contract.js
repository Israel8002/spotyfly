const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');

const indexPath = path.join(__dirname, '..', 'index.html');
if (!fs.existsSync(indexPath)) {
    console.error('FAIL: index.html does not exist.');
    process.exit(1);
}

const html = fs.readFileSync(indexPath, 'utf8');

const requiredIds = [
    'appearanceOptions', 'audio', 'brandButton', 'clearLibrary', 'clearSearch', 'closeSearch',
    'createLibraryPlaylist', 'currentTime', 'fullArtist', 'fullCover', 'fullPlay',
    'fullPlayer', 'fullSource', 'fullTitle', 'homeFeatured', 'homeGreeting',
    'homeDownloadsEntry', 'homeOfflineOpen', 'homeOfflineSongs', 'homeQuickAccess', 'homeSections', 'homeView',
    'fullTransportAction', 'fullTransportState', 'fullTransportStatus', 'itemActionsPlayerProgressFill',
    'libraryContent', 'libraryView', 'likeCurrent', 'lyricsPanel',
    'miniArtist', 'miniCover', 'miniLike', 'miniOpen', 'miniPlay', 'miniPlayer',
    'miniProgress', 'miniSource', 'miniTitle', 'minimizePlayer', 'nextButton',
    'openSearchTop', 'playerContent', 'playerMore', 'playlistForm', 'playlistModal',
    'playlistModalDescription', 'playlistModalTitle', 'playlistNameInput',
    'playlistPicker', 'playlistPickerField', 'playlistSave', 'prevButton',
    'queuePanel', 'recommendationsView', 'refreshHome', 'relatedPanel', 'repeatButton',
    'searchInput', 'searchResults', 'searchView', 'seekSlider', 'settingsAudioCacheStatus',
    'settingsClearAudioCache', 'settingsCopyNetworkDiagnostics', 'settingsMotionStatus',
    'settingsMotionToggle', 'settingsNetworkDiagnosticsNote', 'settingsQualityNote',
    'settingsQualitySummary', 'settingsRefreshNetworkDiagnostics', 'settingsStorageBar',
    'settingsStorageNote', 'settingsStorageQuota', 'settingsStorageUsed', 'settingsView',
    'shuffleButton', 'toast', 'totalTime'
];

const missingIds = [];
for (const id of requiredIds) {
    const idPattern = new RegExp(`id=["']${id}["']`);
    if (!idPattern.test(html)) {
        missingIds.push(id);
    }
}

const requiredAttributes = [
    'data-view="homeView"',
    'data-view="recommendationsView"',
    'data-view="searchView"',
    'data-view="libraryView"',
    'data-view="settingsView"',
    'data-search-type="all"',
    'data-audio-quality',
    'data-appearance'
];

const missingAttrs = [];
for (const attr of requiredAttributes) {
    if (!html.includes(attr)) {
        missingAttrs.push(attr);
    }
}

const requiredClasses = [
    'view-hidden',
    'nav-item'
];

const missingClasses = [];
for (const cls of requiredClasses) {
    const classPattern = new RegExp(`class=["'][^"']*\\b${cls}\\b[^"']*["']`);
    if (!classPattern.test(html)) {
        missingClasses.push(cls);
    }
}

console.log(`Checking DOM Contract: ${requiredIds.length} IDs, ${requiredAttributes.length} critical attributes, ${requiredClasses.length} essential classes...`);

if (missingIds.length > 0 || missingAttrs.length > 0 || missingClasses.length > 0) {
    if (missingIds.length > 0) console.error('MISSING IDs (' + missingIds.length + '):', missingIds.join(', '));
    if (missingAttrs.length > 0) console.error('MISSING Attrs (' + missingAttrs.length + '):', missingAttrs.join(', '));
    if (missingClasses.length > 0) console.error('MISSING Classes (' + missingClasses.length + '):', missingClasses.join(', '));
    process.exit(1);
}

assert.ok(!html.includes('data-home-filter='), 'Obsolete Home categories are absent.');
assert.ok(html.indexOf('id="homeQuickAccess"') < html.indexOf('id="homeDownloadsEntry"') &&
    html.indexOf('id="homeDownloadsEntry"') < html.indexOf('id="homeFeatured"'), 'Offline songs follow Jump back in.');
assert.match(html, /class="full-transport-play"/);
assert.match(html, /class="full-transport-pause"/);
console.log('SUCCESS: DOM Contract verification passed!');
process.exit(0);
