# Third-party code in this folder

These files are other people's open-source libraries, included so the app needs no outside server.

| File | Library | Version | Licence | Used for |
|---|---|---|---|---|
| `qrcode.js` | qrcode-generator, by Kazuhiko Arase | 1.5.2 | MIT | The code another device scans to connect |
| `msgreader.js` | @kenjiuno/msgreader, with @kenjiuno/decompressrtf | 1.29.0 / 0.1.4 | Apache-2.0 / BSD-2-Clause | Reading Outlook `.msg` emails |
| `postal-mime.js` | postal-mime, by Andris Reinman | 2.7.6 | MIT-0 | Reading `.eml` emails |
| `words-en.txt` | SCOWL word lists, by Kevin Atkinson (via the wordlist-english npm package), with word counts from SymSpell's frequency dictionary, by Wolf Garbe | 2016 / wordlist-english 1.2.1 / symspellpy 6.10.2 | SCOWL licence (free use with the copyright notice) / MIT | The spelling checker on the device (`js/spell.js`) |

`msgreader.js` and `postal-mime.js` are single-file builds of the npm packages, made with esbuild and not otherwise changed.
In `msgreader.js` the `iconv-lite` text decoder is replaced by the browser's own `TextDecoder`.
`words-en.txt` holds English, American and British words of SCOWL levels 10 to 70 (apostrophe forms left out), plus the
plain words of SymSpell's frequency dictionary that SCOWL lacks (names, months, short forms) in a section of their own.
Each word of levels 10 to 50 carries its frequency class: twice the base-10 logarithm of its count in that dictionary,
whose counts come from Google Books Ngram data (Creative Commons Attribution 3.0). The words are sorted and front-coded;
`js/spell.js` explains the format. Nothing else is changed.

The licence texts are in `licenses/`.
