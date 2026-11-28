# TASC IIoT Studio — AI Engine Handoff (Claude Code → Antigravity)

Date: 20 Nov 2026 · Repo: `D:\AI_ems\tasc-iiot-studio_AI` · Branch: `main` (nothing committed)

This file tells you what Claude Code changed in this session, what was verified, what is still
open, and how to test safely. Read all of it before editing.

---

## 0. History you must know

1. **Claude Desktop audit** (19 Nov): 22 findings in the AI chat engine + JEV, fixed in ~20 files
   (prompt budgeting, project index, Ollama `/api/chat`, LM Studio context, tools for GGUF, JEV routing,
   no fake confidence numbers, `answerGrounding.ts`, RAG seed cleanup).
2. **Antigravity (you)** then added: `getPanelLiveVal`, `get_active_screen_status`, `activeDashboardId`
   in the AI context, JEV `backend` property, Python RAG wired into `query_learned_knowledge`.
3. **Claude Code (this session)**: the three work blocks below (A, B, C).

`git status` mixes all three rounds: **the working tree was already dirty before Claude Code started.**
Do not assume every diff hunk below came from Claude Code; use the file list in section 1 and the
grep anchors in section 0.4.

### 0.1 Full timeline of the Claude Code session (everything that happened, in order)

| # | User request | What Claude Code did | Outcome |
|---|---|---|---|
| 1 | "Check Antigravity's report (`post_claude_ai_engine_audit_and_fix_report.md`) — what still needs improving?" | Read the report, verified every claim against the code, ran `tsc` | Report's changes exist; found 8 remaining problems + 3 wrong claims (0.2, 0.3) |
| 2 | "Fix them, then test in Chrome" | Fixed problems 1–8 (Block A). No Chrome DevTools MCP was available to Claude Code (the one running belongs to Antigravity), so tested with Playwright + real Chrome | All checks passed (section 6) |
| 3 | "What should I tell Antigravity?" | Wrote a scoped review prompt (listed risky spots) instead of a bare "run git diff" | Advice only, no code |
| 4 | "3D: 'make a generator in 3D…' gives a weird box; also check screen generation (direct and via computer use)" | Investigated, rendered the AI output vs built-in model in Chrome to prove the cause; found no chat tool for screens and that the canvas "AI builder" was a 2-template keyword switch | Diagnosis + 4-part plan |
| 5 | "Do it, stable and optimised" | Built Block B (3D library-first + normaliser + scene add; HMI screen builder + modal rebuild) and tested module-level + Community-edition UI end to end | All passed; fixed 4 issues found while testing (read_write spelling, unit-rescale bug, StrictMode queue loss, placement hidden at origin) |
| 6 | "Here is the Engineering login; use LM Studio; open a visible Chrome so I can watch" | Started LM Studio (via explorer.exe; CLI could not start it), loaded Qwen3.5-9B 8K, enabled CORS, configured the app's LM Studio provider, drove a visible Chrome via CDP, ran 8 real chat tests | Found and fixed 6 more bugs (Block C) |
| 7 | "I increased Qwen's context" | Checked: user set 262,144 ctx; load failed on 8 GB GPU, no model loaded now | Recommended 16K ctx + Max Response Length 4096 (not applied, awaiting user) |
| 8 | "Write a handoff for Antigravity" | This file | — |

### 0.2 The 8 problems Claude Code found after Antigravity's fixes, and how each was resolved

| # | Problem (before) | Fix | Where |
|---|---|---|---|
| 1 | **Safety**: interlock said "successfully dispatched to PLC coil X" but wrote nothing (only localStorage + an event nobody listened to) | Real confirmed write via driver bridge; honest success/failure message; card marked executed only on success; server rejects unsupported protocols | `AiAssistantView.handleExecuteInterlock`, `driverBridgeClient.writeTagConfirmed`, `AiChatPanel`, `server.ts` |
| 2 | Outputs with no data reported as **OFF** | `getOutputState` → `null` = UNKNOWN; screen status has an "Outputs With Unknown State" group | `aiTools.ts` |
| 3 | Sensors classified as outputs by name ("PUMP PRESSURE" gauge → ON when > 0; any 0/1 value → output) | Type → tag data type → name (with sensor-word exclusion) | `aiTools.isPanelDigitalOutput` |
| 4 | Quality shown "Good" whenever not exactly `'bad'`; no staleness | `getTelemetryQuality` (GOOD/BAD/STALE/NO DATA) used by `get_live_tag_value`, `list_panels`, `get_active_screen_status` | `aiTools.ts` |
| 5 | Fake tag answered "may not have received data yet" (same as real-but-empty) | `NOT FOUND … Do not report a value` + similar names | `aiTools.ts` `get_live_tag_value` |
| 6 | RAG wired but 400 ms timeout (always aborted) and no relevance cut-off | 2500 ms; drop hits with score < 0.35 | `pythonBridgeClient.queryRag`, `aiTools.ts` |
| 7 | Notes/aliases matched only if the whole question was a substring | Word-overlap ranking with stopwords | `aiTools.ts` `query_learned_knowledge` |
| 8 | JEV `backend` getter probed 3 ports (~1.8 s) on every health check | 5 s cache of network probes | `python_engine/jev_decision/client.py` |

