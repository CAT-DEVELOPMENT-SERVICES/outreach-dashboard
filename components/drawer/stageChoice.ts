// The drawer's Stage select saves one deliberate choice, not every step on the
// way. On Windows the arrow keys change a closed select at each press, so a
// change made with the keyboard is held and saved once no further change comes
// for STAGE_SAVE_DELAY_MS, or at once when the select loses focus or the drawer
// closes. A change made with the pointer saves at once. Only the last value is
// sent, and nothing when it is the stage already stored, nor when the developer
// has left the board. Plain TypeScript, no React, so the timing is tested in
// tests/stage-choice.test.ts.

export const STAGE_SAVE_DELAY_MS = 600

export interface StageChoice<T> {
  // A pointer press on the select: the change it makes saves at once.
  pointer(): void
  // A key press on the select: the change it makes waits for the next key.
  key(): void
  change(next: T): void
  // Blur or close: a waiting choice saves now.
  flush(): void
  // The developer left the board: a waiting choice is dropped, never sent.
  discard(): void
}

export function stageChoice<T>(opts: {
  // The value stored on the server, read when a choice is saved.
  stored: () => T
  save: (next: T) => void
  // The value to show until it is saved; null shows the stored value.
  show: (pending: T | null) => void
  delayMs?: number
}): StageChoice<T> {
  const delay = opts.delayMs ?? STAGE_SAVE_DELAY_MS
  let byPointer = false
  let waiting: T | null = null
  let timer: ReturnType<typeof setTimeout> | null = null

  function stop() {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  function commit() {
    stop()
    const next = waiting
    waiting = null
    if (next === null) return
    opts.show(null)
    if (next !== opts.stored()) opts.save(next)
  }

  return {
    pointer: () => {
      byPointer = true
    },
    key: () => {
      byPointer = false
    },
    change: (next) => {
      waiting = next
      opts.show(next)
      stop()
      if (byPointer) commit()
      else timer = setTimeout(commit, delay)
    },
    flush: commit,
    discard: () => {
      stop()
      if (waiting !== null) opts.show(null)
      waiting = null
    },
  }
}
