// End-to-end Playwright browser test against production Angular dist/ output. Usage: npm run test:browser
const { chromium } = require('playwright');
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { DIST_ROOT, start } = require('../scripts/serve-dist.cjs');

const PORT = Number(process.env.PORT) || 4184;
const URL = `http://127.0.0.1:${PORT}/`;
const SYNC_URL = 'https://sync.rajeswarandhandapani.com';
const OUT = path.join(__dirname, '..', 'test-output');
const WEDNESDAY = new Date('2026-11-25T09:00:00');

const nav = (page, name) => openTab(page, name);

/** Opens a main tab the way a person does: scroll back up to the top bar, and on phones open its menu. */
async function openTab(page, label) {
  await page.evaluate(() => scrollTo(0, 0));
  await page.locator('.nav-collapsed').waitFor({ state: 'detached' });
  const menu = page.locator('[data-testid="nav-menu-btn"]');
  if (await menu.isVisible()) await menu.click();
  await page.locator('header nav button', { hasText: label }).click();
}

async function noOverflow(page, label) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(wide <= 0, `${label} overflows sideways by ${wide}px`);
}

(async () => {
  assert.ok(fs.existsSync(path.join(DIST_ROOT, 'index.html')), 'dist index.html missing — run npm run build first');
  assert.ok(fs.existsSync(path.join(DIST_ROOT, 'ngsw-worker.js')), 'ngsw-worker.js missing from dist');
  assert.ok(fs.existsSync(path.join(DIST_ROOT, 'ngsw.json')), 'ngsw.json missing from dist');

  fs.mkdirSync(OUT, { recursive: true });
  const server = await start(PORT);
  const browser = await chromium.launch()
    .catch(() => chromium.launch({ channel: 'chrome' }))
    .catch(() => chromium.launch({ channel: 'msedge' }));
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  const page = await context.newPage();

  const errors = [];
  const external = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    if (m.type() === 'error' && !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(m.text())) {
      errors.push(m.text());
    }
  });
  context.on('request', r => {
    if (
      !r.url().startsWith(URL) &&
      !r.url().startsWith(SYNC_URL) &&
      !r.url().startsWith('blob:') &&
      !r.url().startsWith('data:')
    ) {
      external.push(r.url());
    }
  });

  const mockChunks = new Map();
  const putLog = [];
  let serverSeq = 1000;

  await context.route(`${SYNC_URL}/**`, async route => {
    const req = route.request();
    const url = req.url();
    const method = req.method();

    if (url.endsWith('/auth/login') && method === 'POST') {
      const loginPayload = req.postDataJSON();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          token: 'mock-jwt',
          userId: loginPayload.userId,
          expiresAt: Math.max(Date.now(), WEDNESDAY.getTime()) + 90 * 86400_000,
        }),
      });
    }

    if (url.includes('/sync/daily-planner/chunks') && method === 'GET') {
      const parsed = new globalThis.URL(url);
      const since = Number(parsed.searchParams.get('since') || '0');
      const rows = [];
      for (const c of mockChunks.values()) {
        if (c.updatedAt > since) rows.push(c);
      }
      rows.sort((a, b) => a.updatedAt - b.updatedAt);
      const cursor = rows.length ? rows[rows.length - 1].updatedAt : since;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          appId: 'daily-planner',
          serverTime: ++serverSeq,
          cursor,
          chunks: rows,
        }),
      });
    }

    if (url.endsWith('/sync/daily-planner/chunks') && method === 'PUT') {
      const body = req.postDataJSON();
      const seq = ++serverSeq;
      for (const item of body.chunks) {
        mockChunks.set(item.chunkId, {
          chunkId: item.chunkId,
          payload: item.payload,
          encrypted: Boolean(item.encrypted),
          updatedAt: seq,
          deleted: Boolean(item.deleted),
        });
      }
      putLog.push({
        chunkIds: body.chunks.map(c => c.chunkId),
        payloads: body.chunks.map(c => c.payload),
      });
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          appId: 'daily-planner',
          serverTime: seq,
          saved: body.chunks.length,
        }),
      });
    }

    if (url.endsWith('/sync/daily-planner') && method === 'DELETE') {
      mockChunks.clear();
      return route.fulfill({ status: 200, body: '{"appId":"daily-planner","deleted":true}' });
    }

    return route.fulfill({ status: 404, body: '{"error":"Not found"}' });
  });

  await page.clock.install({ time: WEDNESDAY });
  await page.addInitScript(() => {
    window.__notifications = [];
    class MockNotification {
      static permission = 'granted';
      static async requestPermission() {
        return 'granted';
      }
      constructor(title, options) {
        window.__notifications.push({ title, body: options?.body ?? '' });
      }
      close() {}
    }
    window.Notification = MockNotification;
    if (typeof ServiceWorkerRegistration !== 'undefined') {
      ServiceWorkerRegistration.prototype.showNotification = async function (title, options) {
        window.__notifications.push({ title, body: options?.body ?? '' });
      };
    }
    window.__badges = [];
    if (typeof Navigator !== 'undefined') {
      const origSet = Navigator.prototype.setAppBadge;
      const origClear = Navigator.prototype.clearAppBadge;
      try {
        Object.defineProperty(Navigator.prototype, 'setAppBadge', {
          configurable: true,
          value: async function (n) {
            window.__badges.push(n ?? null);
            return origSet ? origSet.call(this, n) : undefined;
          },
        });
        Object.defineProperty(Navigator.prototype, 'clearAppBadge', {
          configurable: true,
          value: async function () {
            window.__badges.push(0);
            return origClear ? origClear.call(this) : undefined;
          },
        });
      } catch {}
    }
    window.__pipWindows = [];
    const mockRequestWindow = async function () {
      const doc = document.implementation.createHTMLDocument('Mini Timer');
      const listeners = {};
      const stub = {
        document: doc,
        closed: false,
        focus() {},
        addEventListener(ev, fn) {
          (listeners[ev] ??= []).push(fn);
        },
        close() {
          if (this.closed) return;
          this.closed = true;
          for (const fn of listeners.pagehide ?? []) fn();
        },
      };
      window.__pipWindows.push(stub);
      return stub;
    };
    if (typeof DocumentPictureInPicture !== 'undefined') {
      try {
        Object.defineProperty(DocumentPictureInPicture.prototype, 'requestWindow', {
          configurable: true,
          writable: true,
          value: mockRequestWindow,
        });
      } catch {}
    }
    try {
      Object.defineProperty(window, 'documentPictureInPicture', {
        configurable: true,
        value: { requestWindow: mockRequestWindow },
      });
    } catch {}
  });

  // 1. Sign in and load Today
  await page.goto(URL);
  await page.locator('[data-testid="auth-gate"]').waitFor();
  await page.getByLabel('User ID').fill('alex');
  await page.getByLabel('Password').fill('test-pass');
  await page.locator('kit-cloud-sync-card button[type="submit"]').click();
  await page.getByRole('heading', { name: 'Today, Nov 25' }).waitFor();
  await noOverflow(page, 'Today empty (390px)');

  // 2. Quick-add popup: opens via floating '+' button, supports Add another and Add task (close)
  const addFab = page.locator('[data-testid="add-task-fab"]');
  const addDialog = page.locator('[data-testid="quick-add-dialog"]');
  const openAddPopup = async () => {
    await addFab.click();
    await addDialog.waitFor();
  };

  assert.equal(await addDialog.count(), 0, 'Add task popup starts closed');
  await openAddPopup();

  const titleInput = addDialog.getByRole('textbox', { name: 'New task title' });
  const dateInput = addDialog.getByLabel('Task date');
  const timeInput = addDialog.getByLabel('Task start time');
  const catSelect = addDialog.getByRole('combobox', { name: 'Task category' });
  const highBtn = addDialog.getByRole('button', { name: 'Mark as High priority' });
  const addAnotherBtn = addDialog.locator('[data-testid="add-another-btn"]');
  const addBtn = addDialog.locator('button[type="submit"]');

  // Task 1: Undated Household task -> lands in Unfinished Bucket under Household category
  assert.equal(await dateInput.inputValue(), '', 'Date starts blank by default');
  await titleInput.fill('Fix kitchen hinge');
  await catSelect.selectOption('household');
  await addAnotherBtn.click();
  await page.locator('[data-bucket-category="household"]').getByText('Fix kitchen hinge').waitFor();
  assert.equal(await page.locator('[data-category="household"]').count(), 0, 'bucket item stays out of Daily plan until pulled');

  // Task 2: Undated Family tasks (Normal + High -> High sorted first inside bucket's Family category)
  await titleInput.fill('Plan weekend dinner');
  await catSelect.selectOption('family');
  await addAnotherBtn.click();
  await page.locator('[data-bucket-category="family"]').getByText('Plan weekend dinner').waitFor();

  await titleInput.fill('Book family flight');
  await catSelect.selectOption('family');
  await highBtn.click();
  await addBtn.click();
  await addDialog.waitFor({ state: 'hidden' });
  await page.locator('[data-bucket-category="family"]').getByText('Book family flight').waitFor();

  const bucketFamilyTitles = await page
    .locator('[data-bucket-category="family"] [data-bucket-task] .text-sm.font-semibold')
    .allTextContents();
  assert.deepEqual(
    bucketFamilyTitles.map(s => s.trim()),
    ['Book family flight', 'Plan weekend dinner'],
  );

  // Pull "Fix kitchen hinge" (1-tap) -> enters Daily plan AND remains in Unfinished Bucket ("In plan")
  await page.getByRole('button', { name: 'Pull Fix kitchen hinge into plan' }).click();
  await page.locator('[data-category="household"]').getByText('Fix kitchen hinge').waitFor();
  const hingeCard = page.locator('[data-category="household"] dp-task-card');
  await hingeCard.locator('[data-testid="card-more-btn"]').click();
  await hingeCard.locator('[data-testid="from-bucket-badge"]').waitFor();
  await hingeCard.locator('[data-testid="card-more-btn"]').click();

  // Expand bucket and multi-select BOTH Family tasks -> "+ Pull selected (2)"
  const bucketToggle = page.locator('[data-testid="bucket-panel"] button[aria-expanded]');
  if ((await bucketToggle.getAttribute('aria-expanded')) !== 'true') {
    await bucketToggle.click();
  }
  await page.locator('[data-bucket-category="household"] [data-testid="in-plan-badge"]').waitFor();
  assert.equal(
    await page.getByRole('button', { name: 'Pull Fix kitchen hinge into plan' }).count(),
    0,
    'already-in-plan bucket task hides Pull into Today button',
  );
  assert.equal(
    await page.getByRole('checkbox', { name: 'Select Fix kitchen hinge to pull' }).count(),
    0,
    'already-in-plan bucket task hides pull selection checkbox',
  );
  await page.getByRole('checkbox', { name: 'Select Book family flight to pull' }).check();
  await page.getByRole('checkbox', { name: 'Select Plan weekend dinner to pull' }).check();
  await page.locator('[data-testid="pull-selected-btn"]', { hasText: '+ Pull selected (2)' }).click();
  await page.locator('[data-category="family"]').getByText('Book family flight').waitFor();
  await page.locator('[data-category="family"]').getByText('Plan weekend dinner').waitFor();

  const familyTitles = await page
    .locator('[data-category="family"] dp-task-card article button[aria-label^="Edit "]')
    .allTextContents();
  assert.deepEqual(
    familyTitles.map(s => s.trim()),
    ['Book family flight', 'Plan weekend dinner'],
  );

  // Completing the pulled daily task ("Fix kitchen hinge") renders line-through and must NOT complete its parent in Unfinished Bucket!
  await page
    .locator('[data-category="household"] dp-task-card button.tick')
    .click();
  // Finished tasks show expanded by default with line-through and can be collapsed
  const doneSection = page.locator('[data-testid="done-section"]');
  const doneToggle = doneSection.locator('[data-testid="done-section-toggle"]');
  await doneToggle.filter({ hasText: '1 done' }).waitFor();
  assert.equal(await doneToggle.getAttribute('aria-expanded'), 'true', 'finished tasks start expanded');
  await doneSection.locator('article.is-done').waitFor();
  const strikeCss = await doneSection
    .locator('.task-title')
    .evaluate(el => getComputedStyle(el).textDecorationLine);
  assert.match(strikeCss, /line-through/, 'completed task title is visibly struck out');
  await doneToggle.click();
  await doneSection.locator('[data-testid="done-section-toggle"][aria-expanded="false"]').waitFor();
  await doneToggle.click();
  await doneSection.locator('article.is-done').waitFor();
  // Parent still exists in bucket, shows "Done today ✓", and must NOT show an option to pull again into Today
  await page.locator('[data-bucket-category="household"] [data-testid="done-today-badge"]', { hasText: 'Done today ✓' }).waitFor();
  assert.equal(
    await page.getByRole('button', { name: 'Pull Fix kitchen hinge into plan' }).count(),
    0,
    'completed task already in Today plan does not show Pull into Today button',
  );
  assert.equal(
    await page.getByRole('checkbox', { name: 'Select Fix kitchen hinge to pull' }).count(),
    0,
    'completed task already in Today plan does not show pull selection checkbox',
  );
  // Switching to Tomorrow still lets the unfinished bucket task be pulled into Tomorrow
  await page.getByRole('button', { name: 'Next day' }).click();
  await page.getByRole('heading', { name: 'Thursday, November 26' }).waitFor();
  const pullHingeTomorrowBtn = page.getByRole('button', { name: 'Pull Fix kitchen hinge into plan' });
  await pullHingeTomorrowBtn.waitFor();
  assert.equal((await pullHingeTomorrowBtn.innerText()).trim(), '+ Nov 26');
  await page.getByRole('button', { name: 'Back to today →' }).click();
  await page.getByRole('heading', { name: 'Today, Nov 25' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Pull Fix kitchen hinge into plan' }).count(), 0);
  assert.equal(await page.locator('[data-bucket-task] button[aria-label*="Finish "]').count(), 0, 'no Finish tick button in bucket');
  assert.equal(await page.locator('[data-bucket-task] button[aria-label*="Edit "]').count(), 0, 'no Edit button in bucket');

  // Completing the parent by clicking its bucket title modal records it as done on Today (deduplicating the linked copy)
  await page.locator('[data-bucket-category="household"]').getByRole('button', { name: 'Fix kitchen hinge', exact: true }).click();
  await addDialog.waitFor();
  await addDialog.locator('[data-testid="modal-complete-btn"]').click();
  await addDialog.waitFor({ state: 'hidden' });
  await page.locator('[data-bucket-category="household"]').waitFor({ state: 'hidden' });
  await doneSection.locator('article.is-done').waitFor();
  assert.equal(await page.locator('dp-task-card', { hasText: 'Fix kitchen hinge' }).count(), 1, 'no duplicate cards on Today');
  assert.equal(await doneSection.locator('[data-testid="completed-badge"]').count(), 0, 'no redundant date on tasks finished on their own day');

  // Editing, marking complete (with Undo), and deleting an unpulled bucket task via clicking its title
  await openAddPopup();
  await titleInput.fill('Clean pantry');
  await catSelect.selectOption('household');
  await addBtn.click();
  await addDialog.waitFor({ state: 'hidden' });
  await page.locator('[data-bucket-category="household"]').getByText('Clean pantry').waitFor();

  await page.locator('[data-bucket-category="household"]').getByRole('button', { name: 'Clean pantry', exact: true }).click();
  await addDialog.waitFor();
  await addDialog.getByRole('textbox', { name: 'Edit task title' }).fill('Clean pantry shelf');
  await addDialog.locator('[data-testid="modal-save-btn"]').click();
  await addDialog.waitFor({ state: 'hidden' });
  await page.locator('[data-bucket-category="household"]').getByText('Clean pantry shelf').waitFor();

  await page.locator('[data-bucket-category="household"]').getByRole('button', { name: 'Clean pantry shelf', exact: true }).click();
  await addDialog.waitFor();
  await addDialog.locator('[data-testid="modal-complete-btn"]').click();
  await addDialog.waitFor({ state: 'hidden' });
  await doneSection.locator('dp-task-card', { hasText: 'Clean pantry shelf' }).waitFor();
  await page.locator('#toast', { hasText: 'saved on Nov 25' }).waitFor();
  await page.locator('#toast button', { hasText: 'Undo' }).click();
  await page.locator('[data-bucket-category="household"]').getByText('Clean pantry shelf').waitFor();

  await page.locator('[data-bucket-category="household"]').getByRole('button', { name: 'Clean pantry shelf', exact: true }).click();
  await addDialog.waitFor();
  await addDialog.locator('[data-testid="modal-delete-btn"]').click();
  await addDialog.waitFor({ state: 'hidden' });
  await page.locator('[data-bucket-category="household"]').waitFor({ state: 'hidden' });

  // Task 3: Children dated task (Today)
  await openAddPopup();
  await titleInput.fill('Pack school snacks');
  await catSelect.selectOption('children');
  await addDialog.getByRole('button', { name: 'Set date to selected day' }).click();
  await page.waitForFunction(() => document.querySelector('input[aria-label="Task date"]')?.value === '2026-11-25');
  await addAnotherBtn.click();
  await page.locator('[data-category="children"]').getByText('Pack school snacks').waitFor();

  // Task 4: Work timed + High (09:00 -> auto-tags selected date)
  await titleInput.fill('Ship Q4; budget, plan');
  await catSelect.selectOption('work');
  await timeInput.fill('09:00');
  await highBtn.click();
  await addAnotherBtn.click();
  await page.locator('[data-testid="scheduled-section"]').getByText('Ship Q4; budget, plan').waitFor();
  assert.equal(await page.locator('dp-task-card', { hasText: 'Ship Q4; budget, plan' }).count(), 1);

  // Task 5: Work overlapping timed task (09:15 overlaps default 30m block at 09:00)
  await titleInput.fill('Design sync');
  await catSelect.selectOption('work');
  await timeInput.fill('09:15');
  await addAnotherBtn.click();
  await page.locator('[data-testid="conflict-badge"]').first().waitFor();

  // Task 6: Dated task edited & moved later
  await titleInput.fill('Fourth priority');
  await addDialog.getByRole('button', { name: 'Set date to selected day' }).click();
  await addBtn.click();
  await addDialog.waitFor({ state: 'hidden' });
  await page.getByText('Fourth priority').waitFor();

  // 3. Standalone dated task edit + subtasks + Focus 7m -> Return to Bucket
  await page.getByRole('button', { name: 'Edit Fourth priority' }).click();
  await page.locator('[data-testid="task-editor"]').waitFor();
  await page.getByRole('textbox', { name: 'Edit task title' }).fill('Fix garage door');
  await page.getByRole('textbox', { name: 'New subtask' }).fill('Grab screwdriver');
  await page.getByRole('button', { name: '+ Step' }).click();
  await page.getByRole('checkbox', { name: 'Toggle subtask Grab screwdriver' }).check();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByText('Fix garage door').waitFor();
  await page.getByText('1/1 steps').waitFor();

  // Focus 7m on pulled daily task "Book family flight" -> asks for one single focus target first!
  const focusStartDialog = page.locator('[data-testid="focus-start-dialog"]');
  const focusGoalInput = focusStartDialog.getByRole('textbox', { name: 'What are you focusing on?' });
  const startFocusSubmit = focusStartDialog.locator('[data-testid="start-focus-submit"]');
  const confirmFocusGoal = async goal => {
    await focusStartDialog.waitFor({ state: 'visible' });
    assert.equal(await startFocusSubmit.isDisabled(), true, 'Start focus stays disabled until a single focus target is entered');
    await focusGoalInput.fill(goal);
    assert.equal(await startFocusSubmit.isDisabled(), false);
    await startFocusSubmit.click();
    await focusStartDialog.waitFor({ state: 'hidden' });
  };

  await page.locator('[data-category="family"]').getByRole('button', { name: 'Focus on Book family flight' }).click();
  await focusStartDialog.waitFor({ state: 'visible' });
  assert.equal(await startFocusSubmit.isDisabled(), true, 'Cannot start focus with empty target');
  await page.keyboard.press('Escape');
  await focusStartDialog.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#focus').isVisible(), false, 'Canceling focus prompt does not start timer');

  await page.locator('[data-category="family"]').getByRole('button', { name: 'Focus on Book family flight' }).click();
  await confirmFocusGoal('Compare airline fares');
  await page.locator('#focus').waitFor({ state: 'visible' });
  await page.locator('#focus-label', { hasText: 'Compare airline fares' }).waitFor();
  await page.locator('[data-category="family"] [data-testid="card-focus-goal"]', { hasText: 'Focusing on: Compare airline fares' }).waitFor();
  await page.clock.fastForward(7 * 60 * 1000 + 5000);
  await page.locator('#focus button', { hasText: 'Stop' }).click();
  await page.locator('#focus').waitFor({ state: 'hidden' });
  await page.locator('[data-category="family"] [data-testid="focused-badge"]', { hasText: '7m focused' }).waitFor();
  await page.locator('[data-bucket-category="family"] [data-testid="bucket-days-worked"]', { hasText: '1d worked' }).waitFor();
  await page.locator('[data-bucket-category="family"] [data-testid="bucket-focused-badge"]', { hasText: '7m focused' }).waitFor();
  assert.equal(await page.locator('[data-category="family"] [data-testid="pomodoro-pill"]').count(), 0, '7m focus does not earn P1');

  // Return standalone task "Fix garage door" to bucket & verify it leaves Tomorrow
  await page.getByRole('button', { name: 'More actions for Fix garage door' }).click();
  await page.getByRole('button', { name: 'Return Fix garage door to bucket' }).click();
  await page.locator('dp-task-card', { hasText: 'Fix garage door' }).waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Next day' }).click();
  await page.getByRole('heading', { name: 'Thursday, November 26' }).waitFor();
  assert.equal(await page.locator('dp-task-card', { hasText: 'Fix garage door' }).count(), 0);
  await page.getByRole('button', { name: 'Back to today →' }).click();
  await page.getByRole('heading', { name: 'Today, Nov 25' }).waitFor();

  // 4. Unified Daily plan: timed tasks sort chronologically in Scheduled
  assert.equal(await page.getByRole('button', { name: 'By Category' }).count(), 0, 'By Category toggle removed');
  const scheduled = page.locator('[data-testid="scheduled-section"]');
  await scheduled.waitFor();
  await scheduled.locator('[data-testid="card-category-badge"]').first().waitFor();
  await scheduled.locator('[data-testid="time-badge"]').first().waitFor();

  await openAddPopup();
  await titleInput.fill('Morning physio');
  await catSelect.selectOption('health');
  await timeInput.fill('08:30');
  await addBtn.click();
  await addDialog.waitFor({ state: 'hidden' });

  const scheduledTitles = await scheduled.locator('.task-title').allTextContents();
  assert.deepEqual(
    scheduledTitles.map(s => s.trim()),
    ['Morning physio', 'Ship Q4; budget, plan', 'Design sync'],
    'Timed tasks sort chronologically across categories',
  );
  await page.getByRole('button', { name: 'Edit Morning physio' }).click();
  await page.getByRole('button', { name: 'Delete Morning physio' }).click();
  await page.locator('dp-task-card', { hasText: 'Morning physio' }).waitFor({ state: 'hidden' });

  // 5. Pomodoro 25m completion: single-thing prompt, taskbar minute badge (25 -> 24 -> pending count), card countdown, tab title, OS notification & P1/P2
  const designCard = page.locator('dp-task-card', { hasText: 'Design sync' });
  const idleBadge = await page.evaluate(() => window.__badges.at(-1));
  await page.getByRole('button', { name: 'Focus on Design sync' }).click();
  await confirmFocusGoal('Review Q4 mockups');
  await page.locator('#focus').waitFor({ state: 'visible' });
  await page.locator('#focus-label', { hasText: 'Review Q4 mockups' }).waitFor();
  await page.locator('[data-testid="focus-bar-task"]', { hasText: 'Design sync' }).waitFor();
  await designCard.locator('[data-testid="card-focus-countdown"]').waitFor({ state: 'visible' });
  await designCard.locator('[data-testid="card-focus-goal"]', { hasText: 'Focusing on: Review Q4 mockups' }).waitFor();
  assert.match(await page.title(), /\d+:\d{2} · Review Q4 mockups/, 'Tab title shows live countdown with single focus goal');
  assert.equal(await page.locator('#timer-bar').isVisible(), false, 'kit timer bar must stay hidden');
  await page.waitForFunction(() => window.__badges.at(-1) === 25, { timeout: 3000 });

  // Open closable always-on-top mini timer (Document PiP), close without stopping timer, then reopen
  await page.locator('[data-testid="focus-pip-btn"]').click();
  await page.waitForFunction(() => window.__pipWindows.length === 1, null, { timeout: 3000 });
  const pipFirstState = await page.evaluate(() => {
    const w = window.__pipWindows[0];
    return {
      closed: w.closed,
      time: w.document.querySelector('[data-pip-time]')?.textContent,
      text: w.document.body.textContent,
    };
  });
  assert.equal(pipFirstState.closed, false);
  assert.equal(pipFirstState.time, '25:00');
  assert.match(pipFirstState.text, /Review Q4 mockups/);

  await page.evaluate(() => window.__pipWindows[0].document.querySelector('[data-pip-close]')?.click());
  assert.equal(await page.evaluate(() => window.__pipWindows[0].closed), true, 'Close button closes mini timer');
  assert.equal(await page.locator('#focus').isVisible(), true, 'Closing mini timer keeps focus timer running');

  await page.locator('[data-testid="focus-pip-btn"]').click();
  await page.waitForFunction(() => window.__pipWindows.length === 2, null, { timeout: 3000 });

  // Mid-focus Parking Lot capture from Focus Bar (390px) and Document PiP mini timer
  await page.locator('[data-testid="focus-park-toggle"]').click();
  await page.locator('[data-testid="focus-park-input"]').waitFor({ state: 'visible' });
  await noOverflow(page, 'Focus bar park input (390px)');
  await page.locator('[data-testid="focus-park-input"]').fill('Email Alex about Q1 budget');
  await page.locator('[data-testid="focus-park-submit"]').click();
  await page.locator('#focus').waitFor({ state: 'visible' });
  await page.locator('[data-testid="focus-park-count"]', { hasText: '(1)' }).waitFor();
  await page.locator('[data-bucket-category="parked"]').getByText('Email Alex about Q1 budget').waitFor();

  await page.evaluate(() => {
    const doc = window.__pipWindows[1].document;
    const input = doc.querySelector('[data-pip-park-input]');
    input.value = 'Renew passport';
    doc.querySelector('[data-pip-park-submit]').click();
  });
  await page.locator('[data-bucket-category="parked"]').getByText('Renew passport').waitFor();
  await page.locator('[data-testid="focus-park-count"]', { hasText: '(2)' }).waitFor();
  assert.equal(await page.locator('#focus').isVisible(), true, 'Parking a thought keeps focus timer running');

  // Pause/Resume keeps countdown frozen and reflects Paused state in Focus Bar + PiP
  await page.locator('[data-testid="focus-pause-btn"]').click();
  await page.locator('[data-testid="focus-pause-btn"]', { hasText: 'Resume' }).waitFor();
  const pausedTimeBefore = await page.locator('#focus-time').textContent();
  const pipPausedBadge = await page.evaluate(
    () => window.__pipWindows[1].document.querySelector('.pip-pill')?.textContent,
  );
  assert.equal(pipPausedBadge, 'Paused', 'Mini timer shows Paused badge');
  await page.clock.fastForward(5 * 60 * 1000);
  assert.equal(await page.locator('#focus-time').textContent(), pausedTimeBefore, 'Countdown stays frozen while paused');
  await page.locator('[data-testid="focus-pause-btn"]').click();
  await page.locator('[data-testid="focus-pause-btn"]', { hasText: 'Pause' }).waitFor();

  await page.clock.fastForward(65 * 1000);
  await page.waitForFunction(() => window.__badges.at(-1) === 24, null, { timeout: 3000 });
  const pipUpdatedTime = await page.evaluate(() => window.__pipWindows[1].document.querySelector('[data-pip-time]')?.textContent);
  assert.match(pipUpdatedTime || '', /^23:/, 'Mini timer stays synced with countdown');

  putLog.length = 0;
  await page.clock.fastForward(24 * 60 * 1000 + 1000);
  await page.locator('#focus').waitFor({ state: 'hidden' });
  await page.waitForFunction(expected => window.__badges.at(-1) === expected, idleBadge, { timeout: 3000 });
  const pipCompleteText = await page.evaluate(() => {
    const el = window.__pipWindows[1].document.querySelector('[data-pip-complete]');
    return el && !el.hidden ? el.textContent : '';
  });
  assert.match(pipCompleteText, /Pomodoro P1 complete!/, 'Mini timer shows completion controls');
  await page.evaluate(() => window.__pipWindows[1].document.querySelector('[data-pip-close-complete]')?.click());
  assert.equal(await page.evaluate(() => window.__pipWindows[1].closed), true);
  const completeDialog = page.locator('[data-testid="pomodoro-complete-dialog"]');
  await completeDialog.waitFor({ state: 'visible' });
  await completeDialog.getByRole('heading', { name: 'Pomodoro P1 complete!' }).waitFor();
  await completeDialog.locator('[data-testid="complete-focus-goal"]', { hasText: 'Review Q4 mockups' }).waitFor();
  const p1Pill = designCard.locator('[data-testid="pomodoro-pill"]', { hasText: 'P1' });
  await p1Pill.waitFor();
  assert.match((await p1Pill.getAttribute('title')) || '', /Review Q4 mockups/, 'P1 pill tooltip records the focus goal');
  await page.waitForFunction(
    () => window.__notifications.some(n => n.title === 'Pomodoro P1 complete!'),
    { timeout: 4000 },
  );

  const syncDeadline = Date.now() + 4000;
  while (Date.now() < syncDeadline && !putLog.some(p => p.chunkIds.includes('days-2026-11'))) {
    await new Promise(r => setTimeout(r, 50));
  }
  const dayPut = putLog.find(p => p.chunkIds.includes('days-2026-11'));
  assert.ok(dayPut, 'days-2026-11 pushed immediately on Pomodoro completion');
  assert.ok(
    dayPut.payloads.some(pl => pl.includes('"completed":true') && pl.includes('"focusGoal":"Review Q4 mockups"')),
    'Synced day payload marks completed Pomodoro session with focusGoal',
  );

  // "+10m Keep flowing" extends P1 in place (25m -> 35m) without creating P2
  await completeDialog.locator('[data-testid="keep-flowing-btn"]').click();
  await completeDialog.waitFor({ state: 'hidden' });
  await page.locator('#focus').waitFor({ state: 'visible' });
  assert.match((await page.locator('#focus-time').textContent()) || '', /^10:|^9:59/, 'Keep flowing starts 10m block');
  await page.clock.fastForward(10 * 60 * 1000 + 1000);
  await completeDialog.waitFor({ state: 'visible' });
  await completeDialog.getByRole('heading', { name: 'Pomodoro P1 complete!' }).waitFor();
  assert.match(await completeDialog.textContent(), /35m/, 'Extended P1 reports combined 35m duration');
  assert.match((await p1Pill.getAttribute('title')) || '', /35m/, 'P1 pill tooltip updated to 35m');

  // Starting P2 from the completion dialog also asks what single thing to focus on next
  await completeDialog.getByRole('button', { name: 'Start P2' }).click();
  await completeDialog.waitFor({ state: 'hidden' });
  await confirmFocusGoal('Finalize action items');
  await page.locator('#focus').waitFor({ state: 'visible' });
  await page.clock.fastForward(25 * 60 * 1000 + 1000);
  await completeDialog.waitFor({ state: 'visible' });
  await completeDialog.getByRole('heading', { name: 'Pomodoro P2 complete!' }).waitFor();
  await completeDialog.locator('[data-testid="complete-focus-goal"]', { hasText: 'Finalize action items' }).waitFor();
  await completeDialog.getByRole('button', { name: 'Dismiss' }).click();
  await completeDialog.waitFor({ state: 'hidden' });
  await designCard.locator('[data-testid="pomodoro-pill"]', { hasText: 'P1' }).waitFor();
  await designCard.locator('[data-testid="pomodoro-pill"]', { hasText: 'P2' }).waitFor();

  // Stopping after >= 15m elapsed (16m) also earns a P badge on Book family flight & auto-closes PiP on Stop
  await page.locator('[data-category="family"]').getByRole('button', { name: 'Focus on Book family flight' }).click();
  await focusStartDialog.waitFor({ state: 'visible' });
  await focusStartDialog.locator('[data-testid="focus-use-task-btn"]').click();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="focus-start-dialog"] input')?.value === 'Book family flight',
    null,
    { timeout: 3000 },
  );
  assert.equal(await focusGoalInput.inputValue(), 'Book family flight');
  await startFocusSubmit.click();
  await focusStartDialog.waitFor({ state: 'hidden' });
  await page.locator('#focus').waitFor({ state: 'visible' });
  await page.locator('[data-testid="focus-pip-btn"]').click();
  await page.waitForFunction(() => window.__pipWindows.length === 3, null, { timeout: 3000 });
  await page.clock.fastForward(16 * 60 * 1000 + 5000);
  await page.locator('#focus button', { hasText: 'Stop' }).click();
  await page.locator('#focus').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => window.__pipWindows[2].closed === true, null, { timeout: 3000 });
  await page.locator('[data-category="family"] [data-testid="pomodoro-pill"]', { hasText: 'P1' }).waitFor();
  assert.equal(await page.locator('[data-bucket-category="family"] [data-testid="bucket-pomodoro-pill"]').count(), 0, 'bucket parent does not show P1/P2 pills');
  await page.locator('[data-bucket-category="family"] [data-testid="bucket-days-worked"]', { hasText: '1d worked' }).waitFor();
  await page.locator('[data-bucket-category="family"] [data-testid="bucket-focus-sessions"]', { hasText: '1 focus session · 23m' }).waitFor();

  // Per-session length override (15m) + subtask selection & "✓ Step done" from completion modal
  await designCard.getByRole('button', { name: 'Edit Design sync' }).click();
  await designCard.getByRole('textbox', { name: 'New subtask' }).fill('Polish header spacing');
  await designCard.getByRole('button', { name: '+ Step' }).click();
  await designCard.getByText('Polish header spacing').waitFor();
  await designCard.getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('button', { name: 'Focus on Design sync' }).click();
  await focusStartDialog.waitFor({ state: 'visible' });
  await focusStartDialog.locator('[data-testid="focus-len-pill"][data-minutes="15"]').click();
  await focusStartDialog.locator('[data-testid="focus-step-chip"]', { hasText: 'Polish header spacing' }).click();
  await startFocusSubmit.click();
  await focusStartDialog.waitFor({ state: 'hidden' });
  await page.locator('#focus').waitFor({ state: 'visible' });
  assert.match((await page.locator('#focus-time').textContent()) || '', /^15:|^14:59/, 'Per-session 15m pill sets timer to 15m');
  await page.clock.fastForward(15 * 60 * 1000 + 1000);
  await completeDialog.waitFor({ state: 'visible' });
  await completeDialog.locator('[data-testid="complete-subtask-btn"]').click();
  await completeDialog.locator('[data-testid="subtask-completed-badge"]').waitFor();
  await completeDialog.getByRole('button', { name: 'Dismiss' }).click();
  await completeDialog.waitFor({ state: 'hidden' });
  await designCard.getByText('1/1 steps').waitFor();
  await page.locator('[data-testid="daily-focus-target"]', { hasText: '4/4 deep work' }).waitFor();
  assert.equal(await page.locator('[data-testid="daily-focus-target"]').getAttribute('data-met'), 'true');

  // Focus log toggle & copy daily summary Markdown on Today
  await page.locator('[data-testid="today-focus-log-toggle"]').click();
  await page.locator('[data-testid="today-focus-log-list"]').getByText('Review Q4 mockups').waitFor();
  await page.locator('[data-testid="today-focus-log-list"]').getByText('Finalize action items').waitFor();
  await noOverflow(page, 'Today focus log (390px)');
  await page.locator('[data-testid="copy-day-summary-btn"]').click();
  await page.locator('#toast', { hasText: 'Copied daily focus summary.' }).waitFor();

  // Work / Personal context lens filter on Today (resets back to All afterwards)
  await page.locator('[data-testid="lens-work"]').click();
  await page.locator('dp-task-card', { hasText: 'Design sync' }).waitFor({ state: 'visible' });
  await page.locator('dp-task-card', { hasText: 'Book family flight' }).waitFor({ state: 'hidden' });
  await page.locator('[data-testid="lens-hidden-hint"]').waitFor({ state: 'visible' });
  await page.locator('[data-testid="lens-personal"]').click();
  await page.locator('dp-task-card', { hasText: 'Book family flight' }).waitFor({ state: 'visible' });
  await page.locator('dp-task-card', { hasText: 'Design sync' }).waitFor({ state: 'hidden' });
  await page.locator('[data-testid="lens-all"]').click();
  await page.locator('dp-task-card', { hasText: 'Design sync' }).waitFor({ state: 'visible' });
  await page.locator('dp-task-card', { hasText: 'Book family flight' }).waitFor({ state: 'visible' });

  // Single Daily Spotlight (Main event) + Waiting On state & Unblock
  await designCard.locator('[data-testid="card-more-btn"]').click();
  await designCard.locator('[data-testid="spotlight-btn"]').click();
  await page.locator('[data-testid="spotlight-section"]').getByText('Design sync').waitFor();
  assert.equal(await page.locator('dp-task-card', { hasText: 'Design sync' }).count(), 1, 'Spotlight moves card without duplicating');
  await noOverflow(page, 'Today spotlight (390px)');
  await designCard.locator('[data-testid="spotlight-btn"]').click();
  await page.locator('[data-testid="spotlight-section"]').waitFor({ state: 'hidden' });

  const familyCard = page.locator('dp-task-card', { hasText: 'Book family flight' });
  await familyCard.getByRole('button', { name: 'Edit Book family flight' }).click();
  await familyCard.getByLabel('Waiting on').fill('Airline confirmation');
  await familyCard.getByRole('button', { name: 'Save changes' }).click();
  await page.locator('[data-testid="waiting-section"]').waitFor({ state: 'visible' });
  await page.locator('[data-testid="waiting-section-toggle"]').click();
  await page.locator('[data-testid="waiting-section"] [data-testid="waiting-badge"]', { hasText: 'Waiting: Airline confirmation' }).waitFor();
  await page.locator('[data-testid="waiting-section"] [data-testid="unblock-btn"]').click();
  await page.locator('[data-testid="waiting-section"]').waitFor({ state: 'hidden' });
  await page.locator('[data-category="family"]').getByText('Book family flight').waitFor();

  // Morning Kickoff & Evening Shutdown ("First thing tomorrow" handoff)
  await page.locator('[data-testid="open-kickoff-btn"]').click();
  const kickoffDialog = page.locator('[data-testid="morning-kickoff-dialog"]');
  await kickoffDialog.waitFor({ state: 'visible' });
  const kickoffMobileBox = await kickoffDialog.locator('.kickoff-modal-box').boundingBox();
  assert.ok(kickoffMobileBox && kickoffMobileBox.width >= 388 && kickoffMobileBox.height >= 842, 'Morning kickoff fills 390px viewport');
  await noOverflow(page, 'Morning kickoff (390px)');
  // Switch between Buckets and Plan panes on mobile
  await kickoffDialog.locator('[data-testid="kickoff-mobile-tab-plan"]').click();
  await kickoffDialog.locator('[data-testid="kickoff-plan-rail"]').waitFor({ state: 'visible' });
  await noOverflow(page, 'Morning kickoff plan pane (390px)');
  await kickoffDialog.locator('[data-testid="kickoff-mobile-tab-buckets"]').click();
  // Filters stay folded on phones; "Next" leads to the last step, which has "Start my day"
  assert.equal(await kickoffDialog.locator('[data-testid="kickoff-lens-all"]').isVisible(), false);
  await kickoffDialog.locator('[data-testid="kickoff-filters-toggle"]').click();
  await kickoffDialog.locator('[data-testid="kickoff-lens-all"]').waitFor({ state: 'visible' });
  await noOverflow(page, 'Morning kickoff filters (390px)');
  await kickoffDialog.locator('[data-testid="kickoff-next-btn"]').click();
  await kickoffDialog.getByRole('button', { name: 'Start my day' }).click();
  await kickoffDialog.waitFor({ state: 'hidden' });

  // Desktop full-screen Morning Kickoff workspace: category cards, lens, group by goal, search, pull & remove
  await page.setViewportSize({ width: 1280, height: 800 });
  // Ensure we have both a Work and Personal bucket task to verify holistic view & lens filtering
  await openAddPopup();
  await titleInput.fill('Kickoff personal errand');
  await addDialog.getByLabel('Category').selectOption('errands');
  await addBtn.click();
  await addDialog.waitFor({ state: 'hidden' });
  await openAddPopup();
  await titleInput.fill('Kickoff work item');
  await addDialog.getByLabel('Category').selectOption('work');
  await addBtn.click();
  await addDialog.waitFor({ state: 'hidden' });

  await page.locator('[data-testid="open-kickoff-btn"]').click();
  await kickoffDialog.waitFor({ state: 'visible' });
  const kickoffDeskBox = await kickoffDialog.locator('.kickoff-modal-box').boundingBox();
  assert.ok(kickoffDeskBox && kickoffDeskBox.width >= 1278 && kickoffDeskBox.height >= 798, 'Morning kickoff fills 1280x800 viewport');
  await noOverflow(page, 'Morning kickoff (1280px)');
  assert.ok((await kickoffDialog.locator('[data-testid="kickoff-cat-card"]').count()) >= 2, 'Multiple category bucket cards visible');
  assert.equal(await kickoffDialog.locator('[data-testid="kickoff-leftovers-pane"]').isVisible(), false, 'phone-only step stays hidden on desktop');

  // Lens filtering inside kickoff modal
  await kickoffDialog.locator('[data-testid="kickoff-lens-work"]').click();
  await kickoffDialog.locator('[data-testid="kickoff-bucket-item"]', { hasText: 'Kickoff work item' }).waitFor({ state: 'visible' });
  await kickoffDialog.locator('[data-testid="kickoff-bucket-item"]', { hasText: 'Kickoff personal errand' }).waitFor({ state: 'hidden' });
  await kickoffDialog.locator('[data-testid="kickoff-lens-personal"]').click();
  await kickoffDialog.locator('[data-testid="kickoff-bucket-item"]', { hasText: 'Kickoff personal errand' }).waitFor({ state: 'visible' });
  await kickoffDialog.locator('[data-testid="kickoff-lens-all"]').click();

  // Grouping toggle: By Goal -> By Category
  await kickoffDialog.locator('[data-testid="kickoff-group-goal"]').click();
  await kickoffDialog.locator('[data-testid="kickoff-goal-card"]').first().waitFor({ state: 'visible' });
  await kickoffDialog.locator('[data-testid="kickoff-group-category"]').click();
  await kickoffDialog.locator('[data-testid="kickoff-cat-card"]').first().waitFor({ state: 'visible' });

  // Search filter
  await kickoffDialog.locator('[data-testid="kickoff-bucket-filter"]').fill('Kickoff work item');
  await kickoffDialog.locator('[data-testid="kickoff-bucket-item"]', { hasText: 'Kickoff work item' }).waitFor({ state: 'visible' });
  await kickoffDialog.locator('[data-testid="kickoff-bucket-item"]', { hasText: 'Kickoff personal errand' }).waitFor({ state: 'hidden' });
  await kickoffDialog.locator('[data-testid="kickoff-bucket-filter"]').fill('');

  // Pull from bucket inside kickoff, verify In plan + right rail + Main event star, then remove
  const kickoffWorkCard = kickoffDialog.locator('[data-testid="kickoff-bucket-item"]', { hasText: 'Kickoff work item' });
  await kickoffWorkCard.locator('[data-testid="kickoff-pull-btn"]').click();
  await kickoffWorkCard.locator('[data-testid="kickoff-in-plan-badge"]').waitFor({ state: 'visible' });
  const kickoffPlannedItem = kickoffDialog.locator('[data-testid="kickoff-planned-item"]', { hasText: 'Kickoff work item' });
  await kickoffPlannedItem.waitFor({ state: 'visible' });
  await kickoffPlannedItem.getByRole('button', { name: 'Set Main event Kickoff work item' }).click();
  await kickoffDialog.locator('[data-testid="kickoff-planned-list"]').getByText('Main event set').waitFor({ state: 'visible' });
  await kickoffWorkCard.locator('[data-testid="kickoff-remove-pulled-btn"]').click();
  await kickoffPlannedItem.waitFor({ state: 'hidden' });
  await kickoffWorkCard.locator('[data-testid="kickoff-pull-btn"]').waitFor({ state: 'visible' });

  // Close & clean up test bucket items, then restore 390px viewport
  await kickoffWorkCard.getByRole('button', { name: 'Drop Kickoff work item' }).click();
  await kickoffDialog.locator('[data-testid="kickoff-bucket-item"]', { hasText: 'Kickoff personal errand' }).getByRole('button', { name: 'Drop Kickoff personal errand' }).click();
  await kickoffDialog.getByRole('button', { name: 'Start my day' }).click();
  await kickoffDialog.waitFor({ state: 'hidden' });

  // Today Expand bucket button, Plan -> Buckets page, and Week Plan from buckets
  await openAddPopup();
  await titleInput.fill('Buckets board work task');
  await addDialog.getByLabel('Category').selectOption('work');
  await addBtn.click();
  await addDialog.waitFor({ state: 'hidden' });
  await page.locator('[data-testid="expand-bucket-btn"]').click();
  await kickoffDialog.waitFor({ state: 'visible' });
  await kickoffDialog.getByRole('heading', { name: 'Buckets' }).waitFor();
  await kickoffDialog.locator('[data-testid="kickoff-bucket-item"]', { hasText: 'Buckets board work task' }).waitFor();
  await kickoffDialog.getByRole('button', { name: 'Done', exact: true }).click();
  await kickoffDialog.waitFor({ state: 'hidden' });

  await nav(page, 'Plan');
  await page.locator('[data-testid="plan-tab-buckets"]').click();
  await page.locator('[data-testid="buckets-page"]').waitFor();
  await page.locator('[data-testid="buckets-cat-card"]').first().waitFor();
  await page.locator('[data-testid="buckets-search-input"]').fill('Buckets board work');
  const boardWorkItem = page.locator('[data-testid="buckets-bucket-item"]', { hasText: 'Buckets board work task' });
  await boardWorkItem.waitFor();
  // Edit by clicking title
  await boardWorkItem.getByRole('button', { name: 'Buckets board work task', exact: true }).click();
  await addDialog.waitFor({ state: 'visible' });
  await addDialog.getByRole('textbox', { name: 'Edit task title' }).fill('Buckets board work edited');
  await addDialog.locator('[data-testid="modal-save-btn"]').click();
  await addDialog.waitFor({ state: 'hidden' });
  await page.locator('[data-testid="buckets-search-input"]').fill('');
  const editedBoardItem = page.locator('[data-testid="buckets-bucket-item"]', { hasText: 'Buckets board work edited' });
  await editedBoardItem.waitFor();
  // Add directly inside category card
  const workCatCard = page.locator('[data-testid="buckets-cat-card"][data-cat="work"]');
  await workCatCard.locator('[data-testid="buckets-cat-add-btn"]').click();
  await addDialog.waitFor({ state: 'visible' });
  assert.equal(await addDialog.getByLabel('Category').inputValue(), 'work');
  await titleInput.fill('Added in Work category');
  await addBtn.click();
  await addDialog.waitFor({ state: 'hidden' });
  await workCatCard.locator('[data-testid="buckets-bucket-item"]', { hasText: 'Added in Work category' }).waitFor();
  // Group by Goal then back to Category
  await page.locator('[data-testid="buckets-group-goal"]').click();
  await page.locator('[data-testid="buckets-goal-card"]').first().waitFor();
  await page.locator('[data-testid="buckets-group-category"]').click();
  await page.locator('[data-testid="buckets-cat-card"]').first().waitFor();
  // Inline schedule picker
  await editedBoardItem.locator('[data-testid="buckets-schedule-toggle-btn"]').click();
  await editedBoardItem.locator('[data-testid="buckets-schedule-picker"]').getByRole('button', { name: 'Tomorrow' }).click();
  await page.locator('#toast', { hasText: 'Added' }).waitFor();
  // Clean up test items
  await page.locator('[data-testid="buckets-bucket-item"]', { hasText: 'Added in Work category' }).getByRole('button', { name: 'Drop Added in Work category' }).click();
  await editedBoardItem.getByRole('button', { name: 'Drop Buckets board work edited' }).click();

  // Week: Plan from buckets opens modal anchored to viewed week
  await page.locator('[data-testid="plan-tab-week"]').click();
  await page.getByRole('button', { name: 'Next week' }).click();
  await page.locator('[data-testid="week-plan-from-buckets-btn"]').click();
  await kickoffDialog.waitFor({ state: 'visible' });
  await kickoffDialog.getByRole('heading', { name: 'Plan Week' }).waitFor();
  await kickoffDialog.locator('[data-testid="kickoff-day-2026-11-30"]').waitFor();
  await kickoffDialog.getByRole('button', { name: 'Done', exact: true }).click();
  await kickoffDialog.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Previous week' }).click();

  await nav(page, 'Today');
  await page.setViewportSize({ width: 390, height: 844 });

  await page.locator('[data-testid="open-shutdown-btn"]').click();
  await page.locator('[data-testid="evening-shutdown-dialog"]').waitFor({ state: 'visible' });
  await page.locator('[data-testid="first-thing-tomorrow-input"]').fill('Draft Q1 roadmap outline');
  await page.locator('[data-testid="complete-shutdown-btn"]').click();
  await page.locator('[data-testid="evening-shutdown-dialog"]').waitFor({ state: 'hidden' });
  await page.locator('#toast', { hasText: 'Day wrapped up — enjoy your evening.' }).waitFor();
  await page.locator('[data-testid="open-shutdown-btn"]', { hasText: 'Wrapped ✓' }).waitFor();

  await page.getByRole('button', { name: 'Next day' }).click();
  await page.locator('[data-testid="morning-handoff-banner"]').getByText('Draft Q1 roadmap outline').waitFor();
  await page.getByRole('button', { name: 'Back to today →' }).click();
  await page.getByRole('heading', { name: 'Today, Nov 25' }).waitFor();

  // Expanded recurrence: create Weekly task and verify next occurrence spawns on complete
  await openAddPopup();
  await titleInput.fill('Weekly sync prep');
  await addDialog.getByRole('button', { name: 'Set date to selected day' }).click();
  await addDialog.locator('[data-testid="recurrence-select"]').selectOption('weekly');
  await addBtn.click();
  await addDialog.waitFor({ state: 'hidden' });
  const weeklyCard = page.locator('dp-task-card', { hasText: 'Weekly sync prep' });
  await weeklyCard.locator('[data-testid="recurrence-badge"]', { hasText: '↻ Weekly' }).waitFor();
  await weeklyCard.getByRole('button', { name: 'Complete Weekly sync prep' }).click();
  await page.locator('#toast', { hasText: 'Next weekly task created' }).waitFor();

  // 6. Automatic daily carry-forward: create pending task on Yesterday, reload, assert auto-carried to Today with ↻ 1
  await page.getByRole('button', { name: 'Previous day' }).click();
  await page.getByRole('heading', { name: 'Tuesday, November 24' }).waitFor();
  await openAddPopup();
  await page.keyboard.press('Escape');
  await addDialog.waitFor({ state: 'hidden' });
  await openAddPopup();
  await titleInput.fill('Pay electric bill');
  await addDialog.getByRole('button', { name: 'Set date to selected day' }).click();
  await addBtn.click();
  await addDialog.waitFor({ state: 'hidden' });
  await page.getByText('Pay electric bill').waitFor();

  await page.reload();
  await page.getByRole('heading', { name: 'Today, Nov 25' }).waitFor();
  await page.locator('dp-task-card', { hasText: 'Pay electric bill' }).waitFor();
  await page
    .locator('dp-task-card', { hasText: 'Pay electric bill' })
    .locator('[data-testid="rollover-badge"]', { hasText: '↻ 1' })
    .waitFor();

  // Roll 'Pay electric bill' over twice more to reach ↻ 3 and verify Stuck + Unstick flow
  const electricCard = page.locator('dp-task-card', { hasText: 'Pay electric bill' });
  for (const nextCount of [2, 3]) {
    await electricCard.getByRole('button', { name: 'Edit Pay electric bill' }).click();
    await electricCard.getByLabel('Edit task date').fill('2026-11-24');
    await electricCard.getByRole('button', { name: 'Save changes' }).click();
    await electricCard.waitFor({ state: 'hidden' });
    await page.reload();
    await page.getByRole('heading', { name: 'Today, Nov 25' }).waitFor();
    await electricCard.locator('[data-testid="rollover-badge"]', { hasText: `↻ ${nextCount}` }).waitFor();
  }
  await electricCard.locator('[data-testid="unstick-btn"]').click();
  await electricCard.locator('[data-testid="unstick-panel"]').waitFor({ state: 'visible' });
  await noOverflow(page, 'Unstick panel (390px)');
  await electricCard.locator('[data-testid="unstick-step-input"]').fill('Log into utility portal');
  await electricCard.locator('[data-testid="unstick-step-submit"]').click();
  await electricCard.getByText('0/1 steps').waitFor();

  // 7. Habits from Today + Daily Note with XSS payload + reload persistence
  const habitsBoxMobile = await page.locator('[data-testid="habits-card"]').boundingBox();
  const noteBoxMobile = await page.locator('[data-testid="daily-note-card"]').boundingBox();
  const dailyPlanBoxMobile = await page.locator('[data-testid="daily-plan-panel"]').boundingBox();
  assert.ok(
    habitsBoxMobile && dailyPlanBoxMobile && habitsBoxMobile.y + habitsBoxMobile.height <= dailyPlanBoxMobile.y,
    'Daily habits strip renders above Daily plan on mobile',
  );
  assert.ok(
    dailyPlanBoxMobile && noteBoxMobile && dailyPlanBoxMobile.y + dailyPlanBoxMobile.height <= noteBoxMobile.y,
    'Daily plan renders above Daily note on mobile',
  );
  await page.getByRole('button', { name: 'Add a habit' }).click();
  await page.getByRole('textbox', { name: 'New habit name' }).fill('Morning walk');
  await page.locator('[data-testid="habits-card"] button[type="submit"]').click();
  await page.getByRole('button', { name: 'Habit Morning walk' }).click();
  await page.locator('[data-testid="habits-card"]', { hasText: '1-day streak' }).waitFor();

  // Flexible weekly habit target (Gym 4x/wk)
  await page.locator('[data-testid="habits-card"]').getByRole('button', { name: '+ Habit' }).click();
  await page.getByRole('textbox', { name: 'New habit name' }).fill('Gym');
  await page.locator('[data-testid="new-habit-target"]').selectOption('4');
  await page.locator('[data-testid="habits-card"] button[type="submit"]').click();
  await page.getByRole('button', { name: 'Habit Gym' }).click();
  await page.locator('[data-testid="habits-card"]', { hasText: '1/4 wk' }).waitFor();

  const note = page.getByRole('textbox', { name: 'Note for this day' });
  await note.fill('<img src=x onerror="window.__xss=1">');
  await page.clock.runFor(500);
  await page.locator('[data-testid="note-status"]', { hasText: 'Saved' }).waitFor();

  await page.screenshot({ path: path.join(OUT, 'today.png'), fullPage: true });
  await page.reload();
  await page.getByRole('heading', { name: 'Today, Nov 25' }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Note for this day' }).inputValue(), '<img src=x onerror="window.__xss=1">');
  assert.equal(await page.evaluate(() => window.__xss), undefined);
  await page.locator('dp-task-card', { hasText: 'Design sync' }).locator('[data-testid="pomodoro-pill"]', { hasText: 'P1' }).waitFor();
  await page.locator('dp-task-card', { hasText: 'Design sync' }).locator('[data-testid="pomodoro-pill"]', { hasText: 'P2' }).waitFor();

  // 8. Plan -> Week view: Unfinished bucket tray, add goal, move task with arrow button, check overflow
  await nav(page, 'Plan');
  await page.locator('[data-testid="week-goals"]').waitFor();
  await page.locator('[data-testid="week-bucket-toggle"]').click(); // folded by default on phones
  await page.locator('[data-testid="week-undated"]').getByText('Fix garage door').waitFor();
  await page.getByRole('textbox', { name: 'New weekly goal' }).fill('Finish Q4 launch');
  await page.locator('[data-testid="week-goals"] button[type="submit"]').click();
  await page.getByText('Finish Q4 launch').waitFor();
  await page.locator('[data-testid="week-goals"] [data-testid="goal-link-tasks-btn"]').first().click();
  await page.locator('[data-testid="goal-link-panel"] [data-testid="goal-child-task-input"]').fill('Draft launch checklist');
  await page.locator('[data-testid="goal-link-panel"] [data-testid="goal-child-task-submit"]').click();
  await page.locator('[data-testid="goal-link-panel"]').getByRole('button', { name: 'Done' }).click();
  await page.locator('[data-testid="week-undated"]').getByText('Draft launch checklist').waitFor();
  await page.locator('[data-testid="week-goals"] [data-testid="goal-progress-badge"]', { hasText: '0/1 tasks' }).waitFor();
  await page.getByRole('button', { name: 'Move Pay electric bill later' }).click();
  await page.locator('[data-week-day="2026-11-26"]').getByText('Pay electric bill').waitFor();
  await noOverflow(page, 'Week (390px)');
  await page.screenshot({ path: path.join(OUT, 'week.png'), fullPage: true });

  // 9. Plan -> Month view: Annual & Quarterly Compass, add goals, Goal->Bucket link, select date, Move, Open day
  await page.locator('[data-testid="plan-tab-month"]').click();
  await page.locator('[data-testid="year-quarter-compass"]').getByText('2026 Annual themes').waitFor();
  await page.locator('[data-testid="year-quarter-compass"]').getByText('Q4 2026 outcomes').waitFor();
  await page.getByRole('textbox', { name: 'New annual goal' }).fill('Ship calm tools');
  await page.locator('[data-testid="year-goals"] button[type="submit"]').click();
  await page.locator('[data-testid="year-goals"]').getByText('Ship calm tools').waitFor();
  await page.getByRole('textbox', { name: 'New quarterly goal' }).fill('Reach 100 focus hours');
  await page.locator('[data-testid="quarter-parent-select"]').selectOption({ label: 'Ship calm tools' });
  await page.locator('[data-testid="quarter-goals"] button[type="submit"]').click();
  await page.locator('[data-testid="quarter-goals"]').getByText('Reach 100 focus hours').waitFor();
  await page.locator('[data-testid="quarter-goals"] [data-testid="goal-link-tasks-btn"]').first().click();
  await page.locator('[data-testid="goal-link-panel"] [data-testid="goal-child-task-input"]').fill('Protect morning deep work');
  await page.locator('[data-testid="goal-link-panel"] [data-testid="goal-child-task-submit"]').click();
  await page.locator('[data-testid="goal-link-panel"]').getByRole('button', { name: 'Done' }).click();
  await page.locator('[data-testid="quarter-goals"] [data-testid="goal-progress-badge"]', { hasText: '0/1 tasks' }).waitFor();
  await page.locator('[data-testid="year-goals"] [data-testid="goal-progress-badge"]', { hasText: '0/1 tasks' }).waitFor();
  await page.locator('[data-testid="month-goals"]').waitFor();
  await page.getByRole('textbox', { name: 'New monthly goal' }).fill('Close November sprint');
  await page.locator('[data-testid="month-goals"] button[type="submit"]').click();
  await page.getByText('Close November sprint').waitFor();
  await page.locator('[data-month-day="2026-11-26"]').click();
  await page.locator('[data-testid="month-inspector"]').getByText('Pay electric bill').waitFor();
  await page.getByRole('button', { name: 'Move Pay electric bill' }).click();
  await page.getByLabel('Move Pay electric bill to date').fill('2026-11-27');
  await page.locator('[data-month-day="2026-11-27"]').click();
  await page.locator('[data-testid="month-inspector"]').getByText('Pay electric bill').waitFor();
  await noOverflow(page, 'Month (390px)');
  await page.getByRole('button', { name: 'Open day →' }).click();
  await page.getByRole('heading', { name: 'Friday, November 27' }).waitFor();

  // 9b. Monthly recurring bucket tasks for next month appear only in next month's Bucket, not current month
  await page.getByRole('button', { name: 'Back to today →' }).click();
  await page.getByRole('heading', { name: 'Today, Nov 25' }).waitFor();

  // Create a recurring bucket task for Next month (Dec 2026) directly from Today (Nov 25)
  await openAddPopup();
  await titleInput.fill('Pay HOA');
  await catSelect.selectOption('finance');
  await addDialog.locator('[data-testid="recurrence-select"]').selectOption('monthly');
  await addDialog.locator('[data-testid="next-month-btn"]').click();
  await addDialog.locator('[data-testid="monthly-preview"]', { hasText: 'Dec - Pay HOA' }).waitFor();
  await addBtn.click();
  await addDialog.waitFor({ state: 'hidden' });
  await page.locator('#toast', { hasText: 'Scheduled for Dec 2026 Bucket.' }).waitFor();
  assert.equal(
    await page.locator('[data-testid="bucket-panel"]', { hasText: 'Dec - Pay HOA' }).count(),
    0,
    'next-month recurring task must not appear in current month Bucket',
  );

  // Create a current-month recurring bucket task, complete it, and verify spawned Dec task stays out of Nov Bucket
  await openAddPopup();
  await titleInput.fill('Pay water bill');
  await catSelect.selectOption('finance');
  await addDialog.locator('[data-testid="recurrence-select"]').selectOption('monthly');
  await addDialog.locator('[data-testid="monthly-preview"]', { hasText: 'Nov - Pay water bill' }).waitFor();
  await addBtn.click();
  await addDialog.waitFor({ state: 'hidden' });
  await page.locator('[data-bucket-category="finance"]').getByText('Nov - Pay water bill').waitFor();
  await page
    .locator('[data-bucket-category="finance"]')
    .getByRole('button', { name: 'Nov - Pay water bill', exact: true })
    .click();
  await addDialog.waitFor();
  await addDialog.locator('[data-testid="modal-complete-btn"]').click();
  await addDialog.waitFor({ state: 'hidden' });
  await page.locator('#toast', { hasText: 'Dec - Pay water bill' }).waitFor();
  assert.equal(
    await page.locator('[data-testid="bucket-panel"]', { hasText: 'Dec - Pay water bill' }).count(),
    0,
    'spawned next-month recurring task must not appear in current month Bucket',
  );

  // Week view in current month must also exclude next-month recurring bucket tasks
  await nav(page, 'Plan');
  await page.locator('[data-testid="plan-tab-week"]').click();
  await page.locator('[data-testid="week-bucket-toggle"]').click();
  assert.equal(
    await page.locator('[data-testid="week-undated"]', { hasText: 'Dec - Pay HOA' }).count(),
    0,
    'Week Bucket tray hides next-month recurring tasks in current month',
  );
  assert.equal(
    await page.locator('[data-testid="week-undated"]', { hasText: 'Dec - Pay water bill' }).count(),
    0,
    'Week Bucket tray hides spawned next-month recurring task in current month',
  );

  // Navigate to next month (Dec 2026) -> both Dec recurring tasks appear in Bucket
  await page.locator('[data-testid="plan-tab-month"]').click();
  await page.getByRole('button', { name: 'Next month' }).click();
  await page.getByRole('heading', { name: 'December 2026' }).waitFor();
  await page.getByRole('button', { name: 'Open day →' }).click();
  await page.getByRole('heading', { name: 'Tuesday, December 1' }).waitFor();
  await page.locator('[data-bucket-category="finance"]').getByText('Dec - Pay HOA').waitFor();
  await page.locator('[data-bucket-category="finance"]').getByText('Dec - Pay water bill').waitFor();

  // Navigate back to Today (Nov 25) -> Dec tasks disappear from current month Bucket again
  await page.getByRole('button', { name: 'Back to today →' }).click();
  await page.getByRole('heading', { name: 'Today, Nov 25' }).waitFor();
  assert.equal(
    await page.locator('[data-testid="bucket-panel"]', { hasText: 'Dec - Pay HOA' }).count(),
    0,
    'Dec - Pay HOA stays hidden after returning to Nov',
  );
  assert.equal(
    await page.locator('[data-testid="bucket-panel"]', { hasText: 'Dec - Pay water bill' }).count(),
    0,
    'Dec - Pay water bill stays hidden after returning to Nov',
  );

  // 9c. Plan -> Goals view: Goal Tree & unified Goal Builder popup
  await nav(page, 'Plan');
  await page.locator('[data-testid="plan-tab-goals"]').click();
  await page.locator('[data-testid="goals-tree-panel"]').getByRole('heading', { name: 'Goal Tree' }).waitFor();
  await page.locator('[data-testid="goal-tree-selector"]').selectOption({ label: '2026: Ship calm tools' });
  await page.locator('[data-testid="goal-subtree-view"]').getByText('Reach 100 focus hours').first().waitFor();
  await page.locator('[data-testid="goal-tree-summary"]', { hasText: '0 done · 1 remaining tasks' }).waitFor();
  await page.locator('[data-testid="goal-tree-filter-done"]').click();
  await page.locator('[data-testid="goal-subtree-view"]').getByText('No completed items in this subtree.').waitFor();
  await page.locator('[data-testid="goal-tree-filter-open"]').click();
  await page.locator('[data-testid="goal-subtree-view"]').getByText('Reach 100 focus hours').first().waitFor();
  await page.locator('[data-testid="goal-tree-filter-all"]').click();
  await noOverflow(page, 'Goals Tree (390px)');

  // Unified Goal Builder popup: create Annual -> Quarterly -> Monthly + starter Task in one save
  await page.locator('[data-testid="open-goal-builder-btn"]').click();
  const gbDialog = page.locator('[data-testid="goal-builder-dialog"]');
  await gbDialog.waitFor({ state: 'visible' });
  await noOverflow(page, 'Goal Builder (390px)');
  await gbDialog.locator('[data-testid="gb-annual-select"]').selectOption('__new__');
  await gbDialog.locator('[data-testid="gb-annual-input"]').fill('Health 2027');
  await gbDialog.locator('[data-testid="gb-quarter-select"]').selectOption('__new__');
  await gbDialog.locator('[data-testid="gb-quarter-input"]').fill('Q1 checkups');
  await gbDialog.locator('[data-testid="gb-month-select"]').selectOption('__new__');
  await gbDialog.locator('[data-testid="gb-month-input"]').fill('Jan exams');
  await gbDialog.locator('[data-testid="gb-tasks-input"]').fill('Book annual physical');
  await gbDialog.locator('[data-testid="gb-save-btn"]').click();
  await gbDialog.waitFor({ state: 'hidden' });
  await page.locator('#toast', { hasText: 'Saved 3 goals and 1 task.' }).waitFor();
  await page.locator('[data-testid="goal-tree-selector"]').selectOption('');
  await page.locator('[data-testid="goal-subtree-view"]').getByText('Health 2027').waitFor();
  await page.locator('[data-testid="goal-subtree-view"]').getByText('Q1 checkups').waitFor();
  await page.locator('[data-testid="goal-subtree-view"]').getByText('Jan exams').waitFor();
  await page.locator('[data-testid="goal-subtree-view"]').getByText('Book annual physical').waitFor();
  const headings = page.locator('[data-testid="goal-subtree-view"] [data-testid="goal-tree-node-heading"]');
  const headingCount = await headings.count();
  assert.ok(headingCount >= 3, 'Expected at least 3 visible Goal Tree headings');
  for (let i = 0; i < headingCount; i++) {
    const box = await headings.nth(i).boundingBox();
    assert.ok(box && box.width >= 180, `Goal Tree heading #${i} width (${box?.width}px) is too narrow on 390px mobile`);
  }
  const janGoalBox = await page.locator('[data-testid="goal-subtree-view"]').getByRole('checkbox', { name: 'Toggle goal Jan exams' }).boundingBox();
  const physicalTaskBox = await page.locator('[data-testid="goal-subtree-view"]').getByRole('checkbox', { name: 'Toggle task Book annual physical' }).boundingBox();
  assert.ok(
    janGoalBox && physicalTaskBox && physicalTaskBox.x > janGoalBox.x,
    `Expected task checkbox (x=${physicalTaskBox?.x}) to be indented right of parent goal checkbox (x=${janGoalBox?.x})`,
  );
  await noOverflow(page, 'Goals Tree with subtree (390px)');
  await page.screenshot({ path: path.join(OUT, 'goals-mobile.png'), fullPage: true });

  // 9d. Future-goal task is deferred from active Bucket into collapsed Upcoming card on Today
  await page.locator('[data-testid="open-goal-builder-btn"]').click();
  await gbDialog.waitFor({ state: 'visible' });
  await gbDialog.getByLabel('Annual theme year', { exact: true }).selectOption('2027');
  await gbDialog.getByLabel('Quarter', { exact: true }).selectOption('1');
  await gbDialog.getByLabel('Month', { exact: true }).selectOption('1');
  await gbDialog.locator('[data-testid="gb-annual-select"]').selectOption('__new__');
  await gbDialog.locator('[data-testid="gb-annual-input"]').fill('Finance 2027');
  await gbDialog.locator('[data-testid="gb-quarter-select"]').selectOption('__new__');
  await gbDialog.locator('[data-testid="gb-quarter-input"]').fill('Tax season');
  await gbDialog.locator('[data-testid="gb-month-select"]').selectOption('__new__');
  await gbDialog.locator('[data-testid="gb-month-input"]').fill('Jan prep');
  await gbDialog.locator('[data-testid="gb-tasks-input"]').fill('File 2027 taxes');
  await gbDialog.locator('[data-testid="gb-task-target-hint"]', { hasText: 'appears in Bucket starting Jan 2027' }).waitFor();
  await gbDialog.locator('[data-testid="gb-save-btn"]').click();
  await gbDialog.waitFor({ state: 'hidden' });
  await page.locator('#toast', { hasText: 'Upcoming · starts Jan 2027' }).waitFor();

  await nav(page, 'Today');
  await page.getByRole('heading', { name: 'Today, Nov 25' }).waitFor();
  assert.equal(
    await page.locator('[data-testid="bucket-panel"]', { hasText: 'File 2027 taxes' }).count(),
    0,
    'future-goal task must not appear in current active Bucket',
  );
  const upcomingToggle = page.locator('[data-testid="upcoming-bucket-toggle"]');
  await upcomingToggle.waitFor({ state: 'visible' });
  assert.equal(await upcomingToggle.getAttribute('aria-expanded'), 'true', 'Upcoming starts expanded');
  await page.locator('[data-testid="upcoming-bucket-list"]').getByText('File 2027 taxes').waitFor();
  await page.locator('[data-testid="upcoming-bucket-list"] [data-testid="upcoming-period-badge"]', { hasText: 'Starts Jan 2027' }).first().waitFor();
  await noOverflow(page, 'Today with Upcoming expanded (390px)');
  await upcomingToggle.click();
  await page.locator('[data-testid="upcoming-bucket-toggle"][aria-expanded="false"]').waitFor();

  // 10. Review view: SVG chart, categories, reflection persistence
  await nav(page, 'Review');
  await page.getByRole('heading', { name: 'Weekly Review' }).waitFor();
  await page.locator('[data-testid="review-takeaway"]').waitFor();
  await page.locator('[data-testid="review-details-toggle"]').click();
  await page.locator('.bar-focus').first().waitFor();
  await page.locator('[data-testid="peak-hours-card"]').waitFor();
  await page.locator('[data-testid="peak-hours-badge"]', { hasText: 'Peak:' }).waitFor();
  await page.locator('[data-testid="category-breakdown"]').waitFor();
  await page.locator('[data-testid="review-stuck-tasks"]').getByText('Pay electric bill').waitFor();
  await page.locator('[data-testid="review-stuck-tasks"]').getByText('↻ 3').waitFor();
  await page.locator('table').getByText('1/4').waitFor();
  await page.locator('[data-testid="review-focus-log"]').getByText('Review Q4 mockups').waitFor();
  await page.locator('[data-testid="copy-weekly-summary-btn"]').click();
  await page.locator('#toast', { hasText: 'Copied weekly summary.' }).waitFor();
  await page.getByRole('textbox', { name: 'What went well' }).fill('Shipped daily planner MVP');
  await page.clock.runFor(500);
  await page.locator('[data-testid="reflection-status"]', { hasText: 'Saved' }).waitFor();
  await noOverflow(page, 'Review (390px)');
  await page.screenshot({ path: path.join(OUT, 'review.png'), fullPage: true });
  await page.locator('[data-testid="review-mode-year"]').click();
  await page.locator('[data-testid="year-review-panel"]').getByRole('heading', { name: '2026 Year in Review' }).waitFor();
  const triageKeepBtn = page.locator('[data-testid="year-bucket-triage"]').getByRole('button', { name: 'Keep' }).first();
  await triageKeepBtn.waitFor();
  const triageBefore = await page.locator('[data-testid="year-bucket-triage"]').getByRole('button', { name: 'Keep' }).count();
  await triageKeepBtn.click();
  await page.locator('[data-testid="year-bucket-triage"]').getByRole('heading', { name: `Clean slate: Bucket triage (${triageBefore - 1})` }).waitFor();
  await page.locator('[data-testid="year-triage-board-btn"]').click();
  await page.locator('[data-testid="morning-kickoff-dialog"]').waitFor({ state: 'visible' });
  await page.locator('[data-testid="morning-kickoff-dialog"]').getByRole('heading', { name: 'Bucket Triage' }).waitFor();
  await page.locator('[data-testid="morning-kickoff-dialog"]').getByRole('button', { name: 'Close ritual dialog' }).click();
  await page.locator('[data-testid="morning-kickoff-dialog"]').waitFor({ state: 'hidden' });
  await page.getByRole('textbox', { name: 'New next-year theme' }).fill('Build deep focus habits');
  await page.locator('[data-testid="new-year-reset-goals"] button[type="submit"]').first().click();
  await page.locator('[data-testid="new-year-reset-goals"]').getByText('Build deep focus habits').first().waitFor();
  await page.locator('[data-testid="copy-year-summary-btn"]').click();
  await page.locator('#toast', { hasText: 'Copied year-in-review summary.' }).waitFor();
  await noOverflow(page, 'Year in Review (390px)');
  await page.locator('[data-testid="review-mode-weekly"]').click();
  await page.reload();
  await page.getByRole('heading', { name: 'Weekly Review' }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'What went well' }).inputValue(), 'Shipped daily planner MVP');

  // 10b. Global Search & Command Palette (/ and Ctrl+K)
  const palette = page.locator('[data-testid="command-palette"]');
  // Search button is accessible in the persistent header even outside Today (currently on Review)
  await page.locator('[data-testid="open-command-palette-btn"]').click();
  await palette.waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await palette.waitFor({ state: 'hidden' });
  await page.keyboard.press('/');
  await palette.waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await palette.waitFor({ state: 'hidden' });
  await page.keyboard.press('Control+k');
  await palette.waitFor({ state: 'visible' });
  await noOverflow(page, 'Command palette (390px)');
  const paletteInput = page.locator('[data-testid="command-palette-input"]');
  await paletteInput.fill('mockups');
  await palette.locator('[data-testid="palette-hit-focus"]', { hasText: 'Review Q4 mockups' }).waitFor();
  await paletteInput.fill('calm tools');
  await palette.locator('[data-testid="palette-hit-goal"]', { hasText: 'Ship calm tools' }).waitFor();
  await paletteInput.fill('Call dentist');
  await palette.locator('[data-testid="palette-add-bucket"]').click();
  await palette.waitFor({ state: 'hidden' });
  await page.locator('#toast', { hasText: 'Added to Bucket.' }).waitFor();
  await page.keyboard.press('Control+k');
  await palette.waitFor({ state: 'visible' });
  await palette.getByRole('option', { name: /Go to Today/ }).click();
  await palette.waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: 'Today, Nov 25' }).waitFor();
  // Typing '/' inside an input must not open the command palette
  const inlineInput = page.locator('[data-testid="inline-quick-add-input"]');
  await inlineInput.focus();
  await page.keyboard.type('A/B');
  assert.equal(await inlineInput.inputValue(), 'A/B');
  assert.equal(await palette.isVisible(), false);
  await inlineInput.fill('');
  await page.locator('[data-testid="open-command-palette-btn"]').click();
  await palette.waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await palette.waitFor({ state: 'hidden' });

  // 11. Settings -> Data view: theme switch, both .ics downloads, backup, erase, bad backup refusal, restore
  await nav(page, 'Settings');
  await noOverflow(page, 'Settings Data (390px)');
  await page.getByRole('combobox', { name: 'Theme' }).selectOption('dark');
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark');
  await page.getByRole('combobox', { name: 'Theme' }).selectOption('system');
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), null);

  await page.locator('[data-testid="daily-focus-target-select"]').selectOption('0');
  await nav(page, 'Today');
  await page.getByRole('heading', { name: 'Today, Nov 25' }).waitFor();
  assert.equal(await page.locator('[data-testid="daily-focus-target"]').count(), 0, 'Deep-work meter hides when Off');
  await nav(page, 'Settings');
  await page.locator('[data-testid="daily-focus-target-select"]').selectOption('6');
  await nav(page, 'Today');
  await page.getByRole('heading', { name: 'Today, Nov 25' }).waitFor();
  await page.locator('[data-testid="daily-focus-target"]', { hasText: '4/6 deep work' }).waitFor();
  assert.equal(await page.locator('[data-testid="daily-focus-target"]').getAttribute('data-met'), 'false');
  await nav(page, 'Settings');
  await page.locator('[data-testid="daily-focus-target-select"]').selectOption('4');
  assert.equal(await page.getByLabel('Weekly target for Gym').inputValue(), '4');
  await page.getByLabel('Weekly target for Gym').selectOption('3');
  assert.equal(await page.getByLabel('Weekly target for Gym').inputValue(), '3');

  // Checklist Templates: create template in Data, use on Today, verify steps
  const tplCard = page.locator('[data-testid="templates-card"]');
  await tplCard.getByLabel('New template title').fill('Release checklist');
  await tplCard.getByLabel('Template steps').fill('Run tests\nTag release');
  await tplCard.getByRole('button', { name: 'Save template' }).click();
  await tplCard.getByText('Release checklist').waitFor();
  await tplCard.getByText('2 steps').waitFor();
  await tplCard.getByRole('button', { name: 'Use today' }).click();
  await page.locator('#toast', { hasText: 'Created “Release checklist” from template.' }).waitFor();

  const [remDl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Reminder calendar (.ics)' }).click(),
  ]);
  assert.equal(remDl.suggestedFilename(), 'daily-planner-reminders.ics');

  const [schedDl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export schedule (.ics)' }).click(),
  ]);
  assert.equal(schedDl.suggestedFilename(), 'daily-planner-schedule.ics');
  const schedPath = path.join(OUT, schedDl.suggestedFilename());
  await schedDl.saveAs(schedPath);
  const schedText = fs.readFileSync(schedPath, 'utf8');
  assert.match(schedText, /DTSTART:20261125T090000/);
  assert.match(schedText, /SUMMARY:Ship Q4\\; budget\\, plan/);

  const [bakDl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download backup' }).click(),
  ]);
  assert.equal(bakDl.suggestedFilename(), 'daily-planner-2026-11-25.json');
  const bakPath = path.join(OUT, bakDl.suggestedFilename());
  await bakDl.saveAs(bakPath);

  await page.getByRole('button', { name: 'Erase all data' }).click();
  await page.locator('dialog').getByRole('button', { name: 'Erase' }).click();
  await page.getByText('No tasks planned for Today yet.').waitFor();

  await nav(page, 'Settings');
  await page.locator('input[type=file]').setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"app":"wrong"}'),
  });
  await page.locator('#toast', { hasText: 'not a Daily Planner backup' }).waitFor();

  await page.locator('input[type=file]').setInputFiles(bakPath);
  await page.locator('dialog').getByRole('button', { name: 'Replace' }).click();
  await page.getByRole('heading', { name: 'Today, Nov 25' }).waitFor();
  await page.getByText('Ship Q4; budget, plan').waitFor();

  // 12. 320px narrow phone check across all 4 top tabs & sub-tabs + desktop 1280px Command Center verification
  await page.setViewportSize({ width: 320, height: 640 });
  for (const tab of ['Today', 'Plan', 'Review', 'Settings']) {
    await nav(page, tab);
    await noOverflow(page, `${tab} (320px)`);
    if (tab === 'Plan') {
      await page.locator('[data-testid="plan-tab-month"]').click();
      await noOverflow(page, 'Plan Month (320px)');
      await page.locator('[data-testid="plan-tab-buckets"]').click();
      await page.locator('[data-testid="buckets-page"]').waitFor();
      await noOverflow(page, 'Plan Buckets (320px)');
      await page.locator('[data-testid="plan-tab-goals"]').click();
      await page.locator('[data-testid="goals-tree-panel"]').getByRole('heading', { name: 'Goal Tree' }).waitFor();
      await noOverflow(page, 'Plan Goals (320px)');
    }
    if (tab === 'Settings') {
      await page.locator('[data-testid="settings-tab-guide"]').click();
      await page.getByRole('heading', { name: 'How to use Daily Planner' }).waitFor();
      await noOverflow(page, 'Settings Guide (320px)');
    }
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  await nav(page, 'Today');
  await page.locator('.plan-list-grid').first().waitFor();
  assert.equal(
    await page.locator('[data-testid="plan-view-list"]').getAttribute('aria-pressed'),
    'true',
    'Daily plan defaults to List view',
  );
  await page.locator('[data-testid="plan-view-board"]').click();
  await page.locator('.sticky-board-grid').first().waitFor();
  await noOverflow(page, 'Today Desktop Board (1280px)');
  await page.locator('[data-testid="plan-view-list"]').click();
  await page.locator('[data-testid="plan-view-list"][aria-pressed="true"]').waitFor();
  await page.locator('.plan-list-grid').first().waitFor();

  await page.locator('[data-testid="inline-quick-add-input"]').fill('Send weekly status');
  await page.locator('[data-testid="inline-quick-add-form"] button[type="submit"]:not([disabled])').waitFor();
  await page.locator('[data-testid="inline-quick-add-input"]').press('Enter');
  await page.locator('[data-testid="daily-plan-panel"]').getByText('Send weekly status').waitFor();

  await page.locator('dp-task-card', { hasText: 'Design sync' }).locator('[data-testid="pomodoro-pill"]', { hasText: 'P1' }).waitFor();
  await page.locator('dp-task-card', { hasText: 'Design sync' }).locator('[data-testid="pomodoro-pill"]', { hasText: 'P2' }).waitFor();
  await page.locator('[data-testid="today-week-goals"]').getByText('Finish Q4 launch').waitFor();
  await page.locator('[data-testid="today-week-goals"] [data-testid="goal-link-tasks-btn"]').first().click();
  await page.locator('[data-testid="goal-link-panel"] label', { hasText: 'Send weekly status' }).locator('input[type="checkbox"]').check();
  await page.locator('[data-testid="goal-link-panel"]').getByRole('button', { name: 'Done' }).click();
  await page.locator('dp-task-card', { hasText: 'Send weekly status' }).locator('[data-testid="goal-badge"]', { hasText: 'Finish Q4 launch' }).waitFor();
  assert.equal(
    await page.locator('[data-testid="daily-plan-panel"] dp-task-card', { hasText: 'Finish Q4 launch' }).count(),
    1,
    'linking an existing task does not spawn a duplicate card named after the goal',
  );
  const habitsBoxDesktop = await page.locator('[data-testid="habits-card"]').boundingBox();
  const weekGoalsBoxDesktop = await page.locator('[data-testid="today-week-goals"]').boundingBox();
  const noteBoxDesktop = await page.locator('[data-testid="daily-note-card"]').boundingBox();
  const dailyPlanBoxDesktop = await page.locator('[data-testid="daily-plan-panel"]').boundingBox();
  assert.ok(
    habitsBoxDesktop &&
      dailyPlanBoxDesktop &&
      habitsBoxDesktop.y + habitsBoxDesktop.height <= dailyPlanBoxDesktop.y,
    'Daily habits strip renders above Daily plan on desktop',
  );
  assert.ok(
    dailyPlanBoxDesktop &&
      noteBoxDesktop &&
      dailyPlanBoxDesktop.x + dailyPlanBoxDesktop.width <= noteBoxDesktop.x,
    'Daily plan and Daily note render side by side on desktop',
  );
  assert.ok(
    weekGoalsBoxDesktop &&
      noteBoxDesktop &&
      weekGoalsBoxDesktop.y + weekGoalsBoxDesktop.height <= noteBoxDesktop.y,
    'Weekly goals render above Daily note in the right rail on desktop',
  );
  await noOverflow(page, 'Today Desktop (1280px)');
  await page.screenshot({ path: path.join(OUT, 'today-desktop.png'), fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await nav(page, 'Today');

  // 12b. Task start reminders: opt in, banner, snooze, start focus, and system notification
  await context.grantPermissions(['notifications']);
  await nav(page, 'Settings');
  await page.getByLabel('Task start reminders').selectOption('5');
  await page.locator('[data-testid="task-reminder-hint"]', { hasText: 'only appear while the planner is open' }).waitFor();
  await noOverflow(page, 'Settings with task reminders');
  await page.screenshot({ path: path.join(OUT, 'task-reminder-settings.png'), fullPage: true });

  const addTimedTask = async (title, minutesAhead) => {
    const time = await page.evaluate(min => {
      const d = new Date(Math.ceil(Date.now() / 60000) * 60000 + min * 60000);
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }, minutesAhead);
    await page.locator('[data-testid="add-task-fab"]').click();
    const dlg = page.locator('[data-testid="quick-add-dialog"]');
    await dlg.getByRole('textbox').first().fill(title);
    await dlg.getByLabel('Task start time').fill(time);
    await dlg.getByRole('button', { name: 'Add task', exact: true }).click();
    await dlg.waitFor({ state: 'detached' });
  };
  await nav(page, 'Today');
  await addTimedTask('Reminder demo', 20);
  const reminderCard = page.locator('[data-testid="task-reminder"]');
  await page.clock.runFor(60 * 1000);
  assert.equal(await reminderCard.count(), 0, 'No reminder before the lead time');
  await page.clock.runFor(16 * 60 * 1000);
  await reminderCard.getByText('Reminder demo').waitFor();
  await reminderCard.getByText(/^Starts in [345] min/).waitFor();
  await noOverflow(page, 'Task reminder');
  await page.screenshot({ path: path.join(OUT, 'task-reminder.png') });

  await reminderCard.getByRole('button', { name: 'Snooze 10 min' }).click();
  await reminderCard.waitFor({ state: 'detached' });
  await page.clock.runFor(8 * 60 * 1000);
  assert.equal(await reminderCard.count(), 0, 'Snoozed reminder stays away');
  await page.clock.runFor(3 * 60 * 1000);
  await reminderCard.getByRole('button', { name: 'Start focus' }).click();
  await page.locator('[data-testid="start-focus-submit"]').waitFor();
  await page.keyboard.press('Escape');
  await page.clock.runFor(2 * 60 * 1000);
  assert.equal(await reminderCard.count(), 0, 'Handled reminder does not repeat');

  // With the planner in the background it also raises a notification carrying both actions.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.evaluate(() => {
    document.hasFocus = () => false;
    window.__notes = [];
    ServiceWorkerRegistration.prototype.showNotification = async (title, options) => {
      window.__notes.push({ title, options });
    };
  });
  await addTimedTask('Background demo', 3);
  await reminderCard.getByText('Background demo').waitFor();
  await page.waitForFunction(() => window.__notes.length > 0);
  const notes = await page.evaluate(() => window.__notes);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].title, 'Background demo');
  assert.deepEqual(notes[0].options.actions.map(a => a.action), ['focus', 'snooze']);

  // Clicking Snooze on it reaches the app through the Angular service worker's message.
  await page.evaluate(note => {
    navigator.serviceWorker.dispatchEvent(new MessageEvent('message', {
      data: { type: 'NOTIFICATION_CLICK', data: { action: 'snooze', notification: { data: note.options.data } } },
    }));
  }, notes[0]);
  await reminderCard.waitFor({ state: 'detached' });
  await page.locator('#toast', { hasText: 'Snoozed for 10 minutes.' }).waitFor();

  await nav(page, 'Settings');
  await page.getByLabel('Task start reminders').selectOption('');
  await nav(page, 'Today');

  // 13. Angular Service Worker offline reload
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.getByRole('heading', { name: 'Today, Nov 25' }).waitFor();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('heading', { name: 'Today, Nov 25' }).waitFor();
  await context.setOffline(false);

  // 14. Dark mode screenshot (expand bucket so both Daily plan and grouped Unfinished bucket appear)
  const finalBucketToggle = page.locator('[data-testid="bucket-panel"] button[aria-expanded]');
  if ((await finalBucketToggle.getAttribute('aria-expanded')) !== 'true') {
    await finalBucketToggle.click();
  }
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: path.join(OUT, 'today-dark.png'), fullPage: true });
  const manifest = JSON.parse(fs.readFileSync(path.join(DIST_ROOT, 'manifest.webmanifest'), 'utf8'));
  for (const icon of manifest.icons) {
    assert.ok(fs.existsSync(path.join(DIST_ROOT, icon.src)), `${icon.src} missing from dist`);
  }

  assert.deepEqual(errors, [], 'page errors');
  assert.deepEqual(external, [], 'external requests');
  await browser.close();
  server.close();
  console.log('Daily Planner browser E2E + offline test passed.');
})().catch(e => {
  console.error(e);
  process.exit(1);
});
