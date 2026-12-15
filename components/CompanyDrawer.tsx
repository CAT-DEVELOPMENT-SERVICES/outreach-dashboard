'use client'

// Company detail drawer: everything known about one developer (research,
// people, projects, software, sources) and the team's outreach log. A modal
// right-hand panel: focus moves in when it opens and stays inside; it closes on
// Escape, the Close button and a backdrop click, each time after asking if an
// add or edit form holds unsaved input. Fields that save on blur are flushed
// before it closes. When a teammate removes the developer, the dashboard
// closes the drawer and says so; nothing waiting in it is sent.

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import type { DashboardActions } from '@/lib/client'
import type { CompanyIndex } from '@/lib/derive'
import type { Company, DashboardState } from '@/lib/types'
import DrawerHeader from './drawer/DrawerHeader'
import HistoryTab from './drawer/HistoryTab'
import OutreachTab from './drawer/OutreachTab'
import OverviewTab from './drawer/OverviewTab'
import PeopleTab from './drawer/PeopleTab'
import ProjectsTab from './drawer/ProjectsTab'
import SoftwareTab from './drawer/SoftwareTab'
import SourcesTab from './drawer/SourcesTab'
import type { TabProps } from './drawer/types'
import styles from './drawer/drawer.module.css'

export interface CompanyDrawerProps {
  company: Company
  state: DashboardState
  idx: CompanyIndex
  actions: DashboardActions
  user: string
  todayIso: string
  onClose: () => void
  // Whether a developer is on the board as last refreshed, read as the drawer
  // closes.
  onBoard: (id: string) => boolean
}

type TabId = 'overview' | 'people' | 'projects' | 'software' | 'outreach' | 'sources' | 'history'

const PANELS: Record<TabId, (p: TabProps) => ReactNode> = {
  overview: OverviewTab,
  people: PeopleTab,
  projects: ProjectsTab,
  software: SoftwareTab,
  outreach: OutreachTab,
  sources: SourcesTab,
  history: HistoryTab,
}

// The dashboard's main content (components/Dashboard.tsx), where focus goes
// when nothing nearer is left to return to.
export const MAIN_ID = 'main-content'

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

// Controls reachable with Tab: visible and not taken out of the tab order
// (the inactive tabs carry tabindex -1).
function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.tabIndex >= 0 && el.getClientRects().length > 0)
}

