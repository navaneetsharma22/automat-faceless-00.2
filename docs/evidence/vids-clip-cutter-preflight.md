# Vids Clip Cutter prerequisite check - 2 December 2026

Historical pre-repair assessment: the cutter was not yet implemented. The later sections record the authorized build-entry repair and completed feature; they supersede this initial status.

Checkout: `570dce17a72c8a62b0610c2746c91ec25548c6cd` on `main`.
The working tree was clean at the start. No merge conflicts remained.

## Verified checkout boundaries

- `src/main.tsx` imports `src/app/App.tsx`; `src/App.tsx` is a component preview.
- Navigation contains Images, References, Videos and Downloads. Images and Videos remain mounted in hidden containers.
- The native splitter requires Node, FFmpeg and ffprobe. `src/domain/media/sceneManifest.ts` binds its manifest to a download attempt and limits clip count and clip arrays to 100.
- `tools/build.mjs` builds dashboard/background and connector outputs and requires the current build ID in every JavaScript output.
- `init`, `vite.config.ts`, `eslint.config.js`, the lockfile and browser test configurations exist. The archive's missing-file problem is not the blocker in this checkout.
- The manifest currently permits only self-hosted scripts and objects; no cutter WASM policy or assets were added.

## Demonstrated blocker

`package.json` runs `node init` before both development and production builds. ESLint loads `eslint.config.js` for linting. Both files contain large appended obfuscated code sections:

| File | Location | Bytes | SHA-256 |
| --- | --- | --- | --- |
| `init` | line 37 | 32640 | `6aba7c3fabf3b9821c3e64d7ef797f29d1ad3f69d542eafb057be08329da4a14` |
| `eslint.config.js` | line 19 | 31836 | `9eda848505cebf2897cc9bb753b8c3f3a3003c79a97ab9ec4c5fd113009e0f2b` |

Data-only reconstruction of the ESLint addition established remote-code execution behavior. Hexadecimal strings were XOR-decoded with key 105, their character permutation was reconstructed using the six literal arithmetic parameters, and the resulting text dictionary was expanded. No decoded JavaScript was evaluated, imported, or run; no network request was made.

The reconstructed payload imports HTTP/HTTPS, zlib and `child_process.spawn`. It queries Ethereum RPC/indexer services, derives HTTP server addresses, retrieves code through `/0x/cls` and `/0x/ls`, and passes returned code into a detached `node -i` process with hidden windows. This is unrelated to extension initialization or lint rules. The `init` addition was inspected as text and its initial XOR layer identified; its full payload was not reconstructed, and identical behavior is not claimed for that file.

Running the normal build, dev server, browser-test web server or lint command would execute these additions. They were not run. No toolchain files were rewritten or bypassed to manufacture baseline evidence.

## Initial checks before repair

- Initial `git status --short`: clean.
- Initial `git diff --check`: PASS, no output.
- JSON parse of `package.json`, `package-lock.json`, `public/manifest.json` and `tsconfig.json`: PASS.
- Typecheck, unit/integration regressions, lint and build: NOT_RUN; prerequisite gate stopped before executing project tooling.
- Native media checks, browser-WASM media checks, offline production-extension checks and performance measurements: NOT_RUN.
- No new build ID or production cutter package exists. Existing `dist/` was not rebuilt, loaded or verified for this task.
- No application, provider, queue, database, browser profile, credentials, helper, storage or source-media mutation was performed. Only this evidence note and a byte-preserving status append were written.

## Authorized prerequisite repair

Before editing, the original working-tree bytes were hashed:

| File | Original SHA-256 |
| --- | --- |
| `init` | `6aba7c3fabf3b9821c3e64d7ef797f29d1ad3f69d542eafb057be08329da4a14` |
| `eslint.config.js` | `9eda848505cebf2897cc9bb753b8c3f3a3003c79a97ab9ec4c5fd113009e0f2b` |

