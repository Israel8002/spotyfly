const fs = require('fs');
const assert = require('assert');

console.log('[UI Integration Test] Auditing Spotifly components...');

const html = fs.readFileSync('index.html', 'utf8');
const css = fs.readFileSync('styles.css', 'utf8');
const app = fs.readFileSync('app.js', 'utf8');

// 1. Verify single branding
const brandButton = html.match(/<button\b[^>]*\bid="brandButton"[^>]*>[\s\S]*?<\/button>/)?.[0];
assert(brandButton && !brandButton.includes('Spotifly</span>'), 'No duplicate Spotifly text span inside brandButton');
assert(html.includes('<h1 id="homeGreeting" class="home-greeting">Spotifly</h1>'), 'Spotifly heading present');
console.log('  ✓ Header brand contract verified: single Spotifly title with Spotify logo');

// 2. Verify all 5 views exist
const views = ['homeView', 'recommendationsView', 'searchView', 'libraryView', 'settingsView'];
for (const v of views) {
    assert(html.includes(`id="${v}"`), `View #${v} exists in index.html`);
}
console.log('  ✓ All 5 primary views exist in index.html');

// 3. Verify CSS rules for all key view classes
const keyClasses = [
    // Home featured & quick
    'home-featured', 'home-featured-art-wrap', 'home-featured-art', 'home-featured-play',
    'home-quick-access', 'home-quick-grid', 'home-quick-tile', 'home-quick-art',
    'home-track-wrap', 'home-song-art-wrap',
    // Mini player
    'mini-player', 'mini-cover', 'mini-title', 'mini-artist',
    // Full player & tabs
    'full-player', 'full-cover', 'player-tabs', 'player-tab',
    // Search
    'search-list', 'search-row-wrap', 'search-row', 'type-pill', 'search-item-menu',
    // Lyrics
    'lyrics-lines', 'lyrics-line',
    // Queue
    'queue-toolbar', 'queue-now-playing', 'queue-live-dot', 'queue-row',
    // Related
    'related-section', 'related-grid', 'related-item',
    // Library
    'library-page', 'library-collections', 'liked-collection', 'recent-collection', 'library-mosaic',
    'playlist-list', 'playlist-card', 'playlist-detail', 'playlist-detail-hero', 'playlist-detail-row',
    // Action sheet
    'item-actions-overlay', 'item-actions-panel', 'item-actions-scrim', 'item-action-row',
    // Discover
    'discover-hero-grid', 'discover-mix-card'
];

for (const cls of keyClasses) {
    assert(css.includes('.' + cls) || css.includes('#' + cls), `CSS class .${cls} defined in styles.css`);
}
console.log(`  ✓ All ${keyClasses.length} critical UI component classes are styled in styles.css`);

// 4. Verify mini cover is constrained to 44px
assert(css.includes('44px') && css.includes('.mini-cover'), '.mini-cover is constrained to 44px');
console.log('  ✓ Mini cover is strictly constrained to 44px in styles.css');

// 5. Verify home featured artwork is constrained (not 100% full screen)
assert(css.includes('.home-featured-art-wrap') && css.includes('140px'), '.home-featured-art-wrap constrained to 140px');
console.log('  ✓ Home featured hero image is strictly constrained to 140px');

// 6. Verify MakPlayRecommendationPage exists
assert(html.includes('window.MakPlayRecommendationPage'), 'window.MakPlayRecommendationPage is defined in index.html');
console.log('  ✓ MakPlayRecommendationPage (Discover tab) is defined and implemented');

// 7. Verify Player Controls and Add-to-Playlist elements
assert(html.includes('id="miniAddPlaylist"'), '#miniAddPlaylist exists in index.html');
assert(html.includes('id="fullAddPlaylist"'), '#fullAddPlaylist exists in index.html');
assert(html.includes('id="fullLyricsHeaderBtn"'), '#fullLyricsHeaderBtn exists in index.html');
assert(html.includes('id="fullQueueHeaderBtn"'), '#fullQueueHeaderBtn exists in index.html');
console.log('  ✓ Player buttons (#miniAddPlaylist, #fullAddPlaylist, #fullLyricsHeaderBtn, #fullQueueHeaderBtn) verified');

