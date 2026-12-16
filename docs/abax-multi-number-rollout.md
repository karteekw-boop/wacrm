# ABAX Connect multi-number rollout

## Foundation (071, not deployed)
The legacy one-config-per-workspace restriction remains intact. The channel registry contains metadata only. Existing configured phone numbers are seeded as legacy primary channels. New channel tables are server-only, with RLS enabled and no client grants. Conversation and campaign associations enforce the same workspace through composite foreign keys. Assignment records are not sufficient authorization on their own.

Existing message history is not assigned to a number merely because the current configuration exists. Historical attribution must be reviewed (a number may have changed). No historical data, pending jobs, or Meta configuration is modified in this increment.

## Activation gates
1. Establish immutable channel identity and verified credentials for each enabled sender. Reconcile the registry against current config under a transaction. Keep credentials server-side; no tokens in browser responses.
2. Use channel-specific conversation identity (account, channel, contact), with explicit handling of historical unknowns, concurrent webhook delivery, message statuses, reply windows, reactions, media, and idempotency. Shared contact identity remains account-scoped.
3. Resolve outbound sender from conversation or explicit campaign selection; never silently fall back to a different number. Use the same checks for retries, scheduled sends, API/MCP endpoints, automations, flows, and AI.
4. Resolve template eligibility by WABA and sender, preserving language and Meta template identity. Keep scheduled work pinned to its original channel.
5. Enforce channel access for each employee against current membership and role, across RLS, service-role handlers, realtime, dashboard aggregates, media, exports, and notifications. Revoke access on membership removal. Test negative cases.
6. Build number management, channel filter, and sender selection UI only after backend enforcement. Keep secondary activation disabled until all routes pass integration and tenant isolation tests.
7. Test with an additional verified Meta number and an authorized test recipient. Only then consider enabling a second number in production.

This is not a complete multi-number implementation. The current live configuration, contact database, and legacy send/receive routes are intentionally unchanged. Do not remove the legacy uniqueness constraint in isolation. Do not resume historical campaigns or automations as part of rollout.

## Staged administration
The administrator-only number inventory at Settings → WhatsApp can save and remove pending metadata. It never accepts tokens or PINs, connects to Meta, or grants access to a sender. Pending metadata is not proof of phone ownership and does not reserve a number across workspaces. The live primary status is read from legacy configuration; reconcile metadata at activation. Secondary sending remains blocked by the legacy constraint. The staged inventory must not be represented as production routing.

## Routing safeguards
Dashboard and public API message/campaign creation accept optional `sender_phone_number_id`. Explicit selection must match the live primary; mismatch returns 409 before sending and direct message paths check again when loading credentials. Dashboard reactions also reject a mismatched explicit sender. Legacy requests without a selection are unchanged. Automation/Flow/AI send helpers require the exact contact-conversation pair, not just matching account membership. These are safety prerequisites, not secondary-number routing. Campaign resume, channel-specific conversations, templates, status events, media and authorization still need full cutover work.

## Campaign sender pin (072)
New campaigns are pinned by a database trigger to the configured primary and cannot change sender or workspace. API creation holds a shared lock on the configuration during the existing atomic campaign/recipient insertion. Browser batches use the original sender and stop on a sender mismatch. Resume refuses campaigns whose original sender is unknown or is no longer the primary, before updating any recipient. Historical campaigns are not backfilled: original number provenance is unknown. Review legacy campaigns separately; do not resume overdue work automatically. Secondary routing and channel-specific templates remain disabled.

## Planned employee assignments
Admins may record intended agent/viewer access per pending number. A service-only RPC revalidates current administrator and employee membership under row locks; composite foreign keys prevent cross-workspace assignment. Role changes, membership moves and profile deletion clear old assignments. These are planned assignments only; existing employee access and active sender behavior remain unchanged until channel-specific RLS, realtime, API, media and routing enforcement are complete.

## Message number provenance (073)
New signed inbound messages and successful dashboard/API/Flow/automation/AI sends record the actual Meta business phone number ID used in the request. Historical records retain NULL. Known mismatched outbound and inbound quote/reaction targets are refused; timestamp hover shows the recorded Meta ID. This is attribution, not authorization or a split inbox. The authenticated legacy message writer remains permitted under existing RLS; the new field is not proof of sender ownership and must not be used alone to grant access. Full secondary routing, status event scoping, pending-status partitioning, campaign and template per-number routing and access policies remain activation gates.

## Number-aware delivery receipts (074)
Signed status events carry the configured number ID. Pending receipts are partitioned by workspace, number, Meta message ID and status. Known cross-number messages and campaigns are excluded; direct send recovery consumes only its own partition. Exact Meta-ID legacy receipts may still advance unknown-history messages for backward compatibility; inferred campaign replies require a matching pinned sender. These are prerequisites, not permission enforcement. Full cutover requires strict unknown handling and tests with two actual verified numbers.

## Inbox history filter
The conversation thread offers a read-only filter for exact recorded Meta number IDs or unknown number identity. It filters only loaded history (including subsequently loaded older pages), never claims to search unloaded history, and disables composer/reply/reaction actions while filtered. It is not a sender picker or an access-control boundary. The normal inbox remains unchanged when All loaded messages is selected.

## Media and automated delivery safeguards
The legacy Meta media proxy now requires an exact customer-message reference inside the authenticated workspace and rejects known mismatched number identities before making a Meta request. Unknown historical references retain current-primary compatibility; mirrored private media is unchanged. Bot sends recover parked receipts only for their own number, and a receipt recovery failure cannot cause a completed Meta send to be retried. This does not activate secondary credentials or provide number-specific media access control.

## Inbox primary sender snapshot
The inbox loads only primary number ID and connection status for the current account, displays that sender, and explicitly passes the frozen selection for text, media, interactive messages, templates and reactions. If the server's primary changes, the existing compatibility gate rejects the send rather than substituting another number. Reload is explicit; filtered history never selects a sender. Optimistic reconciliation avoids matching two known different numbers. No secondary sender is activated.