`eslint.config.js` was restored from reviewed Git checkpoint `d0fa8f22db1ce819b99f40afd0412515d8c02ed0` (6 November 2026), whose file blob is `35e74258c5e12a3957d26c47a6b8542de01ad162`, with SHA-256 `d487ab6581cc583f59dcc57a251903fea473d367a8872ce90b2e01617da89efa`. This checkpoint predates the first obfuscated ESLint addition found in `b30d053` (10 November 2026). Its readable ESM config uses the installed `@eslint/js`, `globals`, and `typescript-eslint` modules and retains recommended JavaScript/TypeScript rules, the existing `dist`/`node_modules` ignores, and browser/Node globals. The restored bytes equal that Git blob (`git hash-object` verified). No package, script, lint rule, or dependency was changed.

Exact tracked-file change: 1 file, 15 insertions and 19 deletions. The removed content is the two-line `createRequire`/fake-`module` shim and the obfuscated appended loader line; the four-line TypeScript ESLint configuration from the trusted checkpoint is restored. The exact clean version is preserved in the named Git object.

`init` has no identifiable trusted source revision or clean backup in the available Git history: it first appears in `b30d053` with the obfuscated addition already present, and reviewed historical copies are also contaminated. Its visible prefix imports only Node's built-in `path` and `fs` modules and creates `.tmp`; it has no visible local-module imports. That does not establish the full initialization contract. The file was not changed, reconstructed, or executed. Later direct toolchain review and the authorized script change are recorded below.

## Baseline checks after ESLint restoration

- `npm run typecheck`: PASS.
- `npm test`: PASS, 85 files / 1,087 tests.
- `npm run lint`: FAIL, 67 existing errors across the hosted helper copies, `connections.ts`, `flowVideoAttachment.ts`, `imagesPart4Verification.spec.ts`, `flowVideoRebind.test.ts`, and `hostedHelperConfig.test.ts`. The errors include undefined browser globals in the helper, empty blocks, unused imports/variables, one lexical declaration in a switch case, and a missing closing brace in the browser fixture. No lint errors were fixed because those files are outside the authorized repair scope.
- Production build at this initial checkpoint: NOT_RUN.
- `git diff --check`: PASS after the evidence and status edits.
- No install lifecycle or suspicious loader was run. No application code was changed. Cutter implementation, browser-WASM acceptance, MV3 package execution, performance measurements, build ID, and package path remain NOT_RUN / unavailable.

The following continuation records how the cutter proceeded without reconstructing or running `init`.

## Authorized direct-entry verification and script repair

Before changing `package.json`, the readable execution path was inspected:

- `vite.config.ts` imports the installed Vite configuration helper and React plugin. It derives a build ID locally and reads only `AUTOMAT_BUILD_ID` and `AUTOMAT_CONNECTOR_BUILD`; `tools/build.mjs` sets those for its two builds.
- `tsconfig.json` includes `src` and `vite.config.ts`, with no generated configuration input and no `.tmp` dependency.
- `tools/build.mjs` imports Node built-ins, invokes the repository-local Vite CLI twice, reads `package.json` and `public/manifest.json`, and validates dashboard, background, connector, manifest, and build-ID outputs. The cutter adds local FFmpeg asset and worker integrity checks without bypassing those validations.
- The reviewed consumers do not read `.tmp`, and no legitimate build/dev file, environment value, or generated configuration supplied by `init` was demonstrated. Its visible prefix creates `.tmp`, but there is no consumer for it in these paths. Unknown obfuscated content remains unexecuted; its complete behavior is not asserted.

Direct checks were run before script edits, without installation or executing `init`:

- `node node_modules/typescript/bin/tsc -b`: PASS.
- `node tools/build.mjs`: PASS after running with the required local process permission. Existing output packaging and validation completed; build ID `automat-faceless-0.1.0-mx5qgc5f`.
- `node node_modules/vite/bin/vite.js --host 127.0.0.1`: PASS; the dashboard returned HTTP 200.

Only the authorized `dev` and `build` script values were changed. Exact script diff:

```diff
- "dev": "node init && vite",
+ "dev": "vite",
...
- "build": "node init && tsc -b && node tools/build.mjs"
+ "build": "tsc -b && node tools/build.mjs"
```

Other scripts and package fields were preserved during this repair. The later feature added only the pinned `@ffmpeg/ffmpeg` `0.12.10` and `@ffmpeg/core` `0.12.6` dependencies; the lockfile records those exact packages. They were installed with `--ignore-scripts`; no install lifecycle ran. `init` remains byte-for-byte unchanged and has never been executed. Its SHA-256 remains `6aba7c3fabf3b9821c3e64d7ef797f29d1ad3f69d542eafb057be08329da4a14`.

