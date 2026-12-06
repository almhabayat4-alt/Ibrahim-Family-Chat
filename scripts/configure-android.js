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
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_MICROPHONE",
  "android.permission.FOREGROUND_SERVICE_CAMERA",
  "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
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
xml = xml.replace(/<activity\b([^>]*android:name="[^"]*MainActivity"[^>]*)>/, (match, attrs) => {
  let next = attrs;
  if (!/android:supportsPictureInPicture=/.test(next)) next += ' android:supportsPictureInPicture="true"';
  if (!/android:resizeableActivity=/.test(next)) next += ' android:resizeableActivity="true"';
  return '<activity' + next + '>';
});

const serviceDeclaration = '    <service android:name=".WasoolCallForegroundService" android:enabled="true" android:exported="false" android:foregroundServiceType="microphone|camera|mediaPlayback" />';
if (!xml.includes('android:name=".WasoolCallForegroundService"')) {
  xml = xml.replace("</application>", serviceDeclaration + "\n  </application>");
}
fs.writeFileSync(manifestPath, xml);

const capacitorConfig = JSON.parse(fs.readFileSync(path.join(process.cwd(), "capacitor.config.json"), "utf8"));
const appId = capacitorConfig.appId;
if (!appId || !/^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)+$/.test(appId)) throw new Error("Invalid Capacitor appId: " + appId);
const javaDir = path.join(process.cwd(), "android", "app", "src", "main", "java", ...appId.split("."));
fs.mkdirSync(javaDir, { recursive: true });
const serviceSource = `package ${appId};
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.Handler;
import android.os.Looper;
public class WasoolCallForegroundService extends Service {
  private static volatile boolean videoCallActive = false;
  public static boolean isVideoCallActive() { return videoCallActive; }
  private static final String CHANNEL_ID = "wasool_active_call";
  private static final int NOTIFICATION_ID = 4701;
  private PowerManager.WakeLock wakeLock;
  private ToneGenerator ringtone;
  private final Handler ringtoneHandler = new Handler(Looper.getMainLooper());
  private Runnable ringtoneLoop;
  private void startIncomingRingtone() {
    stopIncomingRingtone();
    try {
      ringtone = new ToneGenerator(AudioManager.STREAM_RING, 90);
      ringtoneLoop = new Runnable() {
        @Override public void run() {
          if (ringtone == null) return;
          ringtone.startTone(ToneGenerator.TONE_SUP_RINGTONE, 2300);
          ringtoneHandler.postDelayed(this, 3000);
        }
      };
      ringtoneHandler.post(ringtoneLoop);
    } catch (Exception error) { android.util.Log.e("WasoolCallService", "Incoming ringtone failed", error); }
  }
  private void stopIncomingRingtone() {
    if (ringtoneLoop != null) ringtoneHandler.removeCallbacks(ringtoneLoop);
    ringtoneLoop = null;
    if (ringtone != null) { ringtone.stopTone(); ringtone.release(); ringtone = null; }
  }
  @Override public void onCreate() {
    super.onCreate();
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "مكالمة وصل مستمرة", NotificationManager.IMPORTANCE_LOW);
      channel.setDescription("إشعار مستمر أثناء المكالمة للحفاظ على الاتصال في الخلفية");
      channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
      NotificationManager manager = getSystemService(NotificationManager.class);
      if (manager != null) manager.createNotificationChannel(channel);
    }
    PowerManager manager = (PowerManager) getSystemService(POWER_SERVICE);
    if (manager != null) {
      wakeLock = manager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Wasool:ActiveCall");
      wakeLock.setReferenceCounted(false);
      wakeLock.acquire(6L * 60L * 60L * 1000L);
    }
  }
  @Override public int onStartCommand(Intent intent, int flags, int startId) {
    String callType = intent == null ? "audio" : intent.getStringExtra("callType");
    String peerName = intent == null ? "مكالمة وصل" : intent.getStringExtra("peerName");
    boolean incoming = "incoming".equals(callType);
    videoCallActive = !incoming && "video".equals(callType);
    Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
    PendingIntent contentIntent = launch == null ? null : PendingIntent.getActivity(this, NOTIFICATION_ID, launch,
      PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
    Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O ? new Notification.Builder(this, CHANNEL_ID) : new Notification.Builder(this);
    builder.setSmallIcon(getApplicationInfo().icon)
      .setContentTitle("وصل للاتصالات")
      .setContentText(incoming ? "اتصال وارد من " + (peerName == null ? "عضو" : peerName) : "مكالمة " + ("video".equals(callType) ? "مرئية" : "صوتية") + " مستمرة مع " + (peerName == null ? "عضو" : peerName))
      .setCategory(Notification.CATEGORY_CALL).setVisibility(Notification.VISIBILITY_PUBLIC)
      .setOngoing(true).setOnlyAlertOnce(true).setContentIntent(contentIntent);
    Notification notification = builder.build();
    if (Build.VERSION.SDK_INT >= 29) {
      int foregroundTypes = incoming ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK : ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
      if ("video".equals(callType) && Build.VERSION.SDK_INT >= 30) foregroundTypes |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
      try {
        startForeground(NOTIFICATION_ID, notification, foregroundTypes);
      } catch (SecurityException | IllegalArgumentException error) {
        // Do not let a restricted microphone/camera foreground-service type crash the whole app.
        // This service only maintains the call notification and wake lock; WebRTC owns media capture.
        android.util.Log.w("WasoolCallService", "Falling back to media-playback foreground type", error);
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
      }
    } else startForeground(NOTIFICATION_ID, notification);
    if (incoming) startIncomingRingtone(); else stopIncomingRingtone();
    return START_STICKY;
  }
  @Override public void onDestroy() { videoCallActive = false; stopIncomingRingtone(); if (wakeLock != null && wakeLock.isHeld()) wakeLock.release(); super.onDestroy(); }
  @Override public IBinder onBind(Intent intent) { return null; }
}
`;
fs.writeFileSync(path.join(javaDir, "WasoolCallForegroundService.java"), serviceSource);

