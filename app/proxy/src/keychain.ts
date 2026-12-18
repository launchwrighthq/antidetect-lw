// The keychain interface for provider API keys (spec section 2.11). A key is
// read from the OS keychain, never from the database or a stored string. The
// in-memory store is the test double. The shape matches the engine-host
// KeychainStore so one OS keychain adapter can serve both.

export interface KeychainStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export function createInMemoryKeychain(seed?: Record<string, string>): KeychainStore {
  const store = new Map<string, string>(seed ? Object.entries(seed) : []);
  return {
    async get(key) {
      return store.get(key) ?? null;
    },
    async set(key, value) {
      store.set(key, value);
    },
    async remove(key) {
      store.delete(key);
    },
  };
}
