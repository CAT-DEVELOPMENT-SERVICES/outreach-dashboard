# Closing asks first, the Stage select saves one choice, the live indicator tells the truth

Date: 14 Dec 2026. Status: applied.

## Context

Review findings ux-5, ux-4, data-5, ux-2, ux-9 and ux-11. Escape and Close discarded half-written forms in the company drawer, and Escape and Cancel did the same in Add developer. On Windows the arrow keys change a closed select at each press, so the drawer's Stage select saved every step as a separate move. A second optimistic edit made while the first was saving was built on the data from before the first, so the first dragged card jumped back. The "Live" label stayed on when the server could not be reached. The top view switcher announced itself as tabs without behaving like tabs.

## Decision

1. **Every way of closing the company drawer** (Escape, Close, a backdrop click) asks "A form in this drawer has unsaved input. Close and discard it?" when any add or edit form holds unsaved input (`data-dirty="true"`). Add developer asks the same on Escape or Cancel once any field differs from the empty form.
2. **The Stage select in the drawer** keeps a keyboard choice on screen and saves it once no further change comes for 600 ms, or at once on blur or close; only the last value is sent, and nothing if it is the stored stage. A pointer choice saves at once (`components/drawer/stageChoice.ts`). Dragging on the board is unchanged.
3. **Optimistic edits build on the data on screen** (`optimisticData: (committed, displayed) => patch(displayed ?? committed)` in `lib/client.ts`), so overlapping edits all stay in view; the refetch after each save brings the server copy, and a failed edit, when it is the only one saving, goes back to the stored value.
4. **The indicator in the top bar** says "Live" while version polls succeed, and "Offline, last updated HH:MM" (24-hour, the browser's local time) when the latest poll or state refetch failed. When a state refetch fails while data is shown, a banner says "Could not refresh. Showing the data from HH:MM. Trying again." Both are `role="status"`, announced politely. After a failure the browser tries again after one poll interval, then twice as long each time up to 30 seconds, while the tab is visible.
5. **The view switcher** (Board, Graph, List, Activity) is a row of buttons in a `nav`, the current view marked `aria-current="page"`. The drawer's sub-tabs keep the full tabs pattern.

## Not chosen

- Saving the stage only on blur or Enter: a mouse user who picks a stage expects it saved without leaving the field, and a keyboard user who stops on a stage expects the same.
- The full tabs pattern for the view switcher: it adds roving focus and arrow keys for four buttons that change the whole page, where buttons with `aria-current` are the simpler correct pattern.
- An alert role for the offline state: it would interrupt a screen reader at every failed poll.

## Consequences

- A keyboard stage change shows at once but reaches teammates about 600 ms later.
- A dashboard left open during an outage says so, with the time of the data on screen, and recovers within 30 seconds of the server coming back.
