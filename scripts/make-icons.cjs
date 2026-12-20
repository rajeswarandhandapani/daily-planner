// Draws the app icons with a headless browser. Usage: npm run icons
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const art = ({ scale, detail = true }) => `
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">
    <!-- Calendar body -->
    <rect x="96" y="120" width="320" height="292" rx="44" fill="#ffffff"/>
    <!-- Calendar header band -->
    <path d="M96 164C96 139.7 115.7 120 140 120H372C396.3 120 416 139.7 416 164V204H96V164Z" fill="#dce8f8"/>
    <!-- Binding rings -->
    <rect x="164" y="88" width="28" height="62" rx="14" fill="#ffffff"/>
    <rect x="320" y="88" width="28" height="62" rx="14" fill="#ffffff"/>
    <!-- Checkmark -->
    <path d="M180 306L232 356L340 248" fill="none" stroke="#2563eb" stroke-width="${detail ? 34 : 42}" stroke-linecap="round" stroke-linejoin="round"/>
  </g>`;

const svg = (size, { rounded, scale, detail }) => `<!doctype html><html><body style="margin:0;background:transparent">
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512" style="display:block">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#3b82f6"/>
      <stop offset="1" stop-color="#1d4ed8"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="${rounded ? 112 : 0}" fill="url(#bg)"/>
  ${art({ scale, detail })}
</svg></body></html>`;

const ICONS = [
  { name: 'icon-192', size: 192, rounded: true, scale: 1.0 },
  { name: 'icon-512', size: 512, rounded: true, scale: 1.0 },
  { name: 'icon-maskable-192', size: 192, rounded: false, scale: 0.78 },
  { name: 'icon-maskable-512', size: 512, rounded: false, scale: 0.78 },
  { name: 'apple-touch-icon', size: 180, rounded: false, scale: 0.92 },
  { name: 'favicon-32', size: 32, rounded: true, scale: 1.1, detail: false },
];

const splashHtml = (size, iconSize) => `<!doctype html><html><body style="margin:0;background:#eceff4">
<div style="width:${size}px;height:${size}px;background:#eceff4;display:flex;align-items:center;justify-content:center">
  <svg xmlns="http://www.w3.org/2000/svg" width="${iconSize}" height="${iconSize}" viewBox="0 0 512 512" style="display:block">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#3b82f6"/>
        <stop offset="1" stop-color="#1d4ed8"/>
      </linearGradient>
    </defs>
    <rect width="512" height="512" rx="112" fill="url(#bg)"/>
    ${art({ scale: 1.0, detail: true })}
  </svg>
</div></body></html>`;

(async () => {
  const outDir = path.join(__dirname, '..', 'public', 'icons');
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch()
    .catch(() => chromium.launch({ channel: 'chrome' }))
    .catch(() => chromium.launch({ channel: 'msedge' }));
  for (const icon of ICONS) {
    const p = await browser.newPage({ viewport: { width: icon.size, height: icon.size } });
    await p.setContent(svg(icon.size, icon));
    await p.screenshot({ path: path.join(outDir, `${icon.name}.png`), omitBackground: icon.rounded });
    await p.close();
  }

  const iosAssetsDir = path.join(__dirname, '..', 'ios', 'App', 'App', 'Assets.xcassets');
  if (fs.existsSync(iosAssetsDir)) {
    const appIconPath = path.join(iosAssetsDir, 'AppIcon.appiconset', 'AppIcon-512@2x.png');
    const iconPage = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
    await iconPage.setContent(svg(1024, { rounded: false, scale: 0.92, detail: true }));
    await iconPage.screenshot({ path: appIconPath, omitBackground: false });
    await iconPage.close();

    const splashDir = path.join(iosAssetsDir, 'Splash.imageset');
    const splashMain = path.join(splashDir, 'splash-2732x2732.png');
    const splashPage = await browser.newPage({ viewport: { width: 2732, height: 2732 } });
    await splashPage.setContent(splashHtml(2732, 420));
    await splashPage.screenshot({ path: splashMain, omitBackground: false });
    await splashPage.close();
    fs.copyFileSync(splashMain, path.join(splashDir, 'splash-2732x2732-1.png'));
    fs.copyFileSync(splashMain, path.join(splashDir, 'splash-2732x2732-2.png'));
    console.log('Generated iOS AppIcon (1024x1024) and Splash (2732x2732) in Assets.xcassets/');
  }

  await browser.close();
  console.log(`Generated ${ICONS.length} icons in public/icons/`);
})();
