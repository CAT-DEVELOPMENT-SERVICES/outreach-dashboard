'use client'

// Browser-side data access. One SWR cache holds the whole dashboard state; a
// cheap version poll (every few seconds while the tab is visible) refetches it
// whenever anyone on the team changes something. Edits to a company are applied
// optimistically so drags feel instant; the server copy wins on refresh.

import { useCallback, useEffect, useMemo } from 'react'
import useSWR from 'swr'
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

export function useDashboard(): {
  state: DashboardState | undefined
  error: Error | undefined
  isLoading: boolean
  actions: DashboardActions
} {
  const { data: state, error, isLoading, mutate } = useSWR<DashboardState>('/api/state', fetcher, {
    revalidateOnFocus: true,
    dedupingInterval: 1000,
    keepPreviousData: true,
  })
  const { data: ver } = useSWR<{ version: number }>('/api/version', fetcher, {
    refreshInterval: POLL_MS,
    refreshWhenHidden: false,
    revalidateOnFocus: true,
    dedupingInterval: 500,
  })

  // Versions only grow, so refetch only when the server is ahead of what we
  // hold; a state fetched after the last poll must not trigger another fetch.
  const serverVersion = ver?.version
  const localVersion = state?.version
  useEffect(() => {
    if (serverVersion !== undefined && localVersion !== undefined && serverVersion > localVersion) void mutate()
  }, [serverVersion, localVersion, mutate])

  const patchCompanyLocally = useCallback(
    (id: string, patch: Partial<Company>) => (cur: DashboardState | undefined) =>
      (cur
        ? { ...cur, companies: cur.companies.map((c) => (c.id === id ? { ...c, ...patch } : c)) }
        : cur) as DashboardState,
    [],
  )

  const actions = useMemo<DashboardActions>(() => {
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
        { optimisticData: patchCompanyLocally(id, patch), rollbackOnError: true, populateCache: false, revalidate: true },
      )
      return result as Company
    }
    return {
      refresh: () => mutate(),
      updateCompany,
      moveCompany: (id, stage) => updateCompany(id, { stage }),
      createCompany: (input) => after(api<Company>('POST', '/api/companies', input)),
      createRecord: (table, input) => after(api('POST', `/api/records/${table}`, input)),
      updateRecord: (table, id, patch) => after(api('PATCH', `/api/records/${table}/${encodeURIComponent(id)}`, patch)),
      deleteRecord: (table, id) => after(api<void>('DELETE', `/api/records/${table}/${encodeURIComponent(id)}`)).then(() => undefined),
      logContact: (input) => after(api<Interaction>('POST', '/api/interactions', input)),
      updateContact: (id, patch) => after(api<Interaction>('PATCH', `/api/interactions/${id}`, patch)),
      deleteContact: (id) => after(api<void>('DELETE', `/api/interactions/${id}`)).then(() => undefined),
      importFile: (mode, data, confirm) => after(api<ImportResult>('POST', '/api/import', { mode, data, confirm })),
    }
  }, [mutate, patchCompanyLocally])

  return { state, error: error as Error | undefined, isLoading, actions }
}

// Local calendar date as YYYY-MM-DD.
export function today(): string {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}
