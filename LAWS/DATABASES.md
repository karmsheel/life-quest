# Databases — Laws

Domain databases and pages live in the vault folder. The desktop book is that folder, not a hosted LifeQuest database.

## MUST / MUST NOT

- Domain databases MUST live in the vault folder.
- The product MUST NOT require a LifeQuest-hosted database.
- Adding data to a database — a new database, a new row, a batch of new rows — MUST NOT
  wait in Decisions; the operator's agreement in the chat is the confirmation and the write
  applies at once.
- An agent change to or deletion of data that already exists MUST appear as a pending
  Decision and MUST NOT land until the operator approves it.
- Adding a choice to an existing select column is a schema change: it MUST appear as a pending
  Decision, MUST only append, and MUST NOT remove an option or rewrite an existing cell.
- Merging one database into another, or deleting a database, MUST appear as a pending
  Decision and MUST NOT land until the operator approves it.
- The companion MUST NOT create a second database with the same name in the same area; it
  MUST reuse the one that exists.
- A new or changed ingest mapping MUST go through Decisions.
- Ingest batch rows MUST NOT post until the operator accepts the batch.
- Conversational capture MUST NOT post when the amount is missing.
- Conversational capture (`capture_transaction`) and confirmed phone drafts (`post_phone_draft`)
  MUST write to `Manual captures` (`finance:manual-captures`) with `source` set to `"chat"` or
  `"phone"` and `recon_status` set to `"unreconciled"`, MUST write nothing to
  `finance:transactions`, and MUST NOT file a Decision.
- Conversational capture MUST name what was logged when it posts.
- Statement import is the ledger writer for `finance:transactions`. Reconciliation MUST match
  unreconciled captures one-to-one against imported `finance:transactions` rows on the same date
  or a day either side within tolerance, MUST preserve the original captured `amount` untouched,
  and MUST record `matched_transaction`, `matched_amount`, `recon_status: "matched"`, and
  `reconciled_on` on the capture.
- Financial dashboards MUST read `finance:transactions` only once reconciled, never both
  `finance:transactions` and `finance:manual-captures`.
- Every finance transaction write MUST normalise the payee to the merchant or item.
- The operator's verbatim sentence MUST be stored in `description` on `Manual captures` and in
  `notes` on `finance:transactions`.
- Repairing polluted payee history MUST be a one-time app-side migration and MUST NOT
  be queued through Decisions.
- A kit install proposed by an agent MUST go through Decisions.
- JSON restore MUST require an explicit confirmed Settings action.
- Home MUST keep goal progress and deadline available as pins.
- Gauges MUST NOT ship as page blocks.
