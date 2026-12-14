import { describe, expect, it } from 'vitest'
import { findPersonalData, guardRecord } from '@/lib/guard'

describe('personal-data guard', () => {
  it('flags personal email addresses but not organisation mailboxes', () => {
    expect(findPersonalData('jane.doe@example.com')).toHaveLength(1)
    expect(findPersonalData('jdoe@example.com')).toHaveLength(1)
    for (const ok of ['info@example.com', 'press@example.fr', 'contact.fr@example.com', 'investor-relations@example.com', 'ir@example.com', 'kontakt@example.de'])
      expect(findPersonalData(ok), ok).toEqual([])
  })

  it('flags phone numbers in common formats', () => {
    for (const p of ['+33 1 23 45 67 89', '06 12 34 56 78', '0044 20 7946 0000', '00 33 6 12 34 56 78', '(0)20 7946 0000', '+1-512-555-0100'])
      expect(findPersonalData(`call ${p}`), p).not.toEqual([])
  })

  it('does not flag dates, capacities, years, ids or links', () => {
    for (const t of [
      '2026-12-10',
      '1,200 MW IT load',
      'Expected 2027-2029',
      'UF-309 decision of 11 Sep 2026',
      'RCS 552 100 554',
      'C001 P182 J250',
      'https://www.sec.gov/Archives/edgar/data/1297996/000155837024001575/0001558370-24-001575-index.html',
      'https://example.com/doc/0123456789',
      '0.5 MW',
      'ICPE 0006512161 (decision 17 Apr 2025)',
    ])
      expect(findPersonalData(t), t).toEqual([])
  })

  it('flags personal profile links', () => {
    expect(findPersonalData('https://www.linkedin.com/in/someone')).toHaveLength(1)
    expect(findPersonalData('https://www.linkedin.com/company/example')).toEqual([])
  })

  it('allows a switchboard only in the company contact route', () => {
    expect(guardRecord('companies', { contact_route: '+33 1 23 45 67 89' })).toEqual([])
    expect(guardRecord('companies', { notes: '+33 1 23 45 67 89' })).toHaveLength(1)
    expect(guardRecord('people', { notes: '+33 1 23 45 67 89' })).toHaveLength(1)
  })
})
