'use client'

// Browser-side data access. One SWR cache holds the whole dashboard state; a
// cheap version poll (every few seconds while the tab is visible) refetches it
// whenever anyone on the team changes something. Edits to a company are applied
// optimistically so drags feel instant; the server copy wins on refresh. The
// hook also says whether the dashboard is in touch with the server.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import useSWR from 'swr'
import type { KeyedMutator, SWRConfiguration } from 'swr'
import type { Company, DashboardState, Interaction } from './types'
import type { StageId } from './stages'

export const POLL_MS = 4000

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

export async function api<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    credentials: 'same-origin',
  })
  if (res.status === 401 && typeof window !== 'undefined') {
    const next = window.location.pathname + window.location.search
    window.location.href = `/login?next=${encodeURIComponent(next)}`
    throw new ApiError(401, 'Signed out.')
  }
  const text = await res.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }
  if (!res.ok) {
    const msg = (data as { error?: string } | null)?.error ?? `Request failed (${res.status}).`
    throw new ApiError(res.status, msg)
  }
  return data as T
}

const fetcher = <T,>(url: string) => api<T>('GET', url)

export type ChildTable = 'people' | 'projects' | 'software' | 'sources'

export interface DashboardActions {
  refresh: () => Promise<unknown>
  updateCompany: (id: string, patch: Partial<Company>) => Promise<Company>
  moveCompany: (id: string, stage: StageId) => Promise<Company>
  createCompany: (input: Partial<Company> & { name: string }) => Promise<Company>
  // `confirm` is the developer's name, typed again by the user.
  deleteCompany: (id: string, confirm: string) => Promise<void>
  // Whether this tab removed the developer, as opposed to a teammate.
  removedHere: (id: string) => boolean
  createRecord: <T = unknown>(table: ChildTable, input: Record<string, unknown>) => Promise<T>
  updateRecord: <T = unknown>(table: ChildTable, id: string, patch: Record<string, unknown>) => Promise<T>
  deleteRecord: (table: ChildTable, id: string) => Promise<void>
  logContact: (input: Record<string, unknown>) => Promise<Interaction>
  updateContact: (id: number, patch: Record<string, unknown>) => Promise<Interaction>
  deleteContact: (id: number) => Promise<void>
  importFile: (mode: 'merge' | 'replace', data: unknown, confirm?: string) => Promise<ImportResult>
}

export interface ImportResult {
  mode: 'merge' | 'replace'
  // updated: rows already here in which Merge changed a value; unchanged: rows
  // already here that the file left as they were.
  counts: Record<string, { inserted: number; updated: number; unchanged: number }>
  skipped: string[]
}

// Whether the dashboard is in touch with the server. `offline` when the latest
// version poll or state fetch failed; `refreshFailed` when a state fetch failed
// while older data is on screen; `syncedAt` is the last moment the data on
// screen was known to be current (epoch ms), or null before that.
export interface LiveStatus {
  offline: boolean
  refreshFailed: boolean
  syncedAt: number | null
}

// A company edit applied to the dashboard state.
export function withCompanyPatch(state: DashboardState | undefined, id: string, patch: Partial<Company>): DashboardState | undefined {
  return state ? { ...state, companies: state.companies.map((c) => (c.id === id ? { ...c, ...patch } : c)) } : state
}

// The optimistic value of a company edit. SWR passes the committed data first
// and the data on screen second; building on the data on screen keeps an
// earlier edit that is still saving in view, so a second drag does not undo
// the first. The refetch after each save brings the server copy.
export function optimisticCompanyPatch(id: string, patch: Partial<Company>) {
  return (committed: DashboardState | undefined, displayed?: DashboardState) =>
    withCompanyPatch(displayed ?? committed, id, patch) as DashboardState
}

