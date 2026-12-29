// Meldingen op dit apparaat aan- en uitzetten (Web Push).
import { api } from "./api.js";

export const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

const registration = () => navigator.serviceWorker.ready;

export async function currentSubscription() {
  if (!supported || Notification.permission !== "granted") return null;
  // ready wacht eindeloos als de service worker niet geïnstalleerd raakt.
  const reg = await Promise.race([registration(), new Promise((r) => setTimeout(r, 3000))]);
  return (await reg?.pushManager.getSubscription()) ?? null;
}

// Roep dit aan vanuit de tik zelf: anders vraagt Safari geen toestemming. key is van tevoren opgehaald.
export async function enable(key) {
  if ((await Notification.requestPermission()) !== "granted") {
    throw new Error("Meldingen zijn geweigerd. Zet ze aan bij de instellingen van je telefoon of browser.");
  }
  const reg = await registration();
  const bytes = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const old = await reg.pushManager.getSubscription();
  // Een abonnement op een andere sleutel kan niet worden hergebruikt.
  if (old && !sameKey(old, bytes)) await old.unsubscribe();
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
  await api("/api/meldingen", { body: { subscription: sub.toJSON() } });
}

export async function disable() {
  const sub = await currentSubscription();
  if (!sub) return;
  await api("/api/meldingen", { method: "DELETE", body: { endpoint: sub.endpoint } }).catch(() => {});
  await sub.unsubscribe();
}

function sameKey(sub, bytes) {
  const key = sub.options?.applicationServerKey;
  return !key || new Uint8Array(key).every((b, i) => b === bytes[i]);
}