### 0.3 Corrections to Antigravity's own report (`post_claude_ai_engine_audit_and_fix_report.md`)

- "`laya_preload=False` caused the fallback backend" — **wrong for the app**: the daemon creates
  `JevClient(provider="auto", laya_preload=True)` (`tasc_ai_daemon.py:69`). The `backend` code quoted in the
  report (`_backend_override`, `_llama_server_available`) does not exist in the codebase.
- "Local RAG fused into chat" — overstated: it only runs when the model calls `query_learned_knowledge`,
  and the 400 ms timeout made it fail in practice (fixed now, item 6 above).
- "23.05 °C vs 23.2 °C fixed" — no code fixed it; the new screen-status tool should help but it was never
  re-tested with that exact question.
- Still valid from the report: driver-bound panel value resolution (`getPanelLiveVal`), `activeDashboardId`
  plumbing, `get_active_screen_status` — Claude Code kept and built on these.

### 0.4 Grep anchors (to find Claude Code's code inside the mixed diff)

`writeTagConfirmed`, `writeWaiters`, `CONFIRMED_BY_DRIVER`, `WRITE_FAILED`, `isPanelDigitalOutput`,
`getOutputState`, `getTelemetryQuality`, `qualityLabel`, `NON_TELEMETRY_PANEL_TYPES`, `THREE_D_INTENT_RE`,
`SCREEN_BUILD_INTENT_RE`, `recentScreenBuilds`, `create_hmi_screen`, `planHmiScreen`, `applyHmiScreenPlan`,
`isWritableAccess`, `matchBuiltInAsset`, `buildAssetFromToolArgs`, `normalizeComponents`, `queueSceneAdd`,
`drainSceneAdds`, `toCatalogItem`, `setCustomModelResolver`, `handleSaveSceneRef`, `handleAddEquipmentRef`,
`aiToolActions`, `turnToolOutputs`, `summarizeToolOutputs`, `refCompact`, `_BACKEND_CACHE_SEC`,
`Read failed:` (pollingManager), `Write not supported for protocol` (server.ts).

### 0.5 Decisions already made (don't undo without asking the user)

- The LLM never writes coordinates or picks widgets; code does (screens) or uses built-in models (3D).
- Missing/stale data is UNKNOWN, never OFF; failures are reported, never "success".
- Screen tool requires write access from the AI Assistant (`actions` in the tool context); a read-only chat
  context refuses instead of pretending.
- Safety writes never queue while offline (a stale trip must not reach the PLC later).
- Community-edition screens skip header/section labels to save the 10-widget quota.

---

## 1. Files Claude Code changed

