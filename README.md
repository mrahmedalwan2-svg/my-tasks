# My Tasks

A small task tracker that runs in the browser on a phone and a computer.
Each task has a status, an account, a due date and a dated list of updates, and you can attach files to an update: emails, Word and Excel files, PDFs, photos.

The app is only these files. Your tasks are not in this repo. They are saved in a second, private repo of yours, and each device reads and writes there with a token that you create.

## What it does

- Add a task in one line. Open it to set the account, due date, who you are waiting on, a repeat, and notes.
- Write updates. Each one is stamped with the time. Attach files up to 25 MB each.
- Today shows what is overdue, due today and in progress. Waiting groups tasks by the person you are waiting on.
- Attached Outlook `.msg` and `.eml` emails open as readable text, on the phone too.
- Copy a week summary as text, or export every task to a `.csv` file for Excel.
- A change on one device shows on the others in about 15 seconds. With no connection, changes wait on the device and go up later.
- Tasks finished more than 30 days ago move to monthly archive files, so the main file stays small.

## Set up

1. Create two repos on GitHub: a public one for this app (for example `my-tasks`) and a private one for the data (`my-tasks-data`).
2. Push these files to the app repo on a branch named `gh-pages`. GitHub then publishes that branch as the site. If the site does not appear, turn Pages on by hand: Settings, Pages, Deploy from a branch.
3. Open `https://YOUR-NAME.github.io/my-tasks/`. The app asks for a token and has a button that opens the GitHub form with the right settings filled in. On that form choose **Only select repositories**, pick the data repo, and check that **Contents** is **Read and write**.
4. Paste the token into the app.
5. For your other devices use Menu, **Connect another device**. Scan the code with the phone camera, or copy the link and open it on the other device.

On an iPhone, an app added to the Home Screen keeps its own storage. Connect it by copying the link from Connect another device in Safari and pasting it into the token box of the Home Screen app.

## Where things are kept

| What | Where |
|---|---|
| Tasks, updates, accounts | `active.json` in the data repo |
| Attached files | `files/<task id>/` in the data repo |
| Tasks finished over 30 days ago | `archive/YYYY-MM.json` in the data repo |
| The token, and a copy of the tasks for working offline | This browser's storage, on each device |

The token can open the data repo and nothing else in the account. Menu, Sync and connection, **Disconnect this device** removes the token and the local copy from a device. To cut off a lost device, delete its token on GitHub under Settings, Developer settings, Personal access tokens.

Every save is a commit in the data repo, so its history is also a backup.

## How two devices stay in step

Every field of a task remembers when it was last changed. When two copies of the data meet, each field takes the newer value and the two lists of updates are joined. A delete leaves a small marker for 120 days so that it reaches every device. The rules are in `js/model.js`.

## Files

| File | What it holds |
|---|---|
| `index.html`, `css/app.css` | The page and its styles |
| `js/model.js` | The data rules: dates, repeats, merging, exports. No page or network code |
| `js/github.js` | Reads and writes files in a repo through the GitHub API |
| `js/store.js` | Keeps the data in memory, on the device and on GitHub |
| `js/app.js`, `js/dom.js` | Everything on screen |
| `js/mail.js`, `js/qr.js` | Email preview and the connect code. Loaded only when used |
| `js/vendor/` | Three open-source libraries, with their licences |
| `sw.js`, `manifest.webmanifest`, `icons/` | Opening without a connection, and adding to a phone's Home Screen |
| `tests/` | Checks for the data rules and for the whole app |

There is no build step. The page loads the files as they are.

## Updating the live site

The live site is the `gh-pages` branch. `main` holds the same commits. After a change, push both:

```
git push origin main main:gh-pages
```

## Checks

```
node tests/model.test.mjs     # the data rules
node tests/e2e.mjs            # the whole app as a laptop and a phone, against a stand-in for GitHub
```

The second one needs Playwright and Chrome. Set `NPM_TOOLS` to a folder that has `node_modules/playwright` and `node_modules/sharp`, and `CHROME` to the Chrome program, if they are not in the default places. To include real Outlook `.msg` files in the email check, set `MSG_SAMPLES` to the `test` folder of a copy of the msgreader project (github.com/HiraokaHyperTools/msgreader).
