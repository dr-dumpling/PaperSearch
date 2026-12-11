import type { CapabilityProfile } from "../capability-profile/index.js";
import type { SkillDiffResult, SkillLocation, WorkBuddySkill } from "../skills/index.js";
interface DoctorReportInput {
    config: {
        path: string;
        configured: number;
        missing: string[];
        entries: Array<{
            key: string;
            configured: boolean;
            source: string;
            value: string;
            savedButOverridden?: string;
        }>;
        /** Keys whose saved value the shell's environment wins over (ConfigService.environmentOverrides). */
        environmentOverrides?: string[];
    };
    capabilityProfile: CapabilityProfile;
    platformStatus: any;
    school?: {
        installed: boolean;
        complete: boolean;
        enabled: boolean;
        notes: string[];
    };
    /** ``version``: this command's, which a newer Skill copy is told apart from. */
    skills?: {
        autoUpdate: boolean;
        locations: SkillLocation[];
        workbuddy?: WorkBuddySkill;
        error?: string;
        version?: string;
    };
    /** The PaperSearch copies on the PATH (selfUpdate.installedCopies): more than one is said. */
    copies?: Array<{
        command: string;
        version: string;
        root?: string;
    }>;
    /** Installed with WorkBuddy's own Node.js: the note saying it works in WorkBuddy alone. */
    workBuddyNode?: string;
    /** Its move to the system's Node.js: WorkBuddy's npm, and the system's when there is one (workbuddy.ts). */
    workBuddyMove?: {
        workBuddyNpm: string;
        systemNpm?: string;
        systemNodeVersion?: string;
    };
    /** Running from a source checkout (config/sourceCheckout.ts): where, and which of its switches were turned on by hand. */
    sourceCheckout?: {
        path: string;
        on: string[];
    };
    /** How search and open downloads connect (cli.ts networkReport). */
    network?: {
        route: "direct" | "proxy";
        proxy?: string;
        from?: string;
        noProxy?: boolean;
        unreachable?: string[];
    };
}
export declare function renderDoctorTextReport(report: DoctorReportInput): string;
export declare function renderSkillDiffTextReport(report: SkillDiffResult): string;
/** 联网方式: one line saying how search and open downloads connect (user 2026-12-07). */
export declare function networkLine(network: NonNullable<DoctorReportInput["network"]>): string;
/** 开发版: a source checkout, which changes nothing installed by default (user 2026-12-07). */
export declare function sourceCheckoutLine(checkout: NonNullable<DoctorReportInput["sourceCheckout"]>): string;
export {};
//# sourceMappingURL=index.d.ts.map