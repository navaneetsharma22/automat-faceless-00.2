# P09.1 Flow video reference attachment

Date: 2 November 2026. Evidence scope: source review and offline DOM/resource fixtures. No live provider action was performed.

## Supplied Flow observations

The task supplied direct observations from the user's Flow project: the composer editor and Add ingredients button; checked Video/Ingredients versus Frames settings; an Asset list with option rows and thumbnails; gallery images with `data-media-id`; a detail preview outside the row; and a separate visible-text “Add to prompt” action without an aria-label. Gallery and picker thumbnail URLs matched in the inspected state. The task also supplied a prior chip example whose image URL is on `flow-content.google/image/<UUID>` with signed parameters. The supplied chip does not expose a verified relationship to the gallery media ID.

## Source correction

`src/platforms/flow/video.ts` now begins from the prepared item's pinned `referenceId`. It validates the stored record and saved-byte SHA-256, resolves a unique rendered gallery image by the stored `providerAssetId` when available (otherwise it uses bounded byte matching), and connects the gallery image to one picker row through exact observed URL equality. It handles a closed picker, selects the pinned row if the current preview differs, scopes the visible-text action to the unique list/detail common panel, and re-resolves binding, mode, candidate, preview, action and chips after asynchronous work before activation. It waits for a ready chip after at most one action and has per-document concurrent/uncertain re-entry guards.

Chip verification requires a caller-supplied, provider-verified `readChipMediaId` mapping plus explicit ready evidence (`aria-busy="false"` or `data-state="ready"`). The provided chip DOM has no confirmed media-ID mapping; signed URL equality is not used as identity. Therefore unsupported chip identity fails closed. The adapter is not wired to a production caller and is not exposed as an available feature.

## Runtime wiring review

No production caller or `flow.video.attachReference` message exists. `PreparedBatchReview` still states Provider Execution Unavailable, and the message schemas define only video-batch preparation/readback. The existing saved-reference route calls `getSavedReference`, backed by `ExtensionRepositories.getReferenceById`; candidate image capture has the existing same-origin `flowReferenceCaptureInPage` injection. These are reusable pieces, but no current handler composes them with a P09.1 document-bound binding check or chip identity reader. No speculative message, UI command or storage/attempt system was added. Runtime attachment remains unavailable until that integration and identity evidence exist.

## Offline verification

`tests/unit/flowVideoReference.test.ts` uses jsdom fixtures shaped from the supplied structure. Its test-only chip identity reader is an explicit mock and does not establish a provider selector or runtime mapping. The suite covers separate text action, wrong initial preview, pinned asset despite reordered duplicate-title rows, picker opening and selection, distinct picker/chip URLs with ID evidence, unsupported identity, duplicate/conflicting/busy/incomplete chips, delayed ready-chip observation, changed mode/candidate/document binding, pinned bytes and candidate hash mismatch, picker-closed idempotency, concurrent calls, uncertain re-entry, and no prompt/settings/Generate/queue action.

Results: focused Vitest **1 file / 9 tests PASS**; typecheck **PASS**; ESLint **PASS**; production build **PASS**, package ID `automat-faceless-0.1.0-mvyn9f1g` (4 JavaScript bundles; Vite emitted its existing `inlineDynamicImports`/code-splitting warning); `git diff --check` **PASS**. Fixtures and mocked bytes are offline evidence only.

## Remaining limits

- No production caller exists; runtime feature remains unavailable.
- No verified provider mapping connects the supplied signed chip URL to gallery `data-media-id`; the adapter refuses to claim attachment success without that evidence.
- No real reference bytes, live picker interaction or actual Flow chip were checked. Live attachment is **NOT_RUN** and G-FLOW-VIDEO remains **NOT_PASSED**.
- The in-module serialization guard is document-scoped and is not durable across worker restarts. It is not presented as a runtime recovery mechanism.

## P09.1 runtime wiring follow-up — 2 November 2026

The above source-review entry is historical and is superseded for runtime wiring by this follow-up. The caller is the per-item **Attach reference** button in `PreparedBatchReview`. The schema-validated `flow.video.attachReference` and `flow.video.getAttachmentStatus` requests route through `createConnectionMessageListener` to `createFlowVideoAttachmentHandler` in the background worker. It loads the prepared batch and item by ID, loads the exact pinned `referenceId` through `ExtensionRepositories.getReferenceById`, validates assignment metadata and saved-byte SHA-256, revalidates the selected Flow target and current project/document/build/protocol binding, obtains the gallery URL and `data-media-id` from an injection targeted to the selected document, and captures candidate bytes with the existing `flowReferenceCaptureInPage` same-origin bounded fetch before comparing hashes.

The page action is an isolated-world `chrome.scripting.executeScript` against that exact `documentId`. It requires Video + Ingredients, resolves the unique row by exact observed thumbnail URL, checks the detail preview, uses the separate visible-text Add to prompt action, performs at most one activation, and waits boundedly for one ready chip. Chip identity is read by `flowVideoChipMediaIdFromImageUrl`: HTTPS, exact `flow-content.google` host, exact `/image/<UUID>` pathname; the pathname UUID is compared to the dynamically discovered gallery media ID and signed query values are ignored. The supplied observation is retained at [Flow chip identity evidence](flow-video-chip-identity.md); it supports this identity rule for the inspected sample only.

Before activation, the worker writes a durable `flowVideoAttachmentOperations` record in IndexedDB. A previously unresolved intent is readback-only: a single exact ready chip can reconcile it to attached; otherwise the result stays uncertain and the action is not repeated. A verified completion remains idempotent. No prompt text, settings, Generate control, video queue, prepared JSON, or completion status is modified. Vids items do not expose the action.

Offline unit coverage was expanded with supported and rejected chip URL parser cases. Focused Vitest: `tests/unit/flowVideoReference.test.ts` **10/10 PASS**. The DOM tests remain fixture-based and their prior identity callback is mocked; they are not live compatibility evidence. Typecheck, full ESLint, and production build passed; package ID `automat-faceless-0.1.0-mvynvr68` (4 JavaScript bundles; existing Vite inlineDynamicImports/code-splitting warning). An initial sandbox Vitest launch failed with `spawn EPERM`; rerunning with the reviewed test command passed. Request-path integration coverage was added in the follow-up below. Live attachment remains **NOT_RUN**. G-FLOW-VIDEO remains **NOT_PASSED**.

## P09.1 request-to-handler integration verification — 2 November 2026

The previously missing offline request-to-handler integration coverage is now **COMPLETE**. `tests/integration/flowVideoReferenceAttachment.test.ts` calls the real `createFoundationClient`, production `AppRequestSchema` parsing, `createConnectionMessageListener` dispatcher, `createFlowVideoAttachmentHandler`, and `ExtensionRepositories` against an isolated transactional repository fixture. Only external tab and `chrome.scripting.executeScript` boundaries are simulated. The fixture asserts every injection targets the intended tab and exact document, candidate capture receives the inspected gallery URL, and durable `action_intent` is present before the simulated Add action.

Coverage includes structured success; malformed/missing requests, missing item and wrong destination; changed/unverified target and document; missing/corrupt saved pin and candidate hash mismatch; simulated chip identity rejection; concurrent claims; lost response; injection exception; recreating repositories/handler after uncertainty; exact attached readback; later Shot assignment preserving the prepared reference; and unchanged prepared prompt/queue state. Simulated page success is offline evidence only.

`tests/browser/flowVideoAttachmentStorage.spec.ts` also runs against actual Chromium IndexedDB. It opens a version-9 database with existing prepared batch, pinned media and queue records, upgrades through `AutomatDatabase` version 10, confirms those records survive, claims an intent through the production Dexie-backed `ExtensionRepositories`, closes/reopens the database, and verifies the intent remains. Its second path runs the production client/dispatcher/handler/repository against actual IndexedDB while simulating only the browser scripting boundary.

Results: focused Vitest **4 files / 40 tests PASS** (`flowVideoReferenceAttachment`, `videoBatchPreparation`, `flowVideoReference`, `messages`); Chromium IndexedDB test **1/1 PASS**; typecheck, full ESLint, production build **PASS** (package `automat-faceless-0.1.0-mvyofeth`, 4 JavaScript bundles; existing Vite inlineDynamicImports/code-splitting warning); `git diff --check` **PASS**. No live Flow action was performed. Live attachment remains **NOT_RUN** and G-FLOW-VIDEO remains **NOT_PASSED**.

## P09.2 one prepared Flow item - offline implementation

`PreparedBatchReview` exposes one explicit **Generate this shot once** button only for an attached Flow item. It sends `flow.video.generateOnce` for that prepared batch/item; there is no next-item loop or queue. The worker validates the immutable prepared source text/hash, the selected item’s exact raw body/content hash and Shot-ID pairing, stored manual confirmation, current selected Flow binding, original pinned bytes/hash, and exactly one ready chip matching the pinned media UUID in the bound document.

Prompt entry reuses `enterFlowVideoPrompt`, the existing bounded CDP text entry and exact immediate/stable-settled readbacks. Different existing editor text is left untouched. The existing debugger lease, read-only Generate inspection, button ownership recheck, and one-shot mouse activation helpers are reused; no settings are inspected. Immediately before activation the worker revalidates target/frame/document, exact prompt, ready reference chip and enabled supported Generate control. An item-bound `dispatch_intent` is atomically written to the existing attachment operation before activation. Repeated requests, worker restarts, or uncertain delivery observe that record and never activate again. The same row retains attachment and historical reconciliation evidence.

Focused offline tests: **5 files / 44 tests PASS**, including pairing mismatch, readback mismatch, reference/document changes, concurrent/repeated requests, uncertainty without replay, shared video prompt entry, and existing P09.1 attachment/verification regressions. Typecheck, ESLint, production build and diff check passed. Build ID `automat-faceless-0.1.0-mvz0sz8k`; output `dist/` (4 validated JavaScript bundles). **Live verification NOT_RUN** by request; no provider Generate action occurred. P09.3 was not started.

## Build output directory audit - 2 November 2026

The exact P09.1 project root is `C:\Users\ASUS\Desktop\automat-faceless-roadmap-2026-10-28`; `tools/build.mjs` writes to the root `dist/` directory and validates JavaScript bundle IDs against one generated ID. Before rebuilding, every JavaScript bundle in `dist/` used `automat-faceless-0.1.0-mvxkytjz`, older than the latest reported production ID `automat-faceless-0.1.0-mvyofeth`; the output was stale but not mixed. A single production build from this root produced `automat-faceless-0.1.0-mvyp4mzf` in all four bundles and passed the packaged-output validator. Browser inventory exposed no available browser, so installed-extension ID/folder/dashboard verification is **NOT_RUN**.

## P09.2 exact-prompt readback investigation - 2 November 2026

The selected Flow editor observed by the user was empty, and the single ready Ingredient chip was inside the composer boundary. In `promptEntry.ts`, the video handler supplied the verified gallery media ID, but the first shared composer inspection and remote editor-object lookup omitted it. The serialized resolver consequently rejected the whole composer as `composer_media_present`; this branch precedes securing the editor object, focusing, and sending `Input.insertText`. The worker's P09.2 handler collapses a non-verified fill into persisted `exact_prompt_readback_failed`, so that stored reason alone does not retain the actual prompt-entry code. The source-level branch is confirmed and consistent with the supplied DOM. The historical operation, exact prepared prompt line endings, and generation-intent row could not be inspected because no installed browser/storage surface was available; their historical state is not asserted.

The correction passes the verified media ID through both resolver entry points and the stable-readback rebind. Its acceptance remains narrow: exactly one visible ready Ingredient chip with the expected exact `flow-content.google/image/<UUID>` identity is tolerated; other media still block. The Chromium regression invokes the real prompt-entry implementation and CDP insertion against a local synthetic Flow-shaped DOM, then checks exact immediate and settled reads and confirms no clicks/submits. The fixture uses LF; CRLF remains subject to existing exact-readback mismatch coverage, with no newline normalization added to production.

Offline checks: focused Playwright **1/1 PASS**; focused Vitest **5 files / 44 tests PASS**; typecheck **PASS**; ESLint **PASS**; build **PASS**, ID `automat-faceless-0.1.0-mvz1cho3`, output `dist/`; diff check **PASS**. This does not establish live prompt insertion or generation. Installed browser and operation readback **NOT_RUN**; no live prompt insertion or Generate occurred. P09.3 was not started.

## P09.3 persisted sequential Flow video queue - 2 November 2026

The prepared Flow batch now exposes a single Start action. The queue automatically calls the existing P09.1 reference attachment handler and P09.2 prompt/readback/one-shot generator per item. Per-shot attach and Generate controls are hidden for Flow queue processing. Pause and Stop prevent subsequent items; they leave an in-flight operation and its durable attempt intact. Resume uses the stored position. Repeated Start requests and worker restarts do not resend dispatched or uncertain operations. Queue state, Shot/reference/prompt-hash binding, check deadlines, result identity, and revision are persisted in a new additive IndexedDB v11 table. Existing image queue data and transitions remain unchanged; `scheduler.ts` shares its serialized alarm runtime between the image and video queue paths.

Dispatch spacing is 30 seconds minimum. When the production queue has an attempt-bound read-only inspector, checks recur every 60 seconds. A completion is accepted only when the inspector returns the exact active attempt ID, explicit attributable status, and a stable result identity. No production video result attribution reader is currently available, so the queue pauses at **Awaiting verification** and does not dispatch another item. This is also how the known historical Shot 1 is handled: its intent remains untouched, and if its durable intent cannot be read, the exact known item is held as uncertain. Screenshots, elapsed time, or a generic finished tile never mark it complete.

Checks: focused Vitest **7 files / 73 tests PASS**, including scheduling, attribution requirements, restart, duplicate Start, failures/no replay, Shot 1 preservation, one-action UI, and existing P09.1/P09.2/Images queue regressions; actual Chromium IndexedDB upgrade/reopen **1/1 PASS** (old prepared batch/reference/image queue preserved; new video queue store persists); typecheck, ESLint, production build and diff check **PASS**. Package ID `automat-faceless-0.1.0-mvz2foi3`; output `dist/` (4 validated bundles). Live generation and installed-browser verification **NOT_RUN**. The existing Shot 1 was not changed or replayed. P09.4 remains unverified.

## P09.3 Images-style timed submission correction - 2 November 2026

This entry supersedes the earlier P09.3 completion-attribution behavior above. The completion-inspection gate has been removed from queue progression. A successful P09.2 dispatch is recorded as **Sent** after a durable queue receipt is persisted from the matching item-bound generation operation. The next pending pair is dispatched no sooner than 30 seconds after that receipt, regardless of provider completion. The worker does not inspect result history or require completion acknowledgement. The UI says **All sent; provider completion not verified** and never labels that state “All videos completed.”

Generate readiness follows the existing Images behavior: a pre-intent `generate_disabled` inspection stores a readiness start/deadline/check time, rechecks through the shared alarm runtime, and pauses after 60 seconds. No generation intent exists during this wait. A lost reply with a durable matching `dispatched` operation is recorded as Sent; an uncertain or mismatched activation stays blocked and is not replayed. Startup migrates earlier completion-wait items to Sent only when the existing generation record matches the prepared item, reference, prompt hash, and target. This preserves the existing Shot 1 dispatch and continues only with remaining pending pairs. Pause/Stop prevent later dispatches; Resume and restart retain sent receipts and readiness state. The Images queue code was not changed.

