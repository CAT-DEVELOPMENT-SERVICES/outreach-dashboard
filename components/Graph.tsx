'use client'

// Knowledge graph of the outreach. Cat Development sits at the centre with a line
// to every developer (and person) we have contacted, thicker for more contacts;
// companies never contacted have no line and float free. People, markets and
// tools are optional layers. Drawn on a canvas, so the List view carries the
// same companies for screen readers. The graph data is built in lib/graph.

import { type ChangeEvent, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import ForceGraph2D, { type ForceGraphMethods, type LinkObject, type NodeObject } from 'react-force-graph-2d'
import type { CompanyIndex } from '@/lib/derive'
import {
  buildGraph,
  carryPositions,
  graphSignature,
  HUB_ID,
  HUB_LABEL,
  KIND_COLOURS,
  type GraphData,
  type GraphLink,
  type GraphNode,
  type Positioned,
} from '@/lib/graph'
import { STAGES, stageLabel } from '@/lib/stages'
import type { DashboardState } from '@/lib/types'
import styles from './Graph.module.css'

export interface GraphProps {
  state: DashboardState
  idx: CompanyIndex
  visibleIds: Set<string>
  selectedId: string | null
  onOpen: (id: string) => void
}

// Nodes and links as the simulation holds them: positions are added to the
// nodes, and link ends are replaced by the node objects once the layout starts.
type GNode = GraphNode & Positioned
type GLink = Omit<GraphLink, 'source' | 'target'> & { source: string | GNode; target: string | GNode }
interface RenderData {
  nodes: GNode[]
  links: GLink[]
}
type Methods = ForceGraphMethods<NodeObject<GNode>, LinkObject<GNode, GLink>>

// Canvas colours. The canvas cannot read CSS variables cheaply, so they live here.
const BG = '#0b1730'
const RING = '#ffffff'
const LABEL = '#ffffff'
const COMPANY_EDGE = 'rgba(255, 255, 255, 0.35)'
const HOVER_RING = 'rgba(255, 255, 255, 0.7)'
const CONTACT_LINK = 'rgba(125, 211, 252, 0.85)'
const CONTACT_LINK_DIM = 'rgba(125, 211, 252, 0.12)'
const OTHER_LINK = 'rgba(203, 213, 225, 0.2)'
const OTHER_LINK_LIT = 'rgba(226, 232, 240, 0.75)'
const OTHER_LINK_DIM = 'rgba(203, 213, 225, 0.05)'
const LABEL_FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif'

const REL = 4 // node radius per square root of val, as force-graph's nodeRelSize
const LABEL_ZOOM = 1.6 // people, markets and tools are labelled from this zoom
const DIM = 0.15
const LINK_DISTANCE: Record<GraphLink['kind'], number> = { contact: 110, works_at: 22, market: 80, uses: 70 }

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

function subscribeReducedMotion(onChange: () => void) {
  const mq = window.matchMedia(REDUCED_MOTION)
  mq.addEventListener('change', onChange)
  return () => mq.removeEventListener('change', onChange)
}

function useReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia(REDUCED_MOTION).matches,
    () => false,
  )
}

const endId = (end: string | GNode | undefined): string => (typeof end === 'object' && end ? end.id : String(end ?? ''))

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

// Tooltips are inserted as HTML, so names typed by the team are escaped.
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch])
}

function truncate(s: string, max = 30): string {
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s
}

function linkWidthFor(l: GLink, lit: boolean): number {
  if (l.kind === 'contact') return 1 + Math.log2(1 + l.value) * 1.5
  return lit ? 1.2 : 0.6
}

// A weak pull towards the centre, so companies with no line stay in view.
function gravity(strength: number) {
  let nodes: GNode[] = []
  const force = (alpha: number) => {
    for (const n of nodes) {
      if (typeof n.fx === 'number') continue
      n.vx = (n.vx ?? 0) - (n.x ?? 0) * strength * alpha
      n.vy = (n.vy ?? 0) - (n.y ?? 0) * strength * alpha
    }
  }
  force.initialize = (ns: GNode[]) => {
    nodes = ns
  }
  return force
}

