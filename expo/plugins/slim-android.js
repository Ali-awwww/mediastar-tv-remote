const { withGradleProperties } = require("expo/config-plugins");

// 1.0.0 shipped a 111 MB universal APK: four CPU architectures, uncompressed native
// libraries, unshrunk resources, and GIF/WebP decoders nothing here uses.
// Phones are arm64 (and older ones armeabi-v7a); x86/x86_64 are emulator-only.
const PROPERTIES = {
  reactNativeArchitectures: "armeabi-v7a,arm64-v8a",
  "android.enableMinifyInReleaseBuilds": "true",
  "android.enableShrinkResourcesInReleaseBuilds": "true",
  // Compress native libraries inside the APK: a much smaller download, at install time.
  "expo.useLegacyPackaging": "true",
  // The app renders one JPEG through expo-image; RN Image GIF/WebP support is dead weight.
  "expo.gif.enabled": "false",
  "expo.webp.enabled": "false",
};

module.exports = function withSlimAndroid(config) {
  return withGradleProperties(config, (config) => {
    for (const [key, value] of Object.entries(PROPERTIES)) {
      const current = config.modResults.find((item) => item.type === "property" && item.key === key);
      if (current) current.value = value;
      else config.modResults.push({ type: "property", key, value });
    }
    return config;
  });
};
