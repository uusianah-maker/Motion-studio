// Shared helpers for the MT2 audit drivers (browser against the audit server on 4391).
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
export const EVID = path.join(here, 'evidence');
export const SCRATCH = process.env.MT2_SCRATCH;
export const BASE = 'http://127.0.0.1:4391';
export const ctl = async (p) => (await fetch(`http://127.0.0.1:4392${p}`)).text();

export async function buka({ width = 1440, height = 900, mobile = false } = {}) {
  await fsp.mkdir(EVID, { recursive: true });
  const token = (await fsp.readFile(path.join(SCRATCH, 'token.txt'), 'utf8')).trim();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const ctx = await browser.newContext({ viewport: { width, height }, acceptDownloads: true, ...(mobile ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('response', async (r) => {
    if (r.status() >= 400 && r.url().includes('/api/')) errors.push(`HTTP ${r.status()} ${r.request().method()} ${r.url().replace(/^http:\/\/[^/]+/, '')} ${(await r.text().catch(() => '')).slice(0, 200)}`);
  });
  await page.goto(`${BASE}/#token=${token}`);
  await page.waitForTimeout(1200);
  await page.evaluate(() => (window.location.hash = '#/transfer'));
  await page.waitForTimeout(1200);
  /** API call through the page (uses the page's token). */
  const api = (method, url, body) =>
    page.evaluate(
      async ({ method, url, body, token }) => {
        const r = await fetch(url, { method, headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
        const t = await r.text();
        let j = null;
        try { j = JSON.parse(t); } catch { j = null; }
        return { status: r.status, body: j ?? t.slice(0, 400) };
      },
      { method, url, body, token },
    );
  const shot = async (name, full = true) => page.screenshot({ path: path.join(EVID, `${name}.png`), fullPage: full });
  const teks = async () => page.evaluate(() => document.querySelector('.mt2Main')?.innerText ?? document.body.innerText);
  return { browser, ctx, page, api, shot, teks, errors, token };
}