const pluginSource = `package ${appId};
import android.content.Intent;
import android.os.Build;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
@CapacitorPlugin(name = "WasoolCallService")
public class WasoolCallServicePlugin extends Plugin {
  @PluginMethod public void startCall(PluginCall call) {
    Intent intent = new Intent(getContext(), WasoolCallForegroundService.class);
    intent.putExtra("callType", call.getString("callType", "audio"));
    intent.putExtra("peerName", call.getString("peerName", "مكالمة وصل"));
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) getContext().startForegroundService(intent);
      else getContext().startService(intent);
      call.resolve();
    } catch (Exception error) { call.reject("تعذر تشغيل خدمة المكالمة في الخلفية", error); }
  }
  @PluginMethod public void getNotificationStatus(PluginCall call) {
    try {
      android.app.NotificationManager manager = (android.app.NotificationManager) getContext().getSystemService(android.content.Context.NOTIFICATION_SERVICE);
      boolean enabled = manager == null || android.os.Build.VERSION.SDK_INT < 24 || manager.areNotificationsEnabled();
      com.getcapacitor.JSObject result = new com.getcapacitor.JSObject();
      result.put("enabled", enabled);
      result.put("sdkInt", android.os.Build.VERSION.SDK_INT);
      call.resolve(result);
    } catch (Exception error) { call.reject("تعذر فحص إعدادات الإشعارات", error); }
  }
  @PluginMethod public void openNotificationSettings(PluginCall call) {
    try {
      Intent settings = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS);
      settings.putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
      settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      getContext().startActivity(settings);
      call.resolve();
    } catch (Exception error) {
      try {
        Intent fallback = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
          android.net.Uri.parse("package:" + getContext().getPackageName()));
        fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(fallback);
        call.resolve();
      } catch (Exception fallbackError) { call.reject("تعذر فتح إعدادات إشعارات التطبيق", fallbackError); }
    }
  }
  @PluginMethod public void stopCall(PluginCall call) {
    try { getContext().stopService(new Intent(getContext(), WasoolCallForegroundService.class)); call.resolve(); }
    catch (Exception error) { call.reject("تعذر إيقاف خدمة المكالمة", error); }
  }
}
`;
fs.writeFileSync(path.join(javaDir, "WasoolCallServicePlugin.java"), pluginSource);

const activityPath = path.join(javaDir, "MainActivity.java");
if (!fs.existsSync(activityPath)) throw new Error("MainActivity.java was not generated.");
let activity = fs.readFileSync(activityPath, "utf8");
if (!activity.includes("WasoolCallServicePlugin.class")) {
  activity = activity.replace(/public class MainActivity extends BridgeActivity\s*\{/, `public class MainActivity extends BridgeActivity {
  @Override public void onCreate(android.os.Bundle savedInstanceState) {
    registerPlugin(WasoolCallServicePlugin.class);
    super.onCreate(savedInstanceState);
  }
  private void updateWasoolPictureInPictureParams() {
    if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O && WasoolCallForegroundService.isVideoCallActive()) {
      android.app.PictureInPictureParams.Builder params = new android.app.PictureInPictureParams.Builder()
        .setAspectRatio(new android.util.Rational(16, 9));
      if (android.os.Build.VERSION.SDK_INT >= 31) params.setAutoEnterEnabled(true);
      setPictureInPictureParams(params.build());
    }
  }
  @Override public void onResume() {
    super.onResume();
    updateWasoolPictureInPictureParams();
  }
  @Override public void onUserLeaveHint() {
    super.onUserLeaveHint();
    if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O && WasoolCallForegroundService.isVideoCallActive()) {
      updateWasoolPictureInPictureParams();
      enterPictureInPictureMode(new android.app.PictureInPictureParams.Builder()
        .setAspectRatio(new android.util.Rational(16, 9)).build());
    }
  }
`);
}
fs.writeFileSync(activityPath, activity);
console.log("Android call foreground service and native plugin configured.");

