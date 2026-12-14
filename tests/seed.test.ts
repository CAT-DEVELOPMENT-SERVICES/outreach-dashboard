import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { exportData, getState, importData, importResearch } from '@/lib/repo'
import { freshDb } from './helpers'

// Checks a real seed or backup file without committing it:
//   SEED_FILE=/path/to/file.json npm run check:seed
// Optionally adds research files (comma-separated) on top and writes one combined
// dashboard file, so a new deployment needs a single import:
//   SEED_FILE=private/seed.json RESEARCH_FILES=private/a.json,private/b.json SEED_OUT=private/combined.json npm run check:seed
// Files that name people may sit in a checkout only in private/ (ignored by git).
const file = process.env.SEED_FILE
const research = (process.env.RESEARCH_FILES ?? '').split(',').map((s) => s.trim()).filter(Boolean)
const out = process.env.SEED_OUT

describe.skipIf(!file)('seed file', () => {
  it('imports cleanly, passes the personal-data guard and round-trips', async () => {
    const data = JSON.parse(readFileSync(file!, 'utf8'))
    const db = await freshDb()
    try {
      const r = await importData(db, data, 'merge', 'Seed check')
      const s = await getState(db)
      expect(s.companies).toHaveLength(data.companies.length)
      expect(s.people).toHaveLength(data.people.length)
      expect(s.projects).toHaveLength(data.projects.length)
      expect(s.software).toHaveLength(data.software.length)
      expect(s.sources).toHaveLength(data.sources.length)
      expect(r.counts.companies.inserted).toBe(data.companies.length)
      // A second merge changes nothing that the team owns and adds nothing.
      const again = await importData(db, data, 'merge', 'Seed check')
      expect(again.counts.companies.inserted).toBe(0)
      console.log('seed counts', Object.fromEntries(Object.entries(r.counts).map(([k, v]) => [k, v.inserted])))

      for (const path of research) {
        const rr = await importResearch(db, JSON.parse(readFileSync(path, 'utf8')), 'Initial research')
        console.log('research', path, {
          created: rr.companies.created.length,
          matched: rr.companies.matched.length,
          ...rr.added,
          skipped_duplicates: rr.skipped_duplicates,
          skipped_unnamed: rr.skipped_unnamed,
        })
      }

      const dump = await exportData(db)
      const after = await getState(db)
      expect(dump.companies).toHaveLength(after.companies.length)
      if (out) {
        // The combined file must itself load into an empty database.
        const check = await freshDb()
        try {
          const rc = await importData(check, dump, 'merge', 'Seed check')
          expect(rc.counts.companies.inserted).toBe(dump.companies.length)
          expect(rc.counts.people.inserted).toBe(dump.people.length)
        } finally {
          await check.close()
        }
        // A starting file carries research only: no contact log, no activity history.
        const { activity, ...rest } = dump
        void activity
        writeFileSync(out, JSON.stringify({ ...rest, interactions: [] }, null, 1))
        console.log('combined counts', {
          companies: dump.companies.length,
          people: dump.people.length,
          projects: dump.projects.length,
          software: dump.software.length,
          sources: dump.sources.length,
        })
      }
    } finally {
      await db.close()
    }
  })
})
