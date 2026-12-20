// mail-worker.js: reads an email file in the background.
// A damaged file can keep the reader busy without end. Here that cannot freeze the app:
// the page stays usable and stops this worker after a few seconds (see mail.js).

import { readMail } from './mail-read.js';

self.onmessage = async (e) => {
  try {
    const mail = await readMail(e.data.buf, e.data.name);
    self.postMessage({ ok: true, mail });
  } catch (err) {
    self.postMessage({ ok: false, error: String((err && err.message) || err) });
  }
};
