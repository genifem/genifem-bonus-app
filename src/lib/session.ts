import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

/**
 * Where the app keeps its session.
 *
 * Tokens go in the device keychain, never in plain storage. The company code is not kept
 * here: it is not a secret, so it sits in the app's plain storage (tenant.ts). A session
 * belongs to the company it was made at, and choosing another one ends it (auth.tsx).
 *
 * The keychain has no web implementation. The app's web build exists only to develop against
 * (`pnpm web`), so there - and only in development - the session lives in the tab's
 * sessionStorage instead.
 */

const ACCESS = "cs_access";
const REFRESH = "cs_refresh";
const LOCALE = "cs_locale";
const PUSH = "cs_push";

export interface Session {
  accessToken: string | null;
  refreshToken: string | null;
}

const devWeb = Platform.OS === "web" && __DEV__;

function webStore(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** A keychain that fails is never shown to the person; a developer sees it in the device log. */
function keychainFailed(what: string, key: string, err: unknown): void {
  console.warn(`[session] could not ${what} ${key} in the keychain`, err instanceof Error ? err.message : "");
}

async function read(key: string): Promise<string | null> {
  if (devWeb) return webStore()?.getItem(key) ?? null;
  try {
    return await SecureStore.getItemAsync(key);
  } catch (err) {
    keychainFailed("read", key, err);
    return null; // a locked or unavailable keychain must not crash the app
  }
}

async function write(key: string, value: string | null): Promise<void> {
  if (devWeb) {
    const store = webStore();
    if (value === null) store?.removeItem(key);
    else store?.setItem(key, value);
    return;
  }
  try {
    if (value === null) await SecureStore.deleteItemAsync(key);
    else await SecureStore.setItemAsync(key, value);
  } catch (err) {
    // The copy below still carries this run; only the next launch asks to sign in again.
    keychainFailed(value === null ? "delete" : "save", key, err);
  }
}

/**
 * This run's copy of the session. The keychain is what outlives the app, but one that fails
 * to save or read (it happens on some Android phones) must not leave someone who has just
 * signed in with no session here: every request would go out without a token, get a 401 no
 * renewal can fix, and the app would sit on errors. Once the session has been read, saved or
 * cleared in this run, the copy is the answer; null until then.
 */
let held: Session | null = null;

export async function loadSession(): Promise<Session> {
  if (!held) {
    const [accessToken, refreshToken] = await Promise.all([read(ACCESS), read(REFRESH)]);
    // A save or a clear that landed while the keychain was being read is newer than the read.
    held ??= { accessToken, refreshToken };
  }
  return { ...held };
}

export async function saveTokens(access: string, refresh: string | null): Promise<void> {
  // Without a new refresh token the one kept stays; if it has not been read yet, it is read
  // from the keychain with the new access token next time.
  held = refresh ? { accessToken: access, refreshToken: refresh } : held && { ...held, accessToken: access };
  await write(ACCESS, access);
  if (refresh) await write(REFRESH, refresh);
}

export async function clearTokens(): Promise<void> {
  held = { accessToken: null, refreshToken: null };
  await write(ACCESS, null);
  await write(REFRESH, null);
}

/** The UI language someone picked with the English / Español switch, which beats the
 *  profile's. */
export async function loadLocale(): Promise<string | null> {
  return read(LOCALE);
}

export async function saveLocale(locale: string | null): Promise<void> {
  await write(LOCALE, locale);
}

/** This phone's Expo push token, as last handed to the API (plan D10), so signing out can
 *  name it to `/auth/logout` and the server stops pushing here. */
export async function loadPushToken(): Promise<string | null> {
  return read(PUSH);
}

export async function savePushToken(token: string | null): Promise<void> {
  await write(PUSH, token);
}
