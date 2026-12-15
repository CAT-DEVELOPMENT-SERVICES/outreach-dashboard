'use client'

import dynamic from 'next/dynamic'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import useSWR from 'swr'
import { api, clockTime, liveLabel, today, useDashboard } from '@/lib/client'
import { indexState, isOverdue, matchesSearch, removedNotice, splitList } from '@/lib/derive'
import type { StageId } from '@/lib/stages'
import ActivityFeed from './ActivityFeed'
import AddCompanyDialog from './AddCompanyDialog'
import Board from './Board'
import CompanyDrawer, { MAIN_ID } from './CompanyDrawer'
import { forgetStoredEmail } from './LoginForm'
import ListView from './ListView'
import StatsBar from './StatsBar'
import { ToastProvider, useToast } from './Toaster'

// The graph draws on a canvas and needs the browser.
const Graph = dynamic(() => import('./Graph'), {
  ssr: false,
  loading: () => <div className="empty">Loading graph...</div>,
})

export type View = 'board' | 'graph' | 'list' | 'activity'
const VIEWS: { id: View; label: string }[] = [
  { id: 'board', label: 'Board' },
  { id: 'graph', label: 'Graph' },
  { id: 'list', label: 'List' },
  { id: 'activity', label: 'Activity' },
]

export interface Filters {
  query: string
  owner: string // '' all, '__none' unassigned, else a name
  market: string // '' all
  overdueOnly: boolean
}

function readUrl(): { view: View; company: string | null } {
  if (typeof window === 'undefined') return { view: 'board', company: null }
  const p = new URLSearchParams(window.location.search)
  const v = p.get('view') as View | null
  return { view: v && VIEWS.some((x) => x.id === v) ? v : 'board', company: p.get('c') }
}

function writeUrl(view: View, company: string | null) {
  const p = new URLSearchParams()
  if (view !== 'board') p.set('view', view)
  if (company) p.set('c', company)
  const qs = p.toString()
  window.history.replaceState(null, '', qs ? `/?${qs}` : '/')
}

export default function DashboardPage() {
  return (
    <ToastProvider>
      <Dashboard />
    </ToastProvider>
  )
}

