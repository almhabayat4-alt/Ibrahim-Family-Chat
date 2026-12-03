import { PushNotifications } from "@capacitor/push-notifications";
import { initializeWasoolOneSignal, loginWasoolOneSignal, logoutWasoolOneSignal, requestWasoolOneSignalPermission } from "./onesignal-manager.js";

// Keep the existing Firebase bridge active during the staged OneSignal rollout.
window.WasoolPushNotifications = PushNotifications;
if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() && window.Capacitor.getPlatform() === "android" && typeof PushNotifications.createChannel === "function") {
  Promise.allSettled([
    PushNotifications.createChannel({ id: "wasool_messages", name: "رسائل وصل", description: "إشعارات الرسائل الجديدة", importance: 5, sound: "wasool_message", vibration: true, visibility: 1 }),
    PushNotifications.createChannel({ id: "wasool_calls", name: "مكالمات وصل", description: "إشعارات المكالمات الواردة", importance: 5, sound: "wasool_call", vibration: true, visibility: 1 })
  ]).catch(error => console.warn("Wasool notification channels:", error));
}
window.WasoolOneSignal = {
  initialize: initializeWasoolOneSignal,
  login: loginWasoolOneSignal,
  logout: logoutWasoolOneSignal,
  requestPermission: requestWasoolOneSignalPermission
};

if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() && window.Capacitor.getPlatform() === "android") {
  initializeWasoolOneSignal().catch(error => console.warn("OneSignal initialization:", error));
}
