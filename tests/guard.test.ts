import { describe, expect, it } from 'vitest'
import { findPersonalData, guardRecord, normalise } from '@/lib/guard'

describe('personal-data guard', () => {
  it('flags personal email addresses but not organisation mailboxes', () => {
    expect(findPersonalData('jane.doe@example.com')).toHaveLength(1)
    expect(findPersonalData('jdoe@example.com')).toHaveLength(1)
    for (const ok of ['info@example.com', 'press@example.fr', 'contact.fr@example.com', 'investor-relations@example.com', 'ir@example.com', 'kontakt@example.de'])
      expect(findPersonalData(ok), ok).toEqual([])
  })

  it('reads a role word followed by a personal name as a personal address', () => {
    for (const e of [
      'office.max.mustermann@firma.de',
      'team.jane.doe@example.com',
      'sales-jane.doe@example.com',
      'info.jane@example.com',
      'contact+jane.doe@example.com',
      'office.max.mustermann(at)firma(punkt)de',
    ])
      expect(findPersonalData(e), e).toHaveLength(1)
    // Role words, regions, two-letter codes and numbers may follow.
    for (const ok of [
      'press.office@example.com',
      'investor.relations@example.com',
      'sales-uk@example.com',
      'info.de.emea@example.com',
      'contact_us@example.com',
      'support-24@example.com',
      'info(at)firma(punkt)de',
    ])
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
      // A post link carries its author's profile name.
      'https://www.linkedin.com/posts/jane-doe-1234_activity-7000',
      'https://de.linkedin.com/posts/acme-data-centres_news-activity-7001',
    ])
      expect(findPersonalData(l), l).toHaveLength(1)
  })

  it('allows company pages and look-alike hosts', () => {
    for (const ok of [
      'https://www.linkedin.com/company/example',
      'https://www.linkedin.com/showcase/example-data-centres',
      'https://www.linkedin.com/feed/update/urn:li:activity:7000000000000000000',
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

  it('reads dashes and invisible characters as displayed', () => {
    // Non-breaking hyphen (U+2011), hyphen (U+2010), figure dash (U+2012), en
    // dash (U+2013), minus sign (U+2212); zero-width space, non-joiner and
    // joiner (U+200B to U+200D), word joiner (U+2060), soft hyphen (U+00AD).
    for (const p of [
      '+1\u2011212\u2011555\u20110199',
      '+33 6\u201112\u201134\u201156\u201178',
      '06\u201112\u201134\u201156\u201178',
      '+44 20\u20137946\u20130958',
      '+1\u2212212\u2212555\u22120199',
      '+1\u2012212\u2012555\u20120199',
      '212\u2010555\u20100199',
      '+33 6 12\u200B34 56 78',
      '06 12\u00AD34 56 78',
      'tel:%2B33%E2%80%91612345678',
    ])
      expect(findPersonalData(p), p).toHaveLength(1)
    for (const e of ['jane.doe\u200B@example.com', 'jane.doe\u00AD@example.com', 'jane\u200C.doe\u200D@exam\u2060ple.com', 'jane.doe%E2%80%8B@example.com'])
      expect(findPersonalData(e), e).toEqual([expect.stringMatching(/personal email/)])
    expect(findPersonalData('https://www.linkedin.com/in\u200B/jane-doe')).toEqual(['a personal profile link (linkedin.com/in/...)'])
    expect(findPersonalData('Mobile +33 6\u201112\u201134\u201156\u201178, jane.doe\u200B@example.com')).toHaveLength(2)
    expect(normalise('a\u200Bb\u00ADc\uFEFFd')).toBe('abcd')
    expect(normalise('1\u20112\u20133\u20144\u22125\uFE636\uFF0D7')).toBe('1-2-3-4-5-6-7')
  })

  it('still allows ranges and figures written with typographic dashes', () => {
    for (const t of ['Expected 2027\u20132029', 'Phases 1\u20133', 'Rooms 101\u2013104', 'Opened in 2025 \u2013 2026', '14\u201316 Dec 2026', '1\u2009200 MW', 'SIRET 552\u00A0100\u00A0554\u00A000013', 'Lot 12\u200B'])
      expect(findPersonalData(t), t).toEqual([])
  })

  it('flags every WhatsApp and Telegram chat link', () => {
    for (const l of [
      'https://api.whatsapp.com/send?phone=33612345678',
      'https://api.whatsapp.com/send/?phone=33612345678&text&type=phone_number',
      'https://web.whatsapp.com/send?phone=33612345678',
      'whatsapp://send?phone=33612345678',
      'https://telegram.me/janedoe',
      'https://telegram.dog/janedoe',
      'tg://resolve?domain=janedoe',
    ]) {
      expect(findPersonalData(l), l).toEqual([expect.stringMatching(/personal profile link/)])
      expect(guardRecord('people', { evidence: l }), l).toHaveLength(1)
    }
    expect(findPersonalData('https://www.notwhatsapp.com/send')).toEqual([])
  })

  it('flags LinkedIn Sales Navigator and Recruiter links to a person', () => {
    for (const l of [
      'https://www.linkedin.com/sales/lead/ACwAAA1BcDe,NAME_SEARCH,xyz',
      'https://www.linkedin.com/sales/people/ACwAAA1BcDe',
      'https://www.linkedin.com/talent/profile/AEMAAA1BcDe',
      'https://www.linkedin.com/recruiter/profile/123456',
      'https://www.linkedin.com/talent/hire/123/discover/recruiterSearch/profile/AEMAAA1BcDe',
    ])
      expect(findPersonalData(l), l).toEqual([expect.stringMatching(/personal profile link \(linkedin\.com\//)])
    for (const ok of ['https://www.linkedin.com/sales/company/1234', 'https://www.linkedin.com/talent/jobs'])
      expect(findPersonalData(ok), ok).toEqual([])
  })

  it('flags account links on other networks', () => {
    for (const l of [
      'https://medium.com/@janedoe',
      'https://about.me/janedoe',
      'https://www.tiktok.com/@janedoe',
      'https://www.threads.net/@janedoe',
      'https://www.threads.com/@janedoe',
      'https://bsky.app/profile/janedoe.bsky.social',
      'https://www.youtube.com/@janedoe',
      'https://www.youtube.com/channel/UC123',
      'https://www.youtube.com/c/JaneDoe',
      'https://www.youtube.com/user/janedoe',
    ])
      expect(findPersonalData(l), l).toEqual([expect.stringMatching(/personal profile link/)])
    for (const ok of ['https://www.youtube.com/watch?v=abc123', 'https://medium.com/example-blog/post-1', 'https://www.art.me/gallery'])
      expect(findPersonalData(ok), ok).toEqual([])
  })

  it('flags a number after a phone label whatever its first digit', () => {
    for (const p of [
      'Tel: 2125550199',
      'Phone: 33612345678',
      'Mobile 447700900123',
      'Phone no. 33 612 345 678',
      'Tel.-Nr.: 4930123456',
      'Telefon 49 30 1234567',
      'Handy: 4915112345678',
      'Fax:2125550199',
    ])
      expect(findPersonalData(p), p).toHaveLength(1)
    // Too short to be a number, or not a number at all.
    for (const ok of ['Phone 2026 2027', 'ph 7.5', 'GSM 900 1800 MHz', 'GSM 900 1800 2100 MHz', 'Tel 12345678', 'Phones 2125550199 units'])
      expect(findPersonalData(ok), ok).toEqual([])
    expect(guardRecord('companies', { contact_route: 'Tel: 2125550199' })).toEqual([])
  })

  it('splits two numbers written together', () => {
    expect(findPersonalData('Tel. 01 23 45 67 89 / 06 12 34 56 78')).toHaveLength(2)
    expect(findPersonalData('Tel: 2125550199 / 2125550198')).toHaveLength(2)
    expect(findPersonalData('0612345678 - 0612345679')).toHaveLength(2)
    expect(findPersonalData('0612345678-0612345679')).toHaveLength(2)
    expect(findPersonalData('0612345678\u20130612345679 / 2026')).toHaveLength(2)
    // A list of codes and a pair of ICPE ids stay allowed.
    for (const ok of ['Lots 01 02 03 04 05 06 07 08 09 10 11 12', 'ICPE 0006512161 / 0006512162', '01/02/03/04/05/06/07/08/09/10', 'Ref 0012-3456-7890-1234'])
      expect(findPersonalData(ok), ok).toEqual([])
  })

  it('flags German and French written-out addresses', () => {
    for (const e of [
      'max.mustermann(at)firma(punkt)de',
      'max.mustermann [at] firma [punkt] de',
      'jean.dupont(arobase)societe.fr',
      'jean.dupont [arobase] societe [point] fr',
      'jean.dupont [at] societe [point] fr',
      'jane.doe[@]example.com',
      'jane.doe(@)example.com',
      'jane.doe { @ } example { punkt } com',
    ])
      expect(findPersonalData(e), e).toEqual([expect.stringMatching(/personal email/)])
    for (const ok of [
      'info(at)firma(punkt)de',
      'presse [at] example [point] fr',
      'contact(arobase)societe.fr',
      'the point at issue',
      'jane.doe at example point com',
      'Voir le point (point) de livraison',
    ])
      expect(findPersonalData(ok), ok).toEqual([])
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
