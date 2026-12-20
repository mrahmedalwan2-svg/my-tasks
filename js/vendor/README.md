# Third-party code in this folder

These files are other people's open-source libraries, included so the app needs no outside server.

| File | Library | Version | Licence | Used for |
|---|---|---|---|---|
| `qrcode.js` | qrcode-generator, by Kazuhiko Arase | 1.5.2 | MIT | The code another device scans to connect |
| `msgreader.js` | @kenjiuno/msgreader, with @kenjiuno/decompressrtf | 1.29.0 / 0.1.4 | Apache-2.0 / BSD-2-Clause | Reading Outlook `.msg` emails |
| `postal-mime.js` | postal-mime, by Andris Reinman | 2.7.6 | MIT-0 | Reading `.eml` emails |

`msgreader.js` and `postal-mime.js` are single-file builds of the npm packages, made with esbuild and not otherwise changed.
In `msgreader.js` the `iconv-lite` text decoder is replaced by the browser's own `TextDecoder`.
The licence texts are in `licenses/`.
