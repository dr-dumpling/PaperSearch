/**
 * The backend as a wheel, packed by PaperSearch itself from the package's school/ (user, 2026-12-05): uv then only
 * unpacks it, and nothing is built on the user's computer. A build there (setuptools through uv) wrote and deleted
 * hundreds of temporary files, which an AI tool's sandbox stopped halfway. The backend is pure Python, so the wheel
 * is a zip of its sources with their metadata, the same on every system. It is what setuptools makes of
 * pyproject.toml (tests/services/schoolWheel.test.ts holds the two together); pyproject is read with a parser of the
 * TOML it uses, which stops at anything else rather than guess.
 */
export interface PackedWheel {
    file: string;
    /** The distribution's name as pyproject gives it (paper-search-school). */
    name: string;
    version: string;
}
type Toml = string | number | boolean | Toml[] | {
    [key: string]: Toml;
};
type Table = {
    [key: string]: Toml;
};
export declare function packSchoolWheel(schoolDir: string, outDir: string): PackedWheel;
/**
 * TOML as pyproject.toml writes it: tables, dotted and quoted keys, basic and literal strings on one line, arrays
 * over several lines, inline tables, booleans and plain numbers. Anything else (multi-line strings, arrays of
 * tables, dates) stops it with the line it is on.
 */
export declare function parseToml(source: string): Table;
/** The prebuilt wheels the package carries (school/vendor): name and file, the name as pip writes it. */
export declare function vendoredWheels(dir: string): Array<{
    name: string;
    file: string;
}>;
export {};
//# sourceMappingURL=wheel.d.ts.map