Offline checks: focused Vitest **5 files / 43 tests PASS**; typecheck **PASS**; ESLint **PASS**; build **PASS**, package ID `automat-faceless-0.1.0-mvz34gxj`, output `dist/` (4 JavaScript bundles); diff check **PASS**. React presentation tests print existing `act(...)` warnings; assertions pass. Live queue behavior and generation are **NOT_RUN**. No provider generation or image queue changes were made.

## Shot 2 candidate byte mismatch diagnostic - 2 November 2026

Current source trace: the handler validates prepared reference metadata against the pinned record, hashes the actual saved bytes and requires their size/hash to equal the prepared snapshot. It then reads exactly one fresh gallery candidate whose `data-media-id` equals the pinned `providerAssetId`, fetches the currently observed URL in the verified document when same-origin (or through the narrowly scoped extension fetch path when cross-origin), and hashes those fetched bytes before claiming attachment intent. Therefore the `candidate_bytes_mismatch` branch establishes that the fetched response bytes differ from the intact prepared/saved original. It does not identify whether `/asb/...` produced another representation or the response was otherwise different.

The current installed browser/storage was unavailable (`cua.getState` returned no browser surfaces). Shot 2's existing IndexedDB queue/operation row and the actual prepared, metadata, saved-byte, and candidate response values are **NOT_READ**. Only the user-supplied media ID and 1376×768 observation are available; neither proves byte equality. No live image fetch, attachment action, queue Resume, Generate, or storage mutation occurred.

To make the next safe inspection conclusive, a `candidate_bytes_mismatch` response now carries bounded, URL-free diagnostics: prepared SHA, stored metadata SHA, saved-byte SHA, fetched candidate SHA, candidate media ID/MIME/byte length, and dimensions when the acquisition context reports them. The video queue persists this diagnostic with the blocked item, and the UI exposes it in a disclosure. The regression uses the observed same-origin `/asb/...` URL shape and proves equal candidate ID/dimensions with different bytes remains blocked before intent/activation; a separate queue test proves only bounded diagnostics persist. No hash check, original bytes, pairing, Shot 1 receipt, or acquisition behavior was changed.

Offline results: focused Vitest **3 files / 37 tests PASS**; typecheck **PASS**; ESLint **PASS**; production build **PASS**, ID `automat-faceless-0.1.0-mvz3hxj9`, output `dist/` (4 validated bundles); `git diff --check` **PASS** (PROJECT_STATUS CRLF normalization warning). The actual live mismatch cause remains **UNDETERMINED** until those exact values are read. Video 30-second and Images 40-second timing and the 60-second readiness timeout are unchanged. Live verification **NOT_RUN**.

## Read-only Shot 2 reference byte inspection - 2 November 2026

The blocked `candidate_bytes_mismatch` item now has an explicit **Inspect reference bytes** action. It is available only while that same item remains failed for that reason. The worker reads the prepared batch/item/reference and the existing queue/operation state; validates the saved bytes against prepared and stored metadata; revalidates the current selected Flow target and exact bound document; resolves exactly one live candidate by the pinned media ID; acquires its current bytes through the existing same-origin page capture or scoped extension fetch path; and returns expected, metadata, saved and candidate SHA-256 values, MIME, byte sizes, dimensions when available, media ID and route category. It rechecks target/candidate and the queue revision before returning. No source URL, signed URL or query token is included.

This request is read-only: it does not mutate the queue, attachment operation, reference, or eligibility. It does not open the picker, click Add, enter a prompt, claim attachment/generation intent, resume the queue, or Generate. The UI keeps its result locally and offers no Resume/Start action as part of inspection.

Offline checks: focused Vitest **3 files / 33 tests PASS**; typecheck **PASS**; ESLint **PASS**; build **PASS**, package ID `automat-faceless-0.1.0-mvz3v84o`, output `dist/` (4 validated JavaScript bundles); `git diff --check` **PASS**. Existing React `act(...)` warnings were printed by presentation tests; assertions passed. The installed browser was not available, so Shot 2's actual live byte inspection is **NOT_RUN**. No attachment, queue Resume, or Generate was performed.

### Resolve `/asb/` references to observed Flow detail originals - 2 November 2026

For the observed `/asb/...` gallery representation, P09.1 attachment and the read-only **Inspect reference bytes** action now share the same exact-document resolver. It uniquely matches the visible gallery tile by the pinned media ID and current gallery URL, clicks that tile to read the complete `img[alt="Read-only image view"]` source URL, and fetches that fresh URL through the existing scoped extension permission path. The URL is never reconstructed, persisted, or included in diagnostics. The existing `flowReferenceResource` policy enforces HTTPS, exact `flow-content.google`, `/image/<UUID>`, and UUID equality with the pinned media ID. The detail overlay is dismissed and the matching gallery tile must be restored before attachment's candidate/target revalidation and action intent.

The `/project/<project>/edit/<opaque-route-id>` overlay route is validated as the same exact project on `flow.google.com`; its opaque route ID is not compared with the asset UUID. Injection document IDs remain exact. Original fetched bytes are still SHA-256 compared to the unchanged prepared reference; a mismatch stays blocked before intent. No preview or transformed gallery representation is substituted for saved bytes.

Checks: focused Vitest **2 files / 30 tests PASS**; typecheck and ESLint **PASS**; production build **PASS**, ID **`automat-faceless-0.1.0-mvz4bted`**, four JavaScript bundles, output `dist/`; `git diff --check` **PASS** with the existing CRLF normalization warning on PROJECT_STATUS. Installed-extension verification and any attachment/queue Resume are **NOT_RUN**. No Generate occurred.

### Flow connection flicker during reference inspection - 2 November 2026

Confirmed source cause: `parseProviderRoute` recognized only `/project/<ID>`, while the read-only asset detail view uses the bounded project-scoped path `/project/<ID>/edit/<UUID>`. `chrome.tabs.onUpdated` parsed that URL as unknown and treated it as `project_route_changed`, invalidating the selected connection. The parser now accepts only that explicit UUID detail suffix and keeps the project canonical target unchanged. Its optional `/u/<account>/` prefix is preserved, so a different account still produces a different canonical target. Arbitrary subpaths and malformed detail IDs remain unsupported. The listener records an accepted route-only transition as `same_project_route_changed`; loading/reload events still invalidate verification.

The connection lifecycle handshake continues to require the selected tab/project/canonical target, exact browser document ID, and connector document token. Tests cover gallery ? detail ? gallery on the same document, a real document ID replacement, different project/account, unsupported nested routes, and the existing manual-disconnect race. Closed-tab invalidation remains on the separate `tabs.onRemoved` listener.

Checks: focused Vitest **4 files / 84 tests PASS**; typecheck and ESLint **PASS**; production build **PASS**, ID **`automat-faceless-0.1.0-mvz4m3ca`**, four JavaScript bundles, output `dist/`; `git diff --check` **PASS** with existing CRLF warnings. Live flicker reproduction is **NOT_RUN**. No queue Resume, storage reset, or Generate occurred.

### Explicit recovery for a proven P09.3 pre-intent mismatch - 2 November 2026

The queue UI's ordinary Resume remains unavailable for failed/uncertain items. A separate **Recheck & Resume** action is shown only for a paused/blocked queue with one `failed / candidate_bytes_mismatch` item and no uncertain item. It does not rely on a prior successful inspection. The worker performs a new call to the shared read-only reference inspection path, which verifies the prepared/stored reference integrity, freshly resolves the exact pinned asset source, compares actual bytes to the unchanged prepared SHA, and revalidates the bound target. It also requires the mismatch item to have no stored attachment operation; any action intent, uncertain operation, unresolved generation state, changed target, changed operation snapshot or changed queue revision blocks recovery.

On success, an atomic update reuses the existing queue and changes only the pre-intent failed item back to pending. The previous reason is retained as `priorReason`, the original bounded byte diagnostic remains on the item, and no operation or prepared reference is deleted/replaced. The existing scheduler then continues from the remaining item, respecting the 30-second Videos interval and 60-second readiness timeout. A matching durable Shot 1 dispatch receipt remains Sent and is never replayed. Images 40-second behavior is untouched.

Checks: focused Vitest **3 files / 39 tests PASS** (recheck success, mismatch/target-change rejection, action and generation intent rejection, concurrent operation insertion, old evidence retention, Shot 1 skipping, UI wiring); typecheck, lint, build, and diff check **PASS**. Build ID **`automat-faceless-0.1.0-mvz4zelf`**, output `dist/` (4 validated bundles). Live Resume and Generate are **NOT_RUN**.

### P09.1 picker `candidate_missing_or_virtualized` diagnosis and correction - 2 November 2026

Production dispatch uses `flowVideoAttachmentActionInPage` from `flowVideoAttachment.ts`; the similarly named reason in `platforms/flow/video.ts` is an offline/helper path not imported by the worker. The production picker function has two precise failure returns: no picker thumbnail whose current URL equals the exact selected gallery URL appears within the row wait; or after selecting that row, the same row, matching detail preview, and exactly one Add control fail to become observable within the selection wait.

Source inspection disproved the source-URL replacement hypothesis. `acquireCandidateBytes` returns original bytes but no URL; the fresh gallery URL remains in `candidate.url` and is passed to the picker action. A regression asserts the worker fetches the detail-original signed URL while the action receives the `/asb/` gallery URL. Source confirmed the selection-order issue: the old function required the detail preview and Add button before clicking the row and inspected the preview immediately after the click. The fixed production injection resolves the exact row by URL first, selects it, waits for matching preview/Add readiness, then clicks Add. Exact identity and byte-hash checks remain intact.

`action_intent` is claimed immediately before the injected action. Either reason producer is reached before the Add click, so Add was not clicked when this reason is returned. The previous code could have opened the picker; it could have clicked the row only when preview and Add already existed. The persisted reason does not distinguish those sub-branches. No installed browser surface was available, so the actual Shot 2 operation/click telemetry is **NOT_READ**; no operation was mutated, replayed, or recovered.

Checks: focused Vitest **2 files / 31 tests PASS**; typecheck and ESLint **PASS**; production build **PASS**, ID **`automat-faceless-0.1.0-mvz58ssl`**, four JavaScript bundles, output `dist/`; `git diff --check` **PASS** with existing CRLF warnings. No Resume, replay, or Generate occurred.

### Exact Shot 2 pre-Add failure reconciliation - 2 November 2026

The existing queue now exposes a narrowly scoped **Reconcile Shot 2 pre-Add failure** action only for the supplied batch, item, reference, queue reason and uncertain state. The worker additionally compares the exact persisted attachment operation, including `updatedAt: 1793616678655`, and rejects any generation intent, preexisting reconciliation evidence, unrelated unresolved queue item, modified operation, or changed queue revision.

Before persistence it validates the prepared video pairing and exact saved reference assignment (source workspace/batch/hash, Shot ID, assignment version, media metadata, selected Flow project/tab/document), hashes the original stored bytes against the prepared SHA-256, re-reads and hashes the reference, and revalidates the bound target/document. Shot 1 must still have its matching dispatched generation operation and queue receipt. The historical producer review supplies the explicit no-Add-activation proof; absent chips are not consulted for replay authorization.

Reconciliation updates the same Shot 2 operation to a blocked reconciled state with bounded evidence retaining the original uncertain status, reason and timestamp, and updates the same queue to `paused` with Shot 2 pending and its old failure in `priorReason`. The update transaction atomically compares queue revision and operation snapshots. Shot 1 remains Sent. The request returns without calling attachment or Generate; Resume is exposed as a separate user action only after this transition. Images 40s, Videos 30s, and readiness timeout 60s are unchanged.

Offline verification: focused Vitest **2 files / 23 tests PASS**, including successful exact-snapshot transition, changed-operation rejection, generation-intent and unrelated-uncertainty rejection, prior evidence/Shot 1 preservation, zero attachment/Generate, and UI Resume availability without auto-Resume; typecheck and ESLint **PASS**; build **PASS**, ID `automat-faceless-0.1.0-mvz5qesp`, output `dist/` (4 validated bundles). Live storage reconciliation, Resume and Generate are **NOT_RUN**.

### Flow picker virtualized-row blocker — 8 November 2026

The current production injection remained bound to the verified document ID and exact gallery URL, but its row scan only queried currently rendered picker rows for that URL. It did not traverse Flow's virtualized Asset list. It also mapped both a missing exact row and a wrong selected preview or unavailable Add button to `candidate_missing_or_virtualized`, so persisted queue evidence could not distinguish those states. The action now performs at most eight bounded scroll-position checks in that same document and restores the list position when the exact row is absent. It selects only the row containing the exact already-verified gallery URL. It returns separate `picker_exact_row_missing`, `picker_selected_preview_mismatch`, and `picker_add_not_ready` reasons. The original media ID, prepared reference hash verification, and item-to-shot pairing checks remain unchanged; no card index, similar thumbnail, Add retry, or Generate path was added.

The connected browser inventory returned no browser or app surfaces, so the requested existing Shot 1 operation and 9-item queue could not be read from durable storage. The supplied `candidate_missing_or_virtualized` reason plus dashboard `response_timeout` does not establish whether Add or Generate activated. The existing recovery guard only reconciles its exact historical record; this exact batch has no inspectable proof to meet that guard and is **not safe to resume or recover in this session**. It was not mutated, resumed, or replayed; all nine pairings remain unverified here.

Offline verification: picker unit suite **15/15 PASS**, including exact-row absence, selected-preview mismatch, unavailable Add, and no Add activation on pre-Add failures. Queue and attachment integration suites **33/33 PASS**, including guarded pre-Add recovery and refusal when delivery/operation state is uncertain. Typecheck **PASS**. Focused ESLint on changed source/tests **PASS**; repository-wide lint reports existing errors in `eslint.config.js`, duplicated `saved-key.js` copies, and `tests/unit/hostedHelperConfig.test.ts`. Local package build **PASS**, ID `automat-faceless-0.1.0-mw7ms5qv`, four validated JavaScript bundles. Live state inspection, recovery, Resume and Generate are **NOT_RUN**.
### Flow video startup alarm isolation - 10 November 2026

The confirmed defect was outside the picker bytes: Flow video startup and Images shared `nonVidsQueueReady`, and every non-Vids alarm awaited it. A Flow reconciliation rejection therefore dropped delivered Flow alarms, and Flow had no startup retry analogous to Vids. A second startup blocker was `listFlowVideoQueues()`: any invalid saved row threw `flow_video_queue_invalid` and prevented every valid Flow queue from reconciling or restoring its alarm.

The correction separates Flow readiness from Images, adds one bounded Flow cold-start retry alarm, and routes Flow queue alarms only through Flow readiness. Flow startup now uses `listFlowVideoQueuesForStartup()`, which returns valid queues and bounded diagnostics for skipped invalid rows; strict reads still use `listFlowVideoQueues()`. The retry only reconciles durable state and restores per-queue alarms; it does not activate attachment or Generate. Picker exact-URL identity, prepared reference hashes, exact prompt bytes, no-replay handling, and the Vids queue were not altered.

Offline checks: focused Flow/Vids Vitest **4 files / 82 tests PASS**; full Vitest **868 passed / 10 failed**, with the same failures reproduced at baseline `916634b` in untouched `flowProjectVideos`, `referencePickerPresentation`, and stale repository table-list tests; typecheck **PASS**; scoped ESLint **PASS** (repository-wide lint retains pre-existing unrelated errors); build **PASS**, package ID **`automat-faceless-0.1.0-mwafcgjy`**, output `dist/`; `git diff --check` **PASS**. The connected browser/storage surface was unavailable, so the failed batch was not inspected, recovered, resumed, or replayed. Live Flow verification remains **NOT_RUN** and G-FLOW-VIDEO remains **NOT_PASSED**.