// New render objects for a changed graph; nodes keep the place they had.
function toRenderData(g: GraphData, prev: RenderData | null): RenderData {
  const nodes = carryPositions<GraphNode>(g.nodes, prev?.nodes ?? null, g.links)
  for (const n of nodes) {
    if (n.id === HUB_ID) continue
    // Only the hub stays pinned. Any other node has a pin only while it is being
    // dragged, and the drag keeps moving the old object, so a copied pin would
    // hold the new node in place for good.
    delete n.fx
    delete n.fy
  }
  const hub = nodes.find((n) => n.id === HUB_ID)
  if (hub && typeof hub.fx !== 'number') {
    // Pin the hub at the centre on first draw; a drag moves the pin.
    hub.x = hub.fx = 0
    hub.y = hub.fy = 0
  }
  return { nodes, links: g.links.map((l) => ({ ...l })) }
}

const nameOf = (n: GraphNode): string => n.label.trim() || 'name not public'

function describe(n: GNode, idx: CompanyIndex, degree: number, shown: number, contacted: number): string {
  switch (n.kind) {
    case 'hub':
      return `${HUB_LABEL}: ${contacted} of ${plural(shown, 'company', 'companies')} contacted, ${plural(n.contacts, 'contact')} logged`
    case 'company':
      return `${nameOf(n)}: ${stageLabel(n.stage ?? '')}, ${n.contacts ? plural(n.contacts, 'contact') : 'no contacts logged'}`
    case 'person': {
      const p = idx.personById.get(n.id.slice('person:'.length))
      const title = p?.title?.trim() || 'title not public'
      const company = (n.companyId && idx.byId.get(n.companyId)?.name?.trim()) || ''
      const text = [nameOf(n), title, company].filter(Boolean).join(', ')
      return n.contacts ? `${text}, ${plural(n.contacts, 'contact')}` : text
    }
    case 'market':
    case 'software': {
      const head = n.kind === 'market' ? `Market: ${n.label}, ` : `Tool: ${n.label}, used by `
      const logged = n.contacts ? `, ${plural(n.contacts, 'contact')} logged` : ''
      return `${head}${plural(degree, 'company', 'companies')}${logged}`
    }
  }
}

