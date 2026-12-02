# Spotifly for Android

Install Node.js dependencies from this directory and sync the Android web assets.

```sh
npm ci
npm test
npm run sync
```

Build the Android app with JDK 21 and Android SDK 36. From the `android` directory, run `./gradlew assembleDebug` or `gradlew.bat assembleDebug` on Windows.

The existing annual download licenses use a deployment-specific verification value. Set `SPOTIFLY_DOWNLOAD_LICENSE_SALT` or place the value in an ignored `.license-salt` file in this directory before running the sync and Android build. Without that configuration, a development build can play music and browse offline files. Licensed MP3 export requires the original verification value.
