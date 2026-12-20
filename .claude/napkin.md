# Napkin Runbook

## Curation Rules
- Re-prioritize on every read.
- Keep recurring, high-value notes only.
- Max 10 items per category.
- Each item includes date + "Do instead".

## Execution & Validation (Highest Priority)
1. **[2026-12-20] Nothing is pushed on untested code**
   Do instead: while iterating, rerun only the steps you touched with `E2E_ONLY="first visit,adding tasks saves,the phone connects,accounts:,<your step>"`; before pushing, run `node tests/model.test.mjs`, `node tests/smart.test.mjs`, then the full `node tests/e2e.mjs` (set `MSG_SAMPLES`; allow about 3 minutes, use a timeout of 570 s or more). Push only on zero failures and no "Page problems" line.
2. **[2026-12-20] The live site is the `gh-pages` branch, not `main`**
   Do instead: `git push origin main main:gh-pages`, wait about 70 s, then fetch `index.html` or a file not fetched before to confirm. The bare site address can come back as a stored copy.
3. **[2026-12-20] An older open page can drop details that a newer version saved**
   Do instead: when the data gains a field (as `start` did in 4.2, VERSION 2), add it to `TASK_FIELDS`, raise `VERSION` in `js/model.js` (older apps then stop writing), bump `CACHE`/`PAGE_VERSION` in `sw.js` and the `{ v }` answer in `js/app.js`; tests read the version, never hard-code it.
4. **[2026-12-20] CSS changes break layouts that tests do not see**
   Do instead: take screenshots at 390, 320, 820 and 1440 px (phone, small phone, tablet, laptop), with tasks and with an empty list, and look at them before pushing.
5. **[2026-12-20] Only the visible screen is kept in the page**
   Do instead: let `renderView()` clear the other three screens. In tests, switch screen with the `nav()` helper before selecting rows or cards.
6. **[2026-12-20] A text box sized while hidden gets zero height**
   Do instead: show the task panel first, then build it (`showDetail()` before `buildDetail()`).
7. **[2026-12-20] Restyling breaks tests that hold on to class names**
   Do instead: keep every class the tests use (`grep -oE "'\.[a-z0-9-]+" tests/e2e.mjs | sort -u`); add new classes, never rename old ones.
8. **[2026-12-20] A responsive rule placed before the base rule is lost**
   Do instead: put each `@media` or `@container` override after the base rule it changes (same specificity, later wins).