export default function Graph(props: GraphProps) {
  const { state, idx, visibleIds, selectedId, onOpen } = props
  const [people, setPeople] = useState(true)
  const [markets, setMarkets] = useState(false)
  const [software, setSoftware] = useState(false)
  const [contactedOnly, setContactedOnly] = useState(false)
  const [focusId, setFocusId] = useState<string | null>(null)
  const [hoverId, setHoverId] = useState<string | null>(null)
  const reduced = useReducedMotion()

  const fgRef = useRef<Methods | undefined>(undefined)
  const wrapRef = useRef<HTMLDivElement>(null)
  // True while a fit is due when the layout next settles (first draw, or a
  // toggle that changed what is drawn). A background refetch never sets it.
  const fitPending = useRef(true)
  // The signature at the moment a toggle was clicked, until that toggle renders.
  const fitFrom = useRef<string | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })

  const built = useMemo(
    () => buildGraph(state, idx, { visibleIds, layers: { people, markets, software }, contactedOnly }),
    [state, idx, visibleIds, people, markets, software, contactedOnly],
  )
  const signature = useMemo(() => graphSignature(built), [built])

  // The dashboard refetches every few seconds. While the signature is unchanged
  // the same graph object is passed on, so the layout neither restarts nor jumps;
  // when it changes, the new nodes take the positions of the old ones.
  const [graph, setGraph] = useState(() => ({ signature, data: toRenderData(built, null) }))
  let data = graph.data
  if (graph.signature !== signature) {
    data = toRenderData(built, graph.data)
    setGraph({ signature, data })
  }

  const counts = useMemo(() => {
    const c = { companies: 0, contacted: 0, people: 0, markets: 0, tools: 0, contacts: 0 }
    for (const n of built.nodes) {
      if (n.kind === 'company') {
        c.companies += 1
        if (n.contacts > 0) c.contacted += 1
      } else if (n.kind === 'person') c.people += 1
      else if (n.kind === 'market') c.markets += 1
      else if (n.kind === 'software') c.tools += 1
      else if (n.kind === 'hub') c.contacts = n.contacts
    }
    return c
  }, [built])

  const neighbours = useMemo(() => {
    const m = new Map<string, Set<string>>()
    const add = (a: string, b: string) => {
      const s = m.get(a)
      if (s) s.add(b)
      else m.set(a, new Set([b]))
    }
    for (const l of built.links) {
      add(l.source, l.target)
      add(l.target, l.source)
    }
    return m
  }, [built])

  const focus = focusId && neighbours.has(focusId) ? focusId : null
  const focusSet = useMemo(() => (focus ? new Set([focus, ...(neighbours.get(focus) ?? [])]) : null), [focus, neighbours])
  const focusLabel = focus ? (built.nodes.find((n) => n.id === focus)?.label ?? '') : ''

  const hasCompanies = counts.companies > 0
  const ready = hasCompanies && size.w > 0 && size.h > 0

  // Canvas size follows the wrapper (full width, height set in CSS).
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect
      if (!r) return
      const w = Math.floor(r.width)
      const h = Math.floor(r.height)
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Forces: companies repel more than people; links have a length per kind.
  useEffect(() => {
    if (!ready) return
    const fg = fgRef.current
    if (!fg) return
    fitPending.current = true
    fg.d3Force('charge')?.strength?.((n: GNode) => (n.kind === 'hub' ? -400 : n.kind === 'person' ? -30 : -160))
    fg.d3Force('link')?.distance?.((l: GLink) => LINK_DISTANCE[l.kind])
    fg.d3Force('gravity', gravity(0.04))
  }, [ready])

  // A toggle refits the view only if it changed what is drawn. A toggle that
  // changes nothing restarts no layout, so a fit left pending would instead move
  // the view when a teammate's later edit restarts it.
  useEffect(() => {
    if (fitFrom.current === null) return
    if (fitFrom.current !== signature) fitPending.current = true
    fitFrom.current = null
  }, [signature, people, markets, software, contactedOnly])

  // Escape clears a market or tool highlight. The company drawer handles Escape
  // first (on the document) and marks it handled, so one press closes only it.
  useEffect(() => {
    if (!focus) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && !e.defaultPrevented) setFocusId(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focus])

  const fit = useCallback(() => {
    fgRef.current?.zoomToFit(reduced ? 0 : 400, 40)
  }, [reduced])

  const onEngineStop = useCallback(() => {
    if (!fitPending.current) return
    fitPending.current = false
    fit()
  }, [fit])

  const paintNode = useCallback(
    (node: GNode, ctx: CanvasRenderingContext2D, scale: number) => {
      const x = node.x ?? 0
      const y = node.y ?? 0
      const r = Math.sqrt(Math.max(0.5, node.val)) * REL
      const lit = !focusSet || focusSet.has(node.id)
      const hovered = node.id === hoverId
      const selected = node.kind === 'company' && !!selectedId && node.companyId === selectedId

      ctx.save()
      ctx.globalAlpha = lit ? 1 : DIM
      ctx.fillStyle = node.color
      ctx.beginPath()
      if (node.kind === 'market') {
        const s = r * 1.6
        ctx.rect(x - s / 2, y - s / 2, s, s)
      } else if (node.kind === 'software') {
        const d = r * 1.25
        ctx.moveTo(x, y - d)
        ctx.lineTo(x + d, y)
        ctx.lineTo(x, y + d)
        ctx.lineTo(x - d, y)
        ctx.closePath()
      } else {
        ctx.arc(x, y, r, 0, 2 * Math.PI)
      }
      ctx.fill()
      if (node.kind === 'hub') {
        ctx.lineWidth = 3 / scale
        ctx.strokeStyle = RING
        ctx.stroke()
      } else if (node.kind === 'company') {
        ctx.lineWidth = 1 / scale
        ctx.strokeStyle = COMPANY_EDGE
        ctx.stroke()
      }
      if (selected || hovered) {
        ctx.beginPath()
        ctx.arc(x, y, r + (selected ? 4 : 3) / scale, 0, 2 * Math.PI)
        ctx.lineWidth = (selected ? 2.5 : 1.25) / scale
        ctx.strokeStyle = selected ? RING : HOVER_RING
        ctx.stroke()
      }

      const major = node.kind === 'hub' || node.kind === 'company'
      if (major || hovered || scale >= LABEL_ZOOM || (focusSet !== null && lit)) {
        // Screen size grows gently with zoom, within bounds.
        const base = node.kind === 'hub' ? 13 : major ? 11.5 : 10
        const px = Math.min(base * 1.4, Math.max(base * 0.8, base * Math.pow(scale, 0.35)))
        const fs = px / scale
        const text = truncate(nameOf(node))
        const ty = y + r + (selected ? 6 : 3) / scale
        ctx.font = `${major ? 600 : 500} ${fs}px ${LABEL_FONT}`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'top'
        ctx.lineJoin = 'round'
        ctx.lineWidth = 3 / scale
        ctx.strokeStyle = BG
        ctx.strokeText(text, x, ty)
        ctx.fillStyle = LABEL
        ctx.fillText(text, x, ty)
      }
      ctx.restore()
    },
    [focusSet, hoverId, selectedId],
  )

  // The area that takes hover and clicks: a circle round the drawn shape (the
  // tool diamond reaches past the default circle), with a 1 px margin.
  const paintPointerArea = useCallback((node: GNode, colour: string, ctx: CanvasRenderingContext2D, scale: number) => {
    const r = Math.sqrt(Math.max(0.5, node.val)) * REL * (node.kind === 'software' ? 1.25 : 1)
    ctx.fillStyle = colour
    ctx.beginPath()
    ctx.arc(node.x ?? 0, node.y ?? 0, r + 1 / scale, 0, 2 * Math.PI)
    ctx.fill()
  }, [])

  const linkColor = useCallback(
    (l: GLink) => {
      if (!focus) return l.kind === 'contact' ? CONTACT_LINK : OTHER_LINK
      const lit = endId(l.source) === focus || endId(l.target) === focus
      if (l.kind === 'contact') return lit ? CONTACT_LINK : CONTACT_LINK_DIM
      return lit ? OTHER_LINK_LIT : OTHER_LINK_DIM
    },
    [focus],
  )

  const linkWidth = useCallback(
    (l: GLink) => linkWidthFor(l, !!focus && (endId(l.source) === focus || endId(l.target) === focus)),
    [focus],
  )

  const nodeLabel = useCallback(
    (n: GNode) => escapeHtml(describe(n, idx, neighbours.get(n.id)?.size ?? 0, counts.companies, counts.contacted)),
    [idx, neighbours, counts],
  )

  const onNodeClick = useCallback(
    (n: GNode) => {
      if (n.kind === 'company' || n.kind === 'person') {
        if (n.companyId) onOpen(n.companyId)
      } else if (n.kind === 'market' || n.kind === 'software') {
        setFocusId((cur) => (cur === n.id ? null : n.id))
      } else {
        setFocusId(null)
      }
    },
    [onOpen],
  )

  const onNodeHover = useCallback((n: GNode | null) => setHoverId(n ? n.id : null), [])

  // Changing what is shown refits the view once the new layout settles; a
  // background refetch never moves the view.
  const toggle = (set: (v: boolean) => void) => (e: ChangeEvent<HTMLInputElement>) => {
    fitFrom.current = signature
    set(e.target.checked)
  }
  const clearFocus = useCallback(() => setFocusId(null), [])

  const extras = [
    people ? plural(counts.people, 'person', 'people') : '',
    markets ? plural(counts.markets, 'market') : '',
    software ? plural(counts.tools, 'tool') : '',
  ].filter(Boolean)
  const summary = `${plural(counts.companies, 'company', 'companies')}, ${counts.contacted} contacted, ${plural(counts.contacts, 'contact')} logged`
  const ariaSummary = [`Graph of ${plural(counts.companies, 'company', 'companies')}, ${counts.contacted} contacted`, ...extras].join(', ')

  const emptyText =
    contactedOnly && visibleIds.size > 0
      ? 'No contacts logged yet for the companies shown. Clear "Contacted only" to see them all.'
      : 'No companies match the filters.'

  return (
    <section className={styles.graph} aria-label="Knowledge graph">
      <div className={styles.toolbar}>
        <fieldset className={styles.toggles}>
          <legend className="sr-only">Show on the graph</legend>
          <label className={styles.toggle}>
            <input type="checkbox" checked={people} onChange={toggle(setPeople)} />
            People
          </label>
          <label className={styles.toggle}>
            <input type="checkbox" checked={markets} onChange={toggle(setMarkets)} />
            Markets
          </label>
          <label className={styles.toggle}>
            <input type="checkbox" checked={software} onChange={toggle(setSoftware)} />
            Software
          </label>
          <label className={styles.toggle}>
            <input type="checkbox" checked={contactedOnly} onChange={toggle(setContactedOnly)} />
            Contacted only
          </label>
        </fieldset>
        <span className="spacer" />
        <span className={styles.summary}>{summary}</span>
        {focus && (
          <>
            <span className={styles.summary}>Highlighting {focusLabel}</span>
            <button type="button" className="btn" onClick={clearFocus}>
              Clear highlight
            </button>
          </>
        )}
        <button type="button" className="btn" onClick={fit} disabled={!ready}>
          Fit to view
        </button>
      </div>

      <div className={styles.legend} role="group" aria-label="Legend">
        <div className={styles.legendRow}>
          <span className={styles.legendTitle}>Stage</span>
          <ul className={styles.legendList}>
            {STAGES.map((s) => (
              <li key={s.id} className={styles.legendItem}>
                <span className={styles.chip} aria-hidden>
                  <span className={styles.swatchCircle} style={{ background: s.colour }} />
                </span>
                {s.label}
              </li>
            ))}
          </ul>
        </div>
        <div className={styles.legendRow}>
          <span className={styles.legendTitle}>Shown as</span>
          <ul className={styles.legendList}>
            <li className={styles.legendItem}>
              <span className={styles.chip} aria-hidden>
                <span className={styles.swatchHub} style={{ background: KIND_COLOURS.hub }} />
              </span>
              {HUB_LABEL}
            </li>
            <li className={styles.legendItem}>
              <span className={styles.chip} aria-hidden>
                <span className={styles.swatchCompany} />
              </span>
              Company: colour shows stage, size shows contacts
            </li>
            <li className={styles.legendItem}>
              <span className={styles.chip} aria-hidden>
                <span className={styles.swatchSmall} style={{ background: KIND_COLOURS.person }} />
              </span>
              Person
            </li>
            <li className={styles.legendItem}>
              <span className={styles.chip} aria-hidden>
                <span className={styles.swatchSquare} style={{ background: KIND_COLOURS.market }} />
              </span>
              Market
            </li>
            <li className={styles.legendItem}>
              <span className={styles.chip} aria-hidden>
                <span className={styles.swatchDiamond} style={{ background: KIND_COLOURS.software }} />
              </span>
              Tool
            </li>
            <li className={styles.legendItem}>
              <span className={styles.swatchLines} aria-hidden>
                <span style={{ height: 1, background: CONTACT_LINK }} />
                <span style={{ height: 4, background: CONTACT_LINK }} />
              </span>
              Line thickness: contacts logged
            </li>
            <li className={`${styles.legendItem} muted`}>No line: not contacted yet</li>
          </ul>
        </div>
      </div>

      <div
        ref={wrapRef}
        className={styles.canvasWrap}
        role={hasCompanies ? 'img' : undefined}
        aria-label={hasCompanies ? ariaSummary : undefined}
      >
        {ready && (
          <ForceGraph2D<GNode, GLink>
            ref={fgRef}
            graphData={data}
            width={size.w}
            height={size.h}
            backgroundColor={BG}
            nodeId="id"
            nodeVal="val"
            nodeRelSize={REL}
            nodeLabel={nodeLabel}
            nodeCanvasObject={paintNode}
            nodePointerAreaPaint={paintPointerArea}
            linkColor={linkColor}
            linkWidth={linkWidth}
            onNodeClick={onNodeClick}
            onNodeHover={onNodeHover}
            onBackgroundClick={clearFocus}
            onEngineStop={onEngineStop}
            warmupTicks={reduced ? 150 : 0}
            cooldownTime={reduced ? 600 : 4000}
            minZoom={0.2}
            maxZoom={8}
          />
        )}
        {!hasCompanies && (
          <div className={styles.overlay}>
            <p>{emptyText}</p>
          </div>
        )}
      </div>
      <p className={`muted small ${styles.note}`}>The List view shows the same companies in a table.</p>
    </section>
  )
}
