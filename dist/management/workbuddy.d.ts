/**
 * A PaperSearch installed with WorkBuddy's own Node.js (~/.workbuddy/binaries/node/, the npm an `npm install -g`
 * inside WorkBuddy finds first): its command is on WorkBuddy's PATH alone, so other AI tools and terminals do not
 * find it (2026-12-07; that folder is not on the login shell's PATH).
 */
export declare function installedWithWorkBuddyNode(packageRoot: string): boolean;
export declare const WORKBUDDY_NODE_NOTE: string;
/** The npm of WorkBuddy's Node.js a package under it was installed with ("" when ``packageRoot`` is not under it). */
export declare function workBuddyNpm(packageRoot: string, platform?: NodeJS.Platform): string;
export interface SystemNode {
    node: string;
    npm: string;
    version: string;
}
/**
 * A Node.js 22 or newer on this computer that is not WorkBuddy's: the PATH's first, then where its installers put
 * it. Its npm installs PaperSearch where every AI tool and terminal finds it (2026-12-08).
 */
export declare function findSystemNode(options?: {
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    home?: string;
    exists?: (path: string) => boolean;
    version?: (node: string) => string;
}): SystemNode | undefined;
/** What doctor and setup give for moving a PaperSearch out of WorkBuddy's Node.js: the two npm commands' npm. */
export declare function workBuddyMove(packageRoot: string): {
    workBuddyNpm: string;
    systemNpm?: string;
    systemNodeVersion?: string;
};
//# sourceMappingURL=workbuddy.d.ts.map