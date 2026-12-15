'use client'

// Board view: one area per outreach stage (lib/stages, in board order), with
// every company as a floating block. Drag a block into another area to change
// its stage; click it, or press Enter on it, to open the company. Keyboard
// moves: Space picks a block up, the arrow keys jump between areas, Space or
// Enter drops it and Escape cancels. The caller applies the move optimistically.

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Active,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
  type KeyboardSensorOptions,
  type MouseSensorOptions,
  type TouchSensorOptions,
  type ScreenReaderInstructions,
  type UniqueIdentifier,
} from '@dnd-kit/core'
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { CompanyIndex } from '@/lib/derive'
import { daysSince, isDueSoon, isOverdue } from '@/lib/derive'
import { DEFAULT_STAGE, STAGES, STAGE_IDS, stageColour, stageLabel } from '@/lib/stages'
import type { StageId } from '@/lib/stages'
import type { Company } from '@/lib/types'
import styles from './Board.module.css'
import { formatDate, initials } from './ui'

export interface BoardProps {
  companies: Company[]
  idx: CompanyIndex
  onOpen: (id: string) => void
  onMove: (id: string, stage: StageId) => void
  todayIso: string
}

type Stage = (typeof STAGES)[number]

// Carried on each draggable so announcements and drops need no lookup.
interface BlockData {
  name: string
  stage: string
}

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ')

const stageVar = (stage: string) => ({ '--stage': stageColour(stage) }) as CSSProperties

function isStageId(v: string): v is StageId {
  return (STAGE_IDS as readonly string[]).includes(v)
}

function blockData(active: Active): BlockData {
  const d = active.data.current as Partial<BlockData> | undefined
  return { name: d?.name ?? 'Company', stage: d?.stage ?? '' }
}

// ---------------------------------------------------------------- ordering

// Overdue first, then by next step due date (blank last), then by name.
function compareBlocks(todayIso: string) {
  return (a: Company, b: Company): number => {
    const ao = isOverdue(a, todayIso)
    const bo = isOverdue(b, todayIso)
    if (ao !== bo) return ao ? -1 : 1
    const ad = a.next_step_due ?? ''
    const bd = b.next_step_due ?? ''
    if (ad !== bd) {
      if (!ad) return 1
      if (!bd) return -1
      return ad < bd ? -1 : 1
    }
    return a.name.localeCompare(b.name, 'en-GB', { sensitivity: 'base' })
  }
}

function groupByStage(companies: Company[], todayIso: string): Map<StageId, Company[]> {
  const groups = new Map<StageId, Company[]>(STAGES.map((s) => [s.id, []]))
  for (const c of companies) {
    // A stage the board does not know (old data) shows in the first area.
    const key = isStageId(c.stage) ? c.stage : DEFAULT_STAGE
    groups.get(key)!.push(c)
  }
  const cmp = compareBlocks(todayIso)
  for (const list of groups.values()) list.sort(cmp)
  return groups
}

// ---------------------------------------------------------------- block text

interface BlockView {
  contacts: string
  last: { short: string; long: string } | null
  owner: string
  overdue: boolean
  dueSoon: boolean
  label: string
}

function describe(c: Company, todayIso: string): BlockView {
  const n = c.contacts_count || 0
  const contacts = n === 0 ? 'no contact yet' : n === 1 ? '1 contact' : `${n} contacts`
  const d = daysSince(c.last_contact, todayIso)
  let last: BlockView['last'] = null
  if (d !== null) {
    if (d === 0) last = { short: 'today', long: 'last contact today' }
    else if (d > 0) last = { short: `${d} d ago`, long: `last contact ${d} ${d === 1 ? 'day' : 'days'} ago` }
    else last = { short: formatDate(c.last_contact), long: `last contact ${formatDate(c.last_contact)}` }
  }
  const owner = c.owner?.trim() ?? ''
  const overdue = isOverdue(c, todayIso)
  const dueSoon = !overdue && isDueSoon(c, todayIso)
  const parts = [c.name, stageLabel(c.stage), contacts]
  if (last) parts.push(last.long)
  if (owner) parts.push(`owner ${owner}`)
  if (overdue) parts.push('next step overdue')
  else if (dueSoon) parts.push('next step due soon')
  return { contacts, last, owner, overdue, dueSoon, label: parts.join(', ') }
}

