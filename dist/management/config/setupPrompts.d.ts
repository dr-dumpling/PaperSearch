/** What `paper-search setup` asks by default, in this order: the keys most worth having, each with why. */
import type { ConfigKey } from "../../config/ConfigService.js";
export interface SetupPrompt {
    key: ConfigKey;
    label: string;
    secret: boolean;
}
export declare const DEFAULT_SETUP_PROMPTS: SetupPrompt[];
//# sourceMappingURL=setupPrompts.d.ts.map