| File | Block | What changed |
|---|---|---|
| `src/utils/driverBridgeClient.ts` | A | `writeTagConfirmed()` — sends a write and resolves only on the server's `write_result` (5 s timeout, never queues while offline); `write_result` handler in `onmessage` |
| `src/store/AppContext.tsx` | A | exposes `driverBridgeClientRef` in the context value/type |
| `src/components/AiAssistantView.tsx` | A, B, C | interlock does a real confirmed write (`handleExecuteInterlock`); `aiToolActions` (updateAppState / openDashboard) passed into `setAiToolsContext`; `openDashboard` switches view **only when `isDrawer`** |
| `src/components/AiChatPanel.tsx` | A | interlock card marked "executed" only when the write was confirmed |
| `server.ts` | A | driver write handler: unsupported protocol now **throws** instead of reporting success |
| `src/utils/aiTools.ts` | A, B, C | see section 2 |
| `src/services/ai/pythonBridgeClient.ts` | A | RAG query timeout 400 ms → 2500 ms |
| `python_engine/jev_decision/client.py` | A | `backend` property caches network probes for 5 s |
| `src/services/Ai3dAssetService.ts` | B | see section 3 |
| `src/3d/objects/Object3DManager.ts` | B | `setCustomModelResolver`, `unregisterCustomModel`, `getCustomModel` (builds saved AI assets on demand) |
| `src/3d/core/ThreeViewport.tsx`, `src/3d/canvas/HmiCanvas3dViewport.tsx` | B | side-effect `import '../../services/Ai3dAssetService'` so the resolver is always registered |
| `src/3d/ui/AssetLibrary3dPanel.tsx` | B | uses `Ai3dAssetService.toCatalogItem` |
| `src/3d/ui/Scada3dEditorView.tsx` | B, C | AI scene-add queue consumer (600 ms settle, StrictMode-safe), free-spot placement right of existing equipment, `frameSelected`, **auto-save after AI placement**, `handleAddEquipment(asset, position?)` |
| `src/services/ai/hmiScreenBuilder.ts` | B | **new** — deterministic HMI screen builder (section 4) |
| `src/components/AiCanvasBuilderModal.tsx` | B | rebuilt on `hmiScreenBuilder` for driver-tag source; MQTT/asset sources keep the old template engine with a warning |
| `src/components/WebHmiCanvasView.tsx` | B | `handleAddPanelsFromAi`: edition limit check; fixed `found.access` (non-existent field) → `isWritableAccess(found.accessType)` |
| `src/utils/aiOrchestrator.ts` | B, C | prompt rules for 3D/screens; tool outputs collected per turn (`turnToolOutputs`); `summarizeToolOutputs()` fallback when the model returns no visible text (never shows reasoning as the answer); grounding check skipped for fallback text |
| `src/utils/aiKnowledgeBase.ts` | B | 3D section rewritten; new `screen_builder` section |
| `src/services/ai/answerGrounding.ts` | C | tool-result names count as grounded (`refCompact` ignores spacing around `_ . - /`); value check ignores numbers glued to letters (`M770` is an address, not 770) |
| `src/services/pollingManager.ts` | C | a failed read now feeds `updateCacheAndEmit(tag, null, 'bad', …)` (3 strikes → BAD) instead of silence — offline PLCs no longer look GOOD forever |
| `docs/AI_ENGINE_HANDOFF_2026-11-20.md` | — | this file |

`npx tsc --noEmit` = **0 errors** after the last change. Python `py_compile` on `client.py` OK.

---

## 2. Block A — truthfulness & safety (`aiTools.ts` and friends)

- **Interlock**: the old code only wrote a localStorage audit row and printed "dispatched to PLC". Now it
  resolves the target to a registered driver tag, calls `writeTagConfirmed`, and reports
  `CONFIRMED_BY_DRIVER` or `WRITE_FAILED` honestly. Verified: offline bridge → immediate failure; unknown tag
  → server replies "Tag not found" (2 ms round-trip). **A successful write to a real PLC was NOT tested.**
- `isPanelDigitalOutput(panel, raw, ctx)`: widget type first, then bound tag data type (`isBooleanTag`), then
  device-name regex with sensor-word exclusion. "PUMP PRESSURE" gauge = sensor.
- `getOutputState()` returns `true | false | null`; missing/stale/bad data is **UNKNOWN**, never OFF.
- `getTelemetryQuality()` → GOOD / BAD / STALE (age) / NO DATA, same 10 s rule as the canvas watchdog
  (`panel.staleTimeoutSeconds`, `enableStaleTimeout`). The server heartbeats every tag every 5 s while polling
  works, so 10 s is safe.
- `get_live_tag_value`: `NOT FOUND` (with similar names) vs "exists but NO DATA".
- `query_learned_knowledge`: word-overlap ranking instead of whole-sentence substring; RAG hits below score 0.35 dropped.
- `getKnownProjectNames()` also includes PLC addresses (s7/melsec/cip/iec/opc + formatted address).

## 3. Block B — 3D generation (`Ai3dAssetService.ts`)

Root cause of the "weird box": the tool required the LLM to emit every primitive's coordinates; small models
put sizes outside `dimensions`, which were silently dropped → 1 m grey default boxes, reported as success.

- `matchBuiltInAsset(text)`: scores the ~40 parametric models in `ASSET_CATALOG_3D` (whole-tag match = 3,
  partial = 2, name = 1, threshold 3). "generator" → `generators.diesel_genset`; "gas turbine" → gas turbine.
- `buildAssetFromToolArgs(args, userQuery)`: built-in base (`baseAssetId`, uniform `baseScale` to requested
  size) or custom parts; custom requires ≥ 3 sized parts else returns `NOT_CREATED` (nothing saved).
- `normalizeComponents()`: accepts sizes at top level / `size:[w,h,d]` / `diameter` / `length`, array
  positions, type synonyms, radians→degrees, **unit auto-fix** (measures the real rotated bbox; ratio > 4 or
  < 0.25 → rescale), then clamps.
