/**
 * 并行下载 (user, 2026-11-29): which papers of a batch's browser lane run at once, each in a window of its own in the
 * one download browser (one profile, one school login). The settings window's 下载 page sets two numbers: 不同出版社, how
 * many publishers at once, and 同一出版社, how many papers of one publisher at once. The rules, as the user agreed them:
 *
 * - The windows open: min(不同出版社, the publishers with papers still to download) × 同一出版社. Fewer publishers than
 *   set open no more windows; a publisher done, its windows close.
 * - A window set free takes the publisher with the most papers waiting whose windows downloading now are fewer than
 *   同一出版社.
 * - A publisher at 每家出版社每小时最多 (its windows together): the window takes another publisher, it does not wait; only
 *   when that publisher alone has papers left does the batch wait for it.
 * - Papers come in at any time (the open-access lane hands over those it missed).
 * - One publisher: its DOI prefix, those of one publisher joined by the backend's table of publishers' prefixes.
 * - A paper that cannot start now (``startable``: its DOI downloading in another window) waits; the window takes the
 *   publisher's next paper, or another publisher's.
 *
 * Both numbers 1 is the batch as before, one paper after another. This file holds the rules alone (no browser, no
 * backend); download/batch/batch.ts runs the windows.
 */

/** The settings' two numbers; each at least 1, no upper bound (user, 2026-11-29). */
export interface ParallelSetting {
  /** 不同出版社: publishers at once. */
  publishers: number;
  /** 同一出版社: papers of one publisher at once. */
  perPublisher: number;
}

/** Whether ``setting`` lets more than one paper run at once. */
export function isParallel(setting: ParallelSetting | undefined): boolean {
  return !!setting && setting.publishers * setting.perPublisher > 1;
}

/** A setting as the backend said it: whole numbers of at least 1, else serial's 1. */
export function parallelSetting(raw: unknown): ParallelSetting {
  const count = (value: unknown) => (typeof value === "number" && Number.isSafeInteger(value) && value >= 1 ? value : 1);
  const given = (raw ?? {}) as { publishers?: unknown; perPublisher?: unknown; per_publisher?: unknown };
  return { publishers: count(given.publishers), perPublisher: count(given.perPublisher ?? given.per_publisher) };
}

/**
 * A paper's publisher for the rules: its DOI prefix ("10.1016"), the publisher's name where the backend's table has
 * that prefix (Springer Nature's 10.1007, 10.1038 and 10.1186 are one); "" for what is no DOI.
 */
export function publisherKey(doi: string | undefined, prefixes: Readonly<Record<string, string>> = {}): string {
  const prefix = /^(10\.\d{4,9})\//.exec(String(doi ?? "").trim().toLowerCase())?.[1] ?? "";
  return (prefix && prefixes[prefix]) || prefix;
}

interface Publisher<T> {
  waiting: T[];
  running: number;
  /** Held by its hourly limit until then (epoch ms). */
  hourlyUntil?: number;
  /** Its place among the publishers as they first came, for a tie. */
  seen: number;
}

/**
 * The batch's browser lane under the rules above: papers added as they come, taken by the windows, done.
 * ``pick``: which of a publisher's waiting papers a window takes (the first, unless told otherwise).
 * ``startable``: whether a waiting paper may start now; one that may not stays waiting, its place kept.
 */
export class WindowPlan<T> {
  private readonly publishers = new Map<string, Publisher<T>>();
  private seen = 0;

  constructor(
    readonly setting: ParallelSetting,
    private readonly keyOf: (item: T) => string,
    private readonly now: () => number = Date.now,
    private readonly pick: (waiting: T[], key: string) => number = () => 0,
    private readonly startable: (item: T) => boolean = () => true,
  ) {}

  private publisher(key: string): Publisher<T> {
    let found = this.publishers.get(key);
    if (!found) {
      found = { waiting: [], running: 0, seen: this.seen++ };
      this.publishers.set(key, found);
    }
    return found;
  }

  /** A paper to download; ``first``: ahead of its publisher's others (one going on after a pause). */
  add(item: T, first = false): void {
    const publisher = this.publisher(this.keyOf(item));
    if (first) publisher.waiting.unshift(item);
    else publisher.waiting.push(item);
  }

  /** Papers waiting, not taken by a window yet. */
  get waiting(): number {
    let count = 0;
    for (const publisher of this.publishers.values()) count += publisher.waiting.length;
    return count;
  }

  /** Papers in windows now. */
  get running(): number {
    let count = 0;
    for (const publisher of this.publishers.values()) count += publisher.running;
    return count;
  }

  /** Whether no paper waits or runs. */
  get empty(): boolean {
    return this.waiting === 0 && this.running === 0;
  }

  /** The papers waiting, in each publisher's order (for a stop: they end as not downloaded). */
  waitingItems(): T[] {
    return [...this.publishers.values()].flatMap((publisher) => publisher.waiting);
  }