### Flow video `target_changed` after a document reload - 10 November 2026

The reported queue was `prepared:default:16c07f9e-2a39-4815-b10e-cfedc9a78293`, target `https://flow.google.com/project/b1f07cad-74d4-432d-880a-43b080d631c0` on Tab `1957333420`, paused with 0 of 5 prompts sent and Shot 1 failed as `target_changed`. No connected browser or installed-extension storage was available, so the exact queue and attachment-operation rows, the live document IDs, and the original failure branch remain **NOT_READ**. The leading source-level explanation is a stale pinned-reference document ID: queue-level revalidation compares only the prepared batch target with the current document, while the attachment preflight also required `pinned.documentId` to equal the current document. A Flow reload can change only the document ID while the same tab/project/canonical target, pinned provider asset ID, and saved bytes remain valid. A batch prepared after that reload could therefore pass queue revalidation but fail as `target_changed` before any attachment intent.

The attachment preflight now allows the pinned reference to originate from an older document only when its tab, project, and canonical target still match. The current document must still expose exactly one candidate with the exact pinned provider asset ID, the fetched candidate bytes must still match the prepared SHA-256, and the route/document/composer checks still run immediately before the single action. The same document-reload allowance is applied to attached-chip verification and generation reference readback; those paths still require the exact chip media ID in the current document and the same selected target. Picker identity, prepared prompt bytes, prompt hashes, reference bytes, item pairing, and no-replay handling are unchanged. No Flow `executionDocumentRebind` was added because the prepared batch target is required to match the current document before this recovery applies.

Explicit Resume now has a guarded pre-intent `target_changed` recovery. It applies only when the queue has exactly one failed `target_changed` item, that item has no attachment operation or generation, all other items are pending with no operation or sent with a matching dispatched generation and durable receipt, and a fresh target revalidation succeeds. An atomic queue-plus-operations update resets only that item to pending and stores `priorReason: "target_changed"`; the normal attachment preflight then runs again from the beginning. Any existing operation/generation, uncertain item, changed queue snapshot, changed operation snapshot, or failed revalidation refuses the reset. Automatic alarms do not perform it.

Offline checks: focused Flow and queue-presentation Vitest **4 files / 58 tests PASS**; additional Flow unit and Vids queue suites **4 files / 77 tests PASS**; full Vitest **79 files / 886 tests: 876 passed, 10 failed only in the same pre-existing baseline tests** (`flowProjectVideos`, `referencePickerPresentation`, stale `repositories` table-list assertion) plus two Playwright files collected by Vitest. The new tests cover attachment with an older pin document, refusal for a different tab/project/canonical target, generation readback with an older pin document, guarded queue recovery, refusal when an operation exists or target revalidation fails, and the Resume presentation. Typecheck **PASS**; scoped ESLint **PASS**; production build **PASS**, package ID **`automat-faceless-0.1.0-mwajeuel`**, four validated JavaScript bundles; `git diff --check` **PASS**. The reported queue was not inspected, recovered, resumed, or replayed. Live Flow attachment, Generate, and delivery remain **NOT_RUN**, and G-FLOW-VIDEO remains **NOT_PASSED**.

### Videos prepared-batch and timed-queue presentation - 2 November 2026

Presentation now follows the existing Images queue and shared design system. Shared Buttons replace the native queue action controls; colors come from semantic accent/surface tokens. The summary groups queue state, durable receipt progress, and current/next Shot. Its labelled progress bar counts matching durable dispatch receipts and says “N of 5 prompts sent.” A large MM:SS clock and interval bar derive from persisted `nextActionAt`; the UI timer has no scheduler/dispatch side effects. The 30-second interval reaches 100% at zero, where presentation reports the actual checking/sending state. Readiness continues to use the existing scheduler's 60-second timeout. Paused/stopped/all-sent queues show no active countdown. Shot cards retain thumbnails, Shot IDs, sent/pending/blocked badges, exact JSON and hash; historical diagnostics remain expandable while current blockers stay visible. Declared duration remains user-entered metadata.

On an observed transition to matching durable receipts for every item, the existing toast host displays “All N video prompts sent to Flow successfully.” It is not emitted for an already-finished initial load or repeated render. The persistent all-sent heading is “All N image–prompt pairs sent to Flow” and its note says “Video completion is checked in Flow.” No state is called Generated or Completed.

Offline results: focused Vitest **1 file / 10 tests PASS** including transition/deduplication; Playwright Chromium fixture **1/1 PASS** for Ready/Sending/Waiting/Paused/Blocked/All sent, light/dark desktop and mobile, countdown/interval reaching 00:00/100%, no horizontal overflow, and no worker action from timer ticks; typecheck, ESLint, build, and `git diff --check` **PASS**. Build ID `automat-faceless-0.1.0-mvz6m277`, `dist/`, four JavaScript bundles. Screenshots: `artifacts/video-queue-presentation/ready-light-desktop.png`, `sending-light-desktop.png`, `waiting-light-desktop.png`, `paused-light-desktop.png`, `blocked-light-desktop.png`, `all-sent-light-desktop.png`, `waiting-dark-desktop.png`, `waiting-light-mobile.png`, `waiting-dark-mobile.png`. Live queue or clip status was not inspected; the user's report remains unverified by this run (**NOT_RUN**). Images' 40-second gap, Videos' 30-second gap, readiness timeout, scheduler, receipt, and execution paths are unchanged.

### Flow project gallery virtualization and `candidate_missing` recovery - 12 November 2026

The supplied report is queue `prepared:default:82584b78-570f-42b2-b6b0-de1a0a3aef7d`, destination Flow, target `https://flow.google.com/project/45d6b0cf-a6e4-4e7f-91db-d9a086de1588` on Tab `1957333497`, with 11 paired shots, 0 of 11 prompts sent, and Shot 1 blocked as `candidate_missing`. No connected browser or installed-extension storage was available, so the exact queue row, attachment-operation rows, current document ID, gallery DOM, and the original pre-failure scroll position remain **NOT_READ**. The queue and operation were not mutated, resumed, or replayed in this session.

Source review found the pre-intent cause in `src/background/handlers/flowVideoAttachment.ts`: both attachment start and read-only inspection resolved the pinned provider media ID by querying only the images currently rendered as `flow-image-tile img[data-media-id]`. Flow renders the project gallery through `cdk-virtual-scroll-viewport`, so an exact pinned tile outside the current virtual-scroll window is absent from the DOM and produced `candidate_missing` before `claimFlowVideoAttachmentOperation`. No Add or Generate activation had occurred for that failure.

`flowVideoGalleryCandidateInPage(providerAssetId)` now resolves the exact tile without any position or thumbnail-similarity fallback. It first checks the rendered DOM, then checks at most eight bounded scroll positions in each eligible visible `cdk-virtual-scroll-viewport`, excluding the composer and the Asset picker list. A missing search restores each inspected viewport; a match is left rendered for the existing detail-resolution and attachment-action steps. The worker wrapper still requires the exact document ID, project route, pinned media ID, and exact gallery URL, and the existing candidate byte SHA-256 and post-byte revalidation checks are unchanged. Ambiguous or missing candidates still block before durable attachment intent.

Explicit **Resume** now recovers exactly one failed `candidate_missing` item as well as one failed `target_changed` item. The same guard applies to both: the failed item must have no attachment operation or generation; every other item must be pending with no operation or sent with a matching dispatched generation and durable receipt; fresh target revalidation must succeed; and the queue revision plus all operation snapshots must still match. The atomic update resets only that item to pending and retains `priorReason`. Automatic alarms do not perform this recovery. The review UI shows Resume for either single pre-intent reason and still shows no Resume for uncertain items or existing intent.

The separate image-settings checkbox issue is not a persistence defect. `src/app/App.tsx` deliberately clears the confirmation and shows **“Select a Flow project in Connections first.”** when `connections.getSelection` returns no selected Flow target with `tabId` and `canonicalTarget`. A checked checkbox records a confirmation bound to an actually selected project; without that selection the controlled checkbox cannot remain checked. The source behavior was not changed.

Offline checks: focused Vitest **4 files / 59 tests PASS** (`flowVideoGalleryCandidate`, `flowVideoReferenceAttachment`, `flowVideoQueue`, `destinationPresentation`). The new unit fixtures cover a direct tile match, a virtualized match found after scrolling with the matched tile left rendered, missing-candidate scroll restoration, and duplicate-ID ambiguity. The queue fixtures cover successful guarded `candidate_missing` recovery and refusal when an operation exists or target revalidation fails. Full Vitest: **80 files / 894 tests: 884 passed, 10 failed only in the same pre-existing baseline tests** (`flowProjectVideos`, `referencePickerPresentation`, stale `repositories` table-list assertion) plus two Playwright files collected by Vitest. Typecheck **PASS**; scoped ESLint on the changed source and test files **PASS**; production build **PASS**, package ID **`automat-faceless-0.1.0-mwczzksx`**, four validated JavaScript bundles; `git diff --check` **PASS**. Live gallery scrolling, Resume, attachment, Generate, and delivery remain **NOT_RUN**, and G-FLOW-VIDEO remains **NOT_PASSED**.

### Flow picker exact-row resolution after the gallery virtualization fix - 12 November 2026

The reported queue is `prepared:default:f1289b58-0322-478a-895b-0e18a10b9eb6` for `https://flow.google.com/u/4/project/90e7128f-a438-42f9-9106-1ffb77670e66` (Tab `78129695`), with 8 paired shots, 0 of 8 prompts sent, Shot 1 blocked as `picker_exact_row_missing`, and Shot 2 paused behind it. No connected browser or installed-extension storage was available, so the queue row, attachment operation, current document ID, live picker DOM and scroll position remain **NOT_READ**. The reason is produced before the Add activation, so no Add or Generate activation is established for that item.

Source review found the previous picker scan assumed that the `[role=listbox][aria-label='Asset list']` element exists at the instant after the trigger click, that the listbox element itself scrolls, and that the picker thumbnail URL is byte-identical to the gallery tile URL. Flow mounts this overlay asynchronously and can leave a previous hidden list in the DOM; it virtualizes the Asset list through a CDK viewport that may be an ancestor or descendant of the listbox; and it can render the same pinned asset through different signed `/asb/...` and `/image/<uuid>` URLs. Each condition independently yields no exact row and returns `picker_exact_row_missing` before intent.

`flowVideoAttachmentActionInPage` now waits up to two seconds for a visible Asset list, waits for a mounting overlay before toggling the trigger, resolves the real scrolling element (CDK viewport, listbox, nested scroll container, or nearest scrolling ancestor), and probes at most twelve evenly bounded scroll positions across the virtual range with a render wait. Any failed search, including an ambiguous match found while scrolled, restores the original position. Row identity accepts only the pinned media ID, the exact observed gallery URL, or an identical non-generic pathname; multiple matches block as `picker_exact_row_ambiguous`, no row remains `picker_exact_row_missing`, and a picker that never becomes visible is `picker_not_open`. The detail-preview readiness check uses the same identity helper. The pinned media ID, prepared reference SHA-256 and byte size, item-to-shot pairing, target/document binding, no-replay rules, and chip verification are unchanged. No card position, title, filename-order, or thumbnail-similarity fallback was added.

Offline checks: focused `flowVideoReference` **20/20 PASS**, including delayed overlay mount, virtualized picker scrolling with exactly one Add activation, a stale hidden list returning `picker_not_open`, ambiguous rows with zero Add activation, and cross-representation pinned-ID matching; related gallery/queue/attachment suites **47/47 PASS**; full Vitest **80 files / 899 tests: 889 passed, 10 failed only in the same pre-existing baseline tests** (`flowProjectVideos`, `referencePickerPresentation`, stale `repositories` table-list assertion) plus the two known Playwright collection errors. Typecheck **PASS**; scoped ESLint **PASS**; production build **PASS**, package ID **`automat-faceless-0.1.0-mwdf2jkr`**, four validated JavaScript bundles; `git diff --check` **PASS**. The reported queue was not inspected, recovered, resumed, or replayed. Live picker scrolling, attachment, Generate, and delivery remain **NOT_RUN**, and G-FLOW-VIDEO remains **NOT_PASSED**.

### Flow picker Uploads tab and guarded pre-Add retry - 12 November 2026

The supplied live report is queue `prepared:default:b7ae78c4-a3f9-4857-bc61-8d888eceae8c0` for `https://flow.google.com/u/4/project/e9e94ec5-0f0e-4592-90d5-4d83a201bb03` (Tab `78129710`), with 12 paired shots, 0 of 12 prompts sent, Shot 1 blocked as `picker_exact_row_missing`, and Shot 2 paused behind it. No connected browser or installed-extension storage was available, so the queue row, attachment operation, live picker DOM and scroll position remain **NOT_READ**. The two supplied screenshots show the Flow picker open on **All / Recent** with only generated turtle, leaf and snake assets, while the project grid behind it contains Earth images; the picker's left rail includes an **Uploads** tab. The dashboard screenshot shows the queue **Paused** with no Start or Resume action. These observations establish that the exact asset was not in the inspected tab, not that it is absent from the project.

`flowVideoAttachmentActionInPage` now repeats its exact-identity search across the picker's **All**, **Images** and **Uploads** asset tabs. Tab controls are resolved only from the container that also owns the Asset list, require exact visible labels, and are never taken from the document-level Flow sidebar. Each tab switch waits for a visible list and render turn; a failed search restores the originally inspected tab and scroll position. The row and detail-preview identity rules are unchanged: pinned media ID, exact observed gallery URL, or identical non-generic pathname; multiple matches block as `picker_exact_row_ambiguous`. No title, position, filename, or thumbnail-similarity fallback was added, and only an exact match can be clicked or added.

Picker reasons are now recorded with `pickerPreAddEvidence` (`addClickAttempted: false`), because the in-page action can return them only before its sole Add click. The queue exposes `flow.videoQueue.retryPreAddPickerFailure` for exactly one paused/blocked item whose reason is in the closed picker set. It requires the matching operation to be `uncertain`, to have that same reason, and to have no `verifiedAttachment` or `videoGeneration`; every other item must be pending without an operation or sent with a matching dispatched generation and durable receipt; fresh target revalidation must succeed; and the queue, operation and all operation snapshots must still match. The atomic update marks the operation `pre_add_failure_reconciled` with `preAddReconciliationEvidence`, resets only that item to pending, sets the queue to waiting, and retries attachment. Legacy picker operations from `mwdf2jkr` have no evidence field but remain acceptable because no post-Add branch can emit a picker reason. Post-click reasons such as `attachment_uncertain`, and any operation with a verified attachment or generation, are refused. The review UI now shows **Retry Shot N** and **Stop queue** for this one state instead of silently offering no action.

Offline checks: focused `flowVideoReference` **21/21 PASS**, adding the All-to-Uploads tab-switch case with exactly one Add activation; focused picker/queue/review presentation **3 files / 57 tests PASS**; related gallery/queue/attachment suites **49/49 PASS**; full Vitest **80 files / 903 tests: 893 passed, 10 failed only in the same pre-existing baseline tests** (`flowProjectVideos`, `referencePickerPresentation`, stale `repositories` table-list assertion) plus the two known Playwright collection errors. Typecheck **PASS**; scoped ESLint **PASS**; production build **PASS**, package ID **`automat-faceless-0.1.0-mwdgis96`**, four validated JavaScript bundles; `git diff --check` **PASS**. The reported queue was not inspected, recovered, resumed, or replayed. Live tab switching, retry, attachment, Generate, and delivery remain **NOT_RUN**, and G-FLOW-VIDEO remains **NOT_PASSED**.

