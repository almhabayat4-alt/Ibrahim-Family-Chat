const fs = require("node:fs");
const path = require("node:path");

const manifestPath = path.join(process.cwd(), "android", "app", "src", "main", "AndroidManifest.xml");
if (!fs.existsSync(manifestPath)) {
  throw new Error("AndroidManifest.xml was not generated; run npx cap add android first.");
}

let xml = fs.readFileSync(manifestPath, "utf8");
const permissions = [
  "android.permission.INTERNET",
  "android.permission.POST_NOTIFICATIONS",
  "android.permission.RECORD_AUDIO",
  "android.permission.CAMERA",
  "android.permission.MODIFY_AUDIO_SETTINGS",
  "android.permission.VIBRATE",
  "android.permission.WAKE_LOCK",
  "android.permission.BLUETOOTH_CONNECT"
];
const features = [
  '<uses-feature android:name="android.hardware.microphone" android:required="false" />',
  '<uses-feature android:name="android.hardware.camera" android:required="false" />',
  '<uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />'
];

const manifestOpen = xml.match(/<manifest\b[^>]*>/);
if (!manifestOpen) throw new Error("Could not find the manifest root element.");
const missingPermissions = permissions
  .filter(permission => !xml.includes('android:name="' + permission + '"'))
  .map(permission => '    <uses-permission android:name="' + permission + '" />');
const missingFeatures = features.filter(feature => !xml.includes(feature.split(' android:')[0] + ' android:name="' + feature.match(/android:name="([^"]+)"/)[1] + '"'));

if (missingPermissions.length || missingFeatures.length) {
  const additions = [...missingPermissions, ...missingFeatures].join("\n");
  xml = xml.replace(manifestOpen[0], manifestOpen[0] + "\n" + additions);
}
if (!/android:hardwareAccelerated=/.test(xml)) {
  xml = xml.replace(/<application\b/, '<application android:hardwareAccelerated="true"');
}
fs.writeFileSync(manifestPath, xml);
console.log("Android permissions configured: notifications, microphone, camera, audio routing, vibration and wake lock.");
