# A logged contact's next step and due date are a pair, and follow the contact

Date: 14 Dec 2026. Status: applied.

## Context

A code review (findings ux-3, data-3 and data-4) found three faults in how a logged contact changes its company. Logging a contact set the company's next step and due date one at a time, so a new step without a date kept the old step's date and showed as overdue at once. Editing or deleting the contact never touched the company: the board kept a step and a date that no longer existed, and a contact logged on the wrong company by mistake left that company in Contacted with zero contacts. And the stage move was decided from an unlocked read, so a teammate's stage change committed in the meantime was overwritten.

## Decision

1. **Next step and due date are one pair.** A logged contact that gives either sets both on the company; the one it leaves out becomes empty (no step) or no date.
2. **Editing a contact** changes the company's pair too while the company still has the pair this contact carried, that is, nobody changed it since by hand or with a later contact. The company change gets its own activity row, ending "(from edited contact)". (Amended the same day: when several contacts carry the pair, only the latest of them moves it, see `2026-12-14-shared-next-step.md`.)
3. **Deleting a contact** clears the company's pair while it is still the contact's (amended the same day: and no remaining contact carries the same pair, see `2026-12-14-shared-next-step.md`). If the contact was outbound, the company is in Contacted and no outbound contact remains, the company returns to Need to contact. One activity row, ending "(from deleted contact)".
4. Changing a contact's direction moves the stage as logging or deleting it would: Inbound to Outbound moves Need to contact to Contacted, and Outbound to Inbound on the last outbound contact returns Contacted to Need to contact. Later stages are never moved back.
5. Logging, editing and deleting a contact lock the company row (`select ... for update`) before deciding any change. Edit and delete lock the contact first and then the company, the order Replace takes them in.
6. The delete confirmation says what else changes. It uses `contactDeleteEffects` in `lib/derive.ts`, the same rule the server applies.

## Not chosen

- Restoring the previous contact's next step on delete: that step may be done already. Clearing is honest, and the team sets the next step again.
- Moving the company back whenever no outbound contact remains, also after deleting an inbound contact: it would undo a move to Contacted made by hand when an unrelated inbound contact is deleted.
- Only making the stage update conditional (`where stage = 'need_to_contact'`): it fixes the stage but not the next-step comparison, which also reads the company.

## Consequences

- A company moved to Contacted by hand returns to Need to contact when its only outbound contact is deleted.
- Contacts logged before this rule with only a step or only a date may have left the company with a mismatched pair. Such a company does not follow later edits of that contact until its next step is set again.
