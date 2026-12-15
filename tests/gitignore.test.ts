import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

// Research, seed and export files name people. .gitignore keeps every JSON
// file out of git, in any folder and any letter case, with its copies and
// variants, except the project's configuration and the synthetic fixtures it
// lists.

const root = import.meta.dirname + '/..'

function git(args: string[]): { status: number | null; out: string[] } {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  if (r.error) throw r.error
  return { status: r.status, out: r.stdout.split('\n').filter(Boolean) }
}

// The paths git would ignore, whether or not they are tracked.
function ignored(paths: string[]): string[] {
  const r = git(['check-ignore', '--no-index', ...paths])
  expect([0, 1]).toContain(r.status)
  return r.out
}

describe('.gitignore', () => {
  it('ignores JSON files in every folder', () => {
    const files = [
      'combined.json',
      'seed.json',
      'research-2026-12-14.json',
      'outreach-export-2026-12-14.json',
      'docs/research-2026-12-14.json',
      'tests/combined.json',
      'e2e/people.json',
      'scripts/out.json',
      'lib/data.json',
      'app/seed.json',
      'private/a.json',
      'research/a.json',
      'seed/a.json',
    ]
    expect(ignored(files)).toEqual(files)
  })

  it('ignores them in any letter case, and their copies and variants', () => {
    const files = [
      'tests/x.JSON',
      'docs/Research.Json',
      'backup.json.bak',
      'scripts/seed.json.gz',
      'combined.json~',
      'people.jsonl',
      'e2e/people.NDJSON',
      'a.ndjson',
    ]
    expect(ignored(files)).toEqual(files)
  })

  it('keeps the configuration and the synthetic fixtures', () => {
    const kept = [
      'package.json',
      'package-lock.json',
      'tsconfig.json',
      'vercel.json',
      'e2e/fixture.json',
      'e2e/research-fixture.json',
    ]
    expect(ignored(kept)).toEqual([])
  })

  it('ignores no file that is tracked', () => {
    const r = git(['ls-files', '-ci', '--exclude-standard'])
    expect(r.status).toBe(0)
    expect(r.out).toEqual([])
  })
})
