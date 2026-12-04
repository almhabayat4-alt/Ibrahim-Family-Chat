const fs = require("fs");
const path = require("path");
const androidDir = path.resolve("android");
if (!fs.existsSync(androidDir)) throw new Error("Android project not generated. Run npx cap add android first.");
function walk(dir, predicate, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, predicate, out);
    else if (predicate(full)) out.push(full);
  }
  return out;
}
const mainFiles = walk(path.join(androidDir, "app/src/main/java"), p => path.basename(p) === "MainActivity.java");
if (mainFiles.length !== 1) throw new Error("Expected exactly one generated MainActivity.java; found " + mainFiles.length);
const mainFile = mainFiles[0];
let main = fs.readFileSync(mainFile, "utf8");
if (!main.includes("WasoolHmsPushPlugin.class")) {
  if (!main.includes("extends BridgeActivity")) throw new Error("Unsupported MainActivity template; refusing unsafe patch.");
  if (/void onCreate\s*\(/.test(main)) {
    main = main.replace(/void onCreate\s*\(Bundle\s+savedInstanceState\)\s*\{/, m => m + "\n        registerPlugin(WasoolHmsPushPlugin.class);");
  } else {
    main = main.replace(/extends BridgeActivity\s*\{/, "extends BridgeActivity {\n    @Override\n    public void onCreate(Bundle savedInstanceState) {\n        registerPlugin(WasoolHmsPushPlugin.class);\n        super.onCreate(savedInstanceState);\n    }");
  }
  if (!main.includes("import android.os.Bundle;")) main = main.replace(/(package [^;]+;\s*)/, "$1\nimport android.os.Bundle;\n");
  fs.writeFileSync(mainFile, main);
}
const javaDir = path.dirname(mainFile);
const packageName = (main.match(/package\s+([\w.]+);/) || [])[1];
if (!packageName) throw new Error("Could not determine Android package from MainActivity.java");
const pluginFile = path.join(javaDir, "WasoolHmsPushPlugin.java");
const pluginSource = [
"package " + packageName + ";",
"",
"import com.getcapacitor.Plugin;",
"import com.getcapacitor.PluginCall;",
"import com.getcapacitor.PluginMethod;",
"import com.getcapacitor.JSObject;",
"import com.getcapacitor.annotation.CapacitorPlugin;",
"import com.huawei.agconnect.config.AGConnectServicesConfig;",
"import com.huawei.hms.aaid.HmsInstanceId;",
"import com.huawei.hms.common.ApiException;",
"",
"@CapacitorPlugin(name = \"WasoolHmsPush\")",
"public class WasoolHmsPushPlugin extends Plugin {",
"    @PluginMethod",
"    public void getToken(PluginCall call) {",
"        new Thread(() -> {",
"            try {",
"                String appId = AGConnectServicesConfig.getInstance(getContext()).getString(\"client/app_id\");",
"                if (appId == null || appId.trim().isEmpty()) {",
"                    call.reject(\"Huawei AppGallery Connect config is missing. Add agconnect-services.json and enable Push Kit.\");",
"                    return;",
"                }",
"                String token = HmsInstanceId.getInstance(getContext()).getToken(appId, \"HCM\");",
"                if (token == null || token.trim().isEmpty()) {",
"                    call.reject(\"Huawei Push Kit returned an empty token.\");",
"                    return;",
"                }",
"                JSObject result = new JSObject();",
"                result.put(\"token\", token);",
"                call.resolve(result);",
"            } catch (ApiException e) {",
"                call.reject(\"Huawei Push Kit token error: \" + e.getStatusCode(), e);",
"            } catch (Exception e) {",
"                call.reject(\"Huawei Push Kit is unavailable on this device: \" + e.getMessage(), e);",
"            }",
"        }).start();",
"    }",
"}",
""].join("\n");
fs.writeFileSync(pluginFile, pluginSource);
const agcFile = path.join(androidDir, "app/agconnect-services.json");
const hasAgcConfig = fs.existsSync(agcFile);
const rootGradle = path.join(androidDir, "build.gradle");
if (fs.existsSync(rootGradle) && hasAgcConfig) {
  let root = fs.readFileSync(rootGradle, "utf8");
  if (!root.includes("com.huawei.agconnect:agcp")) {
    const buildscript = "buildscript {\n    repositories { google(); mavenCentral(); maven { url 'https://developer.huawei.com/repo/' } }\n    dependencies { classpath 'com.huawei.agconnect:agcp:1.6.0.300' }\n}\n";
    root = buildscript + root;
  }
  if (!root.includes("https://developer.huawei.com/repo/")) {
    root += "\nallprojects { repositories { maven { url 'https://developer.huawei.com/repo/' } } }\n";
  } else if (!/allprojects\\s*\\{[\\s\\S]*?repositories\\s*\\{[\\s\\S]*?developer\\.huawei\\.com\\/repo/.test(root)) {
    root += "\nallprojects { repositories { maven { url 'https://developer.huawei.com/repo/' } } }\n";
  }
  fs.writeFileSync(rootGradle, root);
}
const settings = path.join(androidDir, "settings.gradle");
if (fs.existsSync(settings)) {
  let source = fs.readFileSync(settings, "utf8");
  if (!source.includes("developer.huawei.com/repo")) source = source.replace(/repositories\s*\{/g, m => m + "\n        maven { url 'https://developer.huawei.com/repo/' }");
  fs.writeFileSync(settings, source);
}
const appGradle = path.join(androidDir, "app/build.gradle");
if (!fs.existsSync(appGradle)) throw new Error("android/app/build.gradle not found");
let app = fs.readFileSync(appGradle, "utf8");
if (!app.includes("com.huawei.hms:push:")) app = app.replace(/dependencies\s*\{/, m => m + "\n    implementation 'com.huawei.hms:push:6.13.0.301'");
if (hasAgcConfig && !app.includes("apply plugin: 'com.huawei.agconnect'")) app += "\napply plugin: 'com.huawei.agconnect'\n";
fs.writeFileSync(appGradle, app);
console.log("Huawei Push Kit native bridge prepared. AGC config present:", fs.existsSync(agcFile));