export default function CompanyDrawer(props: CompanyDrawerProps) {
  const { company, state, idx, onClose } = props
  const uid = useId()
  const headingId = `${uid}-name`
  const drawerRef = useRef<HTMLElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const [tab, setTab] = useState<TabId>('overview')
  // A tab is rendered from its first visit and then kept, so switching tabs
  // never loses what was typed in a form.
  const [visited, setVisited] = useState<ReadonlySet<TabId>>(() => new Set<TabId>(['overview']))

  const tabs: { id: TabId; label: string; count?: number }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'people', label: 'People and contact', count: idx.people.get(company.id)?.length ?? 0 },
    { id: 'projects', label: 'Projects', count: idx.projects.get(company.id)?.length ?? 0 },
    { id: 'software', label: 'Software', count: idx.software.get(company.id)?.length ?? 0 },
    { id: 'outreach', label: 'Outreach', count: idx.interactions.get(company.id)?.length ?? 0 },
    { id: 'sources', label: 'Sources', count: idx.sources.get(company.id)?.length ?? 0 },
    { id: 'history', label: 'History', count: state.activity.filter((a) => a.company_id === company.id).length },
  ]

  const close = useCallback(() => {
    // Blurring the focused field runs its save-on-blur before the drawer goes.
    const root = drawerRef.current
    const active = document.activeElement
    if (active instanceof HTMLElement && root?.contains(active)) active.blur()
    onClose()
  }, [onClose])

  // Every way of closing asks first when a form holds unsaved input.
  const requestClose = useCallback(() => {
    if (
      drawerRef.current?.querySelector('[data-dirty="true"]') &&
      !window.confirm('A form in this drawer has unsaved input. Close and discard it?')
    ) {
      return
    }
    close()
  }, [close])

  // Focus moves to the company name on open and back to where it was on close.
  // When that control has gone, focus moves to the developer's card if it is
  // still on the page (a stage change moves it to another area), else to the
  // region the control was in (a board area, when the developer was removed),
  // else to the main content; never to the top of the page.
  const companyId = company.id
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const region = previous?.closest<HTMLElement>('[data-focus-return]') ?? null
    headingRef.current?.focus()
    return () => {
      if (previous?.isConnected) return previous.focus()
      const card = document.querySelector<HTMLElement>(`[data-company-id="${CSS.escape(companyId)}"]`)
      ;(card ?? (region?.isConnected ? region : null) ?? document.getElementById(MAIN_ID))?.focus()
    }
  }, [companyId])

  // Escape closes; Tab and Shift+Tab stay inside the drawer.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const root = drawerRef.current
      if (!root) return
      const target = e.target instanceof Node ? e.target : null
      if (target && !root.contains(target) && target !== document.body) return
      if (e.key === 'Escape' && !e.isComposing && !e.defaultPrevented) {
        e.preventDefault()
        requestClose()
        return
      }
      if (e.key !== 'Tab') return
      const items = focusables(root)
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (!(active instanceof HTMLElement) || !root.contains(active)) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      } else if (e.shiftKey && (active === first || first.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_PRECEDING)) {
        // From the first control, or the heading or panel edge above it, wrap to the end.
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [requestClose])

  function select(id: TabId, focus = false) {
    setTab(id)
    setVisited((v) => (v.has(id) ? v : new Set([...v, id])))
    if (bodyRef.current) bodyRef.current.scrollTop = 0
    if (focus) document.getElementById(`${uid}-tab-${id}`)?.focus()
  }

  function onTabKey(e: ReactKeyboardEvent<HTMLDivElement>) {
    const i = tabs.findIndex((t) => t.id === tab)
    let next = -1
    if (e.key === 'ArrowRight') next = (i + 1) % tabs.length
    else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = tabs.length - 1
    if (next < 0) return
    e.preventDefault()
    select(tabs[next].id, true)
  }

  const tabProps: TabProps = {
    company,
    state,
    idx,
    actions: props.actions,
    user: props.user,
    todayIso: props.todayIso,
    // After a removal the company is gone: close without asking.
    onRemoved: onClose,
  }

  return (
    <>
      <div className="drawer-backdrop" onClick={requestClose} aria-hidden="true" />
      <aside ref={drawerRef} className="drawer" role="dialog" aria-modal="true" aria-labelledby={headingId} tabIndex={-1}>
        <div className="drawer-head">
          <DrawerHeader
            company={company}
            actions={props.actions}
            user={props.user}
            headingId={headingId}
            headingRef={headingRef}
            onClose={requestClose}
            onBoard={props.onBoard}
          />
          <div className="subtabs" role="tablist" aria-label="Company details" onKeyDown={onTabKey}>
            {tabs.map((t) => (
              <button
                key={t.id}
                id={`${uid}-tab-${t.id}`}
                type="button"
                role="tab"
                className="subtab"
                aria-selected={tab === t.id}
                aria-controls={`${uid}-panel-${t.id}`}
                tabIndex={tab === t.id ? 0 : -1}
                onClick={() => select(t.id)}
              >
                {t.label}
                {t.count !== undefined && (
                  <>
                    {' '}
                    <span className={styles.count}>{t.count}</span>
                  </>
                )}
              </button>
            ))}
          </div>
        </div>
        <div className="drawer-body" ref={bodyRef}>
          {tabs.map((t) => {
            const Panel = PANELS[t.id]
            return (
              <div
                key={t.id}
                id={`${uid}-panel-${t.id}`}
                role="tabpanel"
                aria-labelledby={`${uid}-tab-${t.id}`}
                tabIndex={0}
                hidden={tab !== t.id}
              >
                {visited.has(t.id) && <Panel {...tabProps} />}
              </div>
            )
          })}
        </div>
      </aside>
    </>
  )
}