function BlockFace({ company, view }: { company: Company; view: BlockView }) {
  return (
    <>
      <span className={styles.top}>
        <span className={styles.name} title={company.name}>
          {company.name}
        </span>
        {view.owner && (
          <span className={styles.owner} title={`Owner: ${view.owner}`}>
            {initials(view.owner)}
          </span>
        )}
      </span>
      <span className={styles.meta}>
        <span>{view.contacts}</span>
        {view.last && (
          <>
            <span className={styles.sep} aria-hidden>
              ·
            </span>
            <span title={`Last contact ${formatDate(company.last_contact)}`}>{view.last.short}</span>
          </>
        )}
        {view.overdue ? (
          <span className="badge badge-danger">Overdue</span>
        ) : view.dueSoon ? (
          <span className="badge badge-warn">Due soon</span>
        ) : null}
      </span>
    </>
  )
}

// ---------------------------------------------------------------- drag set-up

const ARROWS = new Set(['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'])
// Furthest a keyboard-moved block sits below the top of its new area (px).
const MAX_DROP_OFFSET = 72

// Arrow keys jump between areas instead of nudging the block by pixels:
// Right and Left go to the next or previous stage in board order, Down and Up
// to the nearest area below or above.
const areaCoordinates: KeyboardCoordinateGetter = (event, { context }) => {
  if (!ARROWS.has(event.code)) return undefined
  event.preventDefault()
  const { active, collisionRect, droppableRects, droppableContainers, over } = context
  if (!active || !collisionRect) return undefined
  const fromId: UniqueIdentifier = over?.id ?? blockData(active).stage
  let target: UniqueIdentifier | undefined

  if (event.code === 'ArrowRight' || event.code === 'ArrowLeft') {
    const i = (STAGE_IDS as readonly string[]).indexOf(String(fromId))
    if (i < 0) return undefined
    target = STAGE_IDS[i + (event.code === 'ArrowRight' ? 1 : -1)]
  } else {
    const from = droppableRects.get(fromId) ?? collisionRect
    const fx = from.left + from.width / 2
    const fy = from.top + from.height / 2
    let best = Infinity
    for (const container of droppableContainers.getEnabled()) {
      if (container.id === fromId) continue
      const r = droppableRects.get(container.id)
      if (!r) continue
      const dy = r.top + r.height / 2 - fy
      const dx = r.left + r.width / 2 - fx
      const ahead = event.code === 'ArrowDown' ? dy : -dy
      if (ahead <= 1) continue
      const score = ahead + 2 * Math.abs(dx)
      if (score < best) {
        best = score
        target = container.id
      }
    }
  }

  if (target === undefined) return undefined
  // Right and Left can jump to another row, and the sensor only scrolls along
  // the arrow's own axis, so bring that area into view first. The rects follow
  // the scroll (dnd-kit Rect), so they are read after it.
  if (event.code === 'ArrowRight' || event.code === 'ArrowLeft') {
    droppableContainers.getNodeFor(target)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  const rect = droppableRects.get(target)
  if (!rect) return undefined
  // Centred across, and near the top of a tall area so it stays in view.
  return {
    x: rect.left + Math.max(0, (rect.width - collisionRect.width) / 2),
    y: rect.top + Math.min(MAX_DROP_OFFSET, Math.max(0, (rect.height - collisionRect.height) / 2)),
  }
}

// The pointer picks the area under it; a drop in the gap between areas, or a
// keyboard move (no pointer), falls back to the area the block overlaps most.
const detectArea: CollisionDetection = (args) => {
  if (args.pointerCoordinates) {
    const under = pointerWithin(args)
    if (under.length) return under
  }
  return rectIntersection(args)
}

// Mouse: a small move threshold so a plain click still opens the company.
const MOUSE_OPTIONS: MouseSensorOptions = { activationConstraint: { distance: 6 } }
// Touch: press and hold to pick a block up, so a swipe still scrolls the page.
const TOUCH_OPTIONS: TouchSensorOptions = { activationConstraint: { delay: 250, tolerance: 8 } }

// Enter is kept for opening a company, so only Space picks a block up. Tab
// cancels rather than drops, so a stray Tab never moves a company.
const KEYBOARD_CODES: KeyboardSensorOptions['keyboardCodes'] = {
  start: ['Space'],
  cancel: ['Escape', 'Tab'],
  end: ['Space', 'Enter'],
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

const ANNOUNCEMENTS: Announcements = {
  onDragStart({ active }) {
    const d = blockData(active)
    return `Picked up ${d.name}, in ${stageLabel(d.stage)}.`
  },
  onDragOver({ active, over }) {
    const d = blockData(active)
    return over ? `${d.name} is over ${stageLabel(String(over.id))}.` : `${d.name} is not over a stage area.`
  },
  onDragEnd({ active, over }) {
    const d = blockData(active)
    if (!over) return `${d.name} was dropped outside the stage areas and stays in ${stageLabel(d.stage)}.`
    if (String(over.id) === d.stage) return `${d.name} was dropped back in ${stageLabel(d.stage)}. No change.`
    return `${d.name} moved to ${stageLabel(String(over.id))}.`
  },
  onDragCancel({ active }) {
    const d = blockData(active)
    return `Move cancelled. ${d.name} stays in ${stageLabel(d.stage)}.`
  },
}

const INSTRUCTIONS: ScreenReaderInstructions = {
  draggable:
    'Press Enter to open this company. To change its stage, press Space to pick it up, use the arrow keys to choose a stage area, then press Space or Enter to drop it there, or Escape to cancel.',
}

// ---------------------------------------------------------------- components

interface BlockProps {
  company: Company
  todayIso: string
  onOpen: (id: string) => void
  canOpen: () => boolean
}

const Block = memo(function Block({ company, todayIso, onOpen, canOpen }: BlockProps) {
  const data: BlockData = { name: company.name, stage: company.stage }
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: company.id,
    data,
    attributes: { roleDescription: 'draggable company' },
  })
  const view = describe(company, todayIso)
  return (
    <button
      ref={setNodeRef}
      type="button"
      {...attributes}
      {...listeners}
      className={cx(styles.block, isDragging && styles.ghost)}
      style={stageVar(company.stage)}
      data-company-id={company.id}
      aria-label={view.label}
      onClick={() => {
        if (canOpen()) onOpen(company.id)
      }}
      onKeyUp={(e) => {
        // Space is for picking up and dropping; never let it click the button.
        if (e.code === 'Space' || e.key === ' ') e.preventDefault()
      }}
    >
      <BlockFace company={company} view={view} />
    </button>
  )
})

