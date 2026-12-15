import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STAGE_SAVE_DELAY_MS, stageChoice } from '@/components/drawer/stageChoice'

// The drawer's Stage select (ux-4): a keyboard change waits for the last key,
// a pointer change saves at once, blur or close saves a waiting choice.

function setup(stored = 'need_to_contact') {
  const saved: string[] = []
  const shown: (string | null)[] = []
  const choice = stageChoice<string>({ stored: () => stored, save: (v) => saved.push(v), show: (v) => shown.push(v) })
  return { choice, saved, shown }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('stage choice', () => {
  it('saves only the last of several keyboard steps, once no key follows for 600 ms', () => {
    const { choice, saved, shown } = setup()
    for (const v of ['contacted', 'follow_up', 'in_conversation']) {
      choice.key()
      choice.change(v)
      vi.advanceTimersByTime(STAGE_SAVE_DELAY_MS - 1)
    }
    expect(saved).toEqual([])
    expect(shown.at(-1)).toBe('in_conversation')
    vi.advanceTimersByTime(1)
    expect(saved).toEqual(['in_conversation'])
    expect(shown.at(-1)).toBeNull()
    vi.advanceTimersByTime(STAGE_SAVE_DELAY_MS * 3)
    expect(saved).toEqual(['in_conversation'])
  })

  it('saves a pointer choice at once', () => {
    const { choice, saved } = setup()
    choice.pointer()
    choice.change('pilot')
    expect(saved).toEqual(['pilot'])
    vi.advanceTimersByTime(STAGE_SAVE_DELAY_MS * 2)
    expect(saved).toEqual(['pilot'])
  })

  it('a key press after a pointer press makes the next change wait again', () => {
    const { choice, saved } = setup()
    choice.pointer()
    choice.key()
    choice.change('contacted')
    expect(saved).toEqual([])
    vi.advanceTimersByTime(STAGE_SAVE_DELAY_MS)
    expect(saved).toEqual(['contacted'])
  })

  it('saves a waiting choice at once on blur or close, and only once', () => {
    const { choice, saved } = setup()
    choice.key()
    choice.change('follow_up')
    choice.flush()
    expect(saved).toEqual(['follow_up'])
    vi.advanceTimersByTime(STAGE_SAVE_DELAY_MS * 2)
    choice.flush()
    expect(saved).toEqual(['follow_up'])
  })

  it('drops a waiting choice when the developer has left the board, and sends nothing later (rev-3)', () => {
    const { choice, saved, shown } = setup()
    choice.key()
    choice.change('follow_up')
    choice.discard()
    expect(shown.at(-1)).toBeNull()
    vi.advanceTimersByTime(STAGE_SAVE_DELAY_MS * 3)
    choice.flush()
    expect(saved).toEqual([])
  })

  it('sends nothing when the keys come back to the stored stage, or on a blur with nothing waiting', () => {
    const { choice, saved, shown } = setup('contacted')
    choice.flush()
    expect(shown).toEqual([])
    choice.key()
    choice.change('follow_up')
    choice.key()
    choice.change('contacted')
    vi.advanceTimersByTime(STAGE_SAVE_DELAY_MS)
    expect(saved).toEqual([])
    expect(shown.at(-1)).toBeNull()
  })
})
