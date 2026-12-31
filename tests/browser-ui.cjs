// Browser checks for the planning UI: durations, typed shortcuts, timeline, undo, swipe,
// keyboard focus in dialogs, phone navigation and text contrast. Runs against the built dist/.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { start } = require('../scripts/serve-dist.cjs');

const PORT = Number(process.env.UI_PORT || 4186);
const BASE = `http://127.0.0.1:${PORT}/`;
const SYNC = 'https://sync.rajeswarandhandapani.com';

/** Opens a main tab the way a person does: scroll back up to the top bar, and on phones open its menu. */
async function openTab(page, label) {
  await page.evaluate(() => scrollTo(0, 0));
  await page.locator('.nav-collapsed').waitFor({ state: 'detached' });
  const menu = page.locator('[data-testid="nav-menu-btn"]');
  if (await menu.isVisible()) await menu.click();
  await page.locator('header nav button', { hasText: label }).click();
}

async function mockSync(context) {
  const chunks = new Map();
  let seq = 1000;
  await context.route(`${SYNC}/**`, async route => {
    const req = route.request();
    const json = body => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.url().endsWith('/auth/login')) return json({ token: 'mock', userId: 'alex', expiresAt: Date.now() + 9e9 });
    if (req.method() === 'GET') return json({ appId: 'daily-planner', serverTime: ++seq, cursor: seq, chunks: [...chunks.values()] });
    if (req.method() === 'PUT') {
      const body = req.postDataJSON();
      seq++;
      for (const c of body.chunks) chunks.set(c.chunkId, { ...c, encrypted: !!c.encrypted, deleted: !!c.deleted, updatedAt: seq });
      return json({ appId: 'daily-planner', serverTime: seq, saved: body.chunks.length });
    }
    return route.fulfill({ status: 404, body: '{}' });
  });
}

/** Lowest text contrast on screen, resolving translucent colours through a canvas. */
const lowContrast = page =>
  page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const rgba = c => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    };
    const over = (f, b, a) => [0, 1, 2].map(i => f[i] * a + b[i] * (1 - a));
    const lum = c => {
      const v = c.map(i => ((i /= 255) <= 0.03928 ? i / 12.92 : ((i + 0.055) / 1.055) ** 2.4));
      return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    };
    const bad = [];
    for (const el of document.querySelectorAll('.app-main *, header *')) {
      const text = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.data.trim()).join('');
      const box = el.getBoundingClientRect();
      if (text.length < 2 || !box.width || el.disabled) continue;
      const chain = [];
      for (let e = el; e; e = e.parentElement) chain.unshift(e);
      let bg = [255, 255, 255];
      let opacity = 1;
      for (const e of chain) {
        const cs = getComputedStyle(e);
        const c = rgba(cs.backgroundColor);
        bg = over(c, bg, c[3]);
        opacity *= Number(cs.opacity);
      }
      const f = rgba(getComputedStyle(el).color);
      const fg = over(f, bg, f[3] * opacity);
      const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
      const ratio = (hi + 0.05) / (lo + 0.05);
      if (ratio < 4.5) bad.push(`${text.slice(0, 30)} ${ratio.toFixed(2)}`);
    }
    return [...new Set(bad)];
  });

