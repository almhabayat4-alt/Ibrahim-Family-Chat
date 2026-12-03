import { PushNotifications } from "@capacitor/push-notifications";
import { initializeWasoolOneSignal, loginWasoolOneSignal, logoutWasoolOneSignal, requestWasoolOneSignalPermission } from "./onesignal-manager.js";

// Keep the existing Firebase bridge active during the staged OneSignal rollout.
window.WasoolPushNotifications = PushNotifications;
window.WasoolOneSignal = {
  initialize: initializeWasoolOneSignal,
  login: loginWasoolOneSignal,
  logout: logoutWasoolOneSignal,
  requestPermission: requestWasoolOneSignalPermission
};

if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() && window.Capacitor.getPlatform() === "android") {
  initializeWasoolOneSignal().catch(error => console.warn("OneSignal initialization:", error));
}
