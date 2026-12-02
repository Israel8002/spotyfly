const fs = require('fs');
const assert = require('assert');

const appContent = fs.readFileSync('app.js', 'utf8');

const lyricTimeMatch = appContent.match(/function lyricTime\([\s\S]*?^    \}/m);
const parseLyricsMatch = appContent.match(/function parseLyrics\([\s\S]*?^    \}/m);

assert(lyricTimeMatch, "lyricTime function found in app.js");
assert(parseLyricsMatch, "parseLyrics function found in app.js");

const testContext = new Function(`
    ${lyricTimeMatch[0]}
    ${parseLyricsMatch[0]}
    return { lyricTime, parseLyrics };
`)();

const { lyricTime, parseLyrics } = testContext;

// Test 1: lyricTime with mm:ss, mm:ss.xx, and seconds
console.log('Testing lyricTime...');
assert.strictEqual(lyricTime(2.5), 2.5);
assert.strictEqual(lyricTime("01:23.45"), 83.45);
assert.strictEqual(lyricTime("0:18.87"), 18.87);
assert.strictEqual(lyricTime("18.87"), 18.87);
console.log('  ✓ lyricTime parses mm:ss and seconds accurately');

// Test 2: parseLyrics with MakPlay API response payload (startTimeMs)
console.log('Testing parseLyrics with MakPlay startTimeMs objects...');
const makplayPayload = [
    { startTimeMs: "170", words: "Intro beat" },
    { startTimeMs: "18870", words: "We're no strangers to love" },
    { startTimeMs: "22850", words: "You know the rules and so do I" },
    { startTimeMs: "27060", words: "A full commitment's what I'm thinking of" }
];
const parsedMakplay = parseLyrics(makplayPayload);
assert.strictEqual(parsedMakplay.length, 4);
assert.strictEqual(parsedMakplay[0].time, 0.17);
assert.strictEqual(parsedMakplay[0].text, "Intro beat");
assert.strictEqual(parsedMakplay[1].time, 18.87);
assert.strictEqual(parsedMakplay[1].text, "We're no strangers to love");
assert.strictEqual(parsedMakplay[2].time, 22.85);
console.log('  ✓ MakPlay synced lyrics parsed correctly with exact millisecond timestamps!');

// Test 3: parseLyrics with LRC formatted string (as returned by LRCLIB)
console.log('Testing parseLyrics with LRC string from LRCLIB...');
const lrcString = "[00:18.87] We're no strangers to love\n[00:22.85] You know the rules and so do I\n";
const parsedLrc = parseLyrics(lrcString);
assert.strictEqual(parsedLrc.length, 2);
assert.strictEqual(parsedLrc[0].time, 18.87);
assert.strictEqual(parsedLrc[0].text, "We're no strangers to love");
console.log('  ✓ LRCLIB LRC synced lyrics parsed correctly!');

// Test 4: parseLyrics with plain unsynced text
console.log('Testing parseLyrics with plain unsynced text...');
const plainString = "Line 1\nLine 2\nLine 3";
const parsedPlain = parseLyrics(plainString);
assert.strictEqual(parsedPlain.length, 3);
assert.strictEqual(parsedPlain[0].time, null);
assert.strictEqual(parsedPlain[0].text, "Line 1");
console.log('  ✓ Plain text lyrics preserved without being dropped!');

console.log('\nALL LYRICS PARSING TESTS PASSED SUCCESSFULLY!');