(async () => {
  const server = await start(PORT);
  const browser = await chromium.launch()
    .catch(() => chromium.launch({ channel: 'chrome' }))
    .catch(() => chromium.launch({ channel: 'msedge' }));
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, serviceWorkers: 'block' });
  await mockSync(context);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.install({ time: new Date('2026-11-25T09:10:00') });
  await page.goto(BASE);
  await page.getByLabel('User ID').fill('alex');
  await page.getByLabel('Password').fill('test-pass');
  await page.locator('kit-cloud-sync-card button[type="submit"]').click();
  await page.getByRole('heading', { name: 'Today, Nov 25' }).waitFor();

  const card = title => page.locator('dp-task-card', { hasText: title });
  const dialog = page.locator('[data-testid="quick-add-dialog"]');
  const quick = page.locator('[data-testid="inline-quick-add-input"]');
  const quickAdd = async text => {
    await quick.fill(text);
    await quick.press('Enter');
    await page.waitForFunction(() => document.querySelector('[data-testid="inline-quick-add-input"]').value === '');
  };
  const undo = () => page.locator('#toast button', { hasText: 'Undo' }).click();
  const overflow = async label =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${label} overflows`);

  // Phone navigation: a menu button that opens the links downwards; sign out only in Settings
  const menuBtn = page.locator('[data-testid="nav-menu-btn"]');
  const links = page.locator('.app-nav');
  const openMenu = async () => {
    await menuBtn.click();
    await links.waitFor();
  };
  assert.equal(await links.isVisible(), false, 'links stay out of the way until asked for');
  assert.equal(await menuBtn.getAttribute('aria-expanded'), 'false');
  await openMenu();
  await page.waitForTimeout(250);
  const [bar, panel] = [await page.locator('.app-header').boundingBox(), await links.boundingBox()];
  assert.ok(Math.abs(panel.y - (bar.y + bar.height)) <= 2 && panel.width === 390, 'the menu opens right below the top bar');
  assert.equal(await links.locator('button:visible').count(), 4);
  assert.equal(await menuBtn.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(await lowContrast(page), [], 'menu text contrast');
  await page.keyboard.press('Escape');
  await links.waitFor({ state: 'hidden' }); // Escape closes the menu
  assert.ok(await menuBtn.evaluate(e => e === document.activeElement), 'focus returns to the menu button');
  await openMenu();
  await page.mouse.click(200, 600);
  await links.waitFor({ state: 'hidden' }); // a tap outside closes the menu
  assert.equal(await page.locator('[role="dialog"]:visible, .is-editing').count(), 0, 'that tap does not reach the page');
  await openMenu();
  await links.locator('button', { hasText: 'Today' }).click();
  await links.waitFor({ state: 'hidden' }); // choosing the current page closes the menu too
  assert.equal(await page.locator('[data-testid="nav-logout-btn"]').isVisible(), false);

  // Dialog keeps keyboard focus and gives it back to the button that opened it
  await page.locator('[data-testid="add-task-fab"]').click();
  await dialog.waitFor();
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press(key);
      assert.ok(
        await page.evaluate(() => !!document.activeElement.closest('[data-testid="quick-add-dialog"]')),
        `${key} left the dialog`,
      );
    }
  }
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.activeElement?.dataset.testid === 'add-task-fab');

  // Duration can be chosen when adding, and changed later on the card
  await page.locator('[data-testid="add-task-fab"]').click();
  await dialog.getByRole('textbox').first().fill('Budget review');
  await dialog.getByRole('button', { name: 'Set date to selected day' }).click();
  await dialog.getByLabel('Task duration').selectOption('90');
  await dialog.locator('button[type="submit"]').click();
  await dialog.waitFor({ state: 'hidden' });
  await card('Budget review').locator('[data-testid="duration-label"]', { hasText: '1h 30m' }).waitFor();
  await card('Budget review').getByRole('button', { name: 'Edit Budget review' }).click();
  await card('Budget review').getByLabel('Edit duration').selectOption('60');
  await card('Budget review').getByRole('button', { name: 'Save changes' }).click();
  await card('Budget review').locator('[data-testid="duration-label"]', { hasText: '1h' }).waitFor();

  // Typed shortcuts: preview first, "Keep as typed" opts out
  await quick.fill('Dentist 3pm 45m #health !');
  await page.locator('[data-testid="quick-parse-preview"]', { hasText: 'Adds “Dentist” with 15:00, 45m, Health, High priority.' }).waitFor();
  await quick.press('Enter');
  await card('Dentist').locator('[data-testid="time-badge"]', { hasText: '15:00–15:45' }).waitFor();
  await quick.fill('Call Sam tomorrow');
  await page.getByRole('button', { name: 'Keep as typed' }).click();
  await quick.press('Enter');
  await card('Call Sam tomorrow').waitFor();
  await quickAdd('Water plants Fri');
  await page.locator('#toast', { hasText: 'Added “Water plants” to' }).waitFor();
  assert.equal(await card('Water plants').count(), 0);

  // Timeline: now line, next free slot, keyboard and drag, each with Undo
  await quickAdd('Standup 9am');
  await page.locator('[data-testid="plan-view-timeline"]').click();
  await page.locator('[data-testid="timeline-now"]', { hasText: '09:10' }).waitFor();
  await overflow('Timeline');
  await page.getByRole('button', { name: 'Schedule Budget review at 09:30' }).click();
  const block = page.locator('.timeline-block', { hasText: 'Budget review' });
  const blockLabel = () => block.locator('button').getAttribute('aria-label');
  await block.waitFor();
  assert.match(await blockLabel(), /09:30 to 10:30/);
  await block.locator('button').press('ArrowDown');
  await page.waitForFunction(() => /09:45 to 10:45/.test(document.querySelector('.timeline-block:nth-of-type(n) [aria-label^="Budget review"]')?.ariaLabel));
  await block.locator('button').press('Shift+ArrowUp');
  await page.waitForFunction(() => /09:45 to 10:30/.test(document.querySelector('[aria-label^="Budget review"]')?.ariaLabel));
  await undo();
  await page.waitForFunction(() => /09:45 to 10:45/.test(document.querySelector('[aria-label^="Budget review"]')?.ariaLabel));
  await block.scrollIntoViewIfNeeded();
  const grip = await block.locator('.timeline-grip').boundingBox();
  await page.mouse.move(grip.x + 8, grip.y + 10);
  await page.mouse.down();
  await page.mouse.move(grip.x + 8, grip.y + 10 + 66, { steps: 6 }); // 66px is one hour
  await page.mouse.up();
  await page.waitForFunction(() => /10:45 to 11:45/.test(document.querySelector('[aria-label^="Budget review"]')?.ariaLabel));
  await page.locator('[data-testid="plan-view-list"]').click();

  // Swipe right finishes (with Undo); swipe left moves to tomorrow; a short swipe does nothing
  const swipe = async (title, dx) => {
    const target = card(title).locator('article');
    await target.scrollIntoViewIfNeeded();
    await target.evaluate((el, delta) => {
      const box = el.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + 8;
      el.setPointerCapture = () => {};
      const fire = (type, cx) =>
        el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 9, pointerType: 'touch', clientX: cx, clientY: y }));
      fire('pointerdown', x);
      for (let i = 1; i <= 5; i++) fire('pointermove', x + (delta * i) / 5);
      fire('pointerup', x + delta);
    }, dx);
  };
  await swipe('Call Sam tomorrow', 40);
  assert.equal(await page.locator('[data-testid="done-section"]').count(), 0, 'short swipe is ignored');
  await swipe('Call Sam tomorrow', 120);
  await page.locator('[data-testid="done-section-toggle"]', { hasText: '1 done' }).waitFor();
  await undo();
  await page.locator('[data-testid="done-section"]').waitFor({ state: 'detached' });
  await card('Call Sam tomorrow').waitFor();
  await swipe('Call Sam tomorrow', -120);
  await page.locator('#toast', { hasText: 'Moved “Call Sam tomorrow”.' }).waitFor();
  assert.equal(await card('Call Sam tomorrow').count(), 0);

  assert.deepEqual(await lowContrast(page), [], 'Today text contrast (light)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(300);
  assert.deepEqual(await lowContrast(page), [], 'Today text contrast (dark)');
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  assert.ok(
    await card('Budget review').locator('article').evaluate(el => parseFloat(getComputedStyle(el).transitionDuration) < 0.001),
    'reduced motion turns transitions off',
  );

  // Week: goal deletion can be undone; Schedule offers Today / Tomorrow / a date
  await page.locator('[data-testid="add-task-fab"]').click();
  await dialog.getByRole('textbox').first().fill('Renew passport');
  await dialog.locator('button[type="submit"]').click();
  await dialog.waitFor({ state: 'hidden' });
  await openTab(page, 'Plan');
  await page.getByRole('textbox', { name: 'New weekly goal' }).fill('Ship the plan');
  await page.locator('[data-testid="week-goals"] button[type="submit"]').click();
  const goal = page.locator('[data-testid="week-goals"]').getByText('Ship the plan', { exact: true });
  await goal.first().waitFor();
  await page.getByRole('button', { name: /(Delete|Remove).*Ship the plan/ }).click();
  await page.locator('#toast', { hasText: 'Deleted goal “Ship the plan”.' }).waitFor();
  assert.equal(await goal.count(), 0);
  await undo();
  await goal.first().waitFor();
  await page.locator('[data-testid="week-bucket-toggle"]').click();
  await page.getByRole('button', { name: 'Schedule Renew passport' }).click();
  await page.locator('[data-testid="week-schedule-options"]').getByRole('button', { name: 'Tomorrow' }).click();
  await page.locator('[data-week-day="2026-11-26"]').getByText('Renew passport').waitFor();
  await overflow('Week');
  assert.deepEqual(await lowContrast(page), [], 'Week text contrast');

  // An older week still shows its tasks instead of folding them as past days
  await page.getByRole('button', { name: 'Previous week' }).click();
  await page.locator('[data-week-day="2026-11-17"]').getByRole('button', { name: /^Add task on/ }).click();
  await page.locator('[data-week-day="2026-11-17"] input[type="text"]').fill('Old errand');
  await page.locator('[data-week-day="2026-11-17"] input[type="text"]').press('Enter');
  await page.locator('[data-week-day="2026-11-17"]').getByText('Old errand').waitFor();

  for (const tab of ['month', 'buckets', 'goals']) {
    await page.locator(`[data-testid="plan-tab-${tab}"]`).click();
    await page.waitForTimeout(300);
    await overflow(tab);
    assert.deepEqual(await lowContrast(page), [], `${tab} text contrast`);
  }
  await openTab(page, 'Review');
  await page.locator('[data-testid="review-details-toggle"]').click();
  await page.waitForTimeout(300);
  assert.deepEqual(await lowContrast(page), [], 'Review text contrast');

  // Habit deletion can be undone, in its original position
  await openTab(page, 'Settings');
  await page.locator('[data-testid="settings-tab-data"], [role="tab"]').first().waitFor();
  const habitInput = page.getByPlaceholder('New habit name…');
  for (const h of ['Stretch', 'Read']) {
    await habitInput.fill(h);
    await habitInput.press('Enter');
    await page.getByText(h, { exact: true }).first().waitFor();
  }
  await page.getByRole('button', { name: /Delete.*Stretch/ }).click();
  const confirm = page.locator('kit-confirm-dialog button', { hasText: /delete/i });
  if (await confirm.isVisible().catch(() => false)) await confirm.click();
  await page.locator('#toast', { hasText: 'Deleted habit “Stretch”.' }).waitFor();
  await undo();
  await page.getByText('Stretch', { exact: true }).first().waitFor();

  assert.deepEqual(await lowContrast(page), [], 'Settings text contrast');

  // Shared navigation: a menu button on phones, links across the top on anything wider. Pages keep one width.
  assert.equal(await page.locator('.app-nav .app-tab svg').count(), 4, 'every tab has an icon');
  for (const [width, height, side] of [[360, 740, 'button'], [820, 1180, 'links'], [844, 390, 'links'], [1024, 768, 'links'], [1440, 900, 'links']]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(350);
    const box = await page.locator('.app-header').boundingBox();
    assert.ok(box.x === 0 && box.y === 0 && Math.round(box.width) === width && box.height < 72, `the bar runs across the top at ${width}px`);
    assert.equal(await menuBtn.isVisible(), side === 'button', `menu button at ${width}px`);
    assert.equal(await links.isVisible(), side === 'links', `links at ${width}px`);
    assert.equal(await page.locator('[data-testid="open-command-palette-btn"] .kbd-hint').isVisible(), false, `search kbd hint stays hidden on touch at ${width}px`);
    const widths = [];
    for (const [tab, sub] of [['Today'], ['Plan', 'week'], ['Plan', 'month'], ['Plan', 'buckets'], ['Plan', 'goals'], ['Review'], ['Settings', 'data'], ['Settings', 'guide']]) {
      await openTab(page, tab);
      if (sub) await page.locator(`[data-testid="${tab === 'Plan' ? 'plan' : 'settings'}-tab-${sub}"]`).click();
      await page.waitForTimeout(120);
      await overflow(`${tab} ${sub ?? ''} at ${width}px`);
      if (tab === 'Today' || tab === 'Plan' || tab === 'Review') widths.push(await page.locator('.app-main').evaluate(e => Math.round(e.getBoundingClientRect().width)));
      const smallNav = await page.locator('.app-nav button:visible, .app-menu-btn:visible').evaluateAll(els =>
        els.filter(e => { const r = e.getBoundingClientRect(); return r.height < 43.5 || r.width < 43.5; }).map(e => e.ariaLabel || e.textContent.trim()));
      assert.deepEqual(smallNav, [], `nav controls are at least 44px on ${tab} ${sub ?? ''} at ${width}px`);
      const smallBtns = await page.locator('.app-main .btn:visible').evaluateAll(els =>
        els.filter(e => { const r = e.getBoundingClientRect(); return r.height < 31.5 || r.width < 31.5; }).map(e => e.ariaLabel || e.textContent.trim()));
      assert.deepEqual(smallBtns, [], `in-page buttons are at least 32px on ${tab} ${sub ?? ''} at ${width}px`);
    }
    assert.equal(new Set(widths).size, 1, `Today, Week, Month, Buckets, Goals and Review share one width at ${width}px: ${widths}`);
  }

  // On phones and tablets the menu tucks away on the way down and returns on the way up; computers keep it
  for (const [width, height, collapses] of [[390, 700, true], [844, 390, true], [1280, 700, false]]) {
    await page.setViewportSize({ width, height });
    await openTab(page, 'Settings');
    await page.evaluate(() => scrollTo(0, 0));
    const menu = page.locator('.app-header');
    const shown = async () => {
      await page.waitForTimeout(350);
      const box = await menu.boundingBox();
      return box.y < height - 1 && box.y + box.height > 1;
    };
    assert.equal(await shown(), true, `menu shows at the top of the page at ${width}px`);
    await page.evaluate(() => scrollTo(0, 400));
    assert.equal(await shown(), !collapses, `menu after scrolling down at ${width}px`);
    await page.evaluate(() => scrollTo(0, 360));
    assert.equal(await shown(), true, `menu returns after scrolling up at ${width}px`);
  }

  // With a mouse, buttons are small and the plan gets the space
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  await mockSync(desktop);
  const wide = await desktop.newPage();
  await wide.goto(page.url().split('#')[0]);
  const signIn = wide.locator('kit-cloud-sync-card button[type="submit"]');
  await signIn.waitFor();
  await wide.getByLabel('User ID').fill('alex');
  await wide.getByLabel('Password').fill('test-pass');
  await signIn.click();
  const kickoff = wide.locator('[data-testid="open-kickoff-btn"]');
  await kickoff.waitFor();
  assert.equal((await kickoff.boundingBox()).height, 24, 'small buttons stay small with a mouse');
  const searchKbd = wide.locator('[data-testid="open-command-palette-btn"] .kbd-hint');
  assert.equal(await searchKbd.isVisible(), true, 'search kbd hint is visible with a mouse');
  assert.equal((await searchKbd.textContent()).trim(), '/');

  // Board view: task title aligns with top-left checkbox instead of stretching vertically
  const wideQuick = wide.locator('[data-testid="inline-quick-add-input"]');
  for (const t of ['Plain board task', 'Meta board task !']) {
    await wideQuick.fill(t);
    await wideQuick.press('Enter');
    await wide.locator('dp-task-card', { hasText: t.replace(' !', '') }).waitFor();
  }
  await wide.locator('[data-testid="plan-view-board"]').click();
  const plainCard = wide.locator('dp-task-card', { hasText: 'Plain board task' });
  const tickBox = await plainCard.locator('.tick').boundingBox();
  const titleBox = await plainCard.locator('.task-title').boundingBox();
  assert.ok(Math.abs(titleBox.y - tickBox.y) <= 8, `title aligns with tick (title y=${titleBox.y}, tick y=${tickBox.y})`);
  assert.ok(titleBox.height <= 32, `title stays compact on Board view (height=${titleBox.height})`);
  await wide.locator('[data-testid="plan-view-list"]').click();

  const rail = await wide.locator('.today-rail').boundingBox();
  assert.ok(rail.width <= 400, `the side column leaves the space to the plan, but is ${rail.width}px`);
  assert.match(await wide.evaluate(() => getComputedStyle(document.body).fontFamily), /^system-ui/, 'the device font is used');

  // Review uses the same 1360px workspace width with a 2-column desktop layout
  await openTab(wide, 'Review');
  await wide.getByRole('heading', { name: 'Weekly Review' }).waitFor();
  const reflBox = await wide.locator('[data-testid="weekly-reflection"]').boundingBox();
  const detailsCol = wide.locator('[data-testid="review-details-col"]');
  assert.equal(await detailsCol.isVisible(), true, 'Review details column is visible on desktop without toggling');
  const detailsBox = await detailsCol.boundingBox();
  assert.ok(detailsBox && reflBox && detailsBox.x > reflBox.x, `Review renders 2 columns side-by-side (refl x=${reflBox?.x}, details x=${detailsBox?.x})`);
  await desktop.close();

  assert.deepEqual(errors, [], 'page errors');
  await browser.close();
  server.close();
  console.log('Planning UI checks passed.');
})().catch(e => {
  console.error(e);
  process.exit(1);
});