### Flow post-Add chip settle and read-only verification continuation - 13 November 2026

The live retry from build `mwdgis96` succeeded for Shot 1: the picker reconciled the pre-Add failure, attached the pinned reference, dispatched Generate, and the queue advanced. The next blocker was Shot 2 `chip_identity_unreadable_after_add`: Add had already been activated and the chip was visibly present in the composer, but the in-page action returned an unreadable chip identity as soon as any chip image lacked a parseable Flow `/image/<uuid>` URL. The previous loop failed immediately instead of allowing the chip thumbnail URL to settle. No Add or Generate replay occurred for that item.

`flowVideoAttachmentActionInPage` now reads every image inside each Ingredient chip through `currentSrc`, `src`, and the `src` attribute, accepts a chip only when its images resolve to one unambiguous Flow media ID, and observes the post-Add chip for up to **10 seconds** (100 x 100 ms). A transient empty or unreadable image no longer fails the action; the final reason is `chip_identity_unreadable_after_add` only when a settled chip still has no parseable identity, otherwise `attachment_uncertain`. Picker row selection is also broadened from `button[role=option].asset-item` / `img.asset-thumbnail-image` to any `[role=option]` row inside the visible Asset list and any image it contains, while keeping the same exact pinned-media-ID / exact-URL / identical-pathname identity rule and the single Add activation.

The paused queue now exposes `flow.videoQueue.verifyAttachedReferenceAndContinue` and a **Verify Shot N & Continue** action for exactly one uncertain post-Add reason (`chip_identity_unreadable_after_add`, `attachment_uncertain`, or legacy `attachment_unverified`, plus read-only verification reasons after a failed attempt). The guard refuses any operation with `pickerPreAddEvidence`, `verifiedAttachment`, or `videoGeneration`; requires every other item to be pending without an operation or sent with a matching dispatched generation and durable receipt; revalidates the target; and requires the queue, operation and all operation snapshots to still match. It resets only that item to pending and routes it through the existing `attach()` uncertain-operation branch, which calls the read-only `verifyAttachedReference`: Add is never clicked again. `verifyAttachedReference` itself now polls the bound document for up to **5 seconds** (20 x 250 ms) for exactly one ready chip with the pinned media ID, so a chip that is still settling at the moment the user clicks Continue does not require another manual action. Generate dispatches only after that exact-chip check succeeds.

Wait values in the current Flow video path: picker selected-preview/Add readiness waits up to **2 seconds** (40 x 50 ms); picker tab re-render waits up to **1.5 seconds** (30 x 50 ms); post-Add chip settle waits up to **10 seconds**; read-only chip verification waits up to **5 seconds**; Generate readiness waits up to **60 seconds**; and the inter-shot dispatch gap is **30 seconds**. These are bounded waits, not blind sleeps before activation.

Offline checks: focused `flowVideoReference`, `flowVideoQueue`, `destinationPresentation`, and `flowVideoReferenceAttachment` **4 files / 64 tests PASS**, adding a non-button option-row fixture, a delayed chip-thumbnail fixture that fails under the old immediate-read loop, guarded post-Add verification/recovery, refusal for verified/pre-Add-evidenced/changed-target operations, and the review action. Full Vitest **80 files / 910 tests: 900 passed, 10 failed only in the same pre-existing baseline tests** (`flowProjectVideos`, `referencePickerPresentation`, stale `repositories` table-list assertion) plus the two known Playwright collection errors. Typecheck **PASS**; scoped ESLint **PASS**; production build **PASS**, package ID **`automat-faceless-0.1.0-mwf3b8j5`**, four validated JavaScript bundles; `dist/background.js` contains `verifyAttachedReferenceAndContinue`, `flow_video_queue_verification_not_recoverable`, and `chip_identity_unreadable_after_add`; `git diff --check` **PASS**. The live queue was not inspected or mutated in this session. The user must reload the unpacked extension, re-verify the Flow target because the build ID changed, and then use **Verify Shot N & Continue**; live completion remains **NOT_RUN** and G-FLOW-VIDEO remains **NOT_PASSED**.

### Flow video dispatch gap — 15 November 2026

Flow's new inter-prompt dispatch gap is 15,000 ms (previously 30,000 ms). Its scheduler, new deadlines, and countdown display use the same Flow-specific constant. The first prompt remains immediate. Persisted later `nextActionAt` deadlines remain authoritative; no queue migration or rewrite occurred. Generate readiness timeout/polling and all reference/prompt/connection/attachment checks are unchanged. Vids remains 50,000 ms; Images remains 20,000 ms.

Focused integration/unit verification: Flow, Vids, and Images queue suites **89/89 PASS**. Typecheck, scoped ESLint, and production build PASS; build ID `automat-faceless-0.1.0-mwhidexs`. No browser or live provider verification was performed.

### Existing composer chip identity recovery — 17 November 2026

`existing_chip_identity_unreadable` is produced by the pre-picker check when a current Ingredient chip exists but no supported `flow-content.google/image/<UUID>` identity can be extracted. The old reader closed over the initial composer root and failed immediately, so a transient thumbnail load or Angular composer replacement could leave it reading a detached/stale subtree. The source reason alone cannot distinguish those cases from a persistently unreadable chip. A readable different media ID remains `existing_chip_conflict` and is not accepted.

The check now re-resolves the visible connected composer and chip on each bounded settle poll (up to 5 seconds), waiting for identity and `aria-busy=false`. Only one live chip with the exact pinned media ID is accepted. Timeout remains blocked; wrong-reference and unreadable chips are never removed or replaced. New operation rows record `existingChipPreAddEvidence` because this branch returns before opening the picker or clicking Add. The existing guarded **Verify Shot N & Continue** path can read-only verify this specific uncertain operation; it never replays Add, and Generate remains behind exact chip, prompt, target, and readiness checks. Legacy operations without the new evidence field can use that read-only verifier because the persisted reason is emitted only by this pre-picker branch.

Queue review now prioritizes the failed/uncertain required shot over later pending shots in “Current / next,” so a blocked Shot 1 is not presented as though Shot 2 can proceed. Resolved action notices report the returned queue state and do not claim attachment is still retrying after a paused result.

Offline regressions: `flowVideoReference`, `flowVideoReferenceAttachment`, `flowVideoQueue`, `destinationPresentation` — **4 files / 102 tests PASS**, covering delayed identity, composer rerender, wrong/unreadable/busy chips, durable pre-Add evidence, uncertain Add verification, queue recovery without duplicate attach/Generate, and truthful current-shot messaging. Typecheck and scoped ESLint **PASS**. Final build **PASS**, ID `automat-faceless-0.1.0-mwk6j9am`; `git diff --check` **PASS**. Read-only browser inspection was **NOT_RUN** because the native CUA pipe was unavailable; the reported live operation row and chip state are **NOT_READ**. No reload, queue mutation, or provider action occurred.

### Flow original reference host regression — 17 November 2026

Exact producer: `acquireCandidateBytes` in `flowVideoAttachment.ts`, after `flowResolveOriginalImageUrlInPage` returns the original detail image URL. `flowReferenceResource(url, mediaId)` accepts the established HTTPS `lh3.googleusercontent.com` and `flow-content.google` formats with strict validation; a second check then rejected every resolved URL except `flow-content.google` as `reference_origin_unsupported`. This is before byte comparison, attachment intent, Add or Generate. The `lh3` policy and original direct candidate fetch are present in the earlier implementation. The regression was introduced by commit `04f7bf8` (2 Nov): its `/asb` detail-resolution refactor added the redundant `flow-content.google`-only check. Current resolver identity still comes from the uniquely visible tile matching the pinned `data-media-id`, requires the exact observed gallery URL, opens that tile, and returns the rendered original detail image URL. It does not substitute a preview, saved object URL, or chip thumbnail.

Fix: removed only the contradictory host restriction. The shared resource validator still rejects unsupported origins, credentials, malformed URLs, and mismatching `flow-content.google/image/<UUID>` identities; permissions remain origin-scoped and redirects remain constrained to the same permission. Added a production-path integration case where the `/asb` gallery tile resolves to a previously approved `lh3.googleusercontent.com` original and reaches the single guarded Add. Existing wrong UUID, unsupported origin, queue recovery and duplicate activation tests remain in the focused run.

Offline verification: focused attachment/queue/resource/reference suites **4 files / 95 tests PASS**; typecheck and scoped ESLint PASS; production build PASS, ID **`automat-faceless-0.1.0-mwk6uw41`**; `git diff --check` PASS. This is mocked browser scripting and fetch verification. Live Flow DOM, original URL and installed queue/operation evidence remain **NOT_READ** (native CUA pipe unavailable); no extension reload, queue mutation or provider action occurred.
Live-causality clarification for this report: the failing attempt's `resolution.url` was not captured in available runtime evidence. The extra branch rejects `lh3.googleusercontent.com`; a returned `flow-content.google` URL would pass it. A separate historical live observation in this status file recorded a `flow-content.google` URL, but it is not tied to this 12-shot attempt and is not used to claim which URL it returned. Thus the source regression and its rejected-host condition are confirmed; that this exact live blocker took the `lh3` branch remains unverified.
### Flow original resolver preview-versus-resource gap — 17 November 2026

Sanitized source/test URL stages: the exact pinned gallery candidate is `https://flow.google.com/asb/<opaque>`; an intermediate loaded detail preview can also be `https://flow.google.com/asb/<opaque>`, which is not an original resource. Supported original formats remain the resource policy's `https://flow-content.google/image/<UUID>` (UUID must equal the pinned media ID) and the already-supported `https://lh3.googleusercontent.com/<path>` format. No signed query, token, or live URL was read. Live candidate-versus-detail URL for the reported attempt remains **NOT_READ**; the stage finding is reproduced with the actual injected resolver in offline DOM tests.

`flowResolveOriginalImageUrlInPage` now re-resolves the unique visible tile by its pinned media ID during bounded settling and returns only a loaded URL in an existing original-resource format. A loaded `/asb/` preview or blob is not returned; a wrong Flow content UUID fails as `reference_media_id_mismatch`, unsupported/intermediate resources time out as `reference_original_unavailable`, and ambiguous live tiles remain blocked. Handler validation, permission checks, redirects and saved-byte SHA verification remain unchanged.

Explicit Resume now accepts legacy `reference_origin_unsupported` and new `reference_original_unavailable` failures only through existing pre-intent reconciliation: failed item has no attachment/Generate operation; all other items are pending without operations or Sent with a generation matching the immutable prepared item and durable receipt; target, queue revision and operation snapshots revalidate before atomic update. Test preserves an existing Sent receipt, retries exactly once, and rejects a failed item with an operation intent.

Offline verification: focused resolver, attachment, queue and resource tests **4 files / 100 tests PASS**; typecheck and scoped ESLint PASS. Production build and final build ID will be recorded after generation. No extension reload, live queue mutation or provider action occurred.
Build verification: production build PASS, ID **`automat-faceless-0.1.0-mwk7p239`** (4 validated JavaScript bundles; existing large-chunk and ignored `inlineDynamicImports` advisories). `git diff --check` PASS.

### Flow same-origin /asb/<token>=s... reference image representation support — 17 November 2026

Confirmed live root cause: Flow's web application represents media assets as same-origin `https://flow.google.com/asb/<token>[=s<digits>[-rw]]` URLs across the composer Ingredient chip, project gallery tiles, and detail view route (`.../project/<projectId>/edit/<uuid>`), without any `flow-content.google/image/<uuid>` representation appearing.
Previously:
1. `flowResolveOriginalImageUrlInPage` rejected any detail URL starting with `/asb/` with `"unsupported"`, causing candidate acquisition to loop for 4 seconds and pause the queue at Shot 1 with `reference_original_unavailable`.
2. `acquireCandidateBytes` in `flowVideoAttachment.ts` only attempted extension fetch via `flowReferenceResource` (which rejects `flow.google.com` origins).
3. The Add action and read-only chip verification only recognized `flow-content.google/image/<uuid>` media IDs and failed closed when the chip used `/asb`.
4. `flowComposerRuntime`, `enterFlowVideoPrompt`, `inspectTimedFlowGenerate`, and `inspectFlowImageButton` did not allow `/asb` reference tokens and treated the Ingredient chip as unexpected media (`composer_media_present`).

Architecture and Implementation:
1. Created `src/platforms/flow/mediaIdentity.ts`: strictly parses `flow-content.google/image/<uuid>` (lowercased UUID) and `flow.google.com/asb/<token>[=s<digits>[-rw]]` (token `[A-Za-z0-9_-]+`, max length 2048, no credentials, port 443, no extra path segments, valid `=s<digits>[-rw]` suffix). Evaluates identity sets via `flowMediaIdentitiesMatchExpected`: requires at least one recognized identity and every recognized identity must belong to the expected key set; extra recognized identities fail closed; unknown decorative badges (e.g. gstatic) are ignored.
2. Inlined self-contained `/asb` parsing into MAIN-world and ISOLATED-world injected scripts (`flowResolveOriginalImageUrlInPage`, `flowVideoAttachmentActionInPage`, `flowComposerRuntime`, `inspectFlowVideoReferenceInPage`).
3. In `flowResolveOriginalImageUrlInPage`: verifies the gallery tile has the expected `/asb` token, clicks the tile, accepts 0 or 1 visible pinned tile while detail is open, confirms unique read-only detail image, verifies detail `/asb` token matches gallery token, and returns detail URL. Token mismatches return `reference_asb_token_mismatch`; unparseable tokens return `reference_asb_token_missing`.
4. Extended storage schemas (`FlowVideoAttachmentOperation`) and repositories to durably record `observedAsbToken` in `action_intent` and `verifiedAttachment.asbToken`.
5. In `acquireCandidateBytes`: acquires `/asb` bytes using same-origin `flowReferenceCaptureInPage` in the page's MAIN world, base64 decodes into `Uint8Array`, and validates the SHA-256 byte digest against the prepared item's pinned hash. Never performs extension `fetchResource` on `/asb` URLs.
6. In `flowVideoAttachmentActionInPage`: matches picker rows by token across `=s` suffix variants, clicks Add at most once, and polls for settled chip matching expected token.
7. In `verifyAttachedReference`: verifies chip identity using `flowMediaIdentitiesMatchExpected` against `{ mediaId, asbToken }`. Legacy operations without `observedAsbToken` fail closed on `/asb` chips.
8. Extended `flowComposerRuntime`, `enterFlowVideoPrompt`, `inspectTimedFlowGenerate`, and `inspectFlowImageButton` with `allowedReferenceAsbToken`.
9. Extended `PRE_INTENT_RECOVERY_REASONS` in `flowVideoQueue.ts` with `reference_asb_token_missing`, `reference_asb_token_mismatch`, and `candidate_capture_failed` to allow safe resumption when no operation exists.

