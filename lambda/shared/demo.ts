/** Short codes that are shown publicly in the read-only demo. Set with `demoCodes` in cdk.json. */
export function parseDemoCodes(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((c) => c.trim())
    .filter((c) => /^[A-Za-z0-9_-]{3,32}$/.test(c));
}

/** Tiny in-memory cache. Lambda containers are reused, so repeat demo visits skip Athena. */
export class TtlCache<T> {
  private store = new Map<string, { at: number; value: T }>();
  constructor(
    private ttlMs: number,
    private now: () => number = Date.now,
  ) {}

  get(key: string): T | undefined {
    const hit = this.store.get(key);
    if (!hit) return undefined;
    if (this.now() - hit.at > this.ttlMs) {
      this.store.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key: string, value: T) {
    this.store.set(key, { at: this.now(), value });
  }
}
