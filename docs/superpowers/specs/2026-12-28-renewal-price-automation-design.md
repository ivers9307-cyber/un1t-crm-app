# Change price after first payment (RENEWPRICE.1)

Approved 28 Dec 2026.

**Why.** Hatch sells a €99 first month that renews at €219. un1t.online has no first-month price, so a person had to change each member's renewal by hand. Its API gained `POST /subscriptions/{id}/price` in December 2026.

**What.** A card on Automations: an on/off switch, rows of membership and renewal price, a "Buyers are told this price before they pay" tick, and recent changes. A daily job makes the change for people who join after it is switched on.

**Rules.** One change per member. A price someone sets by hand is left alone. An edited price reaches new joiners only. A refusal shows on the card, alerts managers and is asked again each day until the membership renews. Managers and owners only, un1t.online studios only, off to start.

**Approaches.** Inside the un1t.online sync: refused, the sync may never write (`tests/un1t-online-write-guard.test.js`). A price typed into code for one product: refused, it must be editable. Chosen: its own job, with settings in `location_automations`.

**Not known until the first real joiner.** Whether un1t.online accepts the change from an API key (`STUDIO_MANAGER_REQUIRED`), and which renewal it applies from (the docs do not say).