Offline verification:
- Unit parser: `tests/unit/flowMediaIdentity.test.ts` (7 tests PASS).
- Detail resolver: `tests/unit/flowVideoReference.test.ts` (39 tests PASS).
- Request-to-handler integration: `tests/integration/flowVideoReferenceAttachment.test.ts` (38 tests PASS).
- Queue recovery: `tests/integration/flowVideoQueue.test.ts` (38 tests PASS).
- One-shot generate integration: `tests/integration/flowVideoGenerate.test.ts` (9 tests PASS).
- Targeted Flow video suites: **4 files / 124 tests PASS**.
- Full test suite: **81 files / 1004 tests PASS**.
- Typecheck: `tsc --noEmit` **PASS** (0 errors).
- Build: `npm run build` **PASS**, package ID **`automat-faceless-0.1.0-mwkgpw47`** (4 JavaScript bundles).
- Live verification: **NOT_RUN** / pending user action in browser.

## Flow video existing_chip_conflict safe fix — 17 November 2026

Confirmed live blocker: Flow video batch paused at Shot 1 with `existing_chip_conflict` before opening picker and before Add.

Root cause:
1. Chip queries in `flowVideoAttachmentActionInPage`, `verifyAttachedReference`, and `inspectFlowVideoReferenceInPage` operated over the full `flow-base-prompt-box` rather than scoping to `flow-ingredient-bar`, causing frame slots (`div.frame-trigger` or `.frame-trigger`) or extra chip elements outside the bar to be counted as ingredient chips (`visibleChips.length > 1`), resulting in `conflict`.
2. `composer.ts` ingredient chip collection lacked scoping to `flow-ingredient-bar` and did not recognize `button.chip-container` custom element buttons.
3. Pre-Add diagnostic evidence for `existing_chip_conflict` did not provide the structured breakdown of real, visible, frame, and hidden chips.

Implementation:
1. Scoped chip collection to `flow-ingredient-bar` across all attachment, verification, inspection, and composer runtime routines, strictly excluding any descendants of `.frame-trigger`, `div.frame-trigger`, and `[class*='frame-trigger']`.
2. Maintained strict fail-closed guards: if real ingredient chips exist in the ingredient bar but none are visible, fails closed (`existing_chip_not_ready`) without Add.
3. Extended `FlowVideoExistingChipDiagnosticSchema` with bounded URL-free fields (`totalRealChipCount`, `frameChipCount`, `hiddenChipCount`, `recognizedIdentityCount`, `documentTargetValidation`, `identityKinds`, `hasSizeSuffix`, `hasExtraIdentities`, `matchesExpected`, `chipReadiness`) and surfaced them in the UI.
4. Validated safe guarded retry in `flowVideoQueue.ts`: `retryPreAddPickerFailure` reconciles pre-Add `existing_chip_conflict` operations to pending, refusing retry if verified attachment or video generation exists.

Offline verification:
- Focused suites (`flowVideoReference.test.ts`, `flowVideoReferenceAttachment.test.ts`, `flowVideoQueue.test.ts`, `flowVideoGenerate.test.ts`): **4 files / 136 tests PASS**.
- Full Vitest suite: **81 files / 1016 tests PASS**.
- Typecheck (`tsc --noEmit`): **PASS** (0 errors).
- Build (`node init; tsc -b; node tools/build.mjs`): **PASS**, package ID **`automat-faceless-0.1.0-mwkiww12`** (4 JavaScript bundles).
- Live verification: **NOT_RUN** / pending user browser execution.

## Flow picker preview scoping and selection diagnostic patch reconciliation — 17 November 2026

Confirmed live blocker: After clearing the conflicting composer chip and performing ONE guarded retry, the Flow video batch failed at Shot 1 with `picker_selected_preview_mismatch` before Add.

Root cause & findings (`flow_picker_findings.md`):
1. `flowVideoAttachmentActionInPage` preview reader previously used the first global `document.querySelector` match. A hidden, stale detail panel from a previous picker transition could remain mounted in the DOM and be mistakenly read even when a single visible detail preview was present.
2. In-page action returned `picker_selected_preview_mismatch` without persisting structured, URL-free diagnostic evidence to determine whether the mismatch was due to a stale preview, delayed update, wrong picker row, or genuinely different `/asb` asset token.
3. Review UI displayed existing composer-chip diagnostics even when the queue failure reason had transitioned to a picker-related failure.

Implementation (`flow_picker_diagnostic.patch` safe reconciliation):
1. **Single Visible Preview Scoping**:
   - `read()` in `flowVideoAttachmentActionInPage` queries all `img.detail-preview-image[alt^='Preview of']` elements and filters by visibility.
   - Accepts the preview strictly if `visiblePreviews.length === 1`. If 0 or >1 visible previews are found, `preview` is `undefined` and Add is never activated.
2. **URL-Free / ID-Free Diagnostic Schema**:
   - Integrated `FlowVideoPickerDiagnosticSchema` (`producer: "picker_selected_preview_check_before_add"`): captures `expectedHasMediaUuid`, `expectedHasAsbToken`, `rowCount`, `matchingRowCount`, `activeRowCount`, `matchingRowActive`, `matchingRowMediaId`, `matchingRowExpectedKeys`, `matchingRowUnexpectedKeys`, `previewCandidateCount`, `visiblePreviewCount`, `previewPresent`, `previewVisible`, `previewComplete`, `previewNaturalWidth`, `previewIdentityKind`, `previewHasSizeSuffix`, `previewExpectedKeys`, `previewUnexpectedKeys`, `previewMatchesExpected`, `addButtonCount`.
   - Persists validated diagnostics to `pickerPreAddEvidence.diagnostic` in the attachment operation, forwards through `flowVideoQueue.ts`, and displays in `FlowPreparedBatchReview.tsx` under `<details open><summary>Picker selection / preview mismatch (no Add was activated)</summary>`.
3. **UI Diagnostic Scoping**:
   - In `FlowPreparedBatchReview.tsx`, `existingChipDiagnostic` is guarded to only show for relevant chip reasons (`existing_chip_conflict`, `existing_chip_identity_unreadable`, `existing_chip_not_ready`).
4. **Safety & Zero-Replay Guarantees**:
   - Sole Add click remains strictly below all preview and row validation guards.
   - Pinned reference identity, `/asb` token normalization, SHA-256 byte checks, and document/target bindings remain untouched.
   - No automatic Add or Generate activations.

Offline verification:
- Targeted Flow video suites (`flowVideoReference.test.ts`, `flowVideoReferenceAttachment.test.ts`, `flowVideoQueue.test.ts`, `flowVideoGenerate.test.ts`): **4 files / 143 tests PASS**.
- Full test suite: **81 files / 1023 tests PASS**.
- Typecheck (`tsc --noEmit` and `tsc -b`): **PASS** (0 errors).
- Build (`node init; tsc -b; node tools/build.mjs`): **PASS**, package ID **`automat-faceless-0.1.0-mwklajdh`** (4 JavaScript bundles).
- Live verification: **NOT_RUN** / pending user browser execution.

## Flow picker row resolution and multi-account /asb token fix — 18 November 2026

Confirmed live diagnostic evidence on Shot 1 `picker_selected_preview_mismatch`:
- `Expected identity`: Media UUID: `true`, /asb token: `false`.
- `Rows total / matching / active`: `15 / 0 / 1`.
- `Preview candidates / visible`: `1 / 1`.
- `Preview present / visible / loaded`: `true / true / true`.
- `Preview identity`: `asb (size suffix)`.
- `Preview keys: expected / unexpected`: `0 / 1`.
- `Preview exact match`: `false`.
- `Add buttons found (not clicked)`: `1`.

Root cause analysis:
1. **Multi-account `/u/\d+/` prefix rejection**: `asbParts`, `flowAsbTokenFromImageUrl`, `parseAsbToken`, and `isAsbUrl` strictly matched pathname starting with `/asb/`. In multi-account sessions where Flow URLs use `/u/[0-9]+/asb/...` (e.g. `https://flow.google.com/u/0/asb/<token>=s...`), `/asb/` token extraction returned `undefined`. Consequently, `expectedAsbToken` was `false`, and `expectedKeys` only contained `media:<uuid>`.
2. **Eager rejection of picker rows in `rowMatches`**: When `expectedAsbToken` was not in `expectedKeys`, `rowMatches(row)` looped over `keysFor(row)` and immediately rejected ANY row with an `/asb/<token>` thumbnail (`if (!expectedKeys.has(k)) return false;`) before evaluating whether `rowMediaId === expectedMediaId`. Since all Flow picker rows use `/asb/<token>` thumbnails, 100% of rows were rejected (`matchingRowCount: 0`).
3. **Picker row media ID extraction gap**: Attribute lookups only checked `data-media-id` and omitted `data-asset-id`, `data-id`, `data-row-id`, `data-item-id`, `id` (e.g. `asset-<uuid>`), and child elements.
4. **Dynamic ASB token association**: When a row matches by exact media UUID, its thumbnail `/asb/<token>` is the verified asset token. Without associating this token into `expectedKeys`, subsequent preview checks on `selected.preview` (`https://flow.google.com/asb/<token>=s...`) failed with `picker_selected_preview_mismatch` because `expectedKeys` only knew the UUID.
5. **Virtualized scrolling & tab navigation in picker**: Virtualized scrolling requires dispatching a `"scroll"` event when updating `scrollTop`. Tab selection requires dispatching full pointer and mouse event sequences for Angular Material tabs, and `pickerTabs` must recognize `[role="tablist"]`.

Implementation:
1. `src/platforms/flow/mediaIdentity.ts` & `src/platforms/flow/references.ts`: Allowed optional `/u/\d+/` multi-account prefix in `flowAsbTokenFromImageUrl`, `parseAsbToken`, and `isAsbUrl`.
2. `src/platforms/flow/composer.ts`: Allowed optional `/u/\d+/` in `soleMatchingReadyReference` for `/asb` Ingredient chip recognition.
3. `src/background/handlers/flowVideoAttachment.ts`:
   - Updated `asbParts` and `isAsbUrl` to accept optional `/u/\d+/` and valid `:443` port.
   - Added `extractRowMediaId`: recursively checks `data-media-id`, `data-asset-id`, `data-id`, `data-row-id`, `data-item-id`, and element/child `id` for canonical UUIDs.
   - Fixed `rowMatches`: matches rows with `rowMediaId === expectedMediaId` directly without rejecting unassociated `/asb/` tokens, and ensures no contradictions with known `expectedAsbToken`.
   - Added `associateRowAsbTokens`: dynamically registers the matching row's thumbnail `/asb/<token>` in `expectedKeys`, enabling the preview checker `sameAssetUrl` to verify the single visible preview.
   - Enhanced `findScroller` (parent search depth up to 6), `findExactRow` (scroll event dispatch on virtual scroll viewports), `pickerTabs` (detects `[role='tablist']`), and `selectTab` (dispatches pointer/mouse event sequences).
   - In `pickerDiagnostic`: accepts `matchingRow` fallback to ensure accurate reporting of matching row active state and media ID even during settling ticks.
   - Preserved strict pre-Add guard: sole Add click occurs only when visible preview exact match, single active Add button, and 0 existing chips are verified. Zero replay.

Offline verification:
- Targeted Flow video suites (`flowVideoReference.test.ts`, `flowMediaIdentity.test.ts`, `flowVideoReferenceAttachment.test.ts`, `flowVideoQueue.test.ts`, `flowVideoGenerate.test.ts`): **5 files / 153 tests PASS**.
- Full test suite: **81 files / 1026 tests PASS**.
- Typecheck (`tsc --noEmit` and `tsc -b`): **PASS** (0 errors).
- Build (`node init; tsc -b; node tools/build.mjs`): **PASS**, package ID **`automat-faceless-0.1.0-mwlinjie`** (4 JavaScript bundles).
- Live verification: **NOT_RUN** / pending user browser execution.

## References preview /asb/ origin support and in-page transport — 18 November 2026

User report: Following recent Flow video picker fixes, References → Browse Flow images for Shot 1 displays candidate cards, but several show:
- `Preview failed`
- `Thumbnail could not load. No substitute image was used`
- Disabled `Choose for Shot 1` buttons
Preceding References failure was: `"The verified Flow document cannot provide image candidates in this worker context."`

### Root Cause & Investigation: Pre-existing Defect vs Regression
An audit of git commit history confirmed this was an **unresolved pre-existing References issue**, not a regression from Flow video queue or picker fixes:
1. `src/platforms/flow/referenceResource.ts` had not been modified since commit `f30080a` (2 Nov 2026).
2. `src/background/handlers/references.ts` was last touched in commit `cdc4468` (2 Nov 2026).
3. In that state, `flowReferenceResource` strictly restricted valid origins to `lh3.googleusercontent.com` and `flow-content.google`.
4. Modern Flow documents render candidate thumbnails and assets using same-origin `/asb/<token>=s...` or multi-account `/u/[0-9]+/asb/<token>=s...` URLs on `flow.google.com` (and `labs.google`).
5. Although `collectPickerCandidates()` in `src/platforms/flow/references.ts` successfully extracted these `img.currentSrc` values once scripting permissions were granted, the background handler `getPreview` immediately passed each URL to `flowReferenceResource()`, which threw `Error("reference_origin_unsupported")`.
6. Furthermore, the background service worker executes with extension origin and `credentials: "omit"`. Flow `/asb/` endpoints require Google session authentication cookies, which are only present in requests originating from the Flow document itself.

### Implementation: Dual-Path Transport & Canonical Resource Identity
1. **Resource validation & canonical identity (`src/platforms/flow/referenceResource.ts`)**:
   - Added `FLOW_ORIGIN_MEDIA_HOST = "flow.google.com"` and optional host permission `FLOW_ORIGIN_MEDIA_PERMISSION = "https://flow.google.com/*"`.
   - Allowed `flow.google.com` (and `labs.google`) in `flowReferenceResource`, extracting the ASB token via `flowAsbTokenFromImageUrl(url.href)`.
   - Canonicalized `resourceKey` to `https://${url.hostname}/asb/${asbToken}`, stripping sizing suffixes (e.g. `=s1600-rw`, `=s0`) and multi-account prefixes (`/u/\d+/`). This ensures `sameFlowReferenceResource` correctly compares references across varying sizing representations without false mismatches.
   - Existing CDN sources (`lh3.googleusercontent.com` and `flow-content.google`) remain fully valid and supported.
2. **Same-origin in-page preview & capture dispatch (`src/background/handlers/references.ts`)**:
   - Reused the existing, dedicated in-page helpers `flowReferencePreviewInPage` and `flowReferenceCaptureInPage` in `src/platforms/flow/references.ts`, which run inside the Flow document (`world: "MAIN"`) using `{ mode: "same-origin", credentials: "same-origin" }`.
   - Updated `getPreview`: if candidate `sourceUrl` is same-origin with `active.canonicalTarget`, dispatches `flowReferencePreviewInPage` in the page; otherwise executes the worker fetch path with omitted credentials.
   - Stored `sourceUrl` on active preview claims to route `abortSessionPreviews` and `cancelPreview` to in-page cancellation when appropriate.
   - Updated `captureReference`: if `resolved.sourceUrl` is same-origin, executes `flowReferenceCaptureInPage` in `world: "MAIN"` and records `acquisitionProvenance: "verified_flow_document_same_origin_fetch"`; otherwise executes worker fetch with `acquisitionProvenance: "verified_flow_document_extension_fetch"`.
   - In-page capture preserves exact response byte decoding, byte limit bounds, dimensions, SHA-256 computation over original bytes, and transaction-bound assignment persistence.
3. **Type safety (`src/platforms/flow/references.ts`)**:
   - Added optional `cancelled` and `timedOut` boolean fields to `__AUTOMAT_FLOW_REFERENCE_PREVIEW_V1__` Map entry type.

