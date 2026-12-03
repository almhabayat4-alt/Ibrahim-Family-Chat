import OneSignal from "@onesignal/capacitor-plugin";

const APP_ID = "f17d2fdb-3ae4-4002-939a-d59b8f4bb02f";
let initialization = null;
let currentExternalId = null;

function isAndroidNative() {
  return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() && window.Capacitor.getPlatform() === "android");
}

export async function initializeWasoolOneSignal() {
  if (!isAndroidNative()) return { success: false, skipped: true };
  if (!initialization) {
    initialization = Promise.resolve(OneSignal.initialize(APP_ID)).catch(error => {
      initialization = null;
      throw error;
    });
  }
  await initialization;
  return { success: true };
}

export async function loginWasoolOneSignal(externalId) {
  if (!isAndroidNative() || !externalId) return { success: false, skipped: true };
  await initializeWasoolOneSignal();
  const stableId = String(externalId);
  if (currentExternalId !== stableId) {
    await OneSignal.login(stableId);
    currentExternalId = stableId;
  }
  return { success: true, externalId: stableId };
}

export async function logoutWasoolOneSignal() {
  if (!isAndroidNative()) return { success: false, skipped: true };
  try {
    await initializeWasoolOneSignal();
    if (typeof OneSignal.logout === "function") await OneSignal.logout();
  } finally {
    currentExternalId = null;
  }
  return { success: true };
}

export async function requestWasoolOneSignalPermission() {
  if (!isAndroidNative()) return { success: false, skipped: true };
  await initializeWasoolOneSignal();
  const granted = await OneSignal.Notifications.requestPermission(false);
  return { success: !!granted, granted: !!granted };
}