function Dashboard() {
  const toast = useToast()
  const { state, error, isLoading, live, actions } = useDashboard()
  const { data: me } = useSWR<{ name: string }>('/api/me', (u: string) => api<{ name: string }>('GET', u))
  const [view, setView] = useState<View>('board')
  const [selected, setSelected] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [filters, setFilters] = useState<Filters>({ query: '', owner: '', market: '', overdueOnly: false })
  const todayIso = today()

  useEffect(() => {
    const u = readUrl()
    setView(u.view)
    setSelected(u.company)
  }, [])
  useEffect(() => {
    writeUrl(view, selected)
  }, [view, selected])

  const idx = useMemo(() => (state ? indexState(state) : null), [state])

  const visible = useMemo(() => {
    if (!state || !idx) return []
    return state.companies.filter((c) => {
      if (filters.owner === '__none' && c.owner) return false
      if (filters.owner && filters.owner !== '__none' && c.owner !== filters.owner) return false
      if (filters.market && !splitList(c.markets).includes(filters.market)) return false
      if (filters.overdueOnly && !isOverdue(c, todayIso)) return false
      return matchesSearch(c, idx, filters.query)
    })
  }, [state, idx, filters, todayIso])
  const visibleIds = useMemo(() => new Set(visible.map((c) => c.id)), [visible])

  const owners = useMemo(
    () => [...new Set((state?.companies ?? []).map((c) => c.owner).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [state],
  )
  const markets = useMemo(
    () => [...new Set((state?.companies ?? []).flatMap((c) => splitList(c.markets)))].sort((a, b) => a.localeCompare(b)),
    [state],
  )

  const move = useCallback(
    async (id: string, stage: StageId) => {
      try {
        await actions.moveCompany(id, stage)
      } catch (e) {
        toast((e as Error).message, 'error')
      }
    },
    [actions, toast],
  )

  const open = useCallback((id: string) => setSelected(id), [])
  const company = selected && idx ? (idx.byId.get(selected) ?? null) : null

  // The board as last refreshed, read by a drawer as it closes. A layout
  // effect, so it is current before the cleanup of a drawer that a refresh
  // took away runs.
  const board = useRef(idx)
  useLayoutEffect(() => {
    board.current = idx
  }, [idx])
  const onBoard = useCallback((id: string) => !board.current || board.current.byId.has(id), [])

  // The open developer as last seen. When a refresh no longer holds it, its
  // drawer has gone with it: clear the selection and say why, unless this tab
  // removed it. An id in the address that was never on the board is left alone.
  const lastSeen = useRef<{ id: string; name: string } | null>(null)
  const myName = me?.name ?? ''
  useEffect(() => {
    if (!selected || !idx || !state) return
    const current = idx.byId.get(selected)
    if (current) {
      lastSeen.current = { id: current.id, name: current.name }
      return
    }
    const seen = lastSeen.current
    if (seen?.id !== selected) return
    lastSeen.current = null
    setSelected(null)
    if (!actions.removedHere(selected)) toast(removedNotice(seen.name, selected, state.activity, myName), 'error')
  }, [selected, idx, state, actions, toast, myName])

  async function signOut() {
    await fetch('/api/logout', { method: 'POST' })
    // An address older versions kept on this browser goes too.
    forgetStoredEmail()
    window.location.href = '/login'
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden>
            C
          </span>
          <span>Outreach</span>
        </div>
        <nav className="tabs" aria-label="Views">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              className="tab"
              aria-current={view === v.id ? 'page' : undefined}
              onClick={() => setView(v.id)}
            >
              {v.label}
            </button>
          ))}
        </nav>
        <input
          className="input"
          type="search"
          placeholder="Search companies, people, projects, tools"
          aria-label="Search"
          value={filters.query}
          onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))}
        />
        <div className="spacer" />
        <span
          className={live.offline ? 'live live-off' : 'live'}
          role="status"
          title={
            live.offline
              ? 'The server cannot be reached. The dashboard keeps trying; changes by teammates do not show meanwhile.'
              : 'Changes by teammates appear within a few seconds'
          }
        >
          <span className="dot" aria-hidden />
          {liveLabel(live)}
        </span>
        <button className="btn" onClick={() => setAdding(true)}>
          Add developer
        </button>
        <a className="btn" href="/import">
          Import / export
        </a>
        <span className="small who" style={{ opacity: 0.85 }} title="Signed in as">
          {me?.name ?? ''}
        </span>
        <button className="btn btn-sm" onClick={signOut}>
          Sign out
        </button>
      </header>

      <main id={MAIN_ID} className="main" tabIndex={-1}>
        {error && !state && (
          <div className="card" style={{ padding: 16 }} role="alert">
            <strong>Could not load the dashboard.</strong> <span className="muted">{error.message}</span>
          </div>
        )}
        {isLoading && !state && <div className="empty">Loading...</div>}
        {live.refreshFailed && (
          <div className="banner-warn" role="status">
            Could not refresh.{live.syncedAt === null ? '' : ` Showing the data from ${clockTime(live.syncedAt)}.`} Trying again.
          </div>
        )}
        {state && idx && (
          <>
            <StatsBar state={state} todayIso={todayIso} />
            <div className="row-wrap" role="group" aria-label="Filters">
              <select
                className="select"
                style={{ width: 'auto' }}
                aria-label="Owner"
                value={filters.owner}
                onChange={(e) => setFilters((f) => ({ ...f, owner: e.target.value }))}
              >
                <option value="">All owners</option>
                <option value="__none">Unassigned</option>
                {owners.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
              <select
                className="select"
                style={{ width: 'auto' }}
                aria-label="Market"
                value={filters.market}
                onChange={(e) => setFilters((f) => ({ ...f, market: e.target.value }))}
              >
                <option value="">All markets</option>
                {markets.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <label className="row small" style={{ gap: 6 }}>
                <input
                  type="checkbox"
                  checked={filters.overdueOnly}
                  onChange={(e) => setFilters((f) => ({ ...f, overdueOnly: e.target.checked }))}
                />
                Overdue next step only
              </label>
              <span className="muted small">
                {visible.length} of {state.companies.length} companies shown
              </span>
            </div>

            {state.companies.length === 0 ? (
              <div className="card stack" style={{ padding: 20 }}>
                <h2>No developers yet</h2>
                <p className="muted" style={{ margin: 0 }}>
                  Load the starting file on the <a href="/import">Import / export</a> page, or use Add developer.
                </p>
              </div>
            ) : view === 'board' ? (
              <Board companies={visible} idx={idx} onOpen={open} onMove={move} todayIso={todayIso} />
            ) : view === 'graph' ? (
              <Graph state={state} idx={idx} visibleIds={visibleIds} selectedId={selected} onOpen={open} />
            ) : view === 'list' ? (
              <ListView companies={visible} idx={idx} onOpen={open} todayIso={todayIso} />
            ) : (
              <ActivityFeed activity={state.activity} idx={idx} onOpen={open} />
            )}
          </>
        )}
      </main>

      {company && state && idx && (
        <CompanyDrawer
          key={company.id}
          company={company}
          state={state}
          idx={idx}
          actions={actions}
          user={me?.name ?? ''}
          todayIso={todayIso}
          onClose={() => setSelected(null)}
          onBoard={onBoard}
        />
      )}
      {adding && (
        <AddCompanyDialog
          actions={actions}
          onClose={() => setAdding(false)}
          onCreated={(id) => {
            setAdding(false)
            setSelected(id)
          }}
        />
      )}
    </div>
  )
}