### Verification
- Unit regressions: **5 files / 95 tests PASS** (`flowReferenceResource.test.ts`, `flowReferencePreview.test.ts`, `referenceCapture.test.ts`, `referenceSelection.test.ts`, `referencePickerPresentation.test.tsx`).
- Full Vitest suite: **81 files / 1029 tests PASS**.
- Typecheck (`tsc --noEmit` and `tsc -b`): **PASS** (0 errors).
- Production build: **PASS**, package ID **`automat-faceless-0.1.0-mwlkbvtq`** (4 JavaScript bundles in `dist/`).
- Flow video queue, Vids queue, and image queue functionality remain intact and unaffected.
- Live browser verification: **NOT_RUN** / pending user verification in the browser.

## References capture resolver /asb/ canonical representation fix — 18 November 2026

User report: Following the preview transport fix, candidate discovery and previews load successfully. "Choose for Shot 1" accepts a candidate, but "Save reference" fails with `capture_candidate_missing_or_changed`.

### Root Cause Analysis
1. When candidate selection is accepted, `handleCandidateSelected` canonicalizes `candidate.sourceUrl` to `https://${url.hostname}/asb/${asbToken}`, stripping `=s...` size suffixes and multi-account prefixes (e.g. `https://flow.google.com/asb/token-dunes`).
2. During `captureReference`, `resolveCaptureCandidateInDocument` executes `flowReferenceCaptureResolver` in the Flow document.
3. `flowReferenceCaptureResolver` used `stableSourceKey`, which only stripped search and hash. In the Flow page, `image.currentSrc` is `https://flow.google.com/asb/<token>=s1600-rw` (or `/u/0/asb/<token>=s1600-rw`).
4. Comparing `stableSourceKey(candidate.sourceUrl) === expectedSourceKey` compared `"https://flow.google.com/asb/<token>=s1600-rw" === "https://flow.google.com/asb/<token>"`, which evaluated to `false` for 100% of cards in the gallery. Zero matches were collected (`matches.length === 0`), causing `flowReferenceCaptureResolver` to return `{ ok: false, code: "capture_candidate_missing_or_changed" }`.

### Implementation: Canonical Source Matching & Bounded Diagnostics
1. **Canonical source matching (`src/platforms/flow/references.ts`)**:
   - Inlined `parseAsbToken` and `parseMediaUuid` inside `flowReferenceCaptureResolver` to canonicalize `/asb/<token>` (normalizing allowed `/u/\d+/` account prefixes and `=s...` size suffixes) and `/image/<uuid>` media paths with exact token/UUID equality.
   - Added `isSameSource` helper: matches same ASB tokens across any size suffix / account prefix; matches same media UUID for `flow-content.google`; falls back to `stableSourceKey` for other formats.
   - Added `card.getAttribute("data-media-id")` lookup and case-insensitive UUID matching in `isSameAssetId`.
   - Prevented false rejection when `naturalWidth`/`naturalHeight` were 0 at discovery time (image loading in DOM).
   - Added bounded diagnostic object capturing `expectedIdentityKind`, `observedIdentityKind`, `sameCanonicalAsbToken`, `sameMediaUuid`, `cardCount`, `visibleCandidateCount`, `sameCardTag`, `candidateVisible`, `dimensionsKnown`, `dimensionsMatch`, and `sourceNormalizedEquivalent` without raw tokens or URLs.
   - Updated `collectPickerCandidates` to check `card.getAttribute("data-media-id")`.
2. **Background handler diagnostic propagation (`src/background/handlers/references.ts`)**:
   - Attached `captureDiagnostic` to `ReferenceSelectionError` and tracked it in `captureDiagnostics` map.
   - Enforced case-insensitive provider asset ID checks in `captureReference`.
   - Exposed `diagnostic` in `getCaptureStatus`.
3. **Comprehensive unit testing (`tests/unit/flowReferenceCaptureResolver.test.ts`)**:
   - Added 11 focused tests covering same asset across ASB size suffixes, account prefixes, rejection of different tokens/UUIDs, missing/ambiguous cards, metadata stability, and diagnostic structure.

### Verification
- Unit regressions: **6 files / 106 tests PASS** (`flowReferenceCaptureResolver.test.ts`, `flowReferenceResource.test.ts`, `flowReferencePreview.test.ts`, `referenceCapture.test.ts`, `referenceSelection.test.ts`, `referencePickerPresentation.test.tsx`).
- Full Vitest suite: **82 files / 1040 tests PASS** (exit code 0).
- Typecheck (`tsc --noEmit` and `tsc -b`): **PASS** (0 errors).
- Production build: **PASS**, package ID **`automat-faceless-0.1.0-mwll8sap`** (4 JavaScript bundles in `dist/`).
- Flow video queue, Vids queue, and image queue functionality remain intact and unaffected.
- Live browser verification: **NOT_RUN** / pending user verification in the browser.

## Detail-original vs gallery representation fallback — 18 November 2026

Live read-only comparison after the resolver repair: media `a22f6884-eb16-46ec-a49d-3b99aa713782`, route `verified_document_same_origin`, MIME `image/jpeg`, bytes `271916 / 271916 / 337688`, prepared/saved SHA `cf9948f4…118b2b`, candidate SHA `2fefe141…2c24b18`, dimensions `1376×768 / 1376×768`. Acquiring and hashing both succeeded; only the byte representation differed. The saved pin is the gallery-card representation while the attach path fetched the detail original.

### Change
- `acquireCandidateBytes` now requires `expectedSha256` and, when the detail-original bytes fail it, retries the pinned gallery URL via the same bounded in-page read-only fetch. Only an exact SHA-256 match replaces the detail result. The mismatch gate, media-ID binding, ASB token equality, target/document checks, and Add ordering are unchanged.
- `inspectReferenceBytes` no longer requires the pin's original `pinned.documentId` to equal the current binding document. The attachment path already tolerates a pin saved before a Flow reload; tab, project, canonical target, build, protocol, live route, and media identity remain enforced.

### Verification
- Integration `flowVideoReferenceAttachment`: **43/43 PASS**, including detail-mismatch/gallery-match for Inspect and attach, pinned-document reload, and all existing no-action refusals.
- Unit `flowVideoReference` + `flowReferenceCaptureResolver`: **73/73 PASS**.
- Full Vitest: **82 files / 1049 tests PASS**.
- Typecheck: **PASS**. Production build: **PASS**, ID `automat-faceless-0.1.0-mwlmusym` (4 bundles). Scoped ESLint reports only the pre-existing `no-empty` injected blocks.
- Live browser verification: **NOT_RUN**; reload the unpacked extension, refresh the dashboard only, re-verify the same Flow target, then Inspect reference bytes.

### Exact read-only gate diagnostics

The next live Inspect still returned `target_changed`, so the failing guard was still unknown. `inspectReferenceBytes` now returns a distinct code for each unchanged gate: `inspection_target_unverified`, `inspection_selection_changed`, `inspection_project_changed`, `inspection_document_changed`, `inspection_extension_build_changed`, `inspection_connector_build_changed`, `inspection_pin_binding_changed`, `inspection_route_changed`, `inspection_candidate_document_changed`, and `inspection_reference_document_changed`. No condition was removed or relaxed.

Verification after the split: integration `flowVideoReferenceAttachment` **44/44 PASS**; full Vitest **82 files / 1050 tests PASS**; typecheck **PASS**; production build **PASS**, ID `automat-faceless-0.1.0-mwln1zgr`. No live mutation or provider action.

## Safe Flow document rebinding after page reload — 18 November 2026

Confirmed live blocker: Following the granular diagnostic split, inspecting Shot 1 returned `inspection_document_changed`. The current Flow project URL, project ID, and tab ID matched the intended target, but Chrome's internal `documentId` changed because the page was reloaded after batch preparation.

### Root Cause Analysis
1. `inspectReferenceBytes` previously checked `binding.documentId !== batch.target.documentId` prior to candidate byte acquisition and immediately blocked with `inspection_document_changed`, even when the active tab, project, canonical target, build, and route were identical.
2. `attachReference`, `verifyAttachedReference`, and `generateOnce` strictly enforced the prepared `batch.target.documentId`.
3. The prepared batch record (`batch.target`) must remain immutable for auditability, pairing integrity, and replay protection; it cannot simply be overwritten upon page reload.

### Implementation: Safe Document Rebinding
1. **Phase 1 — Read-Only Inspection (`src/background/handlers/flowVideoAttachment.ts`)**:
   - Removed the pre-acquisition `binding.documentId !== batch.target.documentId` blocker in `inspectReferenceBytes`.
   - Allows read-only acquisition and byte-level SHA-256 verification of candidate bytes in the current live document when tab ID, project ID, canonical target, extension/connector build IDs, and protocol versions match.
   - Binds injected script operations to the freshly verified current `documentId`.
   - Retains post-acquisition revalidation: if the document mutates *during* inspection (`latestBinding.documentId !== binding.documentId`), safely fails closed with `inspection_document_changed`.
   - Batch target in storage remains completely immutable.
2. **Phase 2 — Explicit Safe Action Rebind (`src/domain/jobs/videoQueue.ts`, `src/storage/repositories.ts`, `src/background/handlers/flowVideoQueue.ts`)**:
   - Added `FlowVideoExecutionRebindSchema` and `executionDocumentRebind?: FlowVideoExecutionRebind` to `FlowVideoQueueRecord`.
   - When a reload is detected on the same project and tab, user must confirm same Google account (`confirmSameAccount: true`).
   - Durable audit evidence is recorded with `fromTabId`, `toTabId`, `fromDocumentId`, `toDocumentId`, `projectId`, `canonicalTarget`, `verifiedAt`, and `sameAccountConfirmedAt`.
   - Rebind is strictly guarded: denied if the queue has in-flight workers, uncertain items, or unresolved action intents.
   - Subsequent provider actions (`attachReference`, `generateOnce`, `verifyAttachedReference`) read `rebound = queue?.executionDocumentRebind` and validate target against `expectedDocumentId = rebound?.toDocumentId ?? batch.target.documentId`.
3. **Phase 3 — Strict Integrity Preservation**:
   - Retains gallery representation fallback ONLY when fetched bytes match saved SHA-256.
   - Zero relaxation of exact byte hashes, provider media IDs, or ASB tokens.
   - Never accepts visual similarity, unverified bytes, or different ASB tokens.
   - Zero duplicate Add/Generate replays.
4. **Phase 4 — Dedicated Regression Suite (`tests/integration/flowVideoRebind.test.ts`)**:
   - Added 11 focused test scenarios covering:
     1. Same project and tab after page reload: allows inspection, requires confirmSameAccount, rebinds cleanly.
     2. Read-only inspection on newly verified document without mutating batch target or queue.
     3. Explicit pre-intent action rebind: subsequent actions use the rebound document.
     4. Different project denied.
     5. Different tab denied.
     6. New document becoming stale again after rebind.
     7. Uncertain Add/Generate outcome denies rebind.
     8. Same provider asset with exact saved SHA passes (`matches: true`).
     9. Different bytes fail closed (`matches: false` / `candidate_bytes_mismatch`).
     10. Existing no-replay guarantees remain intact: dispatched items are preserved and never re-dispatched.
     11. References, image queues, and Vids remain unaffected.
5. **Dashboard UI Support (`src/app/features/video-batch/FlowPreparedBatchReview.tsx`)**:
   - Added same-account confirmation checkbox and state.
   - Gated "Recheck & Resume", "Resume", "Retry Add", and "Verify & Continue" buttons when confirmation is required until the user checks the confirmation.
   - Passes `confirmSameAccount: true` in the message payload.

### Verification
- Dedicated rebind regression suite: `tests/integration/flowVideoRebind.test.ts` **11/11 PASS**.
- Flow video reference attachment integration: `tests/integration/flowVideoReferenceAttachment.test.ts` **44/44 PASS**.
- Flow video queue integration: `tests/integration/flowVideoQueue.test.ts` **40/40 PASS**.
- Reference picker presentation: `tests/unit/referencePickerPresentation.test.tsx` **25/25 PASS**.
- Core Flow video test bundle: **120/120 PASS**.
- Full test suite: **83 files / 1071 tests PASS**.
- Typecheck (`tsc --noEmit` and `tsc -b`): **PASS** (0 errors).
- Production build: **PASS**, package ID **`automat-faceless-0.1.0-mwlu2065`** (4 JavaScript bundles in `dist/`).
- Live browser verification: **NOT_RUN**; no live Add, Generate, or resume action performed.

## Incomplete detail image and pinned gallery recovery — 1 December 2026

The reported live failure was `reference_detail_image_incomplete`. Source review confirms the resolver waits for a visible identity-accepted detail image with `complete`, positive natural width, and positive natural height. When that condition never settles, it returns the reason before returning observed candidates; the worker then stops before its hash-verified observed representation fallback. The separate read-only inspection path can acquire the pinned candidate in the verified document, explaining how it could subsequently obtain exact saved bytes.

The live values (same SHA-256 and length for expected/saved/candidate, 1344×756 WebP; `s0` PNG HTTP 200 with another hash; synthesized `s1600-rw` HTTP 403; observed gallery `s1600-rw` WebP HTTP 200 with matching hash) establish a representation and acquisition-path difference. They do not distinguish a slow decode from a stale detail view. The repair uses only the pinned, token-matched same-origin gallery URL and exact saved-byte SHA-256 verification; arbitrary URLs and hash bypass are not accepted. Existing attachment chip and Generate verification gates remain required.

Offline regressions cover delayed decode, never-completing detail image, exact matching gallery WebP after incomplete detail, wrong gallery bytes with no Add, and guarded Shot 2 recovery preserving Shot 1's Sent receipt. Focused suite result: **130/130 PASS**; typecheck and diff check PASS. This is fixture evidence only. No live retry, Add, Generate, Resume, or extension reload was performed; live verification remains **NOT_RUN**.

## Flow `/edit/` detail resolution, gallery restore, and reference-inspection timeout fix — 12 December 2026

Investigated the live Flow Video Queue blocker where Shot 1 paused with `reference_original_unavailable`, the Flow tab transitioned to `https://flow.google.com/project/{projectId}/edit/{assetId}`, and **Inspect reference bytes** failed with `response_timeout`.

User-supplied live Chrome DOM inspection on `/project/{id}/edit/{assetId}` and the `/project/{id}` gallery root established:
1. The center viewer on `/edit/{assetId}` renders inside `<canvas>` (`no` standalone non-rail hero `<img>`), while the selected navigation rail thumbnail (`flow-navigation-rail-thumbnail button[aria-current="true"] img`) already renders the full `1376×768` `/asb/...=s1600-rw` image (`naturalWidth: 1376`, `naturalHeight: 768`).
2. The top-left Back control is `<button aria-label="Back button to go to previous page"><mat-icon>arrow_back</mat-icon></button>` and the top-right exit button is `<button aria-label="Done editing">Done</button>`, alongside carousel arrows `aria-label="Previous media"` (`arrow_left`) and `aria-label="Next media"` (`arrow_right`).
3. On the gallery root, `flow-base-prompt-box`, `flow-rich-text-editor [role="textbox"][aria-label="What do you want to create?"]`, `button[aria-label="Add ingredients to the prompt box"]`, `button[aria-label="Settings trigger"]`, `button[aria-label="Start generation"]`, and `flow-image-tile img[data-media-id]` remain present.

