# Reminders

A web page cannot notify you while it is closed. So the reminder is sent by a small job that runs in your **data repo**, on GitHub's computers. The app only tells the job which devices want it.

```
phone / computer            your private data repo                 GitHub Actions
Menu, Reminders, Turn on -> push/subs/<device>.json    <- read by  .github/workflows/reminders.yml
                            push/public-key.txt                    runs every morning, and when a
                            push/private-key.txt                   device turns reminders on
                            active.json (your tasks)   <- read by  .github/reminders/send.mjs
```

The message is encrypted for each device. The notification service that carries it cannot read it.

## Set it up in a data repo

1. Copy `send.mjs` to `.github/reminders/send.mjs` and `reminders.yml` to `.github/workflows/reminders.yml`.
2. In `reminders.yml`, set the daily time (the `cron` line, in UTC), your time zone (`REMIND_TZ`) and the address of your copy of the app (`APP_URL`).
3. Make a key pair with `npx web-push generate-vapid-keys`. Save the public key as `push/public-key.txt` and the private key as `push/private-key.txt`. Each file holds the key and nothing else.
4. Commit and push. Then, in the app on each device: Menu, Reminders, Turn on. A test notification arrives within a minute or two.

The private key sits beside your tasks, in a repo only you can read. Keep that repo private.

## What is sent

- Every morning: one notification with the tasks due today (high priority first) and the late ones (oldest first), up to four lines. On a day with nothing due or late, nothing is sent.
- When a device turns reminders on: one short message to that device.
- A device that turned notifications off is removed from `push/subs/` on the next run.

## Check it

`node tests/reminders.test.mjs` runs the sender against a stand-in for the notification library: wording, quiet days, removed devices and failed sends.
