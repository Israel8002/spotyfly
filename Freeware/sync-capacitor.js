const fs = require("node:fs");
const path = require("node:path");

const encoder = path.join(__dirname, "node_modules/@breezystack/lamejs/dist/lamejs.js");
fs.copyFileSync(encoder, path.join(__dirname, "assets/lamejs.js"));
const localLicenseSalt = path.join(__dirname, ".license-salt");
const licenseSalt = (process.env.SPOTIFLY_DOWNLOAD_LICENSE_SALT ??
    (fs.existsSync(localLicenseSalt) ? fs.readFileSync(localLicenseSalt, "utf8") : "")).trim();
fs.writeFileSync(path.join(__dirname, "assets/license-config.js"),
    "window.SpotiflyLicenseSalt = " + JSON.stringify(licenseSalt) + ";\n");

const androidAssets = path.join(__dirname, "android/app/src/main/assets");
const publicFiles = ["index.html", "styles.css", "downloads.js", "app.js", "manifest.json", "assets"];
for (const destination of [path.join(__dirname, "www"), path.join(androidAssets, "public")]) {
    fs.mkdirSync(destination, { recursive: true });
    for (const file of publicFiles) {
        fs.cpSync(path.join(__dirname, file), path.join(destination, file), { recursive: true });
    }
}
fs.copyFileSync(path.join(__dirname, "capacitor.config.json"), path.join(androidAssets, "capacitor.config.json"));
fs.writeFileSync(path.join(androidAssets, "capacitor.plugins.json"), "[]");
const drawable = path.join(__dirname, "android/app/src/main/res/drawable-nodpi");
fs.mkdirSync(drawable, { recursive: true });
fs.copyFileSync(path.join(__dirname, "android-native/launcher.png"), path.join(drawable, "spotifly.png"));
console.log("Spotifly Android assets synchronized.");