Implemented minimal Flow-video-only fixes:
- `src/platforms/flow/references.ts` (`flowResolveOriginalImageUrlInPage` & `flowRestoreGalleryAfterOriginalResolutionInPage` only):
  - Added same-project `/project/{id}/edit/{editId}` detection, hero `<img>` discovery (retaining exact `mediaId` / `/asb` token equality and fail-closed ambiguity/mismatch/unclassified checks), rail `aria-current="true"` conflict detection, and — when a live `<canvas>` / non-hero `/edit/` view has no standalone hero `<img>` — strict fallback to the unique, visible, loaded (`complete && naturalWidth > 0 && naturalHeight > 0`), identity-verified (`classifyDetail === "accepted"` and `!isLh3Detail`) `flow-navigation-rail-thumbnail button[aria-current="true"] img` with its observed URL/srcset candidates passed to SHA-256 verification.
  - Updated `flowRestoreGalleryAfterOriginalResolutionInPage` to support Flow's live `"Back button to go to previous page"` (`arrow_back`) and `"Done editing"` controls while rejecting carousel `"Previous media"` / `"Next media"` arrows and unsafe toolbar actions, trying `Escape` -> safe Back -> safe `Done` -> single `history.back()`, and refusing to return `ok: true` while still on `/edit/...`.
- `src/background/handlers/flowVideoAttachment.ts`: added `isBoundFlowProjectGalleryUrl` excluding `/edit/...`; required gallery-root routes in `flowVideoGalleryCandidateInPage` (`gallery_root_required`), `resolveGalleryCandidate`, post-restore verification, `inspectReferenceBytes`, preflight, and pre-Add checks.
- `src/shared/messages.ts` & `src/shared/messageClient.ts`: set `"flow.video.inspectReferenceBytes"` to `60_000ms` and `"flow.video.attachReference"` to `45_000ms`, and raised the `messageClient` upper clamp from `30_000ms` to `90_000ms`.

Verification after Phase 1.1 edit:
- Focused offline Vitest suites: **6 files / 196 tests PASS** (`tests/unit/flowVideoReference.test.ts` 71/71, `tests/integration/flowVideoReferenceAttachment.test.ts` 59/59, `tests/integration/flowVideoQueue.test.ts` 40/40, `tests/unit/messages.test.ts` 12/12, `tests/unit/flowVideoAttachmentStructure.test.ts` 3/3, `tests/integration/flowVideoRebind.test.ts` 11/11).
- Typecheck (`tsc --noEmit` & `tsc -b`): **PASS** (0 errors).
- Scoped ESLint (`src/platforms/flow/references.ts`, `tests/unit/flowVideoReference.test.ts`): **PASS** (0 errors).
- Production build (`tsc -b; node tools/build.mjs`): **PASS**, build ID **`automat-faceless-0.1.0-mxjzdifl`** (`8` JS bundles).
- Live execution of build `automat-faceless-0.1.0-mxjzdifl`: **NOT_RUN** (offline fixtures and sanitized live DOM JSON verified; end-to-end live retry/Add/Generate on the new build remains to be checked by the user in Chrome).

## Flow virtualized gallery `.cdk-virtual-scrollable.page-container` scroll fix — 12 December 2026

On live Chrome test of build `automat-faceless-0.1.0-mxjzdifl`, Shots 1 and 2 reached `Sent` (`2 of 14 prompts sent`), then Shot 3 paused with `candidate_missing` because Google Flow scrolled the project gallery back to the top (`scrollTop = 0`) after dispatch/generation start.

User-supplied live Chrome DOM telemetry on the Flow gallery root established:
1. `DIV.cdk-virtual-scrollable.page-container` has `overflowY: "auto"`, `scrollHeight: 5843`, `clientHeight: 1108`, `scrollTop: 0` (the real scrollable container).
2. `CDK-VIRTUAL-SCROLL-VIEWPORT` has `overflowY: "visible"`, `scrollHeight: 5767`, `clientHeight: 5767`, `scrollTop: 0` (`maxTop === 0`).
3. Only `tilesNow: 18` virtualized cards are mounted in the DOM at `scrollTop = 0`.

Cause: `flowVideoGalleryCandidateInPage` only queried `cdk-virtual-scroll-viewport`, whose `maxTop === 0` caused scrolling to be skipped and off-screen shots to return `candidate_missing`.

Changes implemented:
- `src/background/handlers/flowVideoAttachment.ts` (`flowVideoGalleryCandidateInPage` only): prioritized real scroll containers (`.cdk-virtual-scrollable.page-container`, `.cdk-virtual-scrollable`, `overflow-y: auto|scroll|overlay` ancestors/descendants sorted by `scrollHeight`, fallback `cdk-virtual-scroll-viewport`, and `document.scrollingElement`) while excluding `mat-sidenav`, `nav`, `[role='navigation']`, `flow-base-prompt-box`, and `[role=listbox][aria-label='Asset list']`; preserved `0.5 * clientHeight` step overlap, `scroll` event dispatch, `120ms` virtual scroll render settle, lazy `img.src` hydration settle (`readSettled()` up to 3×60ms), `maxChecksPerScroller = 256` bound (`candidate_search_incomplete`), and `scrollTop` restoration when not found.
- `tests/unit/flowVideoGalleryCandidate.test.ts`: added unit tests for scrolling `DIV.cdk-virtual-scrollable.page-container` when `cdk-virtual-scroll-viewport` has `maxTop === 0` (with sidebar exclusion and delayed `img.src` hydration) and generic `overflow-y: auto` ancestor scroll restoration.
- `tests/integration/flowVideoReferenceAttachment.test.ts`: adjusted the fake-timer loop increment in `"honors the 60s inspectReferenceBytes budget without hitting a 30s response_timeout and verifies SHA-256 before Add"` from `1_000ms` (`step < 50`) to `250ms` (`step < 240`) so `fake-indexeddb` `setImmediate` hops do not inflate fake elapsed time into `flow.video.attachReference`'s `45_000ms` timeout.

Verification after Phase 1.2 edit:
- Focused offline Vitest suites: **6 files / 190 tests PASS** (`tests/integration/flowVideoRebind.test.ts` 11/11, `tests/integration/flowVideoQueue.test.ts` 40/40, `tests/unit/flowVideoAttachmentStructure.test.ts` 3/3, `tests/unit/flowVideoGalleryCandidate.test.ts` 6/6, `tests/integration/flowVideoReferenceAttachment.test.ts` 59/59, `tests/unit/flowVideoReference.test.ts` 71/71).
- Typecheck (`tsc --noEmit` & `tsc -b`): **PASS** (0 errors).
- Scoped ESLint (`tests/unit/flowVideoGalleryCandidate.test.ts`, `tests/integration/flowVideoReferenceAttachment.test.ts`, `src/background/handlers/flowVideoAttachment.ts`): **0 errors** in both test files and on modified lines `1–335` of `flowVideoAttachment.ts` (`12` pre-existing `no-empty` errors remain on untouched lines `611, 619, 622, 625, 628, 631, 771, 831–835`).
- Production build (`node tools/build.mjs`): **PASS**, build ID **`automat-faceless-0.1.0-mxk1560j`** (`8` JS bundles).
- Live execution of build `automat-faceless-0.1.0-mxk1560j`: **NOT_RUN** (extension reload and **Resume** from Shot 3 remain to be verified by the user in Chrome).

## Smooth gallery scrolling & Shot 3 live `candidate_bytes_mismatch` diagnosis — 12 December 2026

Live Chrome feedback on build `automat-faceless-0.1.0-mxk1560j`:
1. Gallery scrolling on `DIV.cdk-virtual-scrollable.page-container` succeeded in locating Shot 3 (`Media ID: d7691480-5d78-4314-86ce-6745da37df9c`), but instantaneous `0.5 * clientHeight` jumps every `120ms` scrolled too abruptly.
2. Shot 3 blocked at `candidate_bytes_mismatch` and **Recheck & Resume** reported `reference_recheck_did_not_match`. User-supplied **Bounded candidate byte comparison** / **Inspect reference bytes** output established:
   - Route: `verified_document_same_origin`, Media ID: `d7691480-5d78-4314-86ce-6745da37df9c`, MIME: `image/webp`, Dimensions: `1376×768 / 1376×768`.
   - Expected / saved bytes: `1276906` B (SHA-256 `558d1ccc...8690a0`); actual candidate bytes from both `observed_detail_image (s1600_rw)` and `synthesized_fallback (s1600_rw)` (HTTP 200): `1276908` B (SHA-256 `2390cd54...06ff43c`, `webp_sha256_mismatch`).
   - Exact SHA-256 verification remains unchanged (zero relaxation of byte-hash checks); re-saving Shot 3's reference in **References → Flow images** is required to capture Flow's current `1276908` B representation unless a separate user-approved policy/workflow update is requested.

Changes implemented:
- `src/background/handlers/flowVideoAttachment.ts` (`flowVideoGalleryCandidateInPage` only): replaced single-jump `scrollTop = Math.min(maxTop, index * step)` steps with smooth multi-frame incremental scrolling (`emitScroll` helper + `7` frames × `20ms` glide + `70ms` settle for galleries `<= 40` stops, scaling cleanly to `4` × `10ms` + `45ms` for larger galleries; skips redundant initial wait when starting at `scrollTop = 0`).
- `tests/unit/flowVideoGalleryCandidate.test.ts`: added incremental step-smoothness assertions on `.cdk-virtual-scrollable.page-container` scroll events (`step <= 100px` per event with intermediate values between `0` and `554`).

Verification after edit:
- Focused offline Vitest suites: **6 files / 190 tests PASS** (`tests/integration/flowVideoRebind.test.ts` 11/11, `tests/integration/flowVideoQueue.test.ts` 40/40, `tests/unit/flowVideoAttachmentStructure.test.ts` 3/3, `tests/unit/flowVideoGalleryCandidate.test.ts` 6/6, `tests/integration/flowVideoReferenceAttachment.test.ts` 59/59, `tests/unit/flowVideoReference.test.ts` 71/71).
- Typecheck (`tsc --noEmit` & `tsc -b`): **PASS** (0 errors).
- Scoped ESLint (`tests/unit/flowVideoGalleryCandidate.test.ts`, `src/background/handlers/flowVideoAttachment.ts`): **0 errors** in test file and on modified lines `1–350` of `flowVideoAttachment.ts` (`12` pre-existing `no-empty` errors remain on untouched lines `628–852`).
- Production build (`node tools/build.mjs`): **PASS**, build ID **`automat-faceless-0.1.0-mxk32mjo`** (`8` JS bundles).
- Live execution of build `automat-faceless-0.1.0-mxk32mjo`: **NOT_RUN** pending Chrome extension reload and test.

## User-confirmed updated Flow reference bytes recovery (`confirmUpdatedReferenceAndResume`) — 12 December 2026

Following user confirmation (`"Option 2 implement kar"`) after Shot 3 repeatedly failed `recheckAndResume` with `reference_recheck_did_not_match` due to Google Flow's `s1600_rw` dynamic WebP CDN returning `1276908` B instead of the previously saved `1276906` B for the exact same `Media ID` (`d7691480-5d78-4314-86ce-6745da37df9c`, `1376×768`, `image/webp`):

1. **Strict automatic checks preserved unchanged**: `attachReference` and `recheckAndResume` still enforce exact SHA-256 byte matching and fail closed on any byte mismatch (`candidate_bytes_mismatch` / `reference_recheck_did_not_match`).
2. **Explicit user-confirmed recovery path implemented**:
   - `src/shared/messages.ts`, `src/shared/schemas.ts`: added `flow.videoQueue.confirmUpdatedReferenceAndResume` (`60_000ms` timeout, strict UUID & 64-hex SHA-256 payload).
   - `src/background/handlers/flowVideoAttachment.ts`: extracted shared `inspectPreIntentCandidate`, added optional `fallbackAcceptSha256` support inside `acquireCandidateBytes`, and added `captureUpdatedSameIdentityReferenceBytes` enforcing: `candidate_bytes_mismatch` status, zero existing attachment operation (`operation === undefined`), single-use `referenceId` in the prepared batch, exact saved SHA-256 match, exact canonical resource key hash match against `pinned.observedSourceSha256`, exact `mimeType`, valid media file signature (`flowReferenceSignatureValid`), exact positive `width × height` equality, TOCTOU equality with `expectedCandidateSha256`, and post-capture document/target/route/queue revalidation.
   - `src/storage/repositories.ts`: added `updateFlowVideoReferenceAndResumeQueue` atomically updating `pinnedReferenceMedia`, only the single item's `reference` in `preparedVideoBatches`, and `flowVideoQueues` (`state: "waiting"`, `priorReason: "candidate_bytes_mismatch"`, preserving existing `Sent` items and `byteMismatchDiagnostic`) inside a single Dexie transaction after verifying pre-state snapshots and SHA-256.
   - `src/background/handlers/flowVideoQueue.ts`, `src/background/handlers/connections.ts`, `src/background/index.ts`: extracted shared pre/post recovery revalidation helpers and wired `confirmUpdatedReferenceAndResume` (including `confirmSameAccount` reload-rebind guard).
   - `src/app/features/video-batch/FlowPreparedBatchReview.tsx`, `src/app/features/video-batch/PreparedBatchReview.tsx`, `src/app/App.tsx`: added **Accept updated Flow bytes & Resume** (and identity/dimension summary note) alongside **Recheck & Resume** only when MIME and dimensions match, refreshing prepared batch metadata via `onPreparedBatchUpdated`.
3. **Offline tests added**:
   - `tests/integration/flowVideoReferenceAttachment.test.ts`: verified strict `recheckAndResume` refusal, atomic 2-byte WebP drift confirmation & Shot 2 dispatch while preserving Shot 1 `Sent` receipt, and fail-closed rejections for `reference_source_identity_changed`, `reference_dimensions_mismatch`, `reference_mime_mismatch`, `reference_signature_invalid`, `candidate_bytes_changed_since_diagnostic`, `failed_item_has_existing_operation`, `shared_reference_id_not_recoverable`, and `flow_same_account_confirmation_required` + rebound success with `confirmSameAccount: true`.
   - `tests/unit/destinationPresentation.test.tsx`: verified **Accept updated Flow bytes & Resume** rendering, payload dispatch, `onPreparedBatchUpdated` invocation, and hiding when dimensions differ.

Verification after edit:
- Focused offline Vitest suites: **9 files / 276 tests PASS** (`tests/integration/flowVideoQueue.test.ts` 40/40, `tests/integration/vidsVideoQueue.test.ts` 54/54, `tests/unit/messages.test.ts` 12/12, `tests/integration/flowVideoRebind.test.ts` 11/11, `tests/unit/flowVideoAttachmentStructure.test.ts` 3/3, `tests/unit/destinationPresentation.test.tsx` 18/18, `tests/unit/flowVideoGalleryCandidate.test.ts` 6/6, `tests/integration/flowVideoReferenceAttachment.test.ts` 61/61, `tests/unit/flowVideoReference.test.ts` 71/71).
- Typecheck (`tsc --noEmit` & `tsc -b`): **PASS** (0 errors).
- Scoped ESLint (`src/shared/messages.ts`, `src/shared/schemas.ts`, `src/storage/repositories.ts`, `src/background/handlers/flowVideoQueue.ts`, `src/background/handlers/connections.ts`, `src/background/index.ts`, `src/app/features/video-batch/FlowPreparedBatchReview.tsx`, `src/app/features/video-batch/PreparedBatchReview.tsx`, `src/app/App.tsx`, `tests/integration/flowVideoReferenceAttachment.test.ts`, `tests/unit/destinationPresentation.test.tsx`, `tests/unit/flowVideoGalleryCandidate.test.ts`): **PASS** (`0` errors, `0` warnings); `src/background/handlers/flowVideoAttachment.ts` has `0` errors on all modified lines (`12` pre-existing `no-empty` errors remain on untouched lines `632–856`).
- Production build (`node tools/build.mjs`): **PASS**, build ID **`automat-faceless-0.1.0-mxk4lq4w`** (`8` JS bundles).
- Live browser execution of **`automat-faceless-0.1.0-mxk4lq4w`**: **NOT_RUN**.

