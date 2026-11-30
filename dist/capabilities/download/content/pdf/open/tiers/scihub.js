import { sciHubGate } from '../../../../../../infrastructure/http/hostGate.js';
export function createSciHubTier() {
    return {
        id: 'scihub',
        stage: 'scihub',
        run: trySciHub
    };
}
async function trySciHub(context) {
    if (!context.useSciHub) {
        return { status: 'skipped', message: 'Sci-Hub fallback disabled by useSciHub=false.' };
    }
    const identifier = context.doi || context.title || context.paperId;
    try {
        // At most two at once, whichever mirror (a batch's open-access lane checks three papers at once).
        const path = await sciHubGate.run(() => context.searchers.scihub.downloadPdf(identifier, { savePath: context.savePath }));
        return { status: 'ok', path, message: path };
    }
    catch (error) {
        return { status: 'error', message: error?.message || String(error) };
    }
}
//# sourceMappingURL=scihub.js.map