interface AreaProps {
  stage: Stage
  companies: Company[]
  todayIso: string
  onOpen: (id: string) => void
  canOpen: () => boolean
}

const Area = memo(function Area({ stage, companies, todayIso, onOpen, canOpen }: AreaProps) {
  const { setNodeRef, isOver, active } = useDroppable({ id: stage.id })
  const headingId = `board-area-${stage.id}`
  const n = companies.length
  return (
    <section
      ref={setNodeRef}
      data-stage={stage.id}
      // Where focus goes when a drawer opened from a card here closes and the
      // card has gone (CompanyDrawer).
      data-focus-return=""
      tabIndex={-1}
      aria-labelledby={headingId}
      className={cx(styles.area, stage.id === DEFAULT_STAGE && styles.pool, stage.id === 'parked' && styles.quiet, active && styles.dropReady, isOver && styles.over)}
      style={stageVar(stage.id)}
    >
      <div className={styles.head}>
        <h2 id={headingId} className={styles.title}>
          <span className={cx('dot', styles.dot)} aria-hidden />
          <span>{stage.label}</span>
          <span className={styles.count}>
            <span className="sr-only">, </span>
            {n}
            <span className="sr-only">{n === 1 ? ' company' : ' companies'}</span>
          </span>
        </h2>
        <p className={styles.hint}>{stage.hint}</p>
      </div>
      {n > 0 ? (
        <ul className={styles.body} aria-labelledby={headingId}>
          {companies.map((c) => (
            <li key={c.id} className={styles.item}>
              <Block company={c} todayIso={todayIso} onOpen={onOpen} canOpen={canOpen} />
            </li>
          ))}
        </ul>
      ) : (
        <div className={styles.dropHint}>Drop a company here</div>
      )}
    </section>
  )
})

