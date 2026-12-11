export declare function currentStageSignal(): AbortSignal | undefined;
/** ``work`` with ``signal`` as its stage's cancel signal. */
export declare function runWithStageSignal<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T>;
//# sourceMappingURL=stageSignal.d.ts.map