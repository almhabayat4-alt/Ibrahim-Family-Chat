import { PushNotifications } from "@capacitor/push-notifications";

// Expose the official Capacitor plugin proxy to the legacy static HTML bridge.
window.WasoolPushNotifications = PushNotifications;