## Rotating `/asb/` preview token handling for Option 2 — 12 December 2026

- **Live observation (`automat-faceless-0.1.0-mxk4lq4w`)**:
  Clicking **Accept updated Flow bytes & Resume** on Shot 3 (`d7691480-5d78-4314-86ce-6745da37df9c`, `1276906 B -> 1276908 B`, `1376x768`, `image/webp`) failed with `Queue action failed at queue_action: reference_source_identity_changed`.
- **Root cause**:
  Pinning hashed the volatile `/asb/<token>` preview URL into `pinned.observedSourceSha256`. Google Flow rotates ephemeral `/asb/` preview tokens across sessions/reloads while preserving the permanent `data-media-id` UUID (`providerAssetId`), so strict equality against `pinned.observedSourceSha256` rejected the exact same media asset.
- **Smallest fix**:
  - `src/background/handlers/flowVideoAttachment.ts` (`inspectPreIntentCandidate`, `captureUpdatedSameIdentityReferenceBytes`): keep `flowReferenceResource(resolved.candidate.url, pinned.providerAssetId!)` validation (HTTPS, allowed Flow CDN/origin, and exact `flow-content.google` media UUID equality) and return `verifiedResourceSha256` (`observedSourceSha256`) without rejecting rotated `/asb/` tokens for the already-verified `providerAssetId`.
  - `src/background/handlers/flowVideoQueue.ts` (`confirmUpdatedReferenceAndResume`): update `nextPinned.observedSourceSha256` to `captured.observedSourceSha256` when present while keeping `attachReference` and `recheckAndResume` byte-hash checks strict.
  - `tests/integration/flowVideoReferenceAttachment.test.ts`: added regression covering `/asb/` token rotation on `d7691480-5d78-4314-86ce-6745da37df9c` (`observedSourceSha256` updated, Shot 2 dispatched) and kept fail-closed checks on `reference_origin_unsupported` and `reference_media_id_mismatch`.
- **Offline verification after final code edit**:
  - `node ./node_modules/vitest/vitest.mjs run ...` across `9` files: `277` tests PASS (`flowVideoReferenceAttachment.test.ts` `62/62`).
  - `tsc --noEmit` & `tsc -b`: PASS (`0` errors).
  - Scoped ESLint: `0` errors on `src/background/handlers/flowVideoQueue.ts` and `tests/integration/flowVideoReferenceAttachment.test.ts`; `12` pre-existing `no-empty` errors remain on untouched lines `632-856` of `src/background/handlers/flowVideoAttachment.ts` (`0` errors on edited lines).
  - `node tools/build.mjs`: PASS, build ID **`automat-faceless-0.1.0-mxk6g8jh`** (`8` JS bundles).
  - Live Chrome execution on **`automat-faceless-0.1.0-mxk6g8jh`**: **NOT_RUN**.

## Flow Asset Picker Settle & Virtual-Scroll Stabilization (Option A) — 12 December 2026

- **Prior live evidence (`automat-faceless-0.1.0-mxk6g8jh`)**:
  - `prepared:default:fa5e0530-bedd-4d90-aadb-c42c9c2fc980` (`8` paired shots, target `flow.google.com/project/ebd4f9a3-b343-4e15-a772-67571ea63287`): run 1 sent Shots `1–3` and paused at Shot `4` with `picker_selected_preview_mismatch` (`media_1797067448169_1179c4c3.jpg`) while `Mist-wrapped Amazon ...` was selected in `media_1797067434006_f53e48f9.jpg`; second live run (`media_1797067801772_4f749034.jpg`, plus user-pasted status `Shot 1..8: Sent`) dispatched all `8 / 8` prompts cleanly (`USER_REPORTED_PASS`).
- **Smallest stabilization changes**:
  - `src/background/handlers/flowVideoAttachment.ts` (`flowVideoAttachmentActionInPage`):
    - Increased `selectRow` detail preview + `Add to prompt` readiness polling from `40 × 50ms` (`2,000ms`) to `120 × 50ms` (`6,000ms`) so slow cold preview loads/transitions settle before failing with `picker_selected_preview_mismatch`.
    - Updated `findExactRow` virtualized Asset Picker scrolling from `Math.min(12, ...)` at `0.8 * clientHeight` to overlapping `Math.floor(scroller.clientHeight * 0.75)` steps capped at `48` (`if (maxTop <= 0) return {}`), preventing mid-list rows from being jumped over in tall pickers.
  - `tests/unit/flowVideoReference.test.ts`:
    - Converted 3 real-timer mismatch/not-ready failure tests to `vi.useFakeTimers()` (`vi.advanceTimersByTimeAsync(7_000)`) and added regressions for `3,500ms` delayed preview transitions and tall `10,000px` virtualized pickers beyond `12` steps.
- **Verification after final code edit**:
  - Focused Vitest (`7` files / `213` tests PASS): `flowVideoReference.test.ts` (`73`), `flowVideoReferenceAttachment.test.ts` (`62`), `flowVideoQueue.test.ts` (`40`), `destinationPresentation.test.tsx` (`18`), `flowVideoRebind.test.ts` (`11`), `flowVideoGalleryCandidate.test.ts` (`6`), `flowVideoAttachmentStructure.test.ts` (`3`).
  - `tsc --noEmit` & `tsc -b`: PASS (`0` errors).
  - Scoped ESLint: `0` errors on `tests/unit/flowVideoReference.test.ts`; `12` pre-existing `no-empty` errors remain on `632–857` of `src/background/handlers/flowVideoAttachment.ts` (`0` new errors).
  - `node tools/build.mjs`: PASS — build ID **`automat-faceless-0.1.0-mxk812mr`** (`8` JS bundles).
  - Live Chrome execution on **`automat-faceless-0.1.0-mxk812mr`**: **NOT_RUN**.

## Flow Video Split-Window & Background `waiting_for_tab` Visibility Recovery — 12 December 2026

- **Goal**:
  Preserve split-window operation (`document.visibilityState === "visible"` while working in another side-by-side window) and prevent hidden/background-tab throttling from dropping Flow Video queues into manual `paused`/`failed` recovery when no click or generation activation occurred.
- **Changes implemented (Flow Video scope only; Flow Images, Vids, Clip Cutter, Downloads untouched)**:
  - `src/domain/jobs/videoQueue.ts`: Added `"waiting_for_tab"` to `VIDEO_QUEUE_STATES`.
  - `src/background/handlers/flowVideoAttachment.ts` (`readTabHidden` + pre-click checks): If pre-intent checks (`candidate_missing`, `candidate_search_incomplete`, `reference_detail_not_opened`, `reference_detail_image_incomplete`, `reference_gallery_restore_failed`, `composer_unavailable`, `attachment_control_unavailable`) or proven pre-Add picker/chip failures (`addClickAttempted: false`) fail while `document.visibilityState === "hidden"` in the bound Flow document, atomically persist `pre_add_failure_reconciled` (`addClickAttempted: false`) when an operation was claimed and return `{ status: "waiting_for_tab", reason: "flow_waiting_for_tab" }`. Post-click / uncertain Add outcomes stay strictly non-retryable.
  - `src/background/handlers/flowVideo.ts` (`readTabHidden` + pre-intent checks in `generateOnce`): Before `claimFlowVideoGenerationIntent`, if `!ref`, pure pre-input `enter` block (`outcome === "blocked" && inputMethod === "none"`), `composer !== "identified"`, `generate_disabled` (`readinessDisabled: true`), or button control absence happens while `document.visibilityState === "hidden"`, return `{ status: "waiting_for_tab", reason: "flow_waiting_for_tab" }` without modifying Flow Images shared `activateFlowImageGenerate` or `promptEntry.ts`.
  - `src/background/handlers/flowVideoQueue.ts`: Clears alarms during `"waiting_for_tab"`, adds serialized `onTargetVisible(tabId)` preserving `readinessDeadlineAt` timeouts and `VIDEO_QUEUE_DISPATCH_GAP_MS` cooldowns without replaying `Sent` shots, allows `"waiting_for_tab"` in `Pause`/`Stop`/`Resume`, and leaves `"waiting_for_tab"` intact across worker restart.
  - `src/background/index.ts`: Wired `chrome.tabs.onActivated` and `chrome.windows.onFocusChanged` to call `flowVideoQueue.onTargetVisible(tabId)` alongside preserved `vidsVideoQueue.onTargetVisible(tabId)`.
  - `src/app/features/video-batch/FlowPreparedBatchReview.tsx`: Renders `"Waiting for Flow tab"` status badge, Split-View / tab-focus banner, and `Pause` / `Stop queue` controls.
- **Regressions & Checks after final edit**:
  - `tsc --noEmit` & `tsc -b`: PASS (`0` errors).
  - Focused Vitest (`10` files / `295` tests PASS):
    - `tests/integration/flowVideoQueue.test.ts` (`43`)
    - `tests/integration/flowVideoReferenceAttachment.test.ts` (`63`)
    - `tests/unit/flowVideoReference.test.ts` (`73`)
    - `tests/integration/vidsVideoQueue.test.ts` (`54`)
    - `tests/unit/destinationPresentation.test.tsx` (`19`)
    - `tests/unit/messages.test.ts` (`12`)
    - `tests/unit/flowTimedInspection.test.ts` (`11`)
    - `tests/integration/flowVideoRebind.test.ts` (`11`)
    - `tests/unit/flowVideoGalleryCandidate.test.ts` (`6`)
    - `tests/unit/flowVideoAttachmentStructure.test.ts` (`3`)
  - Scoped ESLint: `0` errors on `videoQueue.ts`, `flowVideo.ts`, `flowVideoQueue.ts`, `index.ts`, `FlowPreparedBatchReview.tsx`, `flowVideoQueue.test.ts`, `flowVideoReferenceAttachment.test.ts`, and `destinationPresentation.test.tsx`; `0` new errors in `flowVideoAttachment.ts` (`12` pre-existing `no-empty` errors remain on `632–857`).
  - Production build (`node tools/build.mjs`): PASS — build ID **`automat-faceless-0.1.0-mxk95pln`** (`8` JS bundles).
  - Live Chrome execution (`automat-faceless-0.1.0-mxk95pln`): **NOT_RUN**.

## Flow Asset Picker Centering, Virtual-Row Reacquisition & Inactive-Row Retry (`Expected row active: false`) — 12 December 2026

- **Live observation (`automat-faceless-0.1.0-mxk95pln`, `prepared:default:0a774e6e-64c4-45be-afee-d4583b33137c`)**:
  - Shots `1–3` dispatched `Sent`; Shot `4` paused twice with `picker_selected_preview_mismatch` (no `Add to prompt` activation).
  - User-supplied `pickerDiagnostic` reported `Rows total / matching / active: 18 / 1 / 1`, `Expected row active: false`, `Expected row media ID: missing`, `Row keys: expected / unexpected: 1 / 0`, `Preview keys: expected / unexpected: 0 / 1`, `Preview present / visible / loaded: true / true / true`, and `Add buttons found (not clicked): 1`.
  - User-supplied live DevTools `cdk-virtual-scroll-viewport` inspection (`vh: 1107`, `scroller: { top: 485, bottom: 1000, st: 0, sh: 1824, ch: 515 }`) showed `activeIdx: 4` (`<button class="asset-item asset-item-active" aria-selected="false">`) while virtualized buffer rows `11–14` (`top: 1013..1205`) were already mounted below `scroller.bottom = 1000`.
- **Root cause**:
  - `selectRow` in `src/background/handlers/flowVideoAttachment.ts` called `row.scrollIntoView({ block: "nearest", inline: "nearest" })` and immediately clicked the original `row` handle synchronously with default `(0, 0)` click behavior. Because offscreen virtual-buffer rows trigger `cdk-virtual-scroll-viewport` scrolling/recycling or sit clipped at the scroller bottom edge (`1000`), Angular ignored the synchronous click on the pre-scroll / displaced node and kept row `4` (`asset-item-active`) active instead of switching the detail preview.
- **Smallest fix**:
  - `src/background/handlers/flowVideoAttachment.ts` (`flowVideoAttachmentActionInPage`):
    - Hoisted `isActive(row)` helper.
    - Updated `selectRow` to `async selectRow(row)` using `scrollIntoView({ block: "center", inline: "nearest" })`, awaiting `140ms` when centering/scroll movement occurs, reacquiring the live matching row via `read().row` after settling, and calling `clickRowTarget(liveRow)` (which focuses with `{ preventScroll: true }`, dispatches `pointerdown`/`mousedown`/`pointerup`/`mouseup` using the live row bounding-box center `(clientX, clientY)` with a safe fallback when `UIEventInit.view` is rejected by a proxied `Window`, then triggers `.click()`).
    - Preserved strict `sameAssetUrl(preview)` and single-Add verification: inside the `120 × 50ms` settle loop, performs at most one bounded `selectRow` retry (`i === 10`, `!retriedRowSelection`) only when `selected.row` is not `isActive` while another visible row remains `isActive`.
  - `tests/unit/flowVideoReference.test.ts`:
    - Added unit test verifying virtualized row replacement during `scrollIntoView({ block: "center" })`, `mousedown` delivery with centered `(175, 744)` bounding-box coordinates on the live replacement row, bounded single retry when the decoy row remains `asset-item-active`, and single `Add to prompt` activation after verified preview switch.
- **Verification after final code edit**:
  - `tsc --noEmit` & `tsc -b`: PASS (`0` errors).
  - Focused Vitest (`10` files / `296` tests PASS):
    - `tests/unit/flowVideoReference.test.ts` (`74`)
    - `tests/integration/flowVideoReferenceAttachment.test.ts` (`63`)
    - `tests/integration/flowVideoQueue.test.ts` (`43`)
    - `tests/integration/vidsVideoQueue.test.ts` (`54`)
    - `tests/unit/destinationPresentation.test.tsx` (`19`)
    - `tests/unit/messages.test.ts` (`12`)
    - `tests/unit/flowTimedInspection.test.ts` (`11`)
    - `tests/integration/flowVideoRebind.test.ts` (`11`)
    - `tests/unit/flowVideoGalleryCandidate.test.ts` (`6`)
    - `tests/unit/flowVideoAttachmentStructure.test.ts` (`3`)
  - Scoped ESLint: `0` errors across `videoQueue.ts`, `flowVideo.ts`, `flowVideoQueue.ts`, `index.ts`, `FlowPreparedBatchReview.tsx`, `flowVideoReference.test.ts`, `flowVideoReferenceAttachment.test.ts`, `flowVideoQueue.test.ts`, and `destinationPresentation.test.tsx`; `0` errors on edited lines in `flowVideoAttachment.ts` (`6` pre-existing `no-empty` errors remain on untouched lines `860` and `920–924`).
  - Production build (`node tools/build.mjs`): PASS — build ID **`automat-faceless-0.1.0-mxkas4o4`** (`8` JS bundles).
  - Live Chrome execution on **`automat-faceless-0.1.0-mxkas4o4`**: **NOT_RUN**.
