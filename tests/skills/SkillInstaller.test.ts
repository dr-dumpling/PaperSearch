import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import {
  defaultSkillTargetIds,
  diffSkillTargets,
  installSkillTargets,
  parseSkillTargets,
  statusSkillTargets,
  workBuddySkillCopy
} from '../../src/skills/SkillInstaller.js';

describe('SkillInstaller', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'paper-search-skill-test-'));
  });

  afterEach(() => {
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it('selects agents by default when the shared skill root exists', () => {
    expect(defaultSkillTargetIds(tempRoot)).toEqual(['codex', 'claude', 'cursor']);
    installSkillTargets(['agents'], { skillsRoot: tempRoot });
    expect(defaultSkillTargetIds(tempRoot)).toEqual(['agents']);
  });

  it("adds no copy by default when WorkBuddy's skill marketplace has the Skill", () => {
    const workBuddy = join(tempRoot, '.workbuddy', 'skills', 'papersearch');
    mkdirSync(join(tempRoot, '.workbuddy', 'skills', 'other'), { recursive: true });
    writeFileSync(join(tempRoot, '.workbuddy', 'skills', 'other', 'SKILL.md'), '---\nname: other\nversion: 1.0.0\n---\n');
    expect(workBuddySkillCopy(tempRoot)).toBeUndefined();
    mkdirSync(workBuddy, { recursive: true });
    writeFileSync(join(workBuddy, 'SKILL.md'), '---\nname: papersearch\nversion: 0.9.1\ndisplay_name: 论文搜索\n---\n');
    expect(workBuddySkillCopy(tempRoot)).toEqual({ path: workBuddy, version: '0.9.1' });
    expect(defaultSkillTargetIds(tempRoot)).toEqual([]);
    expect(parseSkillTargets('', tempRoot)).toEqual([]);
    // a tool named still gets it, and a copy installed elsewhere is still the default
    expect(parseSkillTargets('claude', tempRoot)).toEqual(['claude']);
    installSkillTargets(['claude'], { skillsRoot: tempRoot });
    expect(defaultSkillTargetIds(tempRoot)).toEqual(['claude']);
  });

  it('defaults to the copies already installed, one target per directory', () => {
    // `npx skills add -g` keeps the Skill in ~/.agents/skills and links Claude Code's folder to it
    // (2026-11-10): updating without --targets must not add a second copy anywhere.
    installSkillTargets(['agents'], { skillsRoot: tempRoot });
    mkdirSync(join(tempRoot, '.claude', 'skills'), { recursive: true });
    symlinkSync(
      join(tempRoot, '.agents', 'skills', 'paper-search'),
      join(tempRoot, '.claude', 'skills', 'paper-search'),
      'junction'
    );
    expect(defaultSkillTargetIds(tempRoot)).toEqual(['agents']);
    expect(parseSkillTargets('', tempRoot)).toEqual(['agents']);

    const claudeOnly = join(tempRoot, 'claude-only');
    installSkillTargets(['claude'], { skillsRoot: claudeOnly });
    mkdirSync(join(claudeOnly, '.agents', 'skills'), { recursive: true });
    expect(defaultSkillTargetIds(claudeOnly)).toEqual(['claude']);
  });

  it('parses aliases, all targets, and skip targets', () => {
    expect(parseSkillTargets('agent,claude-code', tempRoot)).toEqual(['agents', 'claude']);
    expect(parseSkillTargets('skip', tempRoot)).toEqual([]);
    expect(parseSkillTargets('all', tempRoot)).toEqual([
      'agents',
      'codex',
      'claude',
      'cursor',
      'gemini',
      'antigravity'
    ]);
    expect(() => parseSkillTargets('unknown', tempRoot)).toThrow('Unknown skill target');
  });

  it('installs bundled skill files, preserves extra files, and detects stale managed files', () => {
    const missing = statusSkillTargets(['agents'], { skillsRoot: tempRoot });
    expect(missing.targets[0].status).toBe('missing');

    const installed = installSkillTargets(['agents'], { skillsRoot: tempRoot });
    expect(installed.ok).toBe(true);
    const skillFile = join(tempRoot, '.agents', 'skills', 'paper-search', 'SKILL.md');
    expect(existsSync(skillFile)).toBe(true);

    const extraFile = join(tempRoot, '.agents', 'skills', 'paper-search', 'NOTES.md');
    writeFileSync(extraFile, 'local note\n');
    const extraStatus = statusSkillTargets(['agents'], { skillsRoot: tempRoot });
    expect(extraStatus.targets[0].status).toBe('extra_files');
    expect(extraStatus.targets[0].extraFiles).toEqual(['NOTES.md']);

    writeFileSync(skillFile, `${readFileSync(skillFile, 'utf8')}\nlocal edit\n`);
    const staleStatus = statusSkillTargets(['agents'], { skillsRoot: tempRoot });
    expect(staleStatus.targets[0].status).toBe('stale');
    expect(staleStatus.targets[0].staleFiles).toEqual(['SKILL.md']);

    const updated = installSkillTargets(['agents'], { skillsRoot: tempRoot });
    expect(updated.status.targets[0].status).toBe('extra_files');
    expect(existsSync(extraFile)).toBe(true);
  });

  it("moves away the files an earlier version left, keeping the user's own", () => {
    // Renamed files stayed behind after updates (user, 2026-11-18): the list a copy keeps of the files
    // it was given tells them from the user's; files shipped before that list are known by name.
    const source = join(tempRoot, 'bundled');
    mkdirSync(join(source, 'references'), { recursive: true });
    writeFileSync(join(source, 'SKILL.md'), 'skill\n');
    writeFileSync(join(source, 'references', 'old.md'), 'old\n');
    installSkillTargets(['agents'], { skillsRoot: tempRoot, sourceRoot: source });
    const dest = join(tempRoot, '.agents', 'skills', 'paper-search');
    writeFileSync(join(dest, 'NOTES.md'), 'mine\n');
    writeFileSync(join(dest, 'references', 'carsi-setup.md'), 'from 0.5\n');
    rmSync(join(source, 'references', 'old.md'));
    writeFileSync(join(source, 'references', 'new.md'), 'new\n');

    expect(statusSkillTargets(['agents'], { skillsRoot: tempRoot, sourceRoot: source }).targets[0]).toMatchObject({
      status: 'stale', retiredFiles: ['references/carsi-setup.md', 'references/old.md'], extraFiles: ['NOTES.md'] });

    const backup = join(tempRoot, 'backup');
    const result = installSkillTargets(['agents'], { skillsRoot: tempRoot, sourceRoot: source, backupDir: backup });
    expect(result.installed[0].retired).toEqual(['references/carsi-setup.md', 'references/old.md']);
    expect(result.backupDir).toBe(backup);
    expect(readFileSync(join(backup, 'agents', 'references', 'old.md'), 'utf8')).toBe('old\n');
    expect(readFileSync(join(backup, 'agents', 'references', 'carsi-setup.md'), 'utf8')).toBe('from 0.5\n');
    expect(existsSync(join(dest, 'references', 'old.md'))).toBe(false);
    expect(existsSync(join(dest, 'references', 'carsi-setup.md'))).toBe(false);
    expect(readFileSync(join(dest, 'NOTES.md'), 'utf8')).toBe('mine\n');
    expect(result.status.targets[0]).toMatchObject({ status: 'extra_files', retiredFiles: [], extraFiles: ['NOTES.md'] });
  });

  it('diffs only managed files and lists extra file names without reading their contents', () => {
    const installed = installSkillTargets(['agents'], { skillsRoot: tempRoot });
    expect(installed.ok).toBe(true);

    const skillFile = join(tempRoot, '.agents', 'skills', 'paper-search', 'SKILL.md');
    writeFileSync(skillFile, `${readFileSync(skillFile, 'utf8')}\nlocal managed edit\n`);
    writeFileSync(join(tempRoot, '.agents', 'skills', 'paper-search', 'LOCAL_SECRET.md'), 'SECRET=do-not-print\n');

    const diff = diffSkillTargets(['agents'], { skillsRoot: tempRoot });
    const target = diff.targets[0];
    const text = JSON.stringify(diff);

    expect(target.status).toBe('stale');
    expect(target.staleFiles).toEqual(['SKILL.md']);
    expect(target.extraFiles).toEqual(['LOCAL_SECRET.md']);
    expect(target.managedFiles.find(file => file.file === 'SKILL.md')?.diff).toContain('-local managed edit');
    expect(text).toContain('LOCAL_SECRET.md');
    expect(text).not.toContain('do-not-print');
  });
});
