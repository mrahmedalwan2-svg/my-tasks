# Napkin Runbook

## Curation Rules
- Re-prioritize on every read.
- Keep recurring, high-value notes only.
- Max 10 items per category.
- Each item includes date + "Do instead".

## Execution & Validation (Highest Priority)
1. **[2026-12-20] Nothing is pushed on untested code**
   Do instead: while iterating, rerun only the steps you touched with `E2E_ONLY="first visit,adding tasks saves,the phone connects,accounts:,<your step>"`; before pushing, run `node tests/model.test.mjs`, `node tests/agenda.test.mjs`, `node tests/smart.test.mjs`, then the full `node tests/e2e.mjs` (set `MSG_SAMPLES`; allow about 3 minutes, use a timeout of 570 s or more). Push only on zero failures and no "Page problems" line.
2. **[2026-12-20] The live site is the `gh-pages` branch, not `main`**
   Do instead: `git push origin main main:gh-pages`, wait about 70 s, then fetch `index.html` or a file not fetched before to confirm. The bare site address can come back as a stored copy.
3. **[2026-12-22] In `sw.js`, waiting for `page.navigate()` inside activate blocks both for minutes**
   Do instead: start the reload and do not wait for it (the page can only be answered once activation is over). The step "an update reaches a page that was left open" checks it.
4. **[2026-12-20] An older open page can drop details that a newer version saved**
   Do instead: when the data gains a field (as `start` did in 4.2, VERSION 2), add it to `TASK_FIELDS`, raise `VERSION` in `js/model.js` (older apps then stop writing), bump `CACHE`/`PAGE_VERSION` in `sw.js` and the `{ v }` answer in `js/app.js`; tests read the version, never hard-code it.
5. **[2026-12-20] CSS changes break layouts that tests do not see**
   Do instead: take screenshots at 390, 320, 820 and 1440 px (phone, small phone, tablet, laptop), with tasks and with an empty list, and look at them before pushing. In phone emulation open things with `.tap()` before judging a grey box: a `.click()` leaves a pointer-hover look that real phones never show.
6. **[2026-12-20] Only the visible screen is kept in the page**
   Do instead: let `renderView()` clear the other three screens. In tests, switch screen with the `nav()` helper before selecting rows or cards.
7. **[2026-12-20] A text box sized while hidden gets zero height**
   Do instead: show the task panel first, then build it (`showDetail()` before `buildDetail()`).
8. **[2026-12-22] The owner's real tasks are in the data repo, and he changes them all day**
   Do instead: never write or rebuild `active.json`. Before publishing, run `/home/claude/work/v5/safety.mjs` and `upgrade.mjs` beside it (a private copy of his data: looking around writes nothing, one change touches one task, the live and the new version work side by side, and the update itself goes through on an open page) and keep a restore point as a branch of the data repo (tag pushes are dropped without a message; branches work).
9. **[2026-12-20] A responsive rule placed before the base rule is lost**
   Do instead: put each `@media` or `@container` override after the base rule it changes (same specificity, later wins).
