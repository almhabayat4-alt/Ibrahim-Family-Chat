const fs = require("node:fs");
const path = require("node:path");

const rootBuild = path.join(process.cwd(), "android", "build.gradle");
const appBuild = path.join(process.cwd(), "android", "app", "build.gradle");
const capacitorConfig = path.join(process.cwd(), "capacitor.config.json");
const googleServices = path.join(process.cwd(), "android", "app", "google-services.json");

for (const file of [rootBuild, appBuild, capacitorConfig, googleServices]) {
  if (!fs.existsSync(file)) throw new Error("Required Firebase Android file is missing: " + file);
}

const config = JSON.parse(fs.readFileSync(capacitorConfig, "utf8"));
const firebase = JSON.parse(fs.readFileSync(googleServices, "utf8"));
const appId = config.appId;
const matchingClient = (firebase.client || []).some(client =>
  client.client_info &&
  client.client_info.android_client_info &&
  client.client_info.android_client_info.package_name === appId
);
if (!matchingClient) {
  const configured = (firebase.client || []).map(client => client.client_info?.android_client_info?.package_name).filter(Boolean);
  throw new Error("Firebase package mismatch. Capacitor appId is " + appId + "; google-services.json contains: " + configured.join(", "));
}

let root = fs.readFileSync(rootBuild, "utf8");
const classpath = "classpath 'com.google.gms:google-services:4.4.4'";
if (!root.includes("com.google.gms:google-services")) {
  const dependencyBlock = /(buildscript\\s*\\{[\\s\\S]*?dependencies\\s*\\{)([\\s\\S]*?)(\\n\\s*\\})/;
  if (dependencyBlock.test(root)) {
    root = root.replace(dependencyBlock, (match, open, body, close) => open + body + "\\n        " + classpath + close);
  } else {
    root = "buildscript {\\n    repositories { google(); mavenCentral() }\\n    dependencies { " + classpath + " }\\n}\\n\\n" + root;
  }
  fs.writeFileSync(rootBuild, root);
}

let app = fs.readFileSync(appBuild, "utf8");
const applyLine = "apply plugin: 'com.google.gms.google-services'";
if (!app.includes("com.google.gms.google-services")) {
  app += "\\n\\n" + applyLine + "\\n";
  fs.writeFileSync(appBuild, app);
}

const finalRoot = fs.readFileSync(rootBuild, "utf8");
const finalApp = fs.readFileSync(appBuild, "utf8");
if (!finalRoot.includes("com.google.gms:google-services") || !finalApp.includes("com.google.gms.google-services")) {
  throw new Error("Google Services Gradle plugin was not applied correctly.");
}
console.log("Firebase Google Services Gradle plugin configured for " + appId);
