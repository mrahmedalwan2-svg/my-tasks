# My Tasks

Created by Ahmed Alwan.

A task manager that runs in the browser on a phone and a computer, with four screens: Today, Board, Calendar and List.
Each task has a status, a priority, an account, a person, a start and a due date, subtasks and a dated list of updates, and you can attach files to an update: emails, Word and Excel files, PDFs, photos.

The app is only these files. Your tasks are not in this repo. They are saved in a second, private repo of yours, and each device reads and writes there with a token that you create.

## What it does

- **Look.** White pages, thin grey lines and one dark band on top of every screen, which says where things stand in one line. Red has one job: it marks what is late. On a computer the screens are tabs in the top bar, with your accounts in a row under the band. On a phone they are in a bar at the bottom, with + for a new task in the middle.
- **Today.** Late tasks first, then each day with what is due on it, for the next 14 days, then what comes later and what has no date. The chart in the band shows how many tasks are due on each day; press a day to go to it. The summary beside the tasks (its own tab on a phone) shows your open tasks by status, account and person, what was added and finished in each of the last six weeks, and the latest updates. A press on any of these opens those tasks.
- **Smart add.** Type the details into the name and they fill themselves in: a date (`fri`, `tomorrow`, `next week`, `in 3 days`, `25 dec`, `25/12`), `#account` (the first letters are enough), `!high` or `!low`, and `@name`. Labels under the box show what was understood, and the cross on one keeps those words in the name. It works in the quick line on Today (where a task without a date is for today) and in the list, and in the New task sheet.
- **Command menu.** On a computer, Ctrl+K (Cmd+K on a Mac) opens a search box for everything: type part of a task's name and press Enter to open it, jump to a screen, run an action, or add the typed text as a task (smart add reads it). N adds a task, / searches, 1 to 4 switch screens.
- **Appearance.** Menu, Appearance: Light, Dark, or Automatic (the same as the phone or computer). Each device keeps its own choice.
- **Swipe.** On a phone, swipe a task to the right to finish it, or to the left to move it to tomorrow.
- **Board.** Four columns: To do, In progress, Waiting, Done. Move a card with its menu, or drag it on a computer.
- **Calendar.** Month or week. Pick a day to see what is due and to add a task for it. On a computer, drag a task to another day to change its date.
- **Timeline.** A Gantt chart: a bar from each task's start date to its due date, with weekends shaded and a line at today. A task with only one date is a diamond. Zoom to days, weeks, months or Fit (everything on one screen). Group by account, person or status, each group with a thin bar for its whole span; fold a group, or add a task to it with its +. Show finished adds completed tasks as green bars. On a computer, drag a bar to move it, or drag an end to change the start or the due date. On a phone, each name sits above its bar, and a bar slides after a press and hold. Tasks with no dates are listed under No dates yet: a click or tap on a day gives the due date, and on a computer a drag across days gives a start and a due date.
- **List.** Every task, open, waiting or done; on a computer as a table. Group the open ones by account, status, priority or due date. A tap on a group heading folds it away. Search looks in titles, people, subtasks, notes, updates and file names.
- **Task page.** Status on top, then the due date with quick buttons, priority, account, the person it is assigned to and the progress. Start date, repeat and who you are waiting on stay out of the way until you use them. Then subtasks, notes and the history of updates. Dates read in words ("Fri 18 Dec", "2 days late"). Ticking subtasks fills the progress; without subtasks you set it by hand. The box for a new update stays at the bottom of the screen. What you type there stays on the device until you add it, so nothing is lost when a phone closes the page while you look something up.
- Write updates. Each one is stamped with the time. Attach files up to 25 MB each.
- A repeating task adds its next copy when you finish it, and asks first if you tick a copy before its date.
- Attached Outlook `.msg` and `.eml` emails open as readable text, on the phone too. They are read in the background with a time limit, so a damaged file cannot freeze the page.
- **Correct.** A button beside the task title, the notes, the subtasks and the update box fixes spelling and grammar. It shows the corrected text with every change marked; a tap on a change offers the other words that fit, keeps your own word, or keeps it always. See "Text correction" below.
- **Reminders.** A notification on the phone and the computer in the morning, with what is due today and what is late. See "Reminders" below.
- **One account.** Pick an account and every screen shows only that one.
- Copy a week summary as text, or export every task to a `.csv` file for Excel. Printing a screen from the browser leaves out the buttons.
- A change on one device shows on the others in about 15 seconds. With no connection, changes wait on the device and go up later.
- Tasks finished more than 30 days ago move to monthly archive files, so the main file stays small.

