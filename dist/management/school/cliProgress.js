/**
 * The CLI's backend: a download can be stopped with Ctrl-C and tells its steps
 * on stderr; every other method of the backend is passed on as it is (each one
 * by name: a method left out here is gone for the CLI, see the wrapper test).
 */
export function withCliSchoolProgress(backend) {
    const withBatchSession = backend.withBatchSession?.bind(backend);
    return {
        probe: (signal) => backend.probe(signal),
        withBatchSession: withBatchSession && ((run) => withBatchSession((scoped) => run(withCliSchoolProgress(scoped)))),
        reportBatchProgress: async (update, signal) => (await backend.reportBatchProgress?.(update, signal)) ?? false,
        reportBatchPapers: async (update, last) => (await backend.reportBatchPapers?.(update, last)) ?? false,
        keepSession: async (signal, window) => (await backend.keepSession?.(signal, window)) ?? false,
        closeWindow: async (window) => (await backend.closeWindow?.(window)) ?? false,
        parallelSetting: async (signal) => backend.parallelSetting?.(signal),
        hourlyWait: async (publisher, signal) => backend.hourlyWait?.(publisher, signal),
        schoolSwitch: async (signal) => backend.schoolSwitch?.(signal),
        holdSupported: async () => (await backend.holdSupported?.()) ?? false,
        takeBatchRequests: (batchId) => backend.takeBatchRequests?.(batchId) ?? { resume: [], stop: false },
        cnkiSearch: async (request) => {
            if (!backend.cnkiSearch)
                return { kind: "update_needed" };
            const controller = new AbortController();
            const cancel = () => controller.abort();
            process.once("SIGINT", cancel);
            process.once("SIGTERM", cancel);
            if (process.stderr.isTTY) {
                process.stderr.write("正在下载浏览器里检索知网；若出现安全验证，请在窗口中完成。\n");
            }
            try {
                return await backend.cnkiSearch({ ...request, signal: request.signal ?? controller.signal });
            }
            finally {
                process.removeListener("SIGINT", cancel);
                process.removeListener("SIGTERM", cancel);
            }
        },
        downloadLegalDoi: async (request) => {
            const controller = new AbortController();
            const cancel = () => controller.abort();
            process.once("SIGINT", cancel);
            process.once("SIGTERM", cancel);
            if (process.stderr.isTTY) {
                process.stderr.write("正在通过学校订阅获取全文；若浏览器要求登录或安全验证，请在窗口中完成。\n");
            }
            try {
                return await backend.downloadLegalDoi({
                    ...request,
                    signal: controller.signal,
                    onProgress: (progress) => {
                        process.stderr.write(`[学校订阅] ${progress.message}\n`);
                        request.onProgress?.(progress);
                    },
                });
            }
            finally {
                process.removeListener("SIGINT", cancel);
                process.removeListener("SIGTERM", cancel);
            }
        },
    };
}
//# sourceMappingURL=cliProgress.js.map