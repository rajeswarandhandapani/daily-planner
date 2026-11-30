// End-to-end Playwright browser test against production Angular dist/ output. Usage: npm run test:browser
const { chromium } = require('playwright');
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { DIST_ROOT, start } = require('../scripts/serve-dist.cjs');

const PORT = Number(process.env.PORT) || 4184;
const URL = `http://127.0.0.1:${PORT}/`;
const OUT = path.join(__dirname, '..', 'test-output');
const WEDNESDAY = new Date('2026-11-25T09:00:00');

const nav = (page, name) => page.locator('header nav button', { hasText: name }).click();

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
    if (!r.url().startsWith(URL) && !r.url().startsWith('blob:') && !r.url().startsWith('data:')) {
      external.push(r.url());
    }
  });
  await page.clock.install({ time: WEDNESDAY });

  // 1. Load Today
  await page.goto(URL);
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
  const durSelect = addDialog.getByRole('combobox', { name: 'Task duration' });
  const catSelect = addDialog.getByRole('combobox', { name: 'Task category' });
  const highBtn = addDialog.getByRole('button', { name: 'Mark as High priority' });
  const top3Btn = addDialog.getByRole('button', { name: 'Pin as Top 3' });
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
  await page.locator('[data-category="household"] [data-testid="from-bucket-badge"]').waitFor();

  // Expand bucket and multi-select BOTH Family tasks -> "+ Pull selected (2)"
  const bucketToggle = page.locator('[data-testid="bucket-panel"] button[aria-expanded]');
  if ((await bucketToggle.getAttribute('aria-expanded')) !== 'true') {
    await bucketToggle.click();
  }
  await page.locator('[data-bucket-category="household"] [data-testid="in-plan-badge"]').waitFor();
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
  await page.locator('[data-category="household"] article.is-done').waitFor();
  const strikeCss = await page
    .locator('[data-category="household"] .task-title')
    .evaluate(el => getComputedStyle(el).textDecorationLine);
  assert.match(strikeCss, /line-through/, 'completed task title is visibly struck out');
  // Parent still exists in bucket and is now eligible to pull again (no longer In plan)
  await page.getByRole('button', { name: 'Pull Fix kitchen hinge into plan' }).waitFor();

  // Completing the parent via Bucket Edit modal records it as done on Today (deduplicating the linked copy)
  await page.getByRole('button', { name: 'Edit Fix kitchen hinge in bucket' }).click();
  await addDialog.waitFor();
  await addDialog.locator('[data-testid="modal-complete-btn"]').click();
  await addDialog.waitFor({ state: 'hidden' });
  await page.locator('[data-bucket-category="household"]').waitFor({ state: 'hidden' });
  await page.locator('[data-category="household"] article.is-done').waitFor();
  assert.equal(await page.locator('[data-category="household"] dp-task-card').count(), 1, 'no duplicate cards on Today');
  await page.locator('[data-category="household"] [data-testid="completed-badge"]', { hasText: 'Done Nov 25' }).waitFor();

  // Editing, marking complete (with Undo), and deleting an unpulled bucket task via the Edit modal
  await openAddPopup();
  await titleInput.fill('Clean pantry');
  await catSelect.selectOption('household');
  await addBtn.click();
  await addDialog.waitFor({ state: 'hidden' });
  await page.locator('[data-bucket-category="household"]').getByText('Clean pantry').waitFor();

  await page.getByRole('button', { name: 'Edit Clean pantry in bucket' }).click();
  await addDialog.waitFor();
  await addDialog.getByRole('textbox', { name: 'Edit task title' }).fill('Clean pantry shelf');
  await addDialog.locator('[data-testid="modal-save-btn"]').click();
  await addDialog.waitFor({ state: 'hidden' });
  await page.locator('[data-bucket-category="household"]').getByText('Clean pantry shelf').waitFor();

  await page.getByRole('button', { name: 'Edit Clean pantry shelf in bucket' }).click();
  await addDialog.waitFor();
  await addDialog.locator('[data-testid="modal-complete-btn"]').click();
  await addDialog.waitFor({ state: 'hidden' });
  await page.locator('[data-category="household"] dp-task-card', { hasText: 'Clean pantry shelf' }).waitFor();
  await page.locator('#toast', { hasText: 'saved on Nov 25' }).waitFor();
  await page.locator('#toast button', { hasText: 'Undo' }).click();
  await page.locator('[data-bucket-category="household"]').getByText('Clean pantry shelf').waitFor();

  await page.getByRole('button', { name: 'Edit Clean pantry shelf in bucket' }).click();
  await addDialog.waitFor();
  await addDialog.locator('[data-testid="modal-delete-btn"]').click();
  await addDialog.waitFor({ state: 'hidden' });
  await page.locator('[data-bucket-category="household"]').waitFor({ state: 'hidden' });

  // Task 3: Children dated task (Today + Top 3 -> spotlighted in Top 3 panel)
  await openAddPopup();
  await titleInput.fill('Pack school snacks');
  await catSelect.selectOption('children');
  await addDialog.getByRole('button', { name: 'Set date to selected day' }).click();
  await page.waitForFunction(() => document.querySelector('input[aria-label="Task date"]')?.value === '2026-11-25');
  await top3Btn.click();
  await addAnotherBtn.click();
  await page.locator('[data-testid="top3-spotlight"] [data-cat="children"]').getByText('Pack school snacks').waitFor();

  // Task 4: Work timed Top 3 + High (09:00 60m -> auto-tags selected date, appears in Top 3 spotlight only once)
  await titleInput.fill('Ship Q4; budget, plan');
  await catSelect.selectOption('work');
  await timeInput.fill('09:00');
  await durSelect.selectOption('60');
  await highBtn.click();
  await top3Btn.click();
  await addAnotherBtn.click();
  await page.locator('[data-testid="top3-spotlight"] [data-cat="work"]').getByText('Ship Q4; budget, plan').waitFor();
  assert.equal(await page.locator('dp-task-card', { hasText: 'Ship Q4; budget, plan' }).count(), 1);

  // Task 5: Work overlapping timed Top 3 (09:30 30m)
  await titleInput.fill('Design sync');
  await catSelect.selectOption('work');
  await timeInput.fill('09:30');
  await durSelect.selectOption('30');
  await top3Btn.click();
  await addAnotherBtn.click();
  await page.locator('[data-testid="conflict-badge"]').first().waitFor();

  // Task 6: 4th Top 3 dated task refused with toast (popup stays open so user can adjust)
  await titleInput.fill('Fourth priority');
  await addDialog.getByRole('button', { name: 'Set date to selected day' }).click();
  await top3Btn.click();
  await addBtn.click();
  await page.locator('#toast', { hasText: 'already have 3 Top 3' }).waitFor();
  await top3Btn.click();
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

  // Focus 7m on pulled daily task "Book family flight" -> rolls up 7m to parent bucket task!
  await page.locator('[data-category="family"]').getByRole('button', { name: 'Focus on Book family flight' }).click();
  await page.locator('#focus').waitFor({ state: 'visible' });
  await page.clock.fastForward(7 * 60 * 1000 + 5000);
  await page.locator('#focus button', { hasText: 'Stop' }).click();
  await page.locator('#focus').waitFor({ state: 'hidden' });
  await page.locator('[data-category="family"] [data-testid="focused-badge"]', { hasText: '7m focused' }).waitFor();
  await page.locator('[data-bucket-category="family"] [data-testid="bucket-focused-badge"]', { hasText: '7m focused' }).waitFor();

  // Return standalone task "Fix garage door" to bucket & verify it leaves Tomorrow
  await page.getByRole('button', { name: 'Return Fix garage door to bucket' }).click();
  await page.locator('dp-task-card', { hasText: 'Fix garage door' }).waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Next day' }).click();
  await page.getByRole('heading', { name: 'Thursday, November 26' }).waitFor();
  assert.equal(await page.locator('dp-task-card', { hasText: 'Fix garage door' }).count(), 0);
  await page.getByRole('button', { name: 'Back to today →' }).click();
  await page.getByRole('heading', { name: 'Today, Nov 25' }).waitFor();

  // 4. Toggle Timeline view and back to By Category
  await page.getByRole('button', { name: 'Timeline' }).click();
  await page.locator('[data-testid="timeline-view"]').waitFor();
  await noOverflow(page, 'Today Timeline (390px)');
  await page.getByRole('button', { name: 'By Category' }).click();
  await page.locator('[data-testid="timeline-view"]').waitFor({ state: 'hidden' });

  // 5. Focus timer completion + break toast
  await page.getByRole('button', { name: 'Focus on Design sync' }).click();
  await page.locator('#focus').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#timer-bar').isVisible(), false, 'kit timer bar must stay hidden');
  await page.clock.fastForward(25 * 60 * 1000 + 1000);
  await page.locator('#focus').waitFor({ state: 'hidden' });
  await page.locator('#toast', { hasText: '25m focused' }).waitFor();
  assert.ok(await page.locator('#toast button', { hasText: 'Start 5m break' }).isVisible());
  await page.locator('[data-testid="focused-badge"]', { hasText: '25m focused' }).waitFor();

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

  // 7. Habits from Today + Daily Note with XSS payload + reload persistence
  await page.getByRole('button', { name: 'Add a habit' }).click();
  await page.getByRole('textbox', { name: 'New habit name' }).fill('Morning walk');
  await page.locator('[data-testid="habits-card"] button[type="submit"]').click();
  await page.getByRole('button', { name: 'Habit Morning walk' }).click();
  await page.locator('[data-testid="habits-card"]', { hasText: '🔥 1' }).waitFor();

  const note = page.getByRole('textbox', { name: 'Note for this day' });
  await note.fill('<img src=x onerror="window.__xss=1">');
  await page.clock.runFor(500);
  await page.locator('[data-testid="note-status"]', { hasText: 'Saved' }).waitFor();

  await page.screenshot({ path: path.join(OUT, 'today.png'), fullPage: true });
  await page.reload();
  await page.getByRole('heading', { name: 'Today, Nov 25' }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Note for this day' }).inputValue(), '<img src=x onerror="window.__xss=1">');
  assert.equal(await page.evaluate(() => window.__xss), undefined);
  await page.locator('[data-testid="focused-badge"]', { hasText: '25m focused' }).waitFor();

  // 8. Week view: Unfinished bucket tray, add goal, move task with arrow button, check overflow
  await nav(page, 'Week');
  await page.locator('[data-testid="week-goals"]').waitFor();
  await page.locator('[data-testid="week-undated"]').getByText('Fix garage door').waitFor();
  await page.getByRole('textbox', { name: 'New weekly goal' }).fill('Finish Q4 launch');
  await page.locator('[data-testid="week-goals"] button[type="submit"]').click();
  await page.getByText('Finish Q4 launch').waitFor();
  await page.getByRole('button', { name: 'Move Pay electric bill later' }).click();
  await page.locator('[data-week-day="2026-11-26"]').getByText('Pay electric bill').waitFor();
  await noOverflow(page, 'Week (390px)');
  await page.screenshot({ path: path.join(OUT, 'week.png'), fullPage: true });

  // 9. Month view: add goal, select date, compact Move button + date picker, Open day
  await nav(page, 'Month');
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

  // 10. Review view: SVG chart, categories, reflection persistence
  await nav(page, 'Review');
  await page.getByRole('heading', { name: 'Weekly Review' }).waitFor();
  await page.locator('.bar-focus').first().waitFor();
  await page.locator('[data-testid="category-breakdown"]').waitFor();
  await page.getByRole('textbox', { name: 'What went well' }).fill('Shipped daily planner MVP');
  await page.clock.runFor(500);
  await page.locator('[data-testid="reflection-status"]', { hasText: 'Saved' }).waitFor();
  await noOverflow(page, 'Review (390px)');
  await page.screenshot({ path: path.join(OUT, 'review.png'), fullPage: true });
  await page.reload();
  await page.getByRole('heading', { name: 'Weekly Review' }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'What went well' }).inputValue(), 'Shipped daily planner MVP');

  // 11. Data view: theme switch, both .ics downloads, backup, erase, bad backup refusal, restore
  await nav(page, 'Data');
  await noOverflow(page, 'Data (390px)');
  await page.getByRole('combobox', { name: 'Theme' }).selectOption('corporate');
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'corporate');
  await page.getByRole('combobox', { name: 'Theme' }).selectOption('system');
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), null);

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
  assert.match(schedText, /SUMMARY:★ Ship Q4\\; budget\\, plan/);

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

  await nav(page, 'Data');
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

  // 12. 320px narrow phone check across all 5 routes + desktop 1280px Command Center verification
  await page.setViewportSize({ width: 320, height: 640 });
  for (const tab of ['Today', 'Week', 'Month', 'Review', 'Data']) {
    await nav(page, tab);
    await noOverflow(page, `${tab} (320px)`);
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  await nav(page, 'Today');
  await page.locator('[data-testid="top3-spotlight"]').waitFor();
  await page.locator('[data-testid="today-week-goals"]').getByText('Finish Q4 launch').waitFor();
  await noOverflow(page, 'Today Desktop (1280px)');
  await page.screenshot({ path: path.join(OUT, 'today-desktop.png'), fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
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
