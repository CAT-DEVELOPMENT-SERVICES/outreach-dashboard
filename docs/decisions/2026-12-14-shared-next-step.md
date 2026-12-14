# A next step that several contacts carry stays while one of them does

Date: 14 Dec 2026. Status: applied. Amends items 2, 3 and 6 of `2026-12-14-contact-next-step-pair.md`.

## Context

An adversarial review of the data-3 fix (finding R1) found that deleting a contact cleared the company's next step and due date whenever they equalled the contact's, even when another logged contact still carried the same pair. The common case is a contact logged twice by mistake: deleting either copy emptied the company's next step, so it left the board and the overdue count while the other copy still recorded it, and the delete confirmation said "which this contact set", which was untrue. Editing the older copy also moved the company's pair, although the newer one had set it.

## Decision

1. **Deleting a contact** clears the company's pair only when it is the contact's and no remaining contact of the company carries the same step and date. The stage rule is unchanged.
2. **Editing a contact** moves the company's pair only when it is the contact's and no contact logged after it carries the same pair: of several contacts that carry it, the latest one logged set it. "Logged after" follows the contact's id, the order contacts were logged in, not their dates.
3. The delete confirmation gives `contactDeleteEffects` the company's other contacts, the same input the server reads after the delete, so it says the step is cleared only when it is.

## Not chosen

- Following an edit only while no other contact carries the pair: editing the latest of two contacts that share a step would then never move the company, although that is what the person editing expects.
- Deciding "latest" by the contact's date: contacts are often logged after the fact, and the company's pair was set in the order of logging.

## Consequences

- After deleting one of two identical contacts the company keeps its next step; deleting the second clears it.
- Editing an earlier contact that shares its step with a later one changes only that contact. Edit the later contact, or the company, to change the board.