## Set up

1. Create two repos on GitHub: a public one for this app (for example `my-tasks`) and a private one for the data (`my-tasks-data`).
2. Push these files to the app repo on a branch named `gh-pages`. GitHub then publishes that branch as the site. If the site does not appear, turn Pages on by hand: Settings, Pages, Deploy from a branch.
3. Open `https://YOUR-NAME.github.io/my-tasks/`. The app asks for a token and has a button that opens the GitHub form with the right settings filled in. On that form choose **Only select repositories**, pick the data repo, and check that **Contents** is **Read and write**.
4. Paste the token into the app.
5. For your other devices use Menu, **Connect another device**. Scan the code with the phone camera, or copy the link and open it on the other device.

On an iPhone, an app added to the Home Screen keeps its own storage. Connect it by copying the link from Connect another device in Safari and pasting it into the token box of the Home Screen app.

## Your own logo

The app comes without one: the top bar says My Tasks. To show a logo, put three files in your **private data repo**, never in this public one:

| File | What it is |
|---|---|
| `brand/logo.png` | The logo for a white bar, about 14 times as wide as it is high, up to 200 KB |
| `brand/logo-dark.png` | The same logo for the black bar of the dark look |
| `brand/brand.json` | `{ "v": 1, "name": "The name read out for the picture" }` |

Each connected device reads them with its own token and keeps a copy, so the logo shows without a connection too. A device that is not connected shows the app's name. Raise `v` when a picture changes. Disconnecting a device removes its copy.

## Text correction