// Every write the dashboard makes, given the mutator of the /api/state cache.
export function dashboardActions(mutate: KeyedMutator<DashboardState>): DashboardActions {
  const after = async <T,>(p: Promise<T>): Promise<T> => {
    try {
      return await p
    } finally {
      void mutate()
    }
  }
  const updateCompany = async (id: string, patch: Partial<Company>) => {
    let result: Company | undefined
    await mutate(
      async () => {
        result = await api<Company>('PATCH', `/api/companies/${encodeURIComponent(id)}`, patch)
        return undefined
      },
      { optimisticData: optimisticCompanyPatch(id, patch), rollbackOnError: true, populateCache: false, revalidate: true },
    )
    return result as Company
  }
  const removed = new Set<string>()
  const deleteCompany = async (id: string, confirm: string) => {
    await api('DELETE', `/api/companies/${encodeURIComponent(id)}`, { confirm })
    // Known before the board drops it, so its drawer closes without a notice.
    removed.add(id)
    // Gone from the board at once; the refetch then brings the server copy.
    await mutate((cur) => (cur ? { ...cur, companies: cur.companies.filter((c) => c.id !== id) } : cur), { revalidate: true })
  }
  return {
    refresh: () => mutate(),
    updateCompany,
    moveCompany: (id, stage) => updateCompany(id, { stage }),
    createCompany: (input) => after(api<Company>('POST', '/api/companies', input)),
    deleteCompany,
    removedHere: (id) => removed.has(id),
    createRecord: (table, input) => after(api('POST', `/api/records/${table}`, input)),
    updateRecord: (table, id, patch) => after(api('PATCH', `/api/records/${table}/${encodeURIComponent(id)}`, patch)),
    deleteRecord: (table, id) => after(api<void>('DELETE', `/api/records/${table}/${encodeURIComponent(id)}`)).then(() => undefined),
    logContact: (input) => after(api<Interaction>('POST', '/api/interactions', input)),
    updateContact: (id, patch) => after(api<Interaction>('PATCH', `/api/interactions/${id}`, patch)),
    deleteContact: (id) => after(api<void>('DELETE', `/api/interactions/${id}`)).then(() => undefined),
    importFile: (mode, data, confirm) => after(api<ImportResult>('POST', '/api/import', { mode, data, confirm })),
  }
}

// After a failed fetch, try again soon: after one poll interval, then twice as
// long each time up to 30 seconds (SWR's own back-off grows to minutes, which
// would leave the dashboard saying Offline long after the server is back).
export const RETRY_MAX_MS = 30_000
export function retryDelay(retryCount: number): number {
  return Math.min(POLL_MS * 2 ** Math.min(Math.max(retryCount - 1, 0), 8), RETRY_MAX_MS)
}
const retrySoon: SWRConfiguration['onErrorRetry'] = (_err, _key, config, revalidate, opts) => {
  if (!config.isVisible()) return
  setTimeout(() => void revalidate(opts), retryDelay(opts.retryCount))
}

// "09:05": 24-hour clock in the browser's local time.
export function clockTime(ms: number): string {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function liveLabel(live: LiveStatus): string {
  if (!live.offline) return 'Live'
  return live.syncedAt === null ? 'Offline' : `Offline, last updated ${clockTime(live.syncedAt)}`
}

export function useDashboard(): {
  state: DashboardState | undefined
  error: Error | undefined
  isLoading: boolean
  live: LiveStatus
  actions: DashboardActions
} {
  // When the data on screen was last known to be current. Kept in a ref so a
  // poll that changes nothing does not render the dashboard again; copied to
  // state only when a fetch fails, which is when the time is shown.
  const lastOk = useRef<number | null>(null)
  const heldVersion = useRef<number | undefined>(undefined)
  const [syncedAt, setSyncedAt] = useState<number | null>(null)
  const failed = useCallback(() => setSyncedAt(lastOk.current), [])

  const { data: state, error, isLoading, mutate } = useSWR<DashboardState>('/api/state', fetcher, {
    revalidateOnFocus: true,
    dedupingInterval: 1000,
    keepPreviousData: true,
    onSuccess: (d) => {
      heldVersion.current = d.version
      lastOk.current = Date.now()
    },
    onError: failed,
    onErrorRetry: retrySoon,
  })
  const { data: ver, error: verError } = useSWR<{ version: number }>('/api/version', fetcher, {
    refreshInterval: POLL_MS,
    refreshWhenHidden: false,
    // Poll when the browser reports no network too, so the failure shows.
    refreshWhenOffline: true,
    revalidateOnFocus: true,
    dedupingInterval: 500,
    onSuccess: (v) => {
      // A poll proves the data current only when the server is not ahead.
      if (heldVersion.current !== undefined && v.version <= heldVersion.current) lastOk.current = Date.now()
    },
    onError: failed,
    onErrorRetry: retrySoon,
  })

  // Versions only grow, so refetch only when the server is ahead of what we
  // hold; a state fetched after the last poll must not trigger another fetch.
  const serverVersion = ver?.version
  const localVersion = state?.version
  useEffect(() => {
    if (serverVersion !== undefined && localVersion !== undefined && serverVersion > localVersion) void mutate()
  }, [serverVersion, localVersion, mutate])

  const actions = useMemo(() => dashboardActions(mutate), [mutate])
  const refreshFailed = Boolean(state && error)
  const live = useMemo<LiveStatus>(
    () => ({ offline: Boolean(verError) || refreshFailed, refreshFailed, syncedAt }),
    [verError, refreshFailed, syncedAt],
  )

  return { state, error: error as Error | undefined, isLoading, live, actions }
}

// Local calendar date as YYYY-MM-DD.
export function today(): string {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}
