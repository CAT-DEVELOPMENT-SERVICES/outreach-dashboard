import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mutate } from 'swr'
import type { KeyedMutator } from 'swr'
import { cache } from 'swr/_internal'
import {
  POLL_MS,
  RETRY_MAX_MS,
  clockTime,
  dashboardActions,
  liveLabel,
  optimisticCompanyPatch,
  retryDelay,
} from '@/lib/client'
import type { Company, DashboardState } from '@/lib/types'

// The browser data layer, run in Node against SWR's own cache and mutate, with
// fetch replaced by requests the test answers one at a time.

const KEY = '/api/state'

const company = (id: string, name: string): Company => ({ id, name, stage: 'need_to_contact' }) as Company

function sample(): DashboardState {
  return {
    version: 1,
    companies: [company('C001', 'Alpha Test'), company('C002', 'Beta Test')],
    people: [],
    projects: [],
    software: [],
    sources: [],
    interactions: [],
    activity: [],
  }
}

// The cache mutator for /api/state, as useSWR hands it to the dashboard.
const bound = ((...args: unknown[]) => (mutate as (...a: unknown[]) => Promise<unknown>)(KEY, ...args)) as KeyedMutator<DashboardState>

const shown = () => (cache.get(KEY)?.data as DashboardState).companies.map((c) => [c.id, c.stage])

// Each request waits until the test answers it.
let pending: { method: string; url: string; body: unknown; answer: (status?: number) => void }[] = []
beforeEach(async () => {
  pending = []
  vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : undefined
    return new Promise<Response>((resolve) => {
      pending.push({
        method: init.method ?? 'GET',
        url,
        body,
        answer: (status = 200) =>
          resolve(new Response(JSON.stringify(status === 200 ? { ok: true, ...body } : { error: 'Refused.' }), { status })),
      })
    })
  })
  await mutate(KEY, sample(), { revalidate: false })
})
afterEach(() => {
  vi.unstubAllGlobals()
  cache.delete(KEY)
})

const tick = () => new Promise((r) => setTimeout(r, 0))

describe('optimistic company edits (data-5, ux-2)', () => {
  it('build on the data on screen, so a second edit while the first saves keeps both in view', async () => {
    const actions = dashboardActions(bound)
    const first = actions.moveCompany('C001', 'contacted')
    await tick()
    const second = actions.moveCompany('C002', 'follow_up')
    await tick()
    expect(shown()).toEqual([
      ['C001', 'contacted'],
      ['C002', 'follow_up'],
    ])
    expect(pending.map((p) => `${p.method} ${p.url}`)).toEqual(['PATCH /api/companies/C001', 'PATCH /api/companies/C002'])

    // The first save returns while the second is still on its way.
    pending[0].answer()
    await first
    expect(shown()).toEqual([
      ['C001', 'contacted'],
      ['C002', 'follow_up'],
    ])
    pending[1].answer()
    await second
    expect(shown()).toEqual([
      ['C001', 'contacted'],
      ['C002', 'follow_up'],
    ])
  })

  it('a failed edit, the only one saving, goes back to the stored value', async () => {
    const actions = dashboardActions(bound)
    const move = actions.moveCompany('C001', 'pilot')
    await tick()
    expect(shown()[0]).toEqual(['C001', 'pilot'])
    pending[0].answer(500)
    await expect(move).rejects.toThrow('Refused.')
    expect(shown()[0]).toEqual(['C001', 'need_to_contact'])
  })

  it('the optimistic value takes the displayed data over the committed data', () => {
    const committed = sample()
    const displayed = optimisticCompanyPatch('C001', { stage: 'contacted' })(committed, committed)
    const next = optimisticCompanyPatch('C002', { owner: 'Test Owner' })(committed, displayed)
    expect(next.companies.map((c) => [c.id, c.stage, c.owner])).toEqual([
      ['C001', 'contacted', undefined],
      ['C002', 'need_to_contact', 'Test Owner'],
    ])
  })
})

describe('removing a developer (ux-6)', () => {
  it('sends the typed name and takes the developer off the board once the server agrees', async () => {
    const actions = dashboardActions(bound)
    const removal = actions.deleteCompany('C002', 'Beta Test')
    await tick()
    expect(pending[0]).toMatchObject({ method: 'DELETE', url: '/api/companies/C002', body: { confirm: 'Beta Test' } })
    expect(shown().map(([id]) => id)).toEqual(['C001', 'C002'])
    expect(actions.removedHere('C002')).toBe(false)
    pending[0].answer()
    await removal
    expect(shown().map(([id]) => id)).toEqual(['C001'])
    // So the dashboard closes its drawer without a notice (rev-3).
    expect(actions.removedHere('C002')).toBe(true)
    expect(actions.removedHere('C001')).toBe(false)
  })

  it('keeps the developer when the server refuses', async () => {
    const actions = dashboardActions(bound)
    const removal = actions.deleteCompany('C002', 'Beta')
    await tick()
    pending[0].answer(400)
    await expect(removal).rejects.toThrow('Refused.')
    expect(shown().map(([id]) => id)).toEqual(['C001', 'C002'])
    expect(actions.removedHere('C002')).toBe(false)
  })
})

describe('live indicator (ux-9)', () => {
  it('says Live while polls succeed and Offline with the last update time otherwise', () => {
    const at = new Date(2026, 11, 14, 9, 5).getTime()
    expect(liveLabel({ offline: false, refreshFailed: false, syncedAt: at })).toBe('Live')
    expect(liveLabel({ offline: true, refreshFailed: false, syncedAt: at })).toBe('Offline, last updated 09:05')
    expect(liveLabel({ offline: true, refreshFailed: true, syncedAt: null })).toBe('Offline')
  })

  it('writes the time on a 24-hour clock in local time', () => {
    expect(clockTime(new Date(2026, 11, 14, 0, 0).getTime())).toBe('00:00')
    expect(clockTime(new Date(2026, 11, 14, 23, 59).getTime())).toBe('23:59')
    expect(clockTime(new Date(2026, 11, 14, 14, 7).getTime())).toBe('14:07')
  })

  it('retries a failed fetch after one poll interval, then doubles up to 30 seconds', () => {
    expect([1, 2, 3, 4, 5, 50].map(retryDelay)).toEqual([POLL_MS, POLL_MS * 2, POLL_MS * 4, RETRY_MAX_MS, RETRY_MAX_MS, RETRY_MAX_MS])
  })
})
