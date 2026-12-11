// PaperSearch as a DeepSeek Harness (DSH) plugin. dsh/cordis.patch.yml mounts this host plugin, which offers the
// package's Skills (skills/<name>/SKILL.md) to DSH sessions the way DSH's own bundled skills are offered
// (@deepseek-ai/dsh-skill-office). DSH loads it in its own process: Node's built-in modules only, no command-line code.
import { readdir, readFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The package's skills folder. */
export const SKILLS_ROOT = fileURLToPath(new URL('../skills/', import.meta.url));
const PROVIDER = 'papersearch';
/** DSH's rank for skills a plugin brings along (BUNDLED_SKILL_RANK of @deepseek-ai/dsh-skill). */
const BUNDLED_RANK = 600;
const INVOCATION = { modelInvocable: true, userInvocable: true };
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const name = 'papersearch-skills';
export const inject = ['skills'];

/**
 * `{ name, description, content }` of a SKILL.md (content without the frontmatter), or undefined without one.
 * Reads the frontmatter forms the Skill uses: `key: value`, quoted values, and `|` or `>` blocks.
 */
export function parseSkill(raw) {
  const head = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
  if (!head) return undefined;
  const lines = head[1].split(/\r?\n/);
  const fields = {};
  for (let i = 0; i < lines.length; i++) {
    const field = /^([\w-]+):[ \t]*(.*?)[ \t]*$/.exec(lines[i]);
    if (!field) continue;
    let value = field[2];
    const block = /^([|>])([+-]?)$/.exec(value);
    if (block) {
      const body = [];
      while (i + 1 < lines.length && (lines[i + 1].trim() === '' || /^[ \t]/.test(lines[i + 1]))) body.push(lines[++i]);
      while (body.length && body[body.length - 1].trim() === '') body.pop();
      const indent = Math.min(...body.map((line) => (line.trim() ? /^ */.exec(line)[0].length : Infinity)));
      const text = body.map((line) => line.slice(indent)).join('\n');
      value = (block[1] === '|' ? text : text.replace(/\n(\n*)/g, (_, blank) => blank || ' ')) + (block[2] === '-' ? '' : '\n');
    } else if (/^'.*'$/.test(value)) {
      value = value.slice(1, -1).replaceAll("''", "'");
    } else if (/^".*"$/.test(value)) {
      value = JSON.parse(value);
    }
    fields[field[1]] = value;
  }
  const description = typeof fields.description === 'string' ? fields.description.trim() : '';
  if (typeof fields.name !== 'string' || !SKILL_NAME.test(fields.name) || !description) return undefined;
  return { name: fields.name, description, content: raw.slice(head[0].length).trim() };
}

/** Register the `papersearch` skill provider on `ctx.skills`. */
export function apply(ctx) {
  async function read(file, signal) {
    try {
      const skill = parseSkill(await readFile(file, { encoding: 'utf8', signal }));
      if (skill) return skill;
      ctx.logger.warn(`papersearch: ${file} has no usable name and description`);
    } catch (error) {
      if (signal?.aborted) throw error;
      ctx.logger.warn(`papersearch: cannot read ${file}: ${error}`);
    }
    return undefined;
  }

  ctx.skills.registerProvider((control) => ({
    name: PROVIDER,
    async list(options = {}) {
      const candidates = [];
      for (const entry of await readdir(SKILLS_ROOT, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const directory = join(SKILLS_ROOT, entry.name);
        const file = join(directory, 'SKILL.md');
        const skill = await read(file, options.signal);
        if (!skill) continue;
        candidates.push({
          name: skill.name, description: skill.description, invocation: INVOCATION,
          provider: PROVIDER, source: 'bundled', rank: BUNDLED_RANK,
          resourceBase: { kind: 'directory', path: directory.split(sep).join('/') }, locator: file,
        });
      }
      return candidates;
    },
    async get(candidate, options = {}) {
      const skill = await read(candidate.locator, options.signal);
      if (skill?.name !== candidate.name) {
        control.invalidate();
        return undefined;
      }
      const { rank: _rank, locator: _locator, ...summary } = candidate;
      return { ...summary, description: skill.description, content: skill.content };
    },
  }));
}