- New primitives: `agitator_blade`, `cooling_fin_array`, `gauge_dial`. Hopper is double-sided.
- `compileThreeMesh`: base model + parts, ground-aligned by real bbox.
- Scene add: `queueSceneAdd()` (localStorage `tasc_ai_3d_pending_scene_adds_v1` + event
  `tasc_ai_3d_add_to_scene`); the editor drains it after 600 ms, places at a free spot, frames it, **saves the scene**.
- `generate_3d_asset` schema slimmed: only `assetName` required; `addToScene`, `baseAssetId`, `useLibraryBase`,
  `extendBase` optional. Intent regexes `THREE_D_INTENT_RE` / `SCREEN_BUILD_INTENT_RE` are shared by tool
  selection and executor guards.

## 4. Block B — HMI screen builder (`hmiScreenBuilder.ts`, tool `create_hmi_screen`)

The LLM only names tags; code decides widgets + layout (no overlaps, verified).

- Widget rules: writable bool → switch (start/stop/reset/ack → momentary button); read-only bool → LED lamp
  (fault/trip/alarm → red + flash); writable numeric setpoint → slider (`confirmPublish: true`); numeric → gauge
  (range from tag scaling, else unit table) or value; string → value; numeric tags also → multi-pen trend (≤ 4 pens).
- Sections on new screens: header, CONTROLS, STATUS, MEASUREMENTS, TRENDS. Appending to the current screen
  is compact (one small caption, placed below existing widgets).
- `isWritableAccess()` accepts **both** `'read-write'` (the type) and `'read_write'` (what real data uses).
- Edition limits via `EditionManager` (Community: 1 screen / 10 widgets, labels skipped; Client: read-only).
- Idempotent: identical call within 120 s returns the previous result (`recentScreenBuilds` in `aiTools.ts`);
  tags already on the target screen with the same widget type are skipped.
- Tool result counts data widgets only (captions excluded).

## 5. Block C — found during the live LM Studio test (all fixed)

1. Full-page assistant navigated to the new screen mid-answer → reply lost. Now only the drawer navigates.
2. Qwen 3.5 returns empty `content` when its thinking uses the whole `max_tokens`; the orchestrator used to
   show `reasoning_content` as the answer. Now: answer from tool results, reasoning kept in `thoughtProcess`.
3. Model called `create_hmi_screen` twice in one turn → duplicate widgets. Now idempotent (section 4).
4. AI-placed 3D equipment was lost on reload (scene never saved). Now auto-saved.
5. Grounding false positives (asset ids, addresses, `M770`). Fixed.
6. `pollingManager` swallowed read failures. Fixed (needs server restart).

---

## 6. Verification already done (do not redo unless you change these areas)

- Module-level browser tests (Playwright, real Chrome, running dev server): truthfulness tools, interlock
  failure paths, 3D build/normalise/reject/resolver, screen builder incl. edition limits and overlaps.
- End-to-end in Engineering Studio with **LM Studio + Qwen3.5-9B (8K ctx, tool_use)**, real chat:
  generator 3D ✅, gas turbine 3D + persist across reload ✅, new FX5S screen ✅, FAKE tag → not found ✅,
  "what is ON" → UNKNOWN for stale ✅, add to current screen + dedupe ✅.
- Test data lives only in a temporary Chrome profile
  (`C:\Users\vijay\AppData\Local\Temp\claude\…\scratchpad\chrome_live_profile`), not in the user's browser or
  `tasc_core_config.json` (verified unchanged).

---

## 7. Current environment state (as of handoff)