10. **[2026-12-20] A sticky label inside a box with `overflow: hidden` sticks to that box, not the scroller**
   Do instead: leave overflow alone on the parents of sticky labels (the timeline's `.gt-seg`), and drop a label whose part is too narrow for it.

## Shell & Command Reliability
1. **[2026-12-20] GitHub API writes and the Pages API are refused from this workspace**
   Do instead: change repo content with git commits and pushes only. Ask the owner for anything that needs repo settings.
2. **[2026-12-20] Remote branches cannot be deleted from here**
   Do instead: keep experiments on local branches. Never push a temporary branch.
3. **[2026-12-20] Page fetches are stored per address for about 15 minutes**
   Do instead: to check a fresh deploy, fetch an address that was not fetched in the last 15 minutes.
4. **[2026-12-20] Long patch scripts fail silently when a search text matches twice or not at all**
   Do instead: assert the match count is exactly 1 before every replace, then load each changed module with `node -e "import('/abs/path/js/x.js')"`. `node --check` misses module errors such as a `const` declared twice.
5. **[2026-12-20] The shell cannot reach github.io or api.languagetool.org**
   Do instead: check the live site with WebFetch on a file address not fetched in the last 15 minutes; test the checker against `tests/mock-checkers.mjs`. For a real LanguageTool answer to use as a test fixture, WebFetch `https://api.languagetool.org/v2/check?language=en-US&text=...` with made-up text only, and ask for offsets, rule ids and replacements.
6. **[2026-12-20] Workflow files can be pushed, and Actions runs can be read**
   Do instead: push `.github/workflows/*` with git; read `/repos/<owner>/<repo>/actions/runs` and `/jobs` with curl (read-only).
7. **[2026-12-20] Touch swipes: setPointerCapture cancels itself, and test fingers must stay on screen**
   Do instead: rely on the implicit touch capture (no `setPointerCapture`, no `lostpointercapture` handler); in tests send `Input.dispatchTouchEvent` from a point that keeps the whole move inside the viewport, after `scrollIntoView({ block: 'center' })`.

## Domain Behavior Guardrails
1. **[2026-12-20] Correct = LanguageTool + the word list on the device (`js/spell.js`), never AI**
   Do instead: tune the typo model with `/home/claude/work/spell/eval.mjs` (tuning set) and report `holdout.mjs` (untuned set, about 95% first choice); keep LanguageTool's request to text and language only; a word LanguageTool passed is never changed by the device (except digit slips and missing apostrophes); rebuild `js/vendor/words-en.txt` with `/home/claude/work/spell/build_words.py`. Never put an exclusion list naming the owner's employer or clients in public code. Several texts go in one request joined by a blank line (`SEP`); each gets only the findings inside its own range (`splitMatches`).
2. **[2026-12-20] Removing lines from the data file does not delete tasks: devices put them back**
   Do instead: replace each task with `tombstone(t, 'deleted', now)` from `js/model.js`, serialize with `serialize(purge(data))`, and prove with `mergeData` that a device holding the old copy ends with zero live tasks.
3. **[2026-12-20] This repo is public: app code only**
   Do instead: before every commit, search all files (tests too) for employer, client, product and colleague names and for email addresses. Use made-up sample names.
4. **[2026-12-20] A damaged attachment can keep a file reader busy without end**
   Do instead: run any file parser in a worker that is stopped after a time limit, keep Download available without waiting for the preview, and keep a seeded damaged-file check in the tests.
5. **[2026-12-20] A repeating task's next copy lands where the finished one was**
   Do instead: keep the question in `okToFinish()` for a copy ticked before its date, and say the next due date in the message.
6. **[2026-12-20] Text typed by a person must never run as code**
   Do instead: build elements with `h()` and text nodes only. No `innerHTML`. Keep the page policy at `script-src 'self'`.
7. **[2026-12-22] The look since 5.0: white pages, thin grey lines, square corners, one dark band, red only for what is late**
   Do instead: use the tokens in `:root` (dark values in `:root[data-theme="dark"]`); no pills, shadows, round cards, icons beside words, or red buttons. Status is the square mark `statusBox()`, late is the filled red label `.due.is-late`. After a change run `/home/claude/work/v5/audit.mjs` (contrast, text size, touch size, page width in both looks) and look at 320, 390, 820 and 1440 px.
8. **[2026-12-22] The company logo is never in this public repo**
   Do instead: it lives in the private data repo (`brand/logo.png`, `brand/logo-dark.png`, `brand/brand.json`) and `js/brand.js` shows it on connected devices only. Public text says "your logo", no name. To change it, replace the files there and raise `v`.
9. **[2026-12-20] Reminders come from a scheduled job in the data repo, not from the page**
   Do instead: change the time in `.github/workflows/reminders.yml` (cron is UTC; the owner is at UTC+4, so 04:30 UTC is 08:30 for him). Keep `reminders/` in this repo as the neutral copy.
10. **[2026-12-20] A sync can redraw a screen in the middle of what the user is doing**
   Do instead: keep in-flight UI intent outside the redrawn DOM and re-apply it (`boardJump` in `js/views.js`); for a gesture, hold redraws until the finger lifts (`holdDraw`/`releaseDraw` in `js/app.js`) and never measure a row that may be detached (it reads 0 wide).

## User Directives
1. **[2026-12-20] The owner wants a real task manager, not a plain list**
   Do instead: keep the four screens (today with its summary, board, calendar, list) and the task details (subtasks, priority levels, assigned person, progress) working on phone and laptop.
2. **[2026-12-20] Simple to use comes first**
   Do instead: one clear way to add a task (the + in the bar), touch targets of 44 px or more, plain words on every button and message.
3. **[2026-12-20] Several layers of checking on every change**
   Do instead: unit checks, browser checks, code scans, screenshots, then a live check. Say plainly what could not be verified.
4. **[2026-12-22] The look must be professional, with the company logo, and at the level of top project tools**
   Do instead: follow the owner's own style skill for work pages (see guardrail 7); show "Created by Ahmed Alwan" at the foot of each screen, in the menu, the help and the setup sheet. If he rejects a look twice, ask which part is wrong or show two small options.
5. **[2026-12-20] Text correction uses the free checker only, no AI**
   Do instead: keep Correct on LanguageTool plus the free word list on the device (`js/spell.js`); do not add a paid or AI option unless asked. The owner wants correction strong: catch badly mangled words, pick the likeliest word, work offline.
6. **[2026-12-20] The morning reminder goes out at 08:30 the owner's time (UTC+4)**
   Do instead: keep the cron at `30 4 * * *` unless the owner asks for another time.
7. **[2026-12-20] Bring in the best ideas from the leading task apps, in published stages**
   Do instead: done so far: 4.1 smart add (Todoist), swipe (Things), done pop, today ring; 4.2 Timeline with start dates; 4.3 command menu (Linear) and dark mode. Publish and verify each stage live before the next.
