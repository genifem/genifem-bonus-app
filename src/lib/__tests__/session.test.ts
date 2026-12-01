/**
 * The session on this phone. The keychain is what outlives the app, but a keychain that fails
 * to save or read must not leave someone who has just signed in without a token for the rest
 * of the run: every request would get a 401 that no renewal can fix.
 */
import type { Session } from "@/lib/session";

const mockKeychain = new Map<string, string>();
const mockFail = { save: false, read: false, delete: false };

jest.mock("react-native", () => ({ Platform: { OS: "android" } }));
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async (key: string) => {
    if (mockFail.read) throw new Error("Could not decrypt the value");
    return mockKeychain.get(key) ?? null;
  }),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    if (mockFail.save) throw new Error("Could not encrypt the value");
    mockKeychain.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    if (mockFail.delete) throw new Error("keystore unavailable");
    mockKeychain.delete(key);
  }),
}));

interface SessionModule {
  loadSession: () => Promise<Session>;
  saveTokens: (access: string, refresh: string | null) => Promise<void>;
  clearTokens: () => Promise<void>;
}

/** A fresh launch of the app: nothing held yet, whatever the keychain kept. */
function launch(): SessionModule {
  let loaded: SessionModule | undefined;
  jest.isolateModules(() => {
    loaded = jest.requireActual<SessionModule>("@/lib/session");
  });
  return loaded!;
}

beforeEach(() => {
  mockKeychain.clear();
  Object.assign(mockFail, { save: false, read: false, delete: false });
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("a keychain that works", () => {
  it("keeps the session for the next launch", async () => {
    await launch().saveTokens("access-1", "refresh-1");
    expect(await launch().loadSession()).toEqual({ accessToken: "access-1", refreshToken: "refresh-1" });
  });

  it("keeps the refresh token when a save brings none", async () => {
    const session = launch();
    await session.saveTokens("access-1", "refresh-1");
    await session.saveTokens("access-2", null);
    expect(await session.loadSession()).toEqual({ accessToken: "access-2", refreshToken: "refresh-1" });
    expect(await launch().loadSession()).toEqual({ accessToken: "access-2", refreshToken: "refresh-1" });
  });

  it("reads the refresh token kept from an earlier launch when a save brings none", async () => {
    await launch().saveTokens("access-1", "refresh-1");
    const session = launch();
    await session.saveTokens("access-2", null);
    expect(await session.loadSession()).toEqual({ accessToken: "access-2", refreshToken: "refresh-1" });
  });

  it("forgets the session on clearing, now and at the next launch", async () => {
    const session = launch();
    await session.saveTokens("access-1", "refresh-1");
    await session.clearTokens();
    expect(await session.loadSession()).toEqual({ accessToken: null, refreshToken: null });
    expect(await launch().loadSession()).toEqual({ accessToken: null, refreshToken: null });
  });
});

describe("a keychain that fails", () => {
  it("still carries a sign-in through this run when it cannot save", async () => {
    mockFail.save = true;
    const session = launch();
    await session.saveTokens("access-1", "refresh-1");
    expect(await session.loadSession()).toEqual({ accessToken: "access-1", refreshToken: "refresh-1" });
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("could not save"), "Could not encrypt the value");
  });

  it("still carries a sign-in through this run when it cannot read", async () => {
    const session = launch();
    await session.saveTokens("access-1", "refresh-1");
    mockFail.read = true;
    expect(await session.loadSession()).toEqual({ accessToken: "access-1", refreshToken: "refresh-1" });
  });

  it("asks for a sign-in again at the next launch, rather than crashing", async () => {
    mockFail.save = true;
    await launch().saveTokens("access-1", "refresh-1");
    expect(await launch().loadSession()).toEqual({ accessToken: null, refreshToken: null });
  });

  it("still ends the session in this run when it cannot delete", async () => {
    const session = launch();
    await session.saveTokens("access-1", "refresh-1");
    mockFail.delete = true;
    await session.clearTokens();
    expect(await session.loadSession()).toEqual({ accessToken: null, refreshToken: null });
  });

  it("lets a sign-in made while the keychain was still being read win over that read", async () => {
    await launch().saveTokens("old-access", "old-refresh");
    const session = launch();
    const reading = session.loadSession();
    await session.saveTokens("access-1", "refresh-1");
    await reading;
    expect(await session.loadSession()).toEqual({ accessToken: "access-1", refreshToken: "refresh-1" });
  });
});
