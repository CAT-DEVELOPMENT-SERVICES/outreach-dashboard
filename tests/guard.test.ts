import { describe, expect, it } from 'vitest'
import { findPersonalData, guardRecord, normalise } from '@/lib/guard'

describe('personal-data guard', () => {
  it('flags personal email addresses but not organisation mailboxes', () => {
    expect(findPersonalData('jane.doe@example.com')).toHaveLength(1)
    expect(findPersonalData('jdoe@example.com')).toHaveLength(1)
    for (const ok of ['info@example.com', 'press@example.fr', 'contact.fr@example.com', 'investor-relations@example.com', 'ir@example.com', 'kontakt@example.de'])
      expect(findPersonalData(ok), ok).toEqual([])
  })

  it('flags addresses outside plain ASCII', () => {
    for (const e of ['jérôme.dupont@exemple.fr', 'jane@exämple.de', 'jane.doe＠example.com', 'jane.doe﹫example.com', 'mailto:jane.doe%40example.com'])
      expect(findPersonalData(e), e).toHaveLength(1)
  })

  it('flags obfuscated addresses', () => {
    for (const e of [
      'max.mustermann(at)firma.de',
      'E-Mail: max.mustermann (at) firma.de',
      'jdoe[at]example.com',
      'jdoe {at} example.com',
      'jane.doe [at] example [dot] com',
      'jane.doe(at)example(dot)co(dot)uk',
      'jane.doe at example.com',
      'jane_doe at example.fr.',
      'jdoe at example dot com',
      'jane @ example.com',
      'jane.doe（at）example.com',
    ])
      expect(findPersonalData(e), e).toHaveLength(1)
  })

  it('allows obfuscated organisation mailboxes and prose with "at"', () => {
    for (const ok of [
      'info(at)firma.de',
      'presse [at] example [dot] fr',
      'contact at example.com',
      'The customer portal at portal.example.com lists tools.',
      'Hosted at cloud.example.net, per the job advert.',
      'Annual report available at www.example.com.',
      'Notes kept at docs.example.com/page',
      'Doe at Example',
      'Opened at 10.30 on 14.12.2026',
    ])
      expect(findPersonalData(ok), ok).toEqual([])
  })

  it('flags phone numbers in common formats', () => {
    for (const p of ['+33 1 23 45 67 89', '06 12 34 56 78', '0044 20 7946 0000', '00 33 6 12 34 56 78', '(0)20 7946 0000', '+1-512-555-0100'])
      expect(findPersonalData(`call ${p}`), p).not.toEqual([])
  })

  it('flags North American, unprefixed international and disguised phone numbers', () => {
    for (const p of [
      '(212) 555-0199',
      '212-555-0199',
      '212.555.0199',
      '212 555 0199',
      '1-212-555-0199',
      '44 20 7946 0958',
      '33 6 12 34 56 78',
      '49.89.1234.5678',
      '＋33 6 12 34 56 78',
      '０６ 12 34 56 78',
      'Tel0612345678',
      'Tél.06 12 34 56 78',
      'Mobile:0612345678',
      'tel:+33612345678',
      'tel:%2B33612345678',
      'Tel212-555-0199',
    ])
      expect(findPersonalData(p), p).toHaveLength(1)
  })

  it('reports one number once', () => {
    expect(findPersonalData('call 212-555-0199 or 44 20 7946 0958')).toHaveLength(2)
    expect(findPersonalData('+1 212-555-0199')).toHaveLength(1)
    expect(findPersonalData('Tel. 06 12 34 56 78')).toHaveLength(1)
  })

  it('does not flag dates, capacities, years, ids or links', () => {
    for (const t of [
      '2026-12-10',
      '2026-12-14',
      '14.12.2026',
      '14/12/2026',
      '1,200 MW IT load',
      'Expected 2027-2029',
      'UF-309 decision of 11 Sep 2026',
      'RCS 552 100 554',
      'C001 P182 J250',
      'https://www.sec.gov/Archives/edgar/data/1297996/000155837024001575/0001558370-24-001575-index.html',
      'https://example.com/doc/0123456789',
      'https://example.com/files/report%20212%20555%200199.pdf',
      '0.5 MW',
      'ICPE 0006512161 (decision 17 Apr 2025)',
    ])
      expect(findPersonalData(t), t).toEqual([])
  })

  it('does not flag company register numbers', () => {
    for (const t of [
      'SIREN 552 100 554',
      'SIRET 552 100 554 00013',
      'N° SIRET : 552 100 554 00013',
      'SIRET 55210055400013',
      '552 100 554 00013',
      'TVA FR 40 552 100 554',
      'VAT BE 0123.456.789',
      'Company number 01234567',
    ])
      expect(findPersonalData(t), t).toEqual([])
  })

  it('does not flag figures, years or postcodes', () => {
    for (const t of [
      '120 MW',
      '1 200 MW',
      '2 x 60 MW IT',
      '10 20 30 40 60 MW',
      '1 200 000 m2',
      '1 200 000 m²',
      '12 500 000 000',
      '1 500 000 000',
      '1.500.000.000',
      '3,450,000,000',
      '120 000 000 kWh a year',
      'Phases in 12 2025 2026 2027',
      'Rooms 101 102 103 104',
      '1 2 3 4 5 6 7 8 9 10',
      '75008 Paris',
      '1050-094 Lisboa',
      'SE-111 22 Stockholm',
      '48.8566 2.3522',
    ])
      expect(findPersonalData(t), t).toEqual([])
  })

  it('flags personal profile links', () => {
    for (const l of [
      'https://www.linkedin.com/in/someone',
      'https://www.linkedin.com/pub/someone/1/2/3',
      'https://www.linkedin.com/mwlite/in/jane-doe',
      'https://www.linkedin.com/profile/view?id=12345',
      'https://fr.linkedin.com/in/someone',
      'https://lnkd.in/abc123',
      'https://www.xing.com/profile/Jane_Doe',
      'https://wa.me/33612345678',
      'https://t.me/janedoe',
      'https://x.com/janedoe',
      'https://twitter.com/janedoe',
      'https://www.facebook.com/jane.doe',
      'https://www.instagram.com/janedoe',
      'https://www.google.com/url?q=https%3A%2F%2Fwww.linkedin.com%2Fin%2Fjane',
      'https://www.google.com/url?q=https%253A%252F%252Fwww.xing.com%252Fprofile%252FJane',
      'https://www.linkedin.com%2Fin%2Fjane',
      'https://www.linkedin.com／in／jane',
    ])
      expect(findPersonalData(l), l).toHaveLength(1)
  })

  it('allows company pages and look-alike hosts', () => {
    for (const ok of [
      'https://www.linkedin.com/company/example',
      'https://www.linkedin.com/showcase/example-data-centres',
      'https://www.xing.com/pages/example',
      'https://www.box.com/s/abc',
      'https://www.netflix.com/title/1',
      'https://www.art.me/gallery',
      'https://example.com/report%E9.pdf',
    ])
      expect(findPersonalData(ok), ok).toEqual([])
  })

  it('normalises fullwidth forms and percent escapes, and survives bad escapes', () => {
    expect(normalise('ｊａｎｅ＠example.com')).toBe('jane@example.com')
    expect(normalise('linkedin.com%2Fin%2Fjane')).toBe('linkedin.com/in/jane')
    expect(normalise('a%252Fb')).toBe('a/b')
    expect(normalise('100%')).toBe('100%')
    expect(normalise('%E9%2F%ZZ')).toBe('%E9/%ZZ')
  })

  it('allows a switchboard only in the company contact route', () => {
    expect(guardRecord('companies', { contact_route: '+33 1 23 45 67 89' })).toEqual([])
    expect(guardRecord('companies', { contact_route: '(212) 555-0199' })).toEqual([])
    expect(guardRecord('companies', { notes: '+33 1 23 45 67 89' })).toHaveLength(1)
    expect(guardRecord('people', { notes: '+33 1 23 45 67 89' })).toHaveLength(1)
    expect(guardRecord('people', { title: '212-555-0199' })).toHaveLength(1)
    // The contact route still refuses a person's address or profile link.
    expect(guardRecord('companies', { contact_route: 'jane.doe(at)example.com' })).toHaveLength(1)
    expect(guardRecord('companies', { contact_route: 'https://x.com/janedoe' })).toHaveLength(1)
  })
})
