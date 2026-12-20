// qr.js: draws the square code that another device can scan to connect.
// The drawing library (qrcode-generator by Kazuhiko Arase, MIT licence) is in vendor/.

let loading = null;
function load() {
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = new URL('./vendor/qrcode.js', import.meta.url).href;
      s.onload = () => (window.qrcode ? resolve(window.qrcode) : reject(new Error('QR library missing')));
      s.onerror = () => reject(new Error('QR library did not load'));
      document.head.append(s);
    });
  }
  return loading;
}

export async function makeQr(text) {
  const qrcode = await load();
  const qr = qrcode(0, 'L');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 4;
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + quiet} ${y + quiet}h1v1h-1z`;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${n + quiet * 2} ${n + quiet * 2}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Code to connect another device');
  svg.setAttribute('shape-rendering', 'crispEdges');
  const bg = document.createElementNS(NS, 'rect');
  bg.setAttribute('width', '100%'); bg.setAttribute('height', '100%'); bg.setAttribute('fill', '#FFFFFF');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d); path.setAttribute('fill', '#000000');
  svg.append(bg, path);
  return svg;
}
