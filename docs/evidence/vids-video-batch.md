# P10.4 Google Vids live verification and queue troubleshooting

## Evidence record — 3 November 2026

The following live outcomes are user-reported. All times are **IST**. This documentation pass did not access Chrome, inspect live storage, or perform provider actions.

### Two-shot run

**Dashboard queue evidence:** The user reports that both image–prompt pairs reached **Sent**. At **20:08:20 IST**, the scheduled alarm was received, startup reconciliation completed, and the queue handler reached, claimed, and sent Shot 2 with trigger `automatic_alarm`. The trace reported **15,996 ms**. The alarm cleared at **20:08:36 IST**.

**Google Vids render evidence:** The user reports two distinct generated clip cards, each labeled **720p** and **0:10**.

### Five-shot run

**Dashboard queue evidence:** The user reports all five image–prompt pairs reached **Sent**. At **20:17:39 IST**, the final scheduled alarm was received, startup reconciliation completed, and the queue handler reached, claimed, and sent the shot with trigger `automatic_alarm`. The trace reported **16,021 ms**. The alarm cleared at **20:17:55 IST**. The supplied screenshot captures this final automatic handoff. Intermediate handoff traces were not provided and are not inferred here.

**Google Vids render evidence:** The user reports screenshots showing five distinct generated clip cards, each labeled **720p** and **0:10**.

Dashboard **Sent** receipts show queue dispatch. The Google Vids clip cards are separate user-reported render evidence. Timeline insertion remains manual.

### Build and compatibility context