export default function Board(props: BoardProps) {
  const { companies, onOpen, onMove, todayIso } = props

  const groups = useMemo(() => groupByStage(companies, todayIso), [companies, todayIso])
  const byId = useMemo(() => new Map(companies.map((c) => [c.id, c])), [companies])

  const [activeId, setActiveId] = useState<string | null>(null)
  const activeRef = useRef<string | null>(null)
  const lastEndRef = useRef(0)
  const focusAfterMove = useRef<{ id: string; stage: StageId; at: number } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  const keyboardOptions = useMemo<KeyboardSensorOptions>(
    () => ({
      keyboardCodes: KEYBOARD_CODES,
      coordinateGetter: areaCoordinates,
      scrollBehavior: prefersReducedMotion() ? 'auto' : 'smooth',
    }),
    [],
  )
  const sensors = useSensors(
    useSensor(MouseSensor, MOUSE_OPTIONS),
    useSensor(TouchSensor, TOUCH_OPTIONS),
    useSensor(KeyboardSensor, keyboardOptions),
  )

  // No open while a block is moving, or just after a drop (stray clicks).
  const canOpen = useCallback(() => activeRef.current === null && Date.now() - lastEndRef.current > 300, [])

  const handleDragStart = useCallback(({ active }: DragStartEvent) => {
    activeRef.current = String(active.id)
    setActiveId(String(active.id))
  }, [])

  const finish = useCallback(() => {
    activeRef.current = null
    lastEndRef.current = Date.now()
    setActiveId(null)
  }, [])

  const handleDragEnd = useCallback(
    ({ active, over, activatorEvent }: DragEndEvent) => {
      finish()
      if (!over) return
      const target = String(over.id)
      if (!isStageId(target) || target === blockData(active).stage) return
      const id = String(active.id)
      if (activatorEvent instanceof KeyboardEvent) focusAfterMove.current = { id, stage: target, at: Date.now() }
      onMove(id, target)
    },
    [finish, onMove],
  )

  // After a keyboard move the block re-mounts in its new area; keep focus on
  // it so the next key press still acts on the same company.
  useEffect(() => {
    const pending = focusAfterMove.current
    if (!pending) return
    if (Date.now() - pending.at > 3000) {
      focusAfterMove.current = null
      return
    }
    if (byId.get(pending.id)?.stage !== pending.stage) return
    focusAfterMove.current = null
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-company-id="${CSS.escape(pending.id)}"]`)
    const focused = document.activeElement
    if (el && (!focused || focused === document.body)) el.focus()
  }, [groups, byId])

  const activeCompany = activeId ? (byId.get(activeId) ?? null) : null

  return (
    <DndContext
      id="board-drag-instructions"
      sensors={sensors}
      collisionDetection={detectArea}
      accessibility={{ announcements: ANNOUNCEMENTS, screenReaderInstructions: INSTRUCTIONS }}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={finish}
    >
      <div ref={rootRef} className={styles.board}>
        <p className={cx('xs', styles.help)}>
          Drag a company into another area to change its stage (on a phone, press and hold first). Keyboard: Space to pick
          up, arrow keys to move, Space to drop, Escape to cancel.
        </p>
        <div className={styles.grid}>
          {STAGES.map((stage) => (
            <Area
              key={stage.id}
              stage={stage}
              companies={groups.get(stage.id) ?? []}
              todayIso={todayIso}
              onOpen={onOpen}
              canOpen={canOpen}
            />
          ))}
        </div>
      </div>
      <DragOverlay dropAnimation={null}>
        {activeCompany ? (
          <div className={cx(styles.block, styles.overlay)} style={stageVar(activeCompany.stage)} aria-hidden>
            <BlockFace company={activeCompany} view={describe(activeCompany, todayIso)} />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  )
}
