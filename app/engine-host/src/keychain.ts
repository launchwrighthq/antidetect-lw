// The keychain port (spec section 2.11). Proxy credentials and the profile
// export key live in the OS keychain, never in the database or a log. The core
// service supplies an implementation; the engine host reads credentials through
// this port when it builds a launch.

export interface KeychainStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}