- **LM Studio**: running (AMD bundle: `C:\Program Files\AMD\AI_Bundle\LMStudio\LM Studio.exe`; CLI
  `C:\Users\vijay\.lmstudio\bin\lms.exe`). Server on 1234 **with CORS enabled** (`lms server start --cors`;
  the app's browser-side calls need it). Qwen3.5-9B at 262,144 context failed to load on the 8 GB RTX 4060.
  **Currently loaded: `qwen/qwen3.5-9b`** (Q4_K_M, tool_use, 86,016 ctx, ~7.8 of 8 GB VRAM, ~20 tok/s,
  LM Studio idle TTL 1 h → auto-unloads after 1 h idle, JIT-reloads on the next request). Only one model loaded.
- **App AI settings** (stored in the test browser profile): provider `lmstudio`, model `qwen/qwen3.5-9b`,
  base URL `http://localhost:1234/v1`, temperature 0.1, **Max Response Length 4096**, context preset 16K
  (the adapter reads the real loaded context from `/api/v0/models` anyway).
- **Verified in real chat with Qwen at 4096 output tokens**: Qwen now writes its own answers (the empty-reply
  problem was the 2048 output budget, not context). "What is ON" → correct (27 s); "make a centrifugal pump
  in 3D and add it to the 3D scene" → built-in pump, library + queued for scene (39 s).
- **Also verified earlier with `gemma-4-e4b-it-ultra-uncensored-heretic`** (51,968 ctx, ~5 GB VRAM): new screen
  from 3 named tags (20 s) and FAKE_TAG → "not found" (14 s). Gemma is ~2× faster than Qwen; both work.
- Cosmetic: screen-status groups read-only lamps (e.g. "Limit Switch Input", a PLC input) under "outputs".
  The state is right; the wording could say "digital points" instead.
- **Dev server** (`npm run dev` → `tsx server.ts`, port 3000) has **not** been restarted, so the `server.ts`
  and `pollingManager.ts` changes are not live yet.
- **FX5S PLC** (`192.168.1.90:5007`) is not reachable from this PC — its tags are stale/BAD. This is expected.
- Engineering Studio login was supplied by the user directly. **It is not in this file; ask the user.**
  The user was advised to change that password.

---

## 8. Your next tasks (priority order)

1. **Model**: done — Qwen3.5-9B (86K ctx) is loaded and the app points at `qwen/qwen3.5-9b` (section 7).
   If the model in LM Studio changes, update the app's model id in AI Settings to match, or LM Studio will
   JIT-load a second model and overflow the 8 GB GPU. 262K context does not fit. Keep Max Response Length
   ≥ 4096 for thinking models (Qwen 3.5).
2. **Restart the dev server** (ask the user first; it is their process) and confirm offline FX5S tags turn BAD
   after ~3 polls, and normal HMI switch writes still work (`server.ts` now rejects unsupported protocols).
3. **Re-run the chat checklist** with the model writing its own replies (section 6 list) and confirm no
   "Unverified"/"Value check" false positives.
4. **Probe these known risks** (write a failing test before fixing anything):
   - `writeTagConfirmed` matches `write_result` by tagId FIFO: a normal panel write to the **same tag** in
     flight at the same time could resolve the interlock waiter. Consider a request id in the protocol.
   - `server.ts`: confirm no protocol whose writes used to "succeed" through the fall-through (modbus, opcua…)
     is now broken for normal HMI writes.
   - `matchBuiltInAsset`: "cooling water pump" picks the multistage pump, not end-suction; check generic picks.
   - Duplicate tag names across PLCs ("Cycle Start Flag" ×2): the builder takes the first match.
   - LED lamps render with a fan icon (app default); consider `iconOn/iconOff` for lamps.
   - Grounding value regex can still mis-pair a tag name inside another label with a nearby number.
5. **Not yet tested**: "Drop Smart Faceplate onto Canvas" apply button; floating chat drawer path (which does
   navigate); MQTT-topic refs in `create_hmi_screen`; `extendBase` 3D parts; Community widget limit via chat;
   a confirmed successful interlock write (only on a harmless test coil, with the user's explicit OK).

---

## 9. Rules & gotchas

- **Never write to a real PLC** without the user naming a harmless test coil. Use unregistered tag ids or mocks.
- Don't bypass the Engineering login; Community Edition needs none.
- Don't weaken safety checks to make a test pass (interlock confirmation, NOT FOUND / UNKNOWN, edition limits).
- **Vite HMR gotcha**: after edits, modules load as `file.ts?t=…`. Importing the plain path in the browser gives
  a *separate* module instance (empty AI context, "Screen building is not available…"). Either hard-reload the
  page, or take the exact import URL from the importer's transformed source
  (`fetch('/src/components/AiAssistantView.tsx')` → regex the `aiTools.ts?...` URL).
- React StrictMode double-mounts in dev; effects that consume queues must survive mount → unmount → mount.
- The app shows onboarding tours ("Skip") and an "ENTER STUDIO" splash; automation must dismiss them.
- Chrome automation used: Playwright (`node_modules/playwright`, `channel: 'chrome'`). Live visible window
  pattern: a background `launchPersistentContext(..., { headless: false, args: ['--remote-debugging-port=9333'] })`
  and per-step scripts that `connectOverCDP('http://127.0.0.1:9333')`.
- GUI apps launched from a sandboxed shell may exit immediately; launching via `explorer.exe "<path>"` works.
- Keep `npx tsc --noEmit` at 0 errors. Report findings as file:line + failing test + observed vs expected.
