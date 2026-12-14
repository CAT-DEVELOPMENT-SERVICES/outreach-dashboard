import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { exportData, getState, importData } from '@/lib/repo'
import { freshDb } from './helpers'

// Checks a real seed or backup file without committing it:
//   SEED_FILE=/path/to/file.json npx vitest run tests/seed.test.ts
const file = process.env.SEED_FILE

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
      const dump = await exportData(db)
      expect(dump.companies).toHaveLength(data.companies.length)
      console.log('seed counts', Object.fromEntries(Object.entries(r.counts).map(([k, v]) => [k, v.inserted])))
    } finally {
      await db.close()
    }
  })
})