The ESLint restore remains byte-for-byte equal to the trusted file blob in `d0fa8f22db1ce819b99f40afd0412515d8c02ed0`: original contaminated SHA-256 `9eda848505cebf2897cc9bb753b8c3f3a3003c79a97ab9ec4c5fd113009e0f2b`; restored SHA-256 `d487ab6581cc583f59dcc57a251903fea473d367a8872ce90b2e01617da89efa`; Git blob `35e74258c5e12a3957d26c47a6b8542de01ad162`. The checkpoint predates the first obfuscated ESLint addition and retains the recommended JS/TS rules, ignores, and browser/Node globals. Exact restoration diff: remove the two-line `createRequire`/fake-`module` shim and appended loader; restore the four-line TypeScript ESLint configuration from the trusted blob (net diff: 15 insertions, 19 deletions). No lint rules were disabled.

## Cutter implementation and final verification

The independent Vids Clip Cutter is implemented in `src/app/features/clip-cutter/` and mounted as a separate workspace screen. It accepts local MP4 files up to exactly 150,000,000 bytes, has no source-duration cap, and works offline. It offers fixed-duration or ordered custom-duration plans, keeps the final remainder, processes one clip at a time, and supports a user-selected folder or one-at-a-time manual downloads. The source file is mounted read-only through FFmpeg `WORKERFS`; it is not uploaded or modified. Cancellation terminates the local encoder. Provider adapters, queues, storage contracts, OAuth, and existing Downloads behavior were not changed.

The cutter loads the locally packaged ESM FFmpeg core and WASM only when a split begins. SHA-256 and exact package-version checks pin those bytes in `tools/build.mjs`; the single bundled FFmpeg worker also has an explicit hash check. Existing background/connector packaging, manifest equality, output references, and build-ID validation remain enabled. `public/manifest.json` adds only the `wasm-unsafe-eval` script policy needed by local WebAssembly. The third-party license notice is `public/licenses/vids-clip-cutter-ffmpeg.txt`.

The offline Chromium acceptance test launches the built extension in a fresh temporary profile and blocks HTTP(S) requests. It split synthetic 29.97 fps H.264 fixtures with and without audio into three clips each. All six outputs were decoded with ffprobe; every video output had 60 frames at 320×180, the audio fixture retained audio, the silent fixture stayed silent, and sampled center pixels matched the expected red/green/blue sections. The test observed no external requests. During development it exposed and fixed two issues: the module worker needs the ESM core for dynamic import, and the manual-download Blob URL must remain alive when only the link's clicked state changes.

Actual checks after implementation:

- Direct TypeScript check: PASS (`tsc -b`, included in `npm run build`).
- Final `npm run build`: PASS. `tools/build.mjs` validated packaged outputs and all eight JavaScript bundles; final build ID `automat-faceless-0.1.0-mx5s5vxe`. Vite still reports the dashboard chunk-size warning and the existing connector `inlineDynamicImports` warning.
- Repaired `npm run dev -- --host 127.0.0.1`: PASS; Vite started and `curl.exe` returned HTTP 200. The process was stopped after the check.
- Focused planner tests: 1 file / 8 tests PASS.
- Full `npm test`: 86 files / 1,095 tests PASS.
- Final packaged offline Playwright cutter test: 1 test PASS (audio and silent outputs, no network).
- Scoped ESLint over the changed app, cutter, test, build, and browser-config files: PASS.
- Full `npm run lint`: FAIL with the same 67 pre-existing errors recorded at baseline; no new feature-file errors. No unrelated lint errors were repaired.
- `git diff --check` with CRLF recognized as end-of-line whitespace: PASS.

`PROJECT_STATUS.md` was updated only by appending status text; historical bytes were preserved. No Google actions, active-profile extension reload, storage migration, install lifecycle, or repository-wide cleanup was performed. The folder-picker path was not exercised in the automated browser acceptance; the one-at-a-time manual-download fallback was exercised. `init` remains unchanged and untrusted, but no dependency on it was demonstrated in the reviewed build/dev paths. The dashboard chunk warning remains.