9. **[2026-12-20] A sticky label inside a box with `overflow: hidden` sticks to that box, not the scroller**
   Do instead: leave overflow alone on the parents of sticky labels (the timeline's `.gt-seg`), and drop a label whose part is too narrow for it.
10. **[2026-12-20] A `const` helper used while a view is being built throws before it is defined**
   Do instead: write helpers that row builders call as `function` declarations (hoisted), and open each new view once in the browser before testing.

## Shell & Command Reliability
1. **[2026-12-20] GitHub API writes and the Pages API are refused from this workspace**
   Do instead: change repo content with git commits and pushes only. Ask the owner for anything that needs repo settings.
2. **[2026-12-20] Remote branches cannot be deleted from here**
   Do instead: keep experiments on local branches. Never push a temporary branch.
3. **[2026-12-20] Page fetches are stored per address for about 15 minutes**
   Do instead: to check a fresh deploy, fetch an address that was not fetched in the last 15 minutes.
4. **[2026-12-20] Long patch scripts fail silently when a search text matches twice or not at all**
   Do instead: assert the match count is exactly 1 before every replace, and run `node --check` on each changed file.
5. **[2026-12-20] The shell cannot reach github.io or api.languagetool.org**
   Do instead: check the live site with WebFetch on a file address not fetched in the last 15 minutes; test the checker against `tests/mock-checkers.mjs`.
6. **[2026-12-20] Workflow files can be pushed, and Actions runs can be read**
   Do instead: push `.github/workflows/*` with git; read `/repos/<owner>/<repo>/actions/runs` and `/jobs` with curl (read-only).
7. **[2026-12-20] Touch swipes: setPointerCapture cancels itself, and test fingers must stay on screen**
   Do instead: rely on the implicit touch capture (no `setPointerCapture`, no `lostpointercapture` handler); in tests send `Input.dispatchTouchEvent` from a point that keeps the whole move inside the viewport, after `scrollIntoView({ block: 'center' })`.

## Domain Behavior Guardrails
1. **[2026-12-20] Removing lines from the data file does not delete tasks: devices put them back**
   Do instead: replace each task with `tombstone(t, 'deleted', now)` from `js/model.js`, serialize with `serialize(purge(data))`, and prove with `mergeData` that a device holding the old copy ends with zero live tasks.
2. **[2026-12-20] This repo is public: app code only**
   Do instead: before every commit, search all files (tests too) for employer, client, product and colleague names and for email addresses. Use made-up sample names.
3. **[2026-12-20] A damaged attachment can keep a file reader busy without end**
   Do instead: run any file parser in a worker that is stopped after a time limit, keep Download available without waiting for the preview, and keep a seeded damaged-file check in the tests.
4. **[2026-12-20] A repeating task's next copy lands where the finished one was**
   Do instead: keep the question in `okToFinish()` for a copy ticked before its date, and say the next due date in the message.
5. **[2026-12-20] Text typed by a person must never run as code**
   Do instead: build elements with `h()` and text nodes only. No `innerHTML`. Keep the page policy at `script-src 'self'`.
6. **[2026-12-20] The look is fixed: red and greys, flat, in a light and a dark version**
   Do instead: use the tokens in `:root` (dark values in `:root[data-theme="dark"]`); dark fills with light text use `--fill`/`--on-fill`, red text `--red-t`, the page `--page`; text on amber or yellow chips is fixed `#2A2F30`. Check new screens in both looks. No gradients.
7. **[2026-12-20] On a computer the account filter is in the side rail**
   Do instead: in tests pick it with `acctFilter(page, name)` (`.chip:visible, .side-acc:visible`); the chip row is hidden from 960 px.
8. **[2026-12-20] Reminders come from a scheduled job in the data repo, not from the page**
   Do instead: change the time in `.github/workflows/reminders.yml` (cron is UTC; the owner is at UTC+4, so 04:30 UTC is 08:30 for him). Keep `reminders/` in this repo as the neutral copy.
9. **[2026-12-20] A sync can redraw a screen in the middle of what the user is doing**
   Do instead: keep in-flight UI intent outside the redrawn DOM and re-apply it (`boardJump` in `js/views.js`); for a gesture, hold redraws until the finger lifts (`holdDraw`/`releaseDraw` in `js/app.js`) and never measure a row that may be detached (it reads 0 wide).
10. **[2026-12-20] Several texts go to the checker in one request**
   Do instead: join them with a blank line (`SEP`) and give each text only the suggestions inside its own range (`splitMatches`).

## User Directives
1. **[2026-12-20] The owner wants a real task manager, not a plain list**
   Do instead: keep the four screens (dashboard, board, calendar, list) and the task details (subtasks, priority levels, assigned person, progress) working on phone and laptop.
2. **[2026-12-20] Simple to use comes first**
   Do instead: one clear way to add a task (the red plus), touch targets of 44 px or more, plain words on every button and message.
3. **[2026-12-20] Several layers of checking on every change**
   Do instead: unit checks, browser checks, code scans, screenshots, then a live check. Say plainly what could not be verified.
4. **[2026-12-20] The look must match top project tools (Zoho Projects, Teamwork)**
   Do instead: keep the dark rail, white cards, status pills, coloured avatars and the table list; show "Created by Ahmed Alwan" in the rail, the menu, the help and the setup sheet.
5. **[2026-12-20] Text correction uses the free checker only, no AI**
   Do instead: keep `js/correct.js` on LanguageTool alone; do not add a paid or AI option unless asked.
6. **[2026-12-20] The morning reminder goes out at 08:30 the owner's time (UTC+4)**
   Do instead: keep the cron at `30 4 * * *` unless the owner asks for another time.
7. **[2026-12-20] Bring in the best ideas from the leading task apps, in published stages**
   Do instead: done so far: 4.1 smart add (Todoist), swipe (Things), done pop, today ring; 4.2 Timeline with start dates; 4.3 command menu (Linear) and dark mode. Publish and verify each stage live before the next.
