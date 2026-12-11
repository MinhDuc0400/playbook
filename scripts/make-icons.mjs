// Renders public/icon.svg to icon-192.png and icon-512.png with Playwright's chromium.
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, URL } from 'node:url';

const pub = new URL('../public/', import.meta.url);
const svg = await readFile(new URL('icon.svg', pub), 'utf8');
const maskable = svg.replace(' rx="96"', '');
const browser = await chromium.launch();
try {
  for (const [name, size, src] of [
    ['icon-192', 192, svg],
    ['icon-512', 512, svg],
    ['icon-maskable-512', 512, maskable],
  ]) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${src}`,
    );
    await page.screenshot({
      path: fileURLToPath(new URL(`${name}.png`, pub)),
      omitBackground: true,
      clip: { x: 0, y: 0, width: size, height: size },
    });
    await page.close();
  }
} finally {
  await browser.close();
}
