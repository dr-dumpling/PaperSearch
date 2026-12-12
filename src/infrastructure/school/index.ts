import { SchoolBackendClient } from "./SchoolBackendClient.js";
import { getConfigValue } from "../../config/ConfigService.js";
import type { SchoolBackend } from "./types.js";

/** The configured backend, or the one at ``command`` (a fresh install's self-check). */
/** ``command``, else the configured backend as it is when a process starts. */
export function createSchoolBackend(command?: string): SchoolBackend {
  return new SchoolBackendClient({
    command: command || (() => getConfigValue("PAPER_SEARCH_SCHOOL_EXECUTABLE")),
  });
}

export {
  browserProfileInUse,
  DOWNLOAD_LOCK_FILE,
  isStaleDownloadLock,
  LEGACY_SCHOOL_DATA_DIR,
  paperSearchDataHome,
  markdownProEntry,
  resolveDefaultSchoolProfileDir,
  SCHOOL_BACKEND_UTF8_ENV,
  schoolLoginEnv,
  takeDownloadLock,
} from "./SchoolBackendClient.js";

export { blockedBySite, blockedUntriedDetails, type BlockedUntried, CHALLENGE_TYPE_LABELS, CHROME_BLOCKED_HINT, CHROME_SANDBOX_BLOCKED,
  schoolAttemptDetails, schoolShortReason, stoppedNote,
  schoolReasonDetail, schoolReasonWithDetail, supplementShortReason, transferReason, unrecognisedVerification } from "./SchoolAttempt.js";
export { backendBaseEnvironment } from "./StdioRpcClient.js";
export { autoSignInSchools } from "./savedSignIns.js";
export { languageOf, systemLanguage, systemLocale, WINDOW_LANGUAGES, windowLanguage, type SystemProbe, type WindowLanguage } from "./windowLanguage.js";
export { errorDetail } from "./SchoolResultNormalizer.js";
export { CNKI_CONDITION_FIELDS, CNKI_DEGREES, CNKI_FIELDS, CNKI_MAX_CONDITIONS, CNKI_MAX_PAGES, CNKI_OPERATORS, CNKI_TYPES,
  isCnkiId } from "./cnki.js";
export type { CnkiCondition, CnkiField, CnkiRecord, CnkiSearchOutcome, CnkiSearchRequest, CnkiType } from "./cnki.js";
export { SCHOOL_UPDATE_NEEDED, SCHOOL_UPDATE_NEEDED_MESSAGE } from "./types.js";

export type {
  SchoolBackend,
  SchoolBatchLater,
  SchoolBatchPaper,
  SchoolBatchPapers,
  SchoolBatchPosition,
  SchoolBatchResults,
  SchoolBatchUpdate,
  SchoolBatchRequests,
  SchoolHeldPublisher,
  SchoolHourlyHold,
  SchoolTurn,
  SchoolDownloadRequest,
  SchoolInvocationOutcome,
  SchoolProgress,
  SchoolReadiness,
  SchoolReadinessState,
  SchoolParallel,
} from "./types.js";
export type { SchoolProgressStage } from "./SchoolProgress.js";