Correct uses two free checkers together, and no AI. It sends the text of one box (or, for subtasks, all of a task's subtasks in one go) to [LanguageTool](https://languagetool.org), a free online checker that finds spelling and grammar mistakes by rule. Nothing else is sent, and nothing is sent until you press the button. The first time, the app says where the text goes and asks.

At the same time a spelling checker on the device (`js/spell.js`) reads the text with a list of about 128,000 English words, British and American, and how often each is used. It knows the slips that keyboards cause: a neighbouring key, a letter missing or typed twice, two letters swapped, b for p. It catches what the online checker cannot read, such as "imoroveimg" (improving) or a digit typed for a letter ("d3sign"), and when there are several possible words it picks the likeliest, favouring the words you use in your own tasks. British spellings such as colour or organise are left alone. If the online checker is busy or you are offline, the spelling is still checked on the device and the app says so. The word list (about 320 KB) is fetched the first time you press Correct and is then kept for offline use.

You see the result before anything changes. A tap on a marked change offers the other words that fit, keeps your own word, or keeps it always: Always keep adds the word to My words (Menu, My words), which is saved with your tasks so every device leaves it alone. A word that may be misspelt but has no close match is marked with a wavy line and not changed until you choose.

The app also leaves alone what a spelling checker cannot know: codes with a digit, short forms in capitals, names in mid-sentence, e-mail addresses and links, and the words in your account and people names. It keeps plain typing (no curly quotes or long dashes).

## Reminders

A web page cannot notify you while it is closed. The reminder is sent by a small scheduled job that runs in your data repo, and the app only tells the job which devices want it. Menu, Reminders, Turn on does that for the device in your hand. Turn it on once on each device.

The job, its setup steps and what it sends are in [`reminders/`](reminders/README.md).

## Where things are kept

| What | Where |
|---|---|
| Tasks, updates, accounts | `active.json` in the data repo |
| Attached files | `files/<task id>/` in the data repo |
| Tasks finished over 30 days ago | `archive/YYYY-MM.json` in the data repo |
| The token, and a copy of the tasks for working offline | This browser's storage, on each device |
| The devices that get reminders, and the reminder keys | `push/` in the data repo |
| Your logo, if you add one | `brand/` in the data repo |

The token can open the data repo and nothing else in the account. Menu, Sync and connection, **Disconnect this device** removes the token and the local copy from a device, and stops its reminders. To cut off a lost device, delete its token on GitHub under Settings, Developer settings, Personal access tokens.

Every save is a commit in the data repo, so its history is also a backup.

## How two devices stay in step

Every field of a task remembers when it was last changed. When two copies of the data meet, each field takes the newer value, and the two lists of updates and of subtasks are joined. A delete leaves a small marker for 120 days so that it reaches every device. The rules are in `js/model.js`.

The data file carries a version number. An app that is older than the data does not write to it and asks for a reload instead, so an out-of-date page cannot drop details that a newer one saved.

## Files

| File | What it holds |
|---|---|
| `index.html`, `css/app.css` | The page and its styles |
| `js/model.js` | The data rules: dates, repeats, merging, exports. No page or network code |
| `js/github.js` | Reads and writes files in a repo through the GitHub API |
| `js/store.js` | Keeps the data in memory, on the device and on GitHub |
| `js/app.js`, `js/dom.js` | The frame, the list, the task page, sheets and menus |
| `js/today.js`, `js/agenda.js` | The Today screen and its summary, and the counting behind them |
| `js/views.js` | The board, the calendar and the timeline |
| `js/parts.js`, `js/fields.js` | The small labels on a task, and the date and account boxes on the task page |
| `js/brand.js` | Shows the logo kept in the data repo |
| `js/mail.js`, `js/mail-worker.js`, `js/mail-read.js` | Email preview. The file is read in a background worker. Loaded only when used |
| `js/correct.js` | Text correction: asking the online checker, which words to leave alone, choosing the likeliest word, and the list of changes |
| `js/spell.js` | The spelling checker on the device: the word list, the keyboard slips, and the likeliest words |
| `js/smart.js` | Smart add: reads a date, an account, a priority and a person from a task name |
| `js/cmdk.js` | The command menu (Ctrl+K): draws the list and steers it with the keyboard |
| `js/theme.js` | Picks the light or the dark look before the page is drawn |
| `js/reminders.js` | Turns reminders on and off for this device |
| `js/qr.js` | The connect code. Loaded only when used |
| `js/vendor/` | Three open-source libraries and the English word list, with their licences |
| `sw.js`, `manifest.webmanifest`, `icons/` | Opening without a connection, showing a reminder, and adding to a phone's Home Screen |
| `reminders/` | The reminder job for the data repo, with its guide |
| `tests/` | Checks for the data rules, smart add, the correction rules, the reminder job and the whole app |

There is no build step. The page loads the files as they are.

## Updating the live site

The live site is the `gh-pages` branch. `main` holds the same commits. After a change, push both:

```
git push origin main main:gh-pages
```

Raise `CACHE` and `PAGE_VERSION` in `sw.js`, and the number the page answers with at the end of `js/app.js`. A device gets the new version the next time the app is opened, and pages left open on the earlier one are loaded again. A page that stays open looks for a new version when you leave it.

## Checks

```
node tests/model.test.mjs       # the data rules
node tests/agenda.test.mjs      # the Today screen: tasks by day, the chart's numbers, the line in the band
node tests/smart.test.mjs       # smart add: dates, accounts, priorities and people in a task name
node tests/correct.test.mjs     # the correction rules and the reminder time
node tests/spell.test.mjs       # the spelling checker on the device: typos, keyboard slips, no false alarms
node tests/reminders.test.mjs   # the reminder job, against a stand-in for the notification library
node tests/e2e.mjs              # the whole app as a laptop and a phone, against stand-ins for GitHub and the checker
```

The last one needs Playwright and Chrome. Set `NPM_TOOLS` to a folder that has `node_modules/playwright` and `node_modules/sharp`, and `CHROME` to the Chrome program, if they are not in the default places. To include real Outlook `.msg` files in the email check, set `MSG_SAMPLES` to the `test` folder of a copy of the msgreader project (github.com/HiraokaHyperTools/msgreader).