  /** The papers waiting that ``keep`` says no to, taken out (their publisher's paused). */
  takeOut(keep: (item: T) => boolean): T[] {
    const out: T[] = [];
    for (const publisher of this.publishers.values()) {
      const stay: T[] = [];
      for (const item of publisher.waiting) (keep(item) ? stay : out).push(item);
      publisher.waiting = stay;
    }
    return out;
  }

  /** The publishers with papers waiting or running. */
  private withPapers(): number {
    let count = 0;
    for (const publisher of this.publishers.values()) if (publisher.waiting.length || publisher.running) count += 1;
    return count;
  }

  /**
   * How many windows may be open now: min(不同出版社, the publishers with papers left) × 同一出版社 (at least one while
   * papers are left; none once all are done).
   */
  target(): number {
    const publishers = this.withPapers();
    return publishers ? Math.min(this.setting.publishers, publishers) * this.setting.perPublisher : 0;
  }

  private held(publisher: Publisher<T>): boolean {
    return publisher.hourlyUntil !== undefined && this.now() < publisher.hourlyUntil;
  }

  /**
   * The next paper for a window set free, with ``open`` windows downloading now (the one asking not among them): of the
   * publishers with papers waiting, fewer windows than 同一出版社 and not held by their hourly limit, the one with the
   * most papers waiting (the first come for a tie). A publisher none of whose papers is running is taken only while
   * fewer than 不同出版社 publishers are; one whose waiting papers none may start now (``startable``) is passed over.
   * None when the windows are as many as ``target`` allows, or none such is left.
   */
  take(open: number = this.running): { item: T; key: string } | undefined {
    if (open >= this.target()) return undefined;
    let busy = 0;
    for (const publisher of this.publishers.values()) if (publisher.running) busy += 1;
    let chosen: [string, Publisher<T>] | undefined;
    for (const entry of this.publishers) {
      const [, publisher] = entry;
      if (!publisher.waiting.length || publisher.running >= this.setting.perPublisher || this.held(publisher)) continue;
      if (!publisher.running && busy >= this.setting.publishers) continue;
      if (!publisher.waiting.some((item) => this.startable(item))) continue;
      if (!chosen || publisher.waiting.length > chosen[1].waiting.length
          || (publisher.waiting.length === chosen[1].waiting.length && publisher.seen < chosen[1].seen)) {
        chosen = entry;
      }
    }
    if (!chosen) return undefined;
    const [key, publisher] = chosen;
    const picked = Math.max(0, Math.min(publisher.waiting.length - 1, this.pick(publisher.waiting, key)));
    const at = this.startable(publisher.waiting[picked]) ? picked
      : publisher.waiting.findIndex((item) => this.startable(item));
    const [item] = publisher.waiting.splice(at, 1);
    publisher.running += 1;
    return { item, key };
  }

  /** A paper of ``key`` already downloading in a window (the batch's first, begun before the setting was known). */
  begin(key: string): void {
    this.publisher(key).running += 1;
  }

  /** A window's paper ended (done, failed, paused or put back): its publisher has one window fewer. */
  done(key: string): void {
    const publisher = this.publishers.get(key);
    if (publisher && publisher.running > 0) publisher.running -= 1;
  }

  /** ``key`` reached its hourly limit: no window takes it until ``until`` (epoch ms). */
  limit(key: string, until: number): void {
    const publisher = this.publisher(key);
    publisher.hourlyUntil = Math.max(publisher.hourlyUntil ?? 0, until);
  }

  /** The limit lifted at once (the settings' 马上生效 with a limit raised, or none). */
  lift(key: string): void {
    const publisher = this.publishers.get(key);
    if (publisher) delete publisher.hourlyUntil;
  }

  /** The publishers with papers waiting that their hourly limit holds now, and until when, the first to go first. */
  hourlyHolds(): Array<{ key: string; until: number }> {
    return [...this.publishers].filter(([, publisher]) => publisher.waiting.length && this.held(publisher))
      .map(([key, publisher]) => ({ key, until: publisher.hourlyUntil! })).sort((a, b) => a.until - b.until);
  }

  /**
   * Papers wait and none can start only because their publishers are at their hourly limit, no window downloading:
   * the publisher whose hour ends first, and when. The batch waits for it then, and only then (the rules above).
   */
  hourlyWait(): { key: string; until: number } | undefined {
    if (this.running) return undefined;
    let first: { key: string; until: number } | undefined;
    for (const [key, publisher] of this.publishers) {
      if (!publisher.waiting.length) continue;
      if (!this.held(publisher)) return undefined;  // it can start: no wait
      if (!first || publisher.hourlyUntil! < first.until) first = { key, until: publisher.hourlyUntil! };
    }
    return first;
  }
}