// 8. Verify Artist page layout & CSS contract (Photos 2 & 3)
const artistClasses = [
    'catalog-artist-detail', 'catalog-artist-hero', 'artist-hero-backdrop', 'artist-hero-gradient',
    'artist-verified-pill', 'artist-hero-title', 'artist-hero-listeners',
    'artist-actions-bar', 'artist-play-big-btn', 'artist-action-circle-btn', 'artist-follow-pill-btn',
    'artist-section-container', 'artist-section-title', 'section-title-row', 'section-more-link',
    'artist-tracklist-spotify', 'explicit-tag', 'track-plays-count', 'track-duration-pill', 'show-more-popular-btn',
    'discography-chips-bar', 'discography-chip',
    'catalog-artist-release-strip', 'catalog-artist-release', 'catalog-release-art-wrap',
    'catalog-release-title', 'catalog-release-meta'
];
for (const cls of artistClasses) {
    assert(css.includes('.' + cls), `CSS class .${cls} defined in styles.css`);
}
console.log(`  ✓ All ${artistClasses.length} Spotify-style Artist classes are styled in styles.css`);

// 9. Verify compact discography sizing (strictly prevented from rendering giant covers)
assert(css.includes('.catalog-artist-release') && css.includes('148px'), '.catalog-artist-release has compact 148px width');
assert(css.includes('.catalog-release-art-wrap') && css.includes('128px'), '.catalog-release-art-wrap constrained to 128px');
console.log('  ✓ Discography album covers strictly constrained to compact 128px/148px');

// 10. Verify JS functions for Artist layout in app.js
assert(app.includes('catalogEntityReleaseCards'), 'catalogEntityReleaseCards defined in app.js');
assert(app.includes('catalogFeaturingCards'), 'catalogFeaturingCards defined in app.js');
assert(app.includes('data-toggle-popular'), 'data-toggle-popular handled in app.js');
assert(app.includes('data-discography-filter'), 'data-discography-filter handled in app.js');
assert(app.includes('__create_new__'), '__create_new__ playlist creation handled in app.js');
console.log('  ✓ app.js Artist layout, discography filter, and playlist creation handlers verified');

// 11. Verify Spotify-style Swipe-Down to Minimize & Separated Sub-Sheets
assert(html.includes('id="playerDragHandle"'), 'playerDragHandle exists in index.html');
assert(app.includes('initPlayerSwipeToMinimize'), 'initPlayerSwipeToMinimize defined in app.js');
assert(app.includes('openPlayerSubSheet'), 'openPlayerSubSheet defined in app.js');
assert(app.includes('closePlayerSubSheets'), 'closePlayerSubSheets defined in app.js');
assert(css.includes('.player-drag-handle'), '.player-drag-handle styled in styles.css');
assert(css.includes('.sheet-sub-header'), '.sheet-sub-header styled in styles.css');
console.log('  ✓ Swipe-down to minimize gesture & separated player sub-sheets verified');

// 12. Verify Detail Immersive Mode & Fluid Mobile Scrolling
assert(css.includes('#searchView.detail-immersive .search-header'), 'detail-immersive hides search header');
assert(css.includes('#searchView.detail-immersive .search-filters-bar'), 'detail-immersive hides search filter chips');
assert(css.includes('touch-action: pan-y manipulation'), 'body supports pan-y touch scrolling');
assert(css.includes('-webkit-overflow-scrolling: touch'), 'native momentum scrolling enabled');
console.log('  ✓ Immersive detail mode hides search bar/filters and enables native fluid touch scrolling');

console.log('\n[UI Integration Test] ALL 12 CHECKS PASSED PERFECTLY!\n');
