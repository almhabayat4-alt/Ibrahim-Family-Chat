import { PushNotifications } from "@capacitor/push-notifications";
import { initializeWasoolOneSignal, loginWasoolOneSignal, logoutWasoolOneSignal, requestWasoolOneSignalPermission } from "./onesignal-manager.js";

// Keep the existing Firebase bridge active during the staged OneSignal rollout.
window.WasoolPushNotifications = PushNotifications;
if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() && window.Capacitor.getPlatform() === "android" && typeof PushNotifications.createChannel === "function") {
  const callTones = ["classic","royal","digital","bell","pulse","soft","arcade","rise"];
  const messageTones = ["pop","soft","double","bell","spark","drop","marimba","digital"];
  const channels = [
    PushNotifications.createChannel({ id:"wasool_calls",name:"مكالمات وصل",description:"قناة مكالمات وصل القديمة",importance:5,sound:"wasool_call",vibration:true,visibility:1 }),
    PushNotifications.createChannel({ id:"wasool_messages",name:"رسائل وصل",description:"قناة رسائل وصل القديمة",importance:5,sound:"wasool_message",vibration:true,visibility:1 }),
    ...callTones.map(tone=>PushNotifications.createChannel({id:"wasool_call_"+tone,name:"رنين المكالمات — "+tone,description:"نغمة المكالمات التي اختارها العضو",importance:5,sound:"wasool_call_"+tone,vibration:true,visibility:1})),
    ...messageTones.map(tone=>PushNotifications.createChannel({id:"wasool_message_"+tone,name:"نغمة الإشعارات — "+tone,description:"نغمة الرسائل والإشعارات التي اختارها العضو",importance:5,sound:"wasool_message_"+tone,vibration:true,visibility:1}))
  ];
  Promise.allSettled(channels).catch(error=>console.warn("Wasool notification channels:",error));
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