The reported fix build is `automat-faceless-0.1.0-mw0shkgc`, which includes compatibility for older saved `composerToggleObservations` without `candidateCount`. The field may be absent in a legacy observation; when present, it remains an integer from 0 through 10, and the current producer continues to emit it. See the [candidateCount compatibility evidence](vids-video-generation.md#p103-legacy-cleanup-observation-missing-candidatecount-3-november-2026).

The supplied reports do not show the extension dashboard's **Build** state for either run. Installed build confirmation is therefore **NOT_CONFIRMED** for both runs; the fix build ID is recorded as the reference build only.

### P10.4 sign-off status

No separate one-pair live verification was found in the existing Phase 10 evidence. The P10.2 evidence explicitly records live generation as not run, and the Phase 10 roadmap requires one-pair followed by two-pair live verification. The two-shot and five-shot reports above are recorded, but formal P10.4 sign-off remains **PENDING** until the one-pair live evidence is documented. **G-VIDS-VIDEO remains PENDING** and separate from Flow.

The evidence here is user-reported; this note does not independently establish a live build, queue/database read, or item-by-item association between each prepared pair and each rendered card. No new generation is authorized by this documentation record.

## Troubleshooting — Shot 1 Sent, next shot Pending at 00:00

When the queue remains at **00:00** beyond its scheduled time:

1. **Inspect the live dashboard first.** When normal troubleshooting stalls, try the ChatGPT browser extension in the same Chrome profile and confirm it can read the relevant tab and queue trace. If access is insufficient, inspect the dashboard and DevTools manually. Capture the installed **Build** state, queue status, and latest **Automatic alarm lifecycle**. Compare their timestamps so a stale snapshot is not mistaken for a fresh failure.

2. **Choose the next check from the trace.**
   - **No fresh alarm receipt:** inspect alarm scheduling, worker startup, and dashboard refresh. A missing alarm now does not prove that it never fired earlier.
   - **Alarm received; reconciliation failed; handler `not_reached`:** investigate the reported reconciliation step. For `queue_list / vids_video_queue_invalid`, inspect saved queue validation.
   - **Handler reached and shot claimed:** inspect the latest failure stage and durable attachment/Generate records. Preserve Sent receipts. Never replay an uncertain Generate attempt.
   - **Outdated connector after a build update:** confirm the installed build and reconnect the intended project before continuing verification.

3. **Inspect saved data only when the trace points to it.** Use the stable queue ID or digest; the displayed record index can change. Read the exact row by primary key in a readonly IndexedDB transaction. Compare its `preparedBatchId` with the batch ID explicitly bound to the active dashboard view. Report sanitized field paths, expected types, and stored shapes only. Label the result `SHAPE_CHECK_ONLY` unless the matching validator actually ran.

4. **Worked example — legacy `candidateCount`.** The user-reported unrelated saved queue, digest `5a65a2716242c4a7` at revision 7, belonged to a different saved batch and lacked `items[1].cleanupDiagnostics.handoffTrace.composerToggleObservations[0].candidateCount`. It blocked startup reconciliation before the active shot could be claimed. The compatibility fix allows that field to be absent in older observations while retaining the integer range 0–10 when present. The current producer still emits the field. See the [compatibility record](vids-video-generation.md#p103-legacy-cleanup-observation-missing-candidatecount-3-november-2026). This example is user-provided evidence, not an independently reread record in this session.

5. **Verify recovery through a fresh automatic alarm.** Look for reconciliation `completed`, handler `reached`, claim `claimed`, outcome `sent`, and the expected durable Sent receipts. Check Google Vids separately for completed renders. Keep storage read-only during diagnosis. Do not delete historical queues, clear IndexedDB, or use manual Resume as evidence that automatic dispatch recovered.

No manual timeline insertion or provider-setting change is part of this queue verification.

## Portrait reference attachment preflight — 29 November 2026

Source review located the reported `reference_format_or_limits_unsupported` response in the Vids attachment handler before the durable upload intent is claimed. Its former condition conflated unsupported source MIME (anything other than PNG/JPEG), source byte size above 12 MiB, and more than 40 million pixels. The queue rejected this reason on Resume. The orientation itself is not checked by that condition; decoded dimensions are later checked against saved dimensions and the pixel ceiling.

The reported blocked Shot 1's reference bytes and operation records were not available to this offline workspace. The exact MIME, signature, size, decoded dimensions, EXIF orientation, and whether either attachment or generation operation exists remain **NOT_READ**. The exact format/limit sub-branch is consequently unproven; portrait orientation alone is not established as the cause.

The Vids handler now validates source bytes and their decoded, orientation-aware dimensions before intent. It sends exact saved PNG/JPEG bytes. Other supported captured image formats are converted for Vids only to a separately hashed PNG representation; the immutable operation records the original reference identity/hash and representation hash, MIME, byte size, and dimensions. Preview readback checks the representation's dimensions. The source image assignment and Flow exact-byte path are unchanged. The former preflight queue reason is resumable only when both attachment and generation reads say `not_started` and both durable operation rows are absent. An uncertain/attached row still requires review.

Offline verification on 29 November 2026: Vids unit **27/27 PASS**; Flow reference/attachment regressions **76/76 PASS**; local Chromium upload fixture **5/5 PASS**, including portrait 1080x1920 and landscape 1920x1080 PNG/JPEG with returned preview dimensions. The representation conversion and failure cases use mocked image decode/canvas; the Chromium fixture verifies real browser decode and file-input preview for generated PNG/JPEG images. None of these tests used Google Vids. Typecheck, scoped lint, and package build pass; build ID `automat-faceless-0.1.0-mx1epor5`. Live record inspection, EXIF fixture decoding, live Resume/upload/Generate, and installed-build verification remain **NOT_READ / NOT_RUN**. No provider action, storage clearing, operation reset, or extension reload was performed.

## WebP follow-up and Add image → Upload menu — 29 November 2026

Source correction: the referenced `mx1epor5` code does not reject WebP by MIME alone. `reference_format_or_limits_unsupported` is returned for source byte/pixel limits or a declared-versus-actual byte-size mismatch. The reported 286×512 metadata is below the pixel limit; actual bytes and size were unavailable, so that queue reason cannot be mapped to a live branch. The supplied Downloads JSON was unrelated video-download evidence. No matching queue, prepared reference, attachment operation, or generation operation could be read, so the stored reason may be historical and the installed extension build is **NOT_READ**.

The conversion helper in that prior source could create a PNG for valid WebP. The confirmed defect was that Generate preflight and next-shot cleanup still expected the original reference hash/MIME/size after conversion. This follow-up binds the upload representation's PNG signature, MIME, bytes/hash, and dimensions through upload evidence, Generate proof, recovery evidence, and cleanup, while retaining the original reference ID, assignment version, and source SHA. Verified old exact-byte PNG/JPEG attachment records retain a constrained original-representation compatibility path.

Composer inspection accepts the legitimate pre-input state. Upload keeps the legacy in-panel file-input route; otherwise it follows the Animate Add image control to its associated Upload menu item and the input it activates. An already-open menu or delayed labelled portal is supported. Missing or ambiguous Upload actions fail safely. Drive and Photos have no click fallback, and durable intent remains persisted before menu/input delivery. Google Vids documentation lists JPG/PNG and portrait and landscape animate formats: [Google Vids Animate help](https://support.google.com/docs/answer/16143507?hl=en).

Verification on 29 November 2026: **98 focused Vids unit/integration tests PASS** and **9 local Chromium tests PASS**. The browser worker used real `createImageBitmap` and `OffscreenCanvas` to decode a 286×512 WebP, encode PNG, validate signature/MIME/size/dimensions/SHA-256, and upload those exact PNG bytes through the production verifier. Browser fixtures also exercised portrait/landscape PNG/JPEG, open/delayed/rerendered menu paths, and missing/ambiguous Upload. Typecheck, scoped ESLint, diff check, and package build PASS; build ID **`automat-faceless-0.1.0-mx1h1ojk`**, validated across four JavaScript bundles. Flow source was unchanged and its previous 76/76 exact-byte regressions were not rerun. Local browser/provider-mocked checks do not establish Google Vids live behavior or execution inside an installed MV3 worker. No extension reload, storage reset, or live provider action occurred.

### Animate source-menu DOM correction � 29 November 2026

The user supplied a sanitized live DOM observation from another account: the selected Animate panel's Add image button has a dynamically generated ID and `aria-haspopup="dialog"` / `aria-expanded="true"`; a visible `role="group"` is labelled by that button ID and contains ordinary Drive, Photos, and Upload buttons, each in an option wrapper with its own hidden file input. All three inputs accept PNG/JPEG. The popup has no `aria-controls` / `aria-owns` and is in the top document. This is user-provided live evidence, not a DOM capture made by this session.

The resolver's initial `inputs.length > 1` guard rejected the observed three-input structure before menu discovery. After that guard, menu discovery also excluded `role="group"`, so it would have returned `upload_source_menu_unavailable`. The resolver now retains the one-input legacy route, discovers the open group only through the Add image button's dynamic `aria-labelledby` ownership (or its explicit `aria-controls`), and resolves the file input only from the selected Upload action's local wrapper or the input click it causes. It no longer falls back to a global/panel input or an unowned group. The read-only composer inspector treats this uniquely owned open group with one Upload action as a ready pre-input state. Missing/duplicate Upload remains fail-closed.

Verification: focused Vids unit tests **27/27 PASS**; local Chrome browser fixtures **11/11 PASS**, including the supplied group/three-input shape, two consecutive portrait/landscape PNG uploads with exactly one Upload action, one associated input click, and one input/change delivery per item, legacy direct input, delayed portal, and missing/ambiguous Upload with no Drive/Photos clicks. `npx tsc --noEmit`, scoped ESLint, package build and dist manifest/reference/build-ID checks PASS. Build ID **`automat-faceless-0.1.0-mx1ix2oh`**, consistent across four packaged JavaScript bundles. These fixtures do not verify live Google behavior. No durable queue/attachment/Generate rows were provided, so the uncertain Shot 1 remains unchanged and non-replayable; no live upload, Resume, Generate, extension reload, or storage mutation was performed.

### Vids Upload input lifecycle follow-up - 29 November 2026

The current workspace has no live Chrome/DOM inspection tool, so the account's before/during/after popup lifecycle could not be observed here. Source review finds `upload_file_input_unavailable` after the Upload action when no connected, owned input remains; `add_image_button_unavailable` and `add_image_button_replaced_or_missing` now distinguish Add image failures. A local Chrome fixture reproduces the reported popup teardown and confirms the branch without claiming that this is the failing account's DOM.

The uploader keeps the wrapper input or captures the input click caused by the exact Upload button. It observes file-input nodes inserted during that one activation, with an eight-candidate bound. A candidate is usable only while connected and contained by the revalidated active Animate panel or a currently Add image-owned popup. This supports an observed unique replacement without selecting a global or first input. No candidate or ambiguity exits before assigning bytes or dispatching events. The code revalidates document URL, selected Animate tab, panel and input ownership immediately before assignment.

Local verification: **82 focused Vids unit/representation/queue tests PASS**, **15 Vids browser fixtures PASS**, typecheck, scoped ESLint, package build and diff checks PASS. Build ID **`automat-faceless-0.1.0-mx1jye17`** across four bundles. The lifecycle run is synthetic local Chrome evidence, not live account evidence. Durable Shot 1 records could not be read from this environment; its uncertain operation remains unchanged, and the existing queue implementation keeps action-intent failures non-replayable. No provider upload, Generate, extension reload or storage change occurred.
Final package rebuild after the last ownership check produced `automat-faceless-0.1.0-mx1k1wni` across four validated JavaScript bundles. This supersedes the intermediate build ID in the prior lifecycle entry; the test results and evidence limits are unchanged.
### P10.1 file chooser teardown handoff correction — 29 November 2026

Live observation supplied by the user: the owned Upload option activates its wrapper input and opens the native chooser; immediately afterward the popup and all Drive/Photos/Upload inputs disappear, with no connected replacement observed. Live account access was unavailable in this session, so this behavior is recorded as user-reported rather than independently captured.

The production Vids handoff now listens for the exact associated input's click during the chosen Upload action. Before native chooser default behavior, it revalidates the active Animate document/panel and input ownership, prevents the chooser, assigns the source-hash-verified prepared File, and dispatches exactly one input/change pair while connected. This gives the existing provider change listener the file before teardown. A legacy single input continues through its previous direct path. It fails closed for canceled/already-prevented chooser activation, missing activation, ambiguous or mismatched ownership, and duplicate events. Durable intent-before-upload and uncertain no-replay semantics are unchanged.

Offline verification: **82/82 focused Vids Vitest tests** and **16/16 local Chrome browser fixtures** pass. The teardown fixture confirms exact bytes are visible to the provider change handler while the input is connected, followed by popup/input removal. Portrait/landscape PNG/JPEG, WebP conversion/upload, cancellation, ambiguity, missing activation, and duplicate delivery are included. Typecheck, scoped ESLint, package build, manifest/reference validation, four-bundle build-ID consistency, and `git diff --check` pass. Build ID: **`automat-faceless-0.1.0-mx1qc415`**. No live provider upload or Generate was performed. Live account DOM after code deployment and durable uncertain Shot 1 attachment/Generate records remain unverified; do not replay the existing uncertain operation without authoritative evidence.
## Vids synchronous Upload activation receiver repair - 29 November 2026

The user-provided MAIN-world activation trace confirmed why the prior listener handoff could not work: the synthetic Upload button click reached its normal propagation path and the provider called `click()` on a different file input, but that receiver was already detached and outside DOM ownership. Consequently, no input-click event reached the document or old wrapper-input listeners; `showPicker()` stayed unknown. The uploader's old event-listener-only capture therefore returned `upload_file_input_activation_unavailable` even though the provider had invoked the file chooser on its actual receiver.

The menu route now temporarily wraps `HTMLElement.prototype.click` only across the synchronous call to the uniquely resolved Upload action, and restores the original property descriptor in `finally`. It records only file-input receivers from that exact call stack and suppresses chooser activation. Delivery is deferred until the Upload dispatch returns: zero or multiple receivers fail before assignment; one receiver is accepted only after revalidating the same document and active Animate panel. A connected receiver must be the Upload wrapper's associated input or remain in the active panel; a detached receiver is accepted only as the unique synchronous method receiver. The prepared File has already passed byte/hash/MIME/dimension checks. It is assigned to that receiver and receives one input/change pair; success still requires the existing loaded preview dimensions and removal-control proof. The legacy single-input route is unchanged. Durable attachment intent and uncertain/no-replay handling are unchanged.

Verification: focused Vids unit test **19/19 PASS**; local Chromium reference suite **18/18 PASS**, including a distinct detached receiver with its own provider-style change handler that reads the assigned file and verifies its SHA-256, ambiguous receivers without delivery, duplicate activation without assignment, exception cleanup, legacy input, and portrait/landscape upload fixtures. Typecheck and scoped ESLint pass. Package build passes with four validated JavaScript bundles and build ID **`automat-faceless-0.1.0-mx1u2ijp`**; manifest reference validation and `git diff --check` pass. These fixtures prove local DOM handoff behavior, not Google Vids provider acceptance. The supplied trace is evidence from another account; no live upload or Generate was run. Shot 1's uncertain durable records remain unread and unchanged. No extension reload or storage mutation occurred.
