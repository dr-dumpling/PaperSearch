import type { JournalMetricsRow, QueryJournalMetricsOptions } from './types.js';
/** "医学1区" → "1". */
export declare function extractZone(value: unknown): string | undefined;
export declare function queryJournalMetrics(options: QueryJournalMetricsOptions): Promise<JournalMetricsRow[]>;
//# sourceMappingURL=JournalMetricsService.d.ts.map