import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  addMonthsIso,
  applyMonthPrefix,
  bucketIdsInPlan,
  bucketProgress,
  bucketTasks,
  buildGoalTree,
  carryForwardPending,
  cleanSettings,
  dayLoad,
  dayPomodoroCount,
  dayStatus,
  deduplicatePulledSlices,
  detectConflicts,
  effectiveBucketMonth,
  filterTasksByLens,
  findGoalSubtree,
  flattenGoalNodes,
  focusByTask,
  focusLogForDates,
  focusSeries,
  focusTimeOfDay,
  formatDayFocusMarkdown,
  formatDuration,
  formatMonthKey,
  formatWeeklySummaryMarkdown,
  formatYearReviewMarkdown,
  goalOptionsForDate,
  goalProgressMap,
  groupTasksByCategory,
  groupTasksByGoal,
  habitHasHistory,
  habitStreak,
  habitTargetPerWeek,
  habitWeekDoneCount,
  habitWeeklyStreak,
  isEmptyDayRecord,
  isIsoDate,
  isPomodoroSession,
  isStuckTask,
  isWaitingTask,
  isoDateOfTimestamp,
  localTimeOfTimestamp,
  makeBackup,
  matchesContextLens,
  monthGridDates,
  monthKey,
  nextMonthlyTask,
  nextRecurringDate,
  nextRecurringTask,
  nextWeekdayIso,
  niceHourScale,
  overdueTasks,
  parseBackup,
  planStartIso,
  planningStreak,
  pomodoroSessionsByTask,
  pomodorosByTask,
  quarterOfMonth,
  quarterPlanId,
  recurrenceShortLabel,
  reminderSummary,
  rolloverTo,
  searchPlanner,
  shiftMonth,
  sortTasksByPriority,
  sortTimedTasks,
  staleBucketTasks,
  stripMonthPrefix,
  stuckTasks,
  tasksForDayView,
  upcomingBucketTasks,
  weeklyFocusTrend,
  weeklyReview,
  yearOf,
  yearPlanId,
  yearReview,
} from '../src/app/domain/logic.ts';
import { escapeIcsText, foldIcsLine, makeReminderIcs, makeScheduleIcs } from '../src/app/domain/calendar-ics.ts';
import {
  MAX_NATIVE_TASK_REMINDERS,
  cleanTaskReminderMemory,
  nativeTaskReminders,
  planTaskReminders,
  taskReminderKey,
  taskReminderNotificationId,
  taskReminderText,
} from '../src/app/domain/task-reminders.ts';
import { CATEGORIES, DEFAULT_SETTINGS } from '../src/app/domain/models.ts';
import {
  buildPlannerChunks,
  emptySyncLedger,
  mergePlannerChunks,
  taskChunkId,
} from '../src/app/domain/sync-merge.ts';

const task = (overrides = {}) => ({
  id: 't1',
  title: 'Sample task',
  date: '2026-11-25',
  startTime: null,
  durationMin: 30,
  priority: 'normal',
  top3: false,
  category: 'work',
  subtasks: [],
  notes: '',
  done: false,
  completedAt: null,
  rolloverCount: 0,
  order: 0,
  createdAt: '2026-11-25T08:00:00.000Z',
  ...overrides,
});

test('categories include parked first, career, household, family, and children', () => {
  const ids = CATEGORIES.map(c => c.id);
  assert.ok(ids.includes('parked'));
  assert.equal(ids[0], 'parked');
  assert.ok(ids.includes('career'));
  assert.ok(ids.includes('household'));
  assert.ok(ids.includes('family'));
  assert.ok(ids.includes('children'));
  assert.equal(ids.length, 10);
});

test('month grid covers Monday to Sunday across DST and year boundaries', () => {
  assert.equal(monthKey('2026-11-25'), '2026-11');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
  assert.equal(isIsoDate('2026-02-28'), true);
  assert.equal(isIsoDate('2026-02-29'), false);

  const nov = monthGridDates('2026-11');
  assert.equal(nov.length % 7, 0);
  assert.equal(nov[0], '2026-10-26');
  assert.equal(nov.at(-1), '2026-12-06');
});

test('tasks group by category and sort by priority (Top 3 -> High -> Normal -> Done) under each category', () => {
  const items = [
    task({ id: 'h-normal', category: 'household', priority: 'normal' }),
    task({ id: 'h-high', category: 'household', priority: 'high' }),
    task({ id: 'w-done', category: 'work', done: true, top3: true }),
    task({ id: 'w-normal', category: 'work', priority: 'normal' }),
    task({ id: 'w-high', category: 'work', priority: 'high' }),
    task({ id: 'w-top', category: 'work', top3: true }),
    task({ id: 'c-1', category: 'children', date: null }),
  ];

  const groups = groupTasksByCategory(items);
  assert.deepEqual(
    groups.map(g => g.category.id),
    ['work', 'household', 'children'],
  );
  assert.deepEqual(
    groups[0].tasks.map(t => t.id),
    ['w-top', 'w-high', 'w-normal', 'w-done'],
  );
  assert.deepEqual(
    groups[1].tasks.map(t => t.id),
    ['h-high', 'h-normal'],
  );
  assert.equal(sortTasksByPriority(items)[0].id, 'w-top');
});

test('unfinished bucket holds incomplete undated tasks sorted by priority while day view shows scheduled tasks', () => {
  const items = [
    task({ id: 'u-normal', date: null, category: 'family', priority: 'normal', subtasks: [{ id: 's1', title: 'Step 1', done: true }] }),
    task({ id: 'u-high', date: null, category: 'household', priority: 'high' }),
    task({ id: 'u-done', date: null, done: true }),
    task({ id: 'today', date: '2026-11-25' }),
    task({ id: 'tomorrow', date: '2026-11-26' }),
    task({ id: 'yesterday', date: '2026-11-24' }),
  ];

  assert.deepEqual(
    groupTasksByCategory(bucketTasks(items)).map(g => ({
      cat: g.category.id,
      ids: g.tasks.map(t => t.id),
    })),
    [
      { cat: 'household', ids: ['u-high'] },
      { cat: 'family', ids: ['u-normal'] },
    ],
  );
  assert.deepEqual(
    bucketTasks(items).map(t => t.id),
    ['u-high', 'u-normal'],
  );
  assert.deepEqual(
    tasksForDayView(items, '2026-11-25').map(t => t.id),
    ['today'],
  );
  assert.deepEqual(
    tasksForDayView(items, '2026-11-26').map(t => t.id),
    ['tomorrow'],
  );
  assert.deepEqual(
    overdueTasks(items, '2026-11-25').map(t => t.id),
    ['yesterday'],
  );
  assert.equal(reminderSummary(items.filter(t => t.date !== '2026-11-25'), '2026-11-25').body, '2 tasks waiting in your Bucket.');
});

test('automatic daily carry-forward moves pending dated tasks from earlier days to today and enforces Top 3 cap', () => {
  const list = [
    task({ id: 'today-1', date: '2026-11-25', top3: true }),
    task({ id: 'today-2', date: '2026-11-25', top3: true }),
    task({ id: 'old-1', date: '2026-11-23', top3: true, rolloverCount: 1 }),
    task({ id: 'old-2', date: '2026-11-24', top3: true, rolloverCount: 0 }),
    task({ id: 'old-done', date: '2026-11-24', done: true }),
    task({ id: 'undated', date: null }),
  ];

  const res = carryForwardPending(list, '2026-11-25');
  assert.equal(res.movedCount, 2);
  assert.equal(res.demotedTop3Count, 1);

  const moved1 = res.tasks.find(t => t.id === 'old-1');
  const moved2 = res.tasks.find(t => t.id === 'old-2');
  const undated = res.tasks.find(t => t.id === 'undated');
  assert.equal(moved1.date, '2026-11-25');
  assert.equal(moved1.top3, true);
  assert.equal(moved1.rolloverCount, 2);
  assert.equal(moved2.date, '2026-11-25');
  assert.equal(moved2.top3, false);
  assert.equal(moved2.rolloverCount, 1);
  assert.equal(undated.date, null, 'undated task stays undated');
});

test('conflict detection flags overlapping timed tasks and allows back-to-back blocks', () => {
  const conflicts = detectConflicts([
    task({ id: 'a', startTime: '09:00', durationMin: 30 }),
    task({ id: 'b', startTime: '09:30', durationMin: 30 }),
    task({ id: 'c', startTime: '10:00', durationMin: 60 }),
    task({ id: 'd', startTime: '10:30', durationMin: 30 }),
    task({ id: 'e', startTime: '10:15', durationMin: 30, done: true }),
  ]);
  assert.equal(conflicts.has('a'), false);
  assert.equal(conflicts.has('b'), false);
  assert.equal(conflicts.has('c'), true);
  assert.equal(conflicts.has('d'), true);
  assert.equal(conflicts.has('e'), false);
});

test('sortTimedTasks orders across categories by done -> startTime -> priority -> order', () => {
  const sorted = sortTimedTasks([
    task({ id: 'done-early', category: 'work', priority: 'high', startTime: '07:00', done: true }),
    task({ id: 'mid-normal', category: 'work', priority: 'normal', startTime: '09:00', order: 2 }),
    task({ id: 'mid-high', category: 'family', priority: 'high', startTime: '09:00', order: 5 }),
    task({ id: 'late', category: 'work', priority: 'high', startTime: '14:30' }),
    task({ id: 'early', category: 'health', priority: 'normal', startTime: '08:15' }),
  ]);
  assert.deepEqual(
    sorted.map(t => t.id),
    ['early', 'mid-high', 'mid-normal', 'late', 'done-early'],
  );
});

test('focus totals are computed from DayRecord sessions and niceHourScale produces round hour ticks', () => {
  const days = {
    '2026-11-24': {
      date: '2026-11-24',
      habits: {},
      note: '',
      sessions: [
        { id: 's1', taskId: 't1', kind: 'focus', minutes: 25, endedAt: '2026-11-24T10:00:00Z' },
        { id: 's2', taskId: 't1', kind: 'break', minutes: 5, endedAt: '2026-11-24T10:05:00Z' },
      ],
    },
    '2026-11-25': {
      date: '2026-11-25',
      habits: {},
      note: '',
      sessions: [
        { id: 's3', taskId: 't1', kind: 'focus', minutes: 15, endedAt: '2026-11-25T11:00:00Z' },
      ],
    },
  };

  assert.deepEqual(focusByTask(days), { t1: 40 });
  const linkedTasks = [
    task({ id: 'parent', date: null }),
    task({ id: 't1', date: '2026-11-25', sourceTaskId: 'parent' }),
  ];
  assert.deepEqual(focusByTask(days, linkedTasks), { t1: 40, parent: 40 });
  const load = dayLoad([task({ id: 't1', durationMin: 90, done: true })], days['2026-11-25'], 60);
  assert.equal(load.overCapacity, true);
  assert.equal(formatDuration(90), '1h 30m');
  assert.equal(dayStatus([task({ done: true }), task({ done: false })]), 'partial');
  assert.deepEqual(niceHourScale(360), { step: 120, top: 360 });
  assert.deepEqual(niceHourScale(420), { step: 120, top: 480 });
});

test('habit streaks, planning streaks, weekly review completionPct, and 14-day series compute accurately', () => {
  const days = {
    '2026-11-23': { date: '2026-11-23', habits: { h1: true }, note: '', sessions: [{ id: 's1', taskId: 't1', kind: 'focus', minutes: 25, endedAt: '2026-11-23T10:00:00Z' }] },
    '2026-11-24': { date: '2026-11-24', habits: { h1: true }, note: '', sessions: [] },
    '2026-11-25': { date: '2026-11-25', habits: { h1: true }, note: '', sessions: [] },
  };
  assert.equal(habitStreak(days, 'h1', '2026-11-25'), 3);
  assert.equal(habitHasHistory(days, 'h1'), true);

  const tasks = [
    task({ id: 't1', date: '2026-11-23', durationMin: 60, done: true, category: 'work' }),
    task({ id: 't2', date: '2026-11-24', durationMin: 30, done: true, category: 'family' }),
    task({ id: 't3', date: '2026-11-25', durationMin: 45, done: false, category: 'work', top3: true }),
  ];
  assert.equal(planningStreak(tasks, '2026-11-25'), 2);

  const review = weeklyReview(tasks, days, '2026-11-25', [{ id: 'h1', name: 'Read 20m' }]);
  assert.equal(review.completionPct, 67);
  const workCat = review.categories.find(c => c.id === 'work');
  assert.equal(workCat.completionPct, 50);

  const series = focusSeries(days, tasks, '2026-11-25', 14);
  assert.equal(series.length, 14);
  assert.equal(reminderSummary(tasks, '2026-11-25').allTop3Done, false);
});

test('ICS escaping, 75-octet line folding, and schedule/reminder exports follow RFC 5545', () => {
  assert.equal(escapeIcsText('A, B; C\\D\nLine 2'), 'A\\, B\\; C\\\\D\\nLine 2');
  const folded = foldIcsLine(`SUMMARY:${'A'.repeat(120)}`);
  for (const part of folded.split('\r\n')) {
    assert.ok(new TextEncoder().encode(part).length <= 75);
  }

  const sched = makeScheduleIcs(
    [
      task({ id: 'x1', title: 'Review Q4; budget, deck', date: '2026-11-25', startTime: '09:30', durationMin: 45, top3: true }),
      task({ id: 'x2', title: 'Undated task', date: null, startTime: null }),
    ],
    '2026-11-25',
  );
  assert.match(sched, /DTSTART:20261125T093000/);
  assert.match(sched, /SUMMARY:★ Review Q4\\; budget\\, deck/);
  assert.doesNotMatch(sched, /Undated task/);
  assert.match(makeReminderIcs(DEFAULT_SETTINGS, '2026-11-25', []), /BEGIN:VCALENDAR/);
});

test('backups round-trip undated & dated tasks cleanly, refuse bad files, and sanitize untrusted input', () => {
  const tasks = [
    task({ id: 't1', title: 'Ship v1', startTime: '10:00', top3: true, priority: 'high', category: 'work', sourceTaskId: 't2' }),
    task({ id: 't2', title: 'Organize garage', date: null, category: 'household' }),
  ];
  const days = [{ date: '2026-11-25', habits: { h1: true }, note: 'Solid day', sessions: [{ id: 's1', taskId: 't1', kind: 'focus', minutes: 25, endedAt: '2026-11-25T10:30:00Z' }] }];
  const plans = [{ id: 'W:2026-11-23', goals: [{ id: 'g1', title: 'Finish planner', done: false }], reflection: { wins: 'Focused', slipped: '', nextFocus: 'Ship' } }];
  const settings = cleanSettings({ ...DEFAULT_SETTINGS, dailyCapacityMin: 420, habits: [{ id: 'h1', name: 'Walk' }] });

  const out = parseBackup(makeBackup(tasks, days, plans, settings, '2026-11-25T12:00:00Z'));
  assert.deepEqual(out.tasks, tasks);
  assert.deepEqual(out.days, days);
  assert.deepEqual(out.plans, plans);
  assert.deepEqual(out.settings, settings);

  assert.throws(() => parseBackup('not json'), /not a Daily Planner backup/);
  assert.throws(() => parseBackup('{"app":"workout-tracker","tasks":[]}'), /not a Daily Planner backup/);

  const dirty = JSON.stringify({
    app: 'daily-planner',
    tasks: [
      { id: 'bad', title: 'Bad date', date: '2026-02-30' },
      { id: 'u1', title: 'Undated ok', date: null, category: 'children' },
      { id: 'k1', title: 'One', date: '2026-11-25', startTime: '99:99', durationMin: 9999, top3: true },
      { id: 'k2', title: 'Two', date: '2026-11-25', top3: true },
      { id: 'k3', title: 'Three', date: '2026-11-25', top3: true },
      { id: 'k4', title: 'Four', date: '2026-11-25', top3: true },
    ],
    days: [{ date: '2026-11-25', habits: { h1: true, h2: 'yes' }, sessions: [{ id: 's', kind: 'focus', minutes: 0 }] }],
    plans: [{ id: 'M:2026-11', goals: [{ id: 'g1', title: 'Valid', done: true }] }],
    settings: { dailyCapacityMin: 5, focusMinutes: 99, habits: [{ id: 'h2', name: 'Read' }] },
  });
  const sanitized = parseBackup(dirty);
  assert.equal(sanitized.tasks.length, 5);
  assert.equal(sanitized.tasks[0].date, null);
  assert.equal(sanitized.tasks[0].category, 'children');
  assert.equal(sanitized.tasks[4].top3, false);
  assert.equal(sanitized.days[0].sessions.length, 0);
  assert.equal(addDays('2026-11-25', 1), '2026-11-26');
});

test('bucketIdsInPlan includes both pending and completed linked tasks on target date only', () => {
  const items = [
    task({ id: 'p1', date: null, title: 'Pending today' }),
    task({ id: 'p2', date: null, title: 'Completed today' }),
    task({ id: 'p3', date: null, title: 'Pulled on another day' }),
    task({ id: 'p4', date: null, title: 'Not pulled yet' }),
    task({ id: 'd1', sourceTaskId: 'p1', date: '2026-11-25', done: false }),
    task({ id: 'd2', sourceTaskId: 'p2', date: '2026-11-25', done: true }),
    task({ id: 'd3', sourceTaskId: 'p3', date: '2026-11-26', done: false }),
    task({ id: 'standalone', date: '2026-11-25', done: false }),
  ];
  assert.deepEqual([...bucketIdsInPlan(items, '2026-11-25')].sort(), ['p1', 'p2']);
  assert.deepEqual([...bucketIdsInPlan(items, '2026-11-26')].sort(), ['p3']);
  assert.deepEqual([...bucketIdsInPlan(items, '2026-11-27')], []);
});

test('bucketProgress counts unique days worked, total focus sessions, and focus minutes per Bucket parent', () => {
  const items = [
    task({ id: 'p1', date: null, title: 'Multi-day project' }),
    task({ id: 'p2', date: null, title: 'Returned task with direct focus' }),
    task({ id: 's1', sourceTaskId: 'p1', date: '2026-11-23', done: true }),
    task({ id: 's2', sourceTaskId: 'p1', date: '2026-11-23', done: true }),
    task({ id: 's3', sourceTaskId: 'p1', date: '2026-11-25', done: true }),
    task({ id: 's4', sourceTaskId: 'p1', date: '2026-11-26', done: false }),
    task({ id: 'standalone', date: '2026-11-26', done: false }),
  ];
  assert.deepEqual(bucketProgress(items), {
    p1: { daysWorked: 2, lastWorked: '2026-11-25', focusSessions: 0, focusMinutes: 0 },
  });

  const days = {
    '2026-11-23': {
      date: '2026-11-23',
      habits: {},
      note: '',
      sessions: [
        { id: 'f1', taskId: 's1', kind: 'focus', minutes: 25, endedAt: '2026-11-23T09:30:00Z', completed: true },
        { id: 'f2', taskId: 's1', kind: 'break', minutes: 5, endedAt: '2026-11-23T09:35:00Z', completed: true },
      ],
    },
    '2026-11-24': {
      date: '2026-11-24',
      habits: {},
      note: '',
      sessions: [
        // Focus logged on a slice that later rolled over / wasn't marked done still counts as a day worked.
        { id: 'f3', taskId: 's4', kind: 'focus', minutes: 15, endedAt: '2026-11-24T10:00:00Z', completed: false },
        { id: 'f4', taskId: 's4', kind: 'focus', minutes: 7, endedAt: '2026-11-24T10:30:00Z', completed: false },
      ],
    },
    '2026-11-26': {
      date: '2026-11-26',
      habits: {},
      note: '',
      sessions: [
        { id: 'f5', taskId: 's4', kind: 'focus', minutes: 25, endedAt: '2026-11-26T11:00:00Z', completed: true },
        { id: 'f6', taskId: 'p2', kind: 'focus', minutes: 20, endedAt: '2026-11-26T12:00:00Z', completed: true },
        { id: 'f7', taskId: 'standalone', kind: 'focus', minutes: 25, endedAt: '2026-11-26T13:00:00Z', completed: true },
      ],
    },
  };
  assert.deepEqual(bucketProgress(items, days), {
    p1: { daysWorked: 4, lastWorked: '2026-11-26', focusSessions: 3, focusMinutes: 72 },
    p2: { daysWorked: 1, lastWorked: '2026-11-26', focusSessions: 1, focusMinutes: 20 },
  });
});

test('weeklyReview attributes focus sessions to categories even if task rolled over to another week', () => {
  const days = {
    '2026-11-27': {
      date: '2026-11-27',
      habits: {},
      note: '',
      sessions: [{ id: 's1', taskId: 'rolled', kind: 'focus', minutes: 45, endedAt: '2026-11-27T15:00:00Z' }],
    },
  };
  const tasks = [
    task({ id: 'rolled', date: '2026-11-30', category: 'finance', done: false }),
  ];
  const review = weeklyReview(tasks, days, '2026-11-23', []);
  assert.equal(review.focusedMin, 45);
  const finCat = review.categories.find(c => c.id === 'finance');
  assert.ok(finCat, 'finance category appears in breakdown');
  assert.equal(finCat.focusedMin, 45);
});

test('isoDateOfTimestamp converts timestamps safely and makeReminderIcs uses generic recurring text', () => {
  assert.equal(isoDateOfTimestamp('2026-11-25'), '2026-11-25');
  assert.equal(isoDateOfTimestamp('invalid'), null);
  assert.equal(isoDateOfTimestamp(null), null);
  const localTs = new Date(2026, 10, 25, 22, 30, 0).toISOString();
  assert.equal(isoDateOfTimestamp(localTs), '2026-11-25');

  const ics = makeReminderIcs(DEFAULT_SETTINGS, '2026-11-25', [
    task({ id: 't1', title: 'One-off task today', date: '2026-11-25', top3: true }),
  ]);
  assert.match(ics, /SUMMARY:Plan your day/);
  assert.doesNotMatch(ics, /One-off task today/);
});

test('monthly recurring tasks prefix month cleanly, clamp end-of-month dates, spawn next month, and round-trip in backups', () => {
  assert.equal(applyMonthPrefix('Pay rent', '2026-12-02'), 'Dec - Pay rent');
  assert.equal(applyMonthPrefix('Dec - Pay rent', '2027-01-02'), 'Jan - Pay rent');
  assert.equal(stripMonthPrefix('Dec - Pay rent'), 'Pay rent');

  assert.equal(addMonthsIso('2026-12-05', 1), '2027-01-05');
  assert.equal(addMonthsIso('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonthsIso('2028-01-31', 1), '2028-02-29');

  const dated = task({
    id: 'm1',
    title: 'Dec - Pay rent',
    date: '2026-12-05',
    recurrence: 'monthly',
    subtasks: [{ id: 's1', title: 'Check balance', done: true }],
  });
  const nextDated = nextMonthlyTask(dated, '2026-12-05', 'm2', 1);
  assert.equal(nextDated.title, 'Jan - Pay rent');
  assert.equal(nextDated.date, '2027-01-05');
  assert.equal(nextDated.recurrence, 'monthly');
  assert.equal(nextDated.subtasks[0].done, false);

  const bucket = task({
    id: 'b1',
    title: 'Dec - Review investments',
    date: null,
    recurrence: 'monthly',
    bucketMonth: '2026-12',
  });
  const nextBucket = nextMonthlyTask(bucket, '2026-12-10', 'b2', 2);
  assert.equal(nextBucket.title, 'Jan - Review investments');
  assert.equal(nextBucket.date, null);
  assert.equal(nextBucket.recurrence, 'monthly');
  assert.equal(nextBucket.bucketMonth, '2027-01');
  assert.equal(nextDated.bucketMonth, undefined);

  // Completing a future-month bucket task early anchors on its bucketMonth, not todayIso.
  const febBucket = nextMonthlyTask(nextBucket, '2026-12-15', 'b3', 3);
  assert.equal(febBucket.title, 'Feb - Review investments');
  assert.equal(febBucket.bucketMonth, '2027-02');

  const roundTrip = parseBackup(makeBackup([dated, nextBucket], [], [], DEFAULT_SETTINGS));
  assert.equal(roundTrip.tasks[0].recurrence, 'monthly');
  assert.equal(roundTrip.tasks[0].bucketMonth, undefined);
  assert.equal(roundTrip.tasks[1].recurrence, 'monthly');
  assert.equal(roundTrip.tasks[1].bucketMonth, '2027-01');
});

test('next-month recurring bucket tasks stay hidden in current month and appear starting next month', () => {
  assert.equal(formatMonthKey('2027-01'), 'Jan 2027');

  const regular = task({ id: 'reg', title: 'Organize garage', date: null });
  const decMonthly = task({
    id: 'dec',
    title: 'Dec - Pay rent',
    date: null,
    recurrence: 'monthly',
    bucketMonth: '2026-12',
    createdAt: '2026-12-01T09:00:00.000Z',
  });
  const janMonthly = task({
    id: 'jan',
    title: 'Jan - Pay rent',
    date: null,
    recurrence: 'monthly',
    bucketMonth: '2027-01',
    createdAt: '2026-12-10T09:00:00.000Z',
  });
  const legacySpawnedJan = task({
    id: 'legacy-jan',
    title: 'Jan - Review budget',
    date: null,
    recurrence: 'monthly',
    createdAt: '2026-12-14T18:00:00.000Z',
  });
  assert.equal(effectiveBucketMonth(legacySpawnedJan), '2027-01');

  const all = [regular, decMonthly, janMonthly, legacySpawnedJan];

  // Current month (Dec 2026): Jan tasks do not appear in Bucket.
  assert.deepEqual(
    bucketTasks(all, '2026-12-15').map(t => t.id),
    ['reg', 'dec'],
  );

  // Next month (Jan 2027): Jan tasks appear alongside unfinished Dec & regular tasks.
  assert.deepEqual(
    bucketTasks(all, '2027-01-01').map(t => t.id),
    ['reg', 'dec', 'jan', 'legacy-jan'],
  );

  // Later month (Feb 2027): still-unfinished Jan tasks remain visible so nothing is lost.
  assert.deepEqual(
    bucketTasks(all, '2027-02-05').map(t => t.id),
    ['reg', 'dec', 'jan', 'legacy-jan'],
  );

  // Reminders on current month exclude future-month bucket tasks.
  const rem = reminderSummary([janMonthly], '2026-12-15');
  assert.match(rem.body, /Pick your Top 3/);
  const remNext = reminderSummary([janMonthly], '2027-01-01');
  assert.match(remNext.body, /1 task waiting in your Bucket/);
});

test('sync-merge.ts: exports immutable chunks including rolled-over tasks, days, plans, and settings', () => {
  const bucketTask = task({
    id: 't-bucket',
    date: null,
    createdAt: '2026-11-25T20:22:20.860Z',
    title: 'Car Service',
  });
  const rolledOverTask = task({
    id: 't-rolled',
    date: '2026-12-03',
    createdAt: '2026-11-30T13:04:45.643Z',
    title: 'Portfolio Rebalancing',
    rolloverCount: 3,
  });
  assert.equal(taskChunkId(bucketTask), 'tasks-2026-11');
  assert.equal(taskChunkId(rolledOverTask), 'tasks-2026-11');

  const ledger = emptySyncLedger();
  ledger.tasks['t-bucket'] = 1000;
  ledger.tasks['t-rolled'] = 2000;
  ledger.days['2026-11-29'] = 3000;
  ledger.plans['W:2026-11-23'] = 4000;
  ledger.settingsUpdatedAt = 5000;

  const chunks = buildPlannerChunks({
    tasks: [bucketTask, rolledOverTask],
    days: [{ date: '2026-11-29', habits: { h1: true }, note: '', sessions: [] }],
    plans: [{ id: 'W:2026-11-23', goals: [{ id: 'g1', title: 'Ship sync', done: false }] }],
    settings: DEFAULT_SETTINGS,
    ledger,
  });

  const ids = chunks.map(c => c.chunkId).sort();
  assert.deepEqual(ids, ['days-2026-11', 'plans', 'settings', 'tasks-2026-11']);
});

test('sync-merge.ts: merges multi-device task edits, deletion tombstones, and newer settings', () => {
  const t1Local = task({
    id: 't1',
    createdAt: '2026-12-01T10:00:00.000Z',
    date: '2026-12-03',
    done: true,
    completedAt: '2026-12-03T12:00:00.000Z',
    title: 'Completed on laptop',
  });
  const t2Local = task({
    id: 't2',
    createdAt: '2026-12-02T10:00:00.000Z',
    title: 'To be deleted on phone',
  });
  const localLedger = emptySyncLedger();
  localLedger.tasks = { t1: 500, t2: 100 };
  localLedger.settingsUpdatedAt = 200;

  const t1RemoteOlder = { ...t1Local, done: false, completedAt: null };
  const t3RemoteNew = task({
    id: 't3',
    createdAt: '2026-12-03T09:00:00.000Z',
    title: 'Added on phone',
  });

  const merged = mergePlannerChunks(
    {
      tasks: [t1Local, t2Local],
      days: [],
      plans: [],
      settings: DEFAULT_SETTINGS,
      ledger: localLedger,
    },
    [
      {
        chunkId: 'tasks-2026-12',
        updatedAt: 900,
        deleted: false,
        data: {
          v: 1,
          kind: 'tasks',
          records: {
            t1: { item: t1RemoteOlder, _updatedAt: 100 },
            t2: { _deleted: true, _updatedAt: 600 },
            t3: { item: t3RemoteNew, _updatedAt: 700 },
          },
        },
      },
      {
        chunkId: 'settings',
        updatedAt: 900,
        deleted: false,
        data: {
          v: 1,
          kind: 'settings',
          value: { ...DEFAULT_SETTINGS, focusMinutes: 45, dailyCapacityMin: 99999 },
          _updatedAt: 800,
        },
      },
    ],
  );

  assert.equal(merged.changed, true);
  assert.deepEqual(merged.localWinsChunks, ['tasks-2026-12']);
  assert.equal(merged.tasks.length, 2);
  assert.equal(merged.tasks.find(t => t.id === 't1')?.done, true);
  assert.equal(merged.tasks.find(t => t.id === 't2'), undefined);
  assert.equal(merged.ledger.deletedTasks['t2']?.chunkId, 'tasks-2026-12');
  assert.equal(merged.tasks.find(t => t.id === 't3')?.title, 'Added on phone');
  assert.equal(merged.settings.focusMinutes, 45);
  assert.equal(merged.settings.dailyCapacityMin, 600);
});

test('sync-merge.ts: exports and merges uiPrefs (theme) and ignores legacy todayMode', () => {
  const ledger = emptySyncLedger();
  ledger.settingsUpdatedAt = 500;
  const exported = buildPlannerChunks(
    {
      tasks: [],
      days: [],
      plans: [],
      settings: DEFAULT_SETTINGS,
      ledger,
      uiPrefs: { theme: 'dim' },
    },
    ['settings'],
  );
  assert.equal(exported.length, 1);
  assert.deepEqual(exported[0].data.uiPrefs, { theme: 'dim' });

  const localLedger = emptySyncLedger();
  localLedger.settingsUpdatedAt = 100;
  const legacyChunkData = {
    ...exported[0].data,
    uiPrefs: { theme: 'dim', todayMode: 'timeline' },
  };
  const merged = mergePlannerChunks(
    {
      tasks: [],
      days: [],
      plans: [],
      settings: DEFAULT_SETTINGS,
      ledger: localLedger,
    },
    [
      {
        chunkId: 'settings',
        updatedAt: 900,
        deleted: false,
        data: legacyChunkData,
      },
    ],
  );
  assert.equal(merged.changed, true);
  assert.deepEqual(merged.uiPrefs, { theme: 'dim' });
});

test('isPomodoroSession and pomodorosByTask count completed or >=15m focus sessions per daily task', () => {
  assert.equal(isPomodoroSession({ kind: 'focus', minutes: 25, completed: true }), true);
  assert.equal(isPomodoroSession({ kind: 'focus', minutes: 10, completed: true }), true);
  assert.equal(isPomodoroSession({ kind: 'focus', minutes: 15, completed: false }), true);
  assert.equal(isPomodoroSession({ kind: 'focus', minutes: 14, completed: false }), false);
  assert.equal(isPomodoroSession({ kind: 'focus', minutes: 25 }), true);
  assert.equal(isPomodoroSession({ kind: 'break', minutes: 25, completed: true }), false);

  const days = {
    '2026-11-25': {
      date: '2026-11-25',
      habits: {},
      note: '',
      sessions: [
        { id: 's1', taskId: 'child', kind: 'focus', minutes: 25, endedAt: '2026-11-25T09:30:00Z', completed: true, focusGoal: 'Draft introduction' },
        { id: 's2', taskId: 'child', kind: 'focus', minutes: 15, endedAt: '2026-11-25T10:00:00Z', completed: false, focusGoal: '  Outline section 2  ' },
        { id: 's3', taskId: 'child', kind: 'focus', minutes: 14, endedAt: '2026-11-25T10:30:00Z', completed: false },
        { id: 's4', taskId: 'child', kind: 'focus', minutes: 10, endedAt: '2026-11-25T11:00:00Z', completed: true },
        { id: 's5', taskId: 'child', kind: 'break', minutes: 25, endedAt: '2026-11-25T11:30:00Z', completed: true },
        { id: 's6', taskId: 'other', kind: 'focus', minutes: 7, endedAt: '2026-11-25T12:00:00Z', completed: false },
      ],
    },
  };
  const linkedTasks = [
    task({ id: 'parent', date: null }),
    task({ id: 'child', date: '2026-11-25', sourceTaskId: 'parent' }),
    task({ id: 'other', date: '2026-11-25' }),
  ];

  // Daily task tracks P1..Pn; bucket parent tracks total focus sessions & days worked in bucketProgress.
  assert.deepEqual(pomodorosByTask(days), { child: 3 });
  assert.deepEqual(pomodoroSessionsByTask(days), {
    child: [
      { index: 1, minutes: 25, focusGoal: 'Draft introduction' },
      { index: 2, minutes: 15, focusGoal: '  Outline section 2  ' },
      { index: 3, minutes: 10 },
    ],
  });
  assert.deepEqual(bucketProgress(linkedTasks, days), {
    parent: { daysWorked: 1, lastWorked: '2026-11-25', focusSessions: 3, focusMinutes: 64 },
  });

  // cleanDay via parseBackup preserves completed boolean and trimmed focusGoal when present
  const parsed = parseBackup(
    JSON.stringify({
      app: 'daily-planner',
      version: 1,
      exportedAt: '2026-11-25T12:00:00Z',
      tasks: [],
      days: Object.values(days),
      plans: [],
      settings: DEFAULT_SETTINGS,
    }),
  );
  assert.equal(parsed.days[0].sessions[0].completed, true);
  assert.equal(parsed.days[0].sessions[0].focusGoal, 'Draft introduction');
  assert.equal(parsed.days[0].sessions[1].completed, false);
  assert.equal(parsed.days[0].sessions[1].focusGoal, 'Outline section 2');
  assert.equal(parsed.days[0].sessions[2].focusGoal, undefined);
});

test('sync-merge.ts: unions DayRecord.sessions across devices without dropping sessions', () => {
  const localLedger = emptySyncLedger();
  localLedger.days['2026-12-04'] = 1000;

  const localDay = {
    date: '2026-12-04',
    habits: {},
    note: '',
    sessions: [
      { id: 'fs-laptop', taskId: 't1', kind: 'focus', minutes: 25, endedAt: '2026-12-04T09:30:00.000Z', completed: true },
    ],
  };
  const remoteDay = {
    date: '2026-12-04',
    habits: {},
    note: '',
    sessions: [
      { id: 'fs-phone', taskId: 't1', kind: 'focus', minutes: 25, endedAt: '2026-12-04T10:30:00.000Z', completed: true },
    ],
  };

  const merged = mergePlannerChunks(
    {
      tasks: [],
      days: [localDay],
      plans: [],
      settings: DEFAULT_SETTINGS,
      ledger: localLedger,
    },
    [
      {
        chunkId: 'days-2026-12',
        updatedAt: 2000,
        deleted: false,
        data: {
          v: 1,
          kind: 'days',
          records: {
            '2026-12-04': { item: remoteDay, _updatedAt: 2000 },
          },
        },
      },
    ],
  );

  assert.equal(merged.changed, true);
  assert.deepEqual(merged.localWinsChunks, ['days-2026-12']);
  assert.equal(merged.days.length, 1);
  assert.deepEqual(
    merged.days[0].sessions.map(s => s.id),
    ['fs-laptop', 'fs-phone'],
  );
});

test('carryForwardPending skips excluded IDs, completed Bucket parents, and duplicate Bucket slices', () => {
  const list = [
    // Completed Bucket parent -> overdue slice must NOT carry forward
    task({ id: 'b-done', date: '2026-11-24', done: true }),
    task({ id: 's-of-done', sourceTaskId: 'b-done', date: '2026-11-24', done: false }),

    // Open Bucket parent already pulled onto today -> yesterday's slice must NOT duplicate on today
    task({ id: 'b-in-today', date: null, done: false }),
    task({ id: 's-today', sourceTaskId: 'b-in-today', date: '2026-11-25', done: false }),
    task({ id: 's-old-dup', sourceTaskId: 'b-in-today', date: '2026-11-24', done: false }),

    // Open Bucket parent with two overdue slices -> only the newest slice carries forward
    task({ id: 'b-multi', date: null, done: false }),
    task({ id: 's-older', sourceTaskId: 'b-multi', date: '2026-11-23', done: false }),
    task({ id: 's-newer', sourceTaskId: 'b-multi', date: '2026-11-24', done: false }),

    // Regular task explicitly undone by user -> skipped when in excludeIds
    task({ id: 'undone-by-user', date: '2026-11-24', done: false }),
    // Normal overdue task -> carried forward
    task({ id: 'regular-old', date: '2026-11-24', done: false }),
  ];

  const res = carryForwardPending(list, '2026-11-25', new Set(['undone-by-user']));
  assert.equal(res.movedCount, 2);
  assert.equal(res.tasks.find(t => t.id === 's-of-done')?.date, '2026-11-24');
  assert.equal(res.tasks.find(t => t.id === 's-old-dup')?.date, '2026-11-24');
  assert.equal(res.tasks.find(t => t.id === 's-older')?.date, '2026-11-23');
  assert.equal(res.tasks.find(t => t.id === 's-newer')?.date, '2026-11-25');
  assert.equal(res.tasks.find(t => t.id === 'undone-by-user')?.date, '2026-11-24');
  assert.equal(res.tasks.find(t => t.id === 'regular-old')?.date, '2026-11-25');
});

test('dayPomodoroCount counts completed or >=15m focus sessions and cleanSettings sanitizes dailyFocusTarget', () => {
  assert.equal(dayPomodoroCount(undefined), 0);
  const day = {
    date: '2026-11-25',
    habits: {},
    note: '',
    sessions: [
      { id: 's1', taskId: 't1', kind: 'focus', minutes: 25, endedAt: '2026-11-25T10:00:00Z', completed: true },
      { id: 's2', taskId: 't1', kind: 'focus', minutes: 16, endedAt: '2026-11-25T11:00:00Z', completed: false },
      { id: 's3', taskId: 't1', kind: 'focus', minutes: 7, endedAt: '2026-11-25T11:30:00Z', completed: false },
      { id: 's4', taskId: null, kind: 'break', minutes: 15, endedAt: '2026-11-25T11:45:00Z', completed: true },
    ],
  };
  assert.equal(dayPomodoroCount(day), 2);

  assert.equal(cleanSettings({}).dailyFocusTarget, 4);
  assert.equal(cleanSettings({ dailyFocusTarget: 0 }).dailyFocusTarget, 0);
  assert.equal(cleanSettings({ dailyFocusTarget: 6 }).dailyFocusTarget, 6);
  assert.equal(cleanSettings({ dailyFocusTarget: 99 }).dailyFocusTarget, 12);
  assert.equal(cleanSettings({ dailyFocusTarget: -3 }).dailyFocusTarget, 0);

  const roundTrip = parseBackup(makeBackup([], [day], [], cleanSettings({ dailyFocusTarget: 6 })));
  assert.equal(roundTrip.settings.dailyFocusTarget, 6);
});

test('focusLogForDates and Markdown summary formatters output chronological logs, categories, goals, and reflection', () => {
  const tasks = [
    task({ id: 't1', title: 'Design sync', category: 'work', done: true }),
    task({ id: 't2', title: 'Pay rent', category: 'finance', done: false }),
  ];
  const days = {
    '2026-11-25': {
      date: '2026-11-25',
      habits: {},
      note: '',
      sessions: [
        { id: 's2', taskId: 't1', kind: 'focus', minutes: 25, endedAt: '2026-11-25T16:00:00.000Z', completed: true, focusGoal: 'Finalize slides' },
        { id: 'b1', taskId: null, kind: 'break', minutes: 5, endedAt: '2026-11-25T15:30:00.000Z', completed: true },
        { id: 's1', taskId: 't1', kind: 'focus', minutes: 35, endedAt: '2026-11-25T15:00:00.000Z', completed: true, focusGoal: 'Review mockups' },
        { id: 's3', taskId: 'deleted-id', kind: 'focus', minutes: 20, endedAt: '2026-11-25T17:00:00.000Z', completed: true, focusGoal: 'Quick triage' },
      ],
    },
  };

  assert.equal(localTimeOfTimestamp('bad'), '');
  assert.match(localTimeOfTimestamp('2026-11-25T15:00:00.000Z'), /^\d{2}:\d{2}$/);

  const entries = focusLogForDates(['2026-11-25'], days, tasks);
  assert.deepEqual(entries.map(e => e.id), ['s1', 's2', 's3']);
  assert.equal(entries[0].taskTitle, 'Design sync');
  assert.equal(entries[0].categoryLabel, 'Work');
  assert.equal(entries[2].taskTitle, 'Quick triage');
  assert.equal(entries[2].category, null);
  assert.equal(entries[2].categoryLabel, 'Other');

  const dayMd = formatDayFocusMarkdown('2026-11-25', entries, [tasks[0]]);
  assert.match(dayMd, /## Focus Log — 2026-11-25 \(1h 20m · 3 sessions\)/);
  assert.match(dayMd, /\*\*Design sync\*\* — Review mockups \(35m\)/);
  assert.match(dayMd, /### Completed/);
  assert.match(dayMd, /- \[x\] Design sync \(Work\)/);

  const review = weeklyReview(tasks, days, '2026-11-23', []);
  const weekMd = formatWeeklySummaryMarkdown(
    review,
    entries,
    [{ id: 'g1', title: 'Ship Q4', done: true }],
    { wins: 'Strong deep work', slipped: '', nextFocus: 'Plan 2027' },
  );
  assert.match(weekMd, /## Weekly Summary — 2026-11-23 to 2026-11-29/);
  assert.match(weekMd, /### Weekly Goals/);
  assert.match(weekMd, /- \[x\] Ship Q4/);
  assert.match(weekMd, /### Focus Highlights/);
  assert.match(weekMd, /- \*\*Work\*\* \(1h\)/);
  assert.match(weekMd, /- \*\*Other\*\* \(20m\)/);
  assert.match(weekMd, /### Reflection/);
  assert.match(weekMd, /\*\*Wins:\*\* Strong deep work/);
  assert.match(weekMd, /\*\*Next week:\*\* Plan 2027/);
});

test('annual & quarterly plan IDs, goalProgressMap, and backup round-trip work without double counting', () => {
  assert.equal(yearOf('2027-01'), 2027);
  assert.equal(yearPlanId('2027-01'), 'Y:2027');
  assert.equal(quarterOfMonth('2027-01'), 1);
  assert.equal(quarterPlanId('2027-01'), 'Q:2027-Q1');
  assert.equal(quarterPlanId('2026-11-25'), 'Q:2026-Q4');

  const tasks = [
    task({ id: 'b1', title: 'Ship launch', date: null, goalId: 'g-q4', done: false }),
    task({ id: 's1', sourceTaskId: 'b1', title: 'Ship launch', date: '2026-11-25', goalId: 'g-q4', done: true }),
    task({ id: 't2', title: 'Write docs', date: '2026-11-25', goalId: 'g-q4', done: true }),
  ];
  const days = {
    '2026-11-25': {
      date: '2026-11-25',
      habits: {},
      note: '',
      sessions: [
        { id: 'fs1', taskId: 's1', kind: 'focus', minutes: 25, endedAt: '2026-11-25T10:00:00Z', completed: true },
        { id: 'fs2', taskId: 't2', kind: 'focus', minutes: 10, endedAt: '2026-11-25T11:00:00Z', completed: false },
      ],
    },
  };
  const stats = goalProgressMap(tasks, days);
  assert.deepEqual(stats['g-q4'], {
    totalTasks: 2,
    doneTasks: 1,
    focusSessions: 1,
    focusMinutes: 35,
  });

  const plans = [
    { id: 'Y:2026', goals: [{ id: 'g-y', title: 'Build calmly', done: false }] },
    { id: 'Q:2026-Q4', goals: [{ id: 'g-q4', title: 'Launch planner', done: false }] },
  ];
  const parsed = parseBackup(makeBackup(tasks, Object.values(days), plans, DEFAULT_SETTINGS));
  assert.equal(parsed.plans.length, 2);
  assert.equal(parsed.plans.find(p => p.id === 'Y:2026')?.goals[0].title, 'Build calmly');
  assert.equal(parsed.plans.find(p => p.id === 'Q:2026-Q4')?.goals[0].title, 'Launch planner');
  assert.equal(parsed.tasks.find(t => t.id === 'b1')?.goalId, 'g-q4');
});

test('yearReview aggregates yearly stats, best month, habit streaks, stale bucket items, and Markdown export', () => {
  const habits = [{ id: 'h1', name: 'Walk' }];
  const tasks = [
    task({ id: 't1', category: 'work', date: '2026-10-10', done: true, completedAt: '2026-10-10T18:00:00Z' }),
    task({ id: 't2', category: 'health', date: '2026-11-20', done: true, completedAt: '2026-11-20T18:00:00Z' }),
    task({ id: 't-old-yr', category: 'work', date: '2025-12-30', done: true, completedAt: '2025-12-30T18:00:00Z' }),
    task({ id: 'b-stale', title: 'Old idea', date: null, done: false, createdAt: '2026-10-01T08:00:00Z' }),
    task({ id: 'b-fresh', title: 'Fresh idea', date: null, done: false, createdAt: '2026-11-24T08:00:00Z' }),
  ];
  const days = {
    '2026-10-10': {
      date: '2026-10-10',
      habits: { h1: true },
      note: '',
      sessions: [
        { id: 's1', taskId: 't1', kind: 'focus', minutes: 60, endedAt: '2026-10-10T12:00:00Z', completed: true },
        { id: 'b1', taskId: null, kind: 'break', minutes: 10, endedAt: '2026-10-10T12:10:00Z', completed: true },
      ],
    },
    '2026-10-11': { date: '2026-10-11', habits: { h1: true }, note: '', sessions: [] },
    '2026-10-12': { date: '2026-10-12', habits: { h1: true }, note: '', sessions: [] },
    '2026-11-20': {
      date: '2026-11-20',
      habits: { h1: true },
      note: '',
      sessions: [{ id: 's2', taskId: 't2', kind: 'focus', minutes: 25, endedAt: '2026-11-20T12:00:00Z', completed: true }],
    },
    '2025-12-30': {
      date: '2025-12-30',
      habits: { h1: true },
      note: '',
      sessions: [{ id: 's-old', taskId: 't-old-yr', kind: 'focus', minutes: 90, endedAt: '2025-12-30T12:00:00Z', completed: true }],
    },
  };

  const yr = yearReview(tasks, days, habits, 2026, '2026-11-25');
  assert.equal(yr.totalFocusedMin, 85);
  assert.equal(yr.focusSessions, 2);
  assert.equal(yr.completedTasks, 2);
  assert.equal(yr.activeDays, 4);
  assert.deepEqual(yr.bestMonth, { ym: '2026-10', focusedMin: 60 });
  assert.equal(yr.categories[0].id, 'work');
  assert.equal(yr.topHabits[0].daysDone, 4);
  assert.equal(yr.topHabits[0].longestStreak, 3);
  assert.equal(yr.staleBucketIds.has('b-stale'), true);
  assert.equal(yr.staleBucketIds.has('b-fresh'), false);

  const md = formatYearReviewMarkdown(yr, [{ id: 'gy', title: 'Focus deeply', done: false }]);
  assert.match(md, /## 2026 Year in Review/);
  assert.match(md, /\*\*Focused:\*\* 1h 25m/);
  assert.match(md, /### 2027 Annual Themes/);
  assert.match(md, /- \[ \] Focus deeply/);
});

test('isStuckTask, stuckTasks, and weeklyReview().stuck flag tasks rolled over 3+ times', () => {
  const list = [
    task({ id: 'ok', rolloverCount: 2, done: false }),
    task({ id: 'stuck-a', rolloverCount: 3, priority: 'normal', done: false }),
    task({ id: 'stuck-b', rolloverCount: 5, priority: 'normal', done: false }),
    task({ id: 'stuck-c', rolloverCount: 3, priority: 'high', done: false }),
    task({ id: 'stuck-done', rolloverCount: 6, done: true }),
  ];

  assert.equal(isStuckTask(list[0]), false);
  assert.equal(isStuckTask(list[1]), true);
  assert.equal(isStuckTask(list[4]), false);
  assert.deepEqual(stuckTasks(list).map(t => t.id), ['stuck-b', 'stuck-c', 'stuck-a']);

  const review = weeklyReview(list, {}, '2026-11-23', []);
  assert.deepEqual(review.stuck.map(t => t.id), ['stuck-b', 'stuck-c', 'stuck-a']);
});

test('matchesContextLens and filterTasksByLens partition work/career from personal categories', () => {
  const list = [
    task({ id: 'w', category: 'work' }),
    task({ id: 'c', category: 'career' }),
    task({ id: 'p', category: 'personal' }),
    task({ id: 'f', category: 'family' }),
    task({ id: 'pk', category: 'parked' }),
  ];

  assert.equal(matchesContextLens('work', 'work'), true);
  assert.equal(matchesContextLens('career', 'work'), true);
  assert.equal(matchesContextLens('family', 'work'), false);
  assert.equal(matchesContextLens('family', 'personal'), true);
  assert.equal(matchesContextLens('parked', 'personal'), true);
  assert.equal(matchesContextLens('work', 'all'), true);

  assert.deepEqual(filterTasksByLens(list, 'all').map(t => t.id), ['w', 'c', 'p', 'f', 'pk']);
  assert.deepEqual(filterTasksByLens(list, 'work').map(t => t.id), ['w', 'c']);
  assert.deepEqual(filterTasksByLens(list, 'personal').map(t => t.id), ['p', 'f', 'pk']);
});

test('isWaitingTask skips stuck flag and rolloverCount increment while backup round-trips waitingOn and spotlight', () => {
  const waiting = task({ id: 'w1', date: '2026-11-24', rolloverCount: 4, waitingOn: 'PR review', done: false });
  const waitingDone = task({ id: 'w2', date: '2026-11-24', rolloverCount: 0, waitingOn: 'Reply', done: true });
  const spot = task({ id: 'sp1', date: '2026-11-25', spotlight: true });

  assert.equal(isWaitingTask(waiting), true);
  assert.equal(isWaitingTask(waitingDone), false);
  assert.equal(isStuckTask(waiting), false);

  const carried = carryForwardPending([waiting], '2026-11-25');
  assert.equal(carried.movedCount, 1);
  assert.equal(carried.tasks[0].date, '2026-11-25');
  assert.equal(carried.tasks[0].rolloverCount, 4, 'waiting task rolloverCount does not increment');

  const roundTrip = parseBackup(makeBackup([waiting, spot], [], [], DEFAULT_SETTINGS));
  assert.equal(roundTrip.tasks.find(t => t.id === 'w1')?.waitingOn, 'PR review');
  assert.equal(roundTrip.tasks.find(t => t.id === 'sp1')?.spotlight, true);
});

test('isEmptyDayRecord and backup round-trip preserve evening shutdown and firstThingNext', () => {
  const onlyFirstThing = { date: '2026-11-25', habits: {}, note: '', sessions: [], firstThingNext: 'Draft RFC' };
  const onlyShutdown = { date: '2026-11-26', habits: {}, note: '', sessions: [], shutdownAt: '2026-11-26T22:00:00Z' };
  const empty = { date: '2026-11-27', habits: {}, note: '', sessions: [] };

  assert.equal(isEmptyDayRecord(onlyFirstThing), false);
  assert.equal(isEmptyDayRecord(onlyShutdown), false);
  assert.equal(isEmptyDayRecord(empty), true);

  const parsed = parseBackup(makeBackup([], [onlyFirstThing, onlyShutdown, empty], [], DEFAULT_SETTINGS));
  assert.equal(parsed.days.length, 2);
  assert.equal(parsed.days.find(d => d.date === '2026-11-25')?.firstThingNext, 'Draft RFC');
  assert.equal(parsed.days.find(d => d.date === '2026-11-26')?.shutdownAt, '2026-11-26T22:00:00Z');
});

test('flexible weekly habit targets compute week progress, weekly streaks, weighted habitPct, and backup round-trip', () => {
  const gym = { id: 'gym', name: 'Gym', targetPerWeek: 3 };
  const daily = { id: 'read', name: 'Read' };
  assert.equal(habitTargetPerWeek(gym), 3);
  assert.equal(habitTargetPerWeek(daily), 7);
  assert.equal(habitTargetPerWeek({ targetPerWeek: 99 }), 7);

  const days = {
    // Previous week (Mon Nov 16 - Sun Nov 22): 3 Gym days -> met!
    '2026-11-16': { date: '2026-11-16', habits: { gym: true }, note: '', sessions: [] },
    '2026-11-18': { date: '2026-11-18', habits: { gym: true }, note: '', sessions: [] },
    '2026-11-20': { date: '2026-11-20', habits: { gym: true }, note: '', sessions: [] },
    // Current week (Mon Nov 23 - Sun Nov 29): 4 Gym days -> met (capped at 3 for habitPct)!
    '2026-11-23': { date: '2026-11-23', habits: { gym: true }, note: '', sessions: [] },
    '2026-11-24': { date: '2026-11-24', habits: { gym: true }, note: '', sessions: [] },
    '2026-11-25': { date: '2026-11-25', habits: { gym: true }, note: '', sessions: [] },
    '2026-11-26': { date: '2026-11-26', habits: { gym: true }, note: '', sessions: [] },
  };
  assert.equal(habitWeekDoneCount(days, 'gym', '2026-11-25'), 4);
  assert.equal(habitWeeklyStreak(days, gym, '2026-11-25'), 2);

  const review = weeklyReview([], days, '2026-11-23', [gym]);
  assert.equal(review.habitPct, 100);
  assert.equal(review.habitRows[0].targetPerWeek, 3);
  assert.equal(review.habitRows[0].met, true);

  const cleaned = cleanSettings({
    habits: [
      { id: 'gym', name: 'Gym', targetPerWeek: 3 },
      { id: 'read', name: 'Read', targetPerWeek: 7 },
    ],
  });
  assert.equal(cleaned.habits[0].targetPerWeek, 3);
  assert.equal('targetPerWeek' in cleaned.habits[1], false);

  const roundTrip = parseBackup(makeBackup([], [], [], cleaned));
  assert.equal(roundTrip.settings.habits[0].targetPerWeek, 3);
});

test('expanded recurrences (weekdays/weekly/biweekly/quarterly) and checklist templates round-trip cleanly', () => {
  assert.equal(nextWeekdayIso('2026-11-27'), '2026-11-30'); // Fri -> Mon
  assert.equal(nextWeekdayIso('2026-11-28'), '2026-11-30'); // Sat -> Mon
  assert.equal(nextWeekdayIso('2026-11-25'), '2026-11-26'); // Wed -> Thu

  assert.equal(nextRecurringDate('2026-11-25', 'weekly'), '2026-12-02');
  assert.equal(nextRecurringDate('2026-11-25', 'biweekly'), '2026-12-09');
  assert.equal(nextRecurringDate('2026-11-30', 'quarterly'), '2027-02-28');
  assert.equal(recurrenceShortLabel('biweekly'), 'Biweekly');
  assert.equal(recurrenceShortLabel('none'), '');

  const weekly = task({
    id: 'w1',
    title: 'Weekly sync prep',
    date: '2026-11-25',
    recurrence: 'weekly',
    goalId: 'g-q4',
    spotlight: true,
    waitingOn: 'Slides',
    done: true,
    subtasks: [{ id: 's1', title: 'Gather metrics', done: true }],
  });
  const next = nextRecurringTask(weekly, '2026-11-25', 'w2', 1);
  assert.ok(next);
  assert.equal(next.date, '2026-12-02');
  assert.equal(next.title, 'Weekly sync prep');
  assert.equal(next.recurrence, 'weekly');
  assert.equal(next.goalId, 'g-q4');
  assert.equal(next.done, false);
  assert.equal(next.subtasks[0].done, false);
  assert.equal(next.spotlight, undefined);
  assert.equal(next.waitingOn, undefined);

  const settings = cleanSettings({
    templates: [
      {
        id: 'tpl-1',
        title: 'Release checklist',
        category: 'work',
        priority: 'high',
        subtasks: ['Run tests', 'Deploy'],
        notes: 'Check canary',
        recurrence: 'weekly',
      },
    ],
  });
  const roundTrip = parseBackup(makeBackup([weekly], [], [], settings));
  assert.equal(roundTrip.tasks[0].recurrence, 'weekly');
  assert.equal(roundTrip.settings.templates?.length, 1);
  assert.deepEqual(roundTrip.settings.templates[0].subtasks, ['Run tests', 'Deploy']);
  assert.equal(roundTrip.settings.templates[0].recurrence, 'weekly');
});

test('focusTimeOfDay, weeklyFocusTrend, and staleBucketTasks summarize peak hours, 4-week deltas, and idle bucket items', () => {
  const days = {
    // Current week: Mon 2026-11-23 .. Sun 2026-11-29
    '2026-11-25': {
      date: '2026-11-25',
      habits: {},
      note: '',
      sessions: [
        { id: 's-am', taskId: 't1', kind: 'focus', minutes: 50, endedAt: new Date(2026, 10, 25, 9, 30, 0).toISOString(), completed: true },
        { id: 's-mid', taskId: 't1', kind: 'focus', minutes: 25, endedAt: new Date(2026, 10, 25, 13, 0, 0).toISOString(), completed: true },
        { id: 's-pm', taskId: 't1', kind: 'focus', minutes: 15, endedAt: new Date(2026, 10, 25, 16, 15, 0).toISOString(), completed: true },
        { id: 's-eve', taskId: 't1', kind: 'focus', minutes: 10, endedAt: new Date(2026, 10, 25, 20, 0, 0).toISOString(), completed: false },
        { id: 'b-am', taskId: null, kind: 'break', minutes: 10, endedAt: new Date(2026, 10, 25, 10, 0, 0).toISOString(), completed: true },
      ],
    },
    // Previous week 1: Mon 2026-11-16
    '2026-11-16': {
      date: '2026-11-16',
      habits: {},
      note: '',
      sessions: [
        { id: 's-p1', taskId: 'p1', kind: 'focus', minutes: 60, endedAt: new Date(2026, 10, 16, 10, 0, 0).toISOString(), completed: true },
      ],
    },
    // Previous week 2: Mon 2026-11-09
    '2026-11-09': {
      date: '2026-11-09',
      habits: {},
      note: '',
      sessions: [
        { id: 's-p2', taskId: 'p2', kind: 'focus', minutes: 40, endedAt: new Date(2026, 10, 9, 10, 0, 0).toISOString(), completed: true },
      ],
    },
    // Outside 28d window (should be excluded from peakHours)
    '2026-10-01': {
      date: '2026-10-01',
      habits: {},
      note: '',
      sessions: [
        { id: 's-old', taskId: 'p2', kind: 'focus', minutes: 120, endedAt: new Date(2026, 9, 1, 21, 0, 0).toISOString(), completed: true },
      ],
    },
  };

  const peaks = focusTimeOfDay(days, '2026-11-25', 28);
  assert.deepEqual(peaks.map(b => [b.id, b.minutes, b.pct]), [
    ['morning', 150, 75],
    ['midday', 25, 13],
    ['afternoon', 15, 8],
    ['evening', 10, 5],
  ]);

  const tasks = [
    task({ id: 't1', date: '2026-11-25', done: true }),
    task({ id: 'p1', date: '2026-11-16', done: true }),
    task({ id: 'p2', date: '2026-11-09', done: false }),
    task({ id: 'p2b', date: '2026-11-10', done: true }),
    task({ id: 'b-oldest', title: 'Oldest idea', date: null, done: false, createdAt: '2026-10-20T09:00:00Z' }),
    task({ id: 'b-stale', title: 'Stale idea', date: null, done: false, createdAt: '2026-11-10T09:00:00Z' }),
    task({ id: 'b-worked', title: 'Recently worked', date: null, done: false, createdAt: '2026-10-01T09:00:00Z' }),
    task({ id: 'b-worked-slice', title: 'Recently worked', sourceTaskId: 'b-worked', date: '2026-11-20', done: true }),
    task({ id: 'b-fresh', title: 'Fresh idea', date: null, done: false, createdAt: '2026-11-20T09:00:00Z' }),
  ];

  const trend = weeklyFocusTrend(tasks, days, '2026-11-23', []);
  assert.equal(trend.prevWeeksWithFocus, 2);
  assert.equal(trend.avgPrev4WeeksMin, 50);
  assert.equal(trend.deltaMin, 50); // 100 current - 50 avg
  assert.equal(trend.prevWeeksWithTasks, 2);
  assert.equal(trend.avgPrev4WeeksCompletionPct, 75); // (100% + 50%) / 2
  assert.equal(trend.deltaCompletionPct, 25); // 100% current - 75% avg

  const stale = staleBucketTasks(tasks, days, '2026-11-25', 14);
  assert.deepEqual(stale.map(item => [item.task.id, item.daysIdle]), [
    ['b-oldest', 36],
    ['b-stale', 15],
  ]);
});

test('searchPlanner matches tasks, bucket items, subtasks, notes, focus goals, and period goals with ranking', () => {
  const tasks = [
    task({ id: 't1', title: 'Ship launch blog post', category: 'work', date: '2026-11-25', done: false }),
    task({ id: 't2', title: 'Prepare deck', notes: 'Include launch metrics', category: 'career', date: '2026-11-24', done: true }),
    task({
      id: 'b1',
      title: 'Garage cleanup',
      category: 'household',
      date: null,
      done: false,
      subtasks: [{ id: 'st1', title: 'Sort paint cans', done: false }],
    }),
  ];
  const days = {
    '2026-11-25': {
      date: '2026-11-25',
      habits: {},
      note: 'Great momentum on launch day checklist and retro.',
      sessions: [
        {
          id: 's1',
          taskId: 't1',
          kind: 'focus',
          minutes: 25,
          endedAt: new Date(2026, 10, 25, 10, 0, 0).toISOString(),
          completed: true,
          focusGoal: 'Draft launch headline',
        },
        {
          id: 's2',
          taskId: 't1',
          kind: 'focus',
          minutes: 20,
          endedAt: new Date(2026, 10, 25, 11, 0, 0).toISOString(),
          completed: true,
        },
      ],
    },
  };
  const plans = {
    'Q:2026-Q4': {
      id: 'Q:2026-Q4',
      goals: [{ id: 'g1', title: 'Launch v2 cleanly', done: false }],
    },
  };

  assert.deepEqual(searchPlanner('   ', tasks, days, plans), []);

  const launchHits = searchPlanner('launch', tasks, days, plans);
  assert.deepEqual(
    launchHits.map(h => h.kind),
    ['goal', 'task', 'focus', 'note', 'task'],
  );
  assert.equal(launchHits[0].title, 'Launch v2 cleanly');
  assert.equal(launchHits[1].title, 'Ship launch blog post');
  assert.equal(launchHits[2].title, 'Draft launch headline');
  assert.equal(launchHits[4].done, true);

  const subHits = searchPlanner('paint cans', tasks, days, plans);
  assert.equal(subHits.length, 1);
  assert.equal(subHits[0].kind, 'bucket');
  assert.equal(subHits[0].title, 'Garage cleanup');

  const multiHits = searchPlanner('momentum retro', tasks, days, plans);
  assert.equal(multiHits.length, 1);
  assert.equal(multiHits[0].kind, 'note');
});

test('goal tree links Annual -> Quarterly -> Monthly -> Weekly goals, rolls up progress without double counting, and handles cycles', () => {
  const plans = {
    'Y:2027': {
      id: 'Y:2027',
      goals: [{ id: 'g-year', title: 'Get healthier', done: false }],
    },
    'Q:2027-Q1': {
      id: 'Q:2027-Q1',
      goals: [{ id: 'g-q1', title: 'Complete checkups', done: false, parentGoalId: 'g-year' }],
    },
    'M:2027-01': {
      id: 'M:2027-01',
      goals: [{ id: 'g-jan', title: 'Finish medical exams', done: false, parentGoalId: 'g-q1' }],
    },
    'W:2027-01-04': {
      id: 'W:2027-01-04',
      goals: [{ id: 'g-wk1', title: 'Book appointments', done: true, parentGoalId: 'g-jan' }],
    },
    'M:2027-02': {
      id: 'M:2027-02',
      goals: [
        { id: 'cyc-a', title: 'Cycle A', done: false, parentGoalId: 'cyc-b' },
        { id: 'cyc-b', title: 'Cycle B', done: false, parentGoalId: 'cyc-a' },
      ],
    },
  };
  const tasks = [
    task({ id: 'b-scan', title: 'CT Scan', date: null, goalId: 'g-jan', done: false }),
    task({ id: 's-scan', title: 'CT Scan', sourceTaskId: 'b-scan', date: '2027-01-05', goalId: 'g-jan', done: false }),
    task({ id: 't-call', title: 'Call clinic', date: '2027-01-04', goalId: 'g-wk1', done: true }),
    task({ id: 't-q1', title: 'Review labs', date: '2027-02-01', goalId: 'g-q1', done: false }),
  ];
  const days = {
    '2027-01-04': {
      date: '2027-01-04',
      habits: {},
      note: '',
      sessions: [{ id: 's1', taskId: 't-call', kind: 'focus', minutes: 25, endedAt: '2027-01-04T10:00:00Z', completed: true }],
    },
    '2027-01-05': {
      date: '2027-01-05',
      habits: {},
      note: '',
      sessions: [{ id: 's2', taskId: 's-scan', kind: 'focus', minutes: 40, endedAt: '2027-01-05T10:00:00Z', completed: true }],
    },
  };

  // Recursive roll-up in goalProgressMap without double-counting bucket daily slice
  const stats = goalProgressMap(tasks, days, plans);
  assert.deepEqual(stats['g-wk1'], { totalTasks: 1, doneTasks: 1, focusSessions: 1, focusMinutes: 25 });
  assert.deepEqual(stats['g-jan'], { totalTasks: 2, doneTasks: 1, focusSessions: 2, focusMinutes: 65 });
  assert.deepEqual(stats['g-q1'], { totalTasks: 3, doneTasks: 1, focusSessions: 2, focusMinutes: 65 });
  assert.deepEqual(stats['g-year'], { totalTasks: 3, doneTasks: 1, focusSessions: 2, focusMinutes: 65 });

  // buildGoalTree builds nested subtree and splits open vs completed tasks
  const roots = buildGoalTree(plans, tasks, days);
  const yearNode = findGoalSubtree(roots, 'g-year');
  assert.ok(yearNode);
  assert.equal(yearNode.totalGoals, 4);
  assert.equal(yearNode.doneGoals, 1);
  assert.equal(yearNode.totalTasks, 3);
  assert.equal(yearNode.doneTasks, 1);
  assert.equal(yearNode.focusMinutes, 65);
  assert.equal(yearNode.completionPct, 33);
  assert.equal(yearNode.children[0].goal.id, 'g-q1');
  assert.equal(yearNode.children[0].openTasks.length, 1);
  assert.equal(yearNode.children[0].children[0].goal.id, 'g-jan');
  assert.equal(yearNode.children[0].children[0].children[0].completedTasks[0].id, 't-call');

  // Cycle nodes stay finite and don't hang flattenGoalNodes
  const flat = flattenGoalNodes(roots);
  assert.equal(flat.length, 6);

  // includeWeekly: false omits W: nodes while still rolling W: tasks up to the parent M: goal
  const noWeeklyRoots = buildGoalTree(plans, tasks, days, { includeWeekly: false });
  const noWeeklyYear = findGoalSubtree(noWeeklyRoots, 'g-year');
  assert.ok(noWeeklyYear);
  assert.equal(noWeeklyYear.totalGoals, 3);
  assert.equal(noWeeklyYear.totalTasks, 3);
  assert.equal(noWeeklyYear.doneTasks, 1);
  assert.equal(noWeeklyYear.children[0].children[0].children.length, 0);
  assert.equal(noWeeklyYear.children[0].children[0].tasks.length, 2);

  // Backup round-trip preserves parentGoalId
  const parsed = parseBackup(makeBackup(tasks, Object.values(days), Object.values(plans), DEFAULT_SETTINGS));
  const q1Plan = parsed.plans.find(p => p.id === 'Q:2027-Q1');
  assert.equal(q1Plan?.goals[0].parentGoalId, 'g-year');
});

test('future-goal tasks are deferred from active bucket and appear in upcomingBucketTasks', () => {
  assert.equal(planStartIso('W:2026-12-28'), '2026-12-28');
  assert.equal(planStartIso('M:2027-01'), '2027-01-01');
  assert.equal(planStartIso('Q:2027-Q2'), '2027-04-01');
  assert.equal(planStartIso('Y:2027'), '2027-01-01');
  assert.equal(planStartIso('invalid'), null);
  assert.equal(planStartIso('M:2027-13'), null);
  assert.equal(planStartIso('Q:2027-Q5'), null);

  const plans = {
    'Y:2026': { id: 'Y:2026', goals: [{ id: 'g-2026', title: 'Current year', done: false }] },
    'Y:2027': { id: 'Y:2027', goals: [{ id: 'g-2027', title: 'Next year', done: false }] },
    'Q:2027-Q2': { id: 'Q:2027-Q2', goals: [{ id: 'g-q2', title: 'Q2 goal', done: false }] },
    'M:2027-01': { id: 'M:2027-01', goals: [{ id: 'g-jan', title: 'Jan goal', done: false }] },
    'W:2026-12-28': { id: 'W:2026-12-28', goals: [{ id: 'g-wk', title: 'Next week goal', done: false }] },
  };
  const oldCreated = '2026-10-01T10:00:00Z';
  const tasks = [
    task({ id: 't-unlinked', title: 'Unlinked', date: null, createdAt: oldCreated }),
    task({ id: 't-cur', title: 'Current year task', date: null, goalId: 'g-2026', createdAt: oldCreated }),
    task({ id: 't-wk', title: 'Next week task', date: null, goalId: 'g-wk', createdAt: oldCreated }),
    task({ id: 't-jan', title: 'Jan goal task', date: null, goalId: 'g-jan', createdAt: oldCreated }),
    task({ id: 't-yr', title: '2027 theme task', date: null, goalId: 'g-2027', priority: 'high', createdAt: oldCreated }),
    task({ id: 't-q2', title: 'Q2 goal task', date: null, goalId: 'g-q2', createdAt: oldCreated }),
    task({
      id: 't-rec-feb',
      title: 'Feb - Pay insurance',
      date: null,
      recurrence: 'monthly',
      bucketMonth: '2027-02',
      createdAt: oldCreated,
    }),
  ];

  // On 2026-12-20, only unlinked and current-year tasks belong in active bucket
  assert.deepEqual(
    bucketTasks(tasks, '2026-12-20', plans).map(t => t.id),
    ['t-unlinked', 't-cur'],
  );

  // Upcoming bucket sorts soonest-first, then priority
  const upcoming = upcomingBucketTasks(tasks, '2026-12-20', plans);
  assert.deepEqual(
    upcoming.map(u => [u.task.id, u.startIso, u.periodLabel, u.goalTitle]),
    [
      ['t-wk', '2026-12-28', 'Wk Dec 28', 'Next week goal'],
      ['t-yr', '2027-01-01', '2027', 'Next year'],
      ['t-jan', '2027-01-01', 'Jan 2027', 'Jan goal'],
      ['t-rec-feb', '2027-02-01', 'Feb 2027', null],
      ['t-q2', '2027-04-01', 'Q2 2027', 'Q2 goal'],
    ],
  );

  // Once 2027-01-01 arrives, next-week, 2027 year, and Jan goal tasks enter the active bucket
  assert.deepEqual(
    bucketTasks(tasks, '2027-01-01', plans).map(t => t.id),
    ['t-yr', 't-unlinked', 't-cur', 't-wk', 't-jan'],
  );

  // staleBucketTasks and reminderSummary ignore future-goal tasks when plans are passed
  assert.deepEqual(
    staleBucketTasks(tasks, {}, '2026-12-20', 14, plans).map(s => s.task.id),
    ['t-cur', 't-unlinked'],
  );
  const summary = reminderSummary(tasks, '2026-12-20', plans);
  assert.equal(summary.body, '2 tasks waiting in your Bucket.');
});




test('task start reminders: planning, delivery memory, snooze, and iOS scheduling', () => {
  const at = time => new Date(`2026-11-25T${time}:00`).getTime();
  const none = { fired: {}, snoozed: {} };
  const mk = (id, over = {}) => ({
    id, title: id, date: '2026-11-25', startTime: '14:00', done: false, waitingOn: null, ...over,
  });
  const t = mk('a');
  const key = taskReminderKey(t);
  const keys = (tasks, now, mem = none, lead = 5) =>
    planTaskReminders(tasks, lead, at(now), mem).map(r => r.taskId);

  assert.equal(planTaskReminders([t], 5, at('09:00'), none)[0].fireAt, at('13:55'));
  assert.deepEqual(keys([t], '09:00', none, null), [], 'off');
  assert.equal(planTaskReminders([t], 0, at('09:00'), none)[0].fireAt, at('14:00'), '0 is not off');
  assert.deepEqual(
    keys([mk('b', { done: true }), mk('c', { waitingOn: 'Sam' }), mk('d', { date: null }), mk('e', { startTime: null })], '09:00'),
    [],
  );
  assert.deepEqual(keys([t], '14:09'), ['a'], 'late but within grace');
  assert.deepEqual(keys([t], '14:10'), [], 'too late');

  // Delivered once; a rescheduled task gets a new reminder; a future iOS entry is still pending.
  const fired = { fired: { [key]: at('13:55') }, snoozed: {} };
  assert.deepEqual(keys([t], '13:56', fired), []);
  assert.deepEqual(keys([mk('a', { startTime: '15:00' })], '13:56', fired), ['a']);
  assert.deepEqual(keys([t], '13:00', fired), ['a']);

  // Snoozing brings a delivered reminder back exactly once.
  const snoozed = { fired: { [key]: at('13:55') }, snoozed: { [key]: at('14:06') } };
  assert.equal(planTaskReminders([t], 5, at('13:56'), snoozed)[0].fireAt, at('14:06'));
  assert.deepEqual(keys([t], '14:12', snoozed), ['a']);
  assert.deepEqual(keys([t], '14:07', { ...snoozed, fired: { [key]: at('14:06') } }), []);

  // iOS: inside the lead window falls back to the start time; started tasks are not scheduled.
  const native = (tasks, now) => nativeTaskReminders(planTaskReminders(tasks, 5, at(now), none), at(now));
  assert.equal(native([t], '13:58')[0].fireAt, at('14:00'));
  assert.deepEqual(native([t], '14:03'), []);
  assert.equal(native(Array.from({ length: 60 }, (_, i) => mk(`n${i}`)), '09:00').length, MAX_NATIVE_TASK_REMINDERS);

  const r = planTaskReminders([t], 5, at('09:00'), none)[0];
  assert.equal(taskReminderText(r, at('13:55')), 'Starts in 5 min · 14:00');
  assert.equal(taskReminderText(r, at('14:00')), 'Starting now · 14:00');
  assert.equal(taskReminderText(r, at('14:06')), 'Planned for 14:00');

  const id = taskReminderNotificationId(key);
  assert.ok(Number.isInteger(id) && id >= 100_000_000 && id < 2 ** 31);
  assert.notEqual(id, taskReminderNotificationId(taskReminderKey(mk('b'))));

  assert.deepEqual(cleanTaskReminderMemory({ fired: { x: 1, y: at('13:00'), z: 'no' } }, at('14:00')), {
    fired: { y: at('13:00') },
    snoozed: {},
  });
  assert.equal(cleanSettings({}).taskReminderMin, null);
  assert.equal(cleanSettings({ taskReminderMin: 0 }).taskReminderMin, 0);
  assert.equal(cleanSettings({ taskReminderMin: 7 }).taskReminderMin, null);
});

test('groupTasksByGoal orders by scope, sorts priorities, and puts unlinked/orphan last', () => {
  const mk = (id, overrides = {}) => ({
    id,
    title: id,
    date: null,
    startTime: null,
    durationMin: 30,
    priority: 'normal',
    top3: false,
    category: 'work',
    subtasks: [],
    notes: '',
    done: false,
    completedAt: null,
    rolloverCount: 0,
    order: 0,
    createdAt: '2026-11-01T09:00:00Z',
    ...overrides,
  });

  const plans = {
    'Y:2026': { id: 'Y:2026', goals: [{ id: 'g-y', title: 'Annual Health', done: false }] },
    'Q:2026-Q4': { id: 'Q:2026-Q4', goals: [{ id: 'g-q', title: 'Launch v2', done: false }] },
    'M:2026-11': { id: 'M:2026-11', goals: [{ id: 'g-m', title: 'Ship API', done: false }] },
    'W:2026-11-23': { id: 'W:2026-11-23', goals: [{ id: 'g-w', title: 'Finish docs', done: false }] },
  };

  const tasks = [
    mk('unlinked-low', { order: 2 }),
    mk('orphan', { goalId: 'g-missing', priority: 'high', order: 1 }),
    mk('w-task', { goalId: 'g-w' }),
    mk('m-norm', { goalId: 'g-m', priority: 'normal', order: 1 }),
    mk('m-high', { goalId: 'g-m', priority: 'high', order: 2 }),
    mk('q-task', { goalId: 'g-q' }),
    mk('y-task', { goalId: 'g-y' }),
  ];

  const groups = groupTasksByGoal(tasks, plans);
  assert.deepEqual(
    groups.map(g => ({ goalId: g.goalId, title: g.title, periodLabel: g.periodLabel })),
    [
      { goalId: 'g-y', title: 'Annual Health', periodLabel: '2026' },
      { goalId: 'g-q', title: 'Launch v2', periodLabel: 'Q4 2026' },
      { goalId: 'g-m', title: 'Ship API', periodLabel: 'Nov 2026' },
      { goalId: 'g-w', title: 'Finish docs', periodLabel: 'Wk Nov 23' },
      { goalId: null, title: 'Unlinked', periodLabel: null },
    ],
  );
  assert.deepEqual(groups[2].tasks.map(t => t.id), ['m-high', 'm-norm']);
  assert.deepEqual(groups[4].tasks.map(t => t.id), ['orphan', 'unlinked-low']);
});

test('deduplicatePulledSlices collapses duplicate (sourceTaskId, date) slices, merges metadata, and remaps sessions', () => {
  const bucketParent = task({ id: 'parent', date: null, title: 'Mainframe Batch Job 5' });
  const carriedSlice = task({
    id: 't-old',
    sourceTaskId: 'parent',
    date: '2026-12-28',
    rolloverCount: 4,
    priority: 'normal',
    notes: '',
    startTime: null,
    createdAt: '2026-12-20T09:00:00Z',
  });
  const freshSlice = task({
    id: 't-fresh',
    sourceTaskId: 'parent',
    date: '2026-12-28',
    rolloverCount: 0,
    priority: 'high',
    top3: true,
    spotlight: true,
    startTime: '10:00',
    notes: 'Check job log',
    createdAt: '2026-12-28T08:00:00Z',
  });
  const otherDaySlice = task({
    id: 't-other-day',
    sourceTaskId: 'parent',
    date: '2026-12-29',
  });
  const standaloneA = task({ id: 'solo-a', date: '2026-12-28', title: 'Same title' });
  const standaloneB = task({ id: 'solo-b', date: '2026-12-28', title: 'Same title' });

  // Also test done: true wins over done: false on the same day
  const doneParent = task({ id: 'p-done', date: null });
  const doneSlice = task({
    id: 'd-done',
    sourceTaskId: 'p-done',
    date: '2026-12-28',
    done: true,
    completedAt: '2026-12-28T10:00:00Z',
    rolloverCount: 0,
  });
  const openSlice = task({
    id: 'd-open',
    sourceTaskId: 'p-done',
    date: '2026-12-28',
    done: false,
    rolloverCount: 3,
    spotlight: true,
  });

  const days = {
    '2026-12-28': {
      date: '2026-12-28',
      habits: {},
      note: '',
      sessions: [
        { id: 's-1', taskId: 't-fresh', kind: 'focus', minutes: 25, endedAt: '2026-12-28T09:30:00Z', completed: true },
        { id: 's-2', taskId: 'd-open', kind: 'focus', minutes: 10, endedAt: '2026-12-28T11:00:00Z', completed: false },
      ],
    },
  };

  const res = deduplicatePulledSlices(
    [bucketParent, carriedSlice, freshSlice, otherDaySlice, standaloneA, standaloneB, doneParent, doneSlice, openSlice],
    days,
  );

  assert.equal(res.changed, true);
  // t-fresh has 25m focus vs t-old 0m focus, so t-fresh survives and absorbs rolloverCount=4
  assert.equal(res.tasks.find(t => t.id === 't-old'), undefined);
  const survived = res.tasks.find(t => t.id === 't-fresh');
  assert.ok(survived);
  assert.equal(survived.rolloverCount, 4);
  assert.equal(survived.priority, 'high');
  assert.equal(survived.top3, true);
  assert.equal(survived.spotlight, true);
  assert.equal(survived.startTime, '10:00');
  assert.equal(survived.notes, 'Check job log');

  // Done slice wins over open slice; spotlight is cleared on done survivor
  assert.equal(res.tasks.find(t => t.id === 'd-open'), undefined);
  const survivedDone = res.tasks.find(t => t.id === 'd-done');
  assert.ok(survivedDone);
  assert.equal(survivedDone.done, true);
  assert.equal(survivedDone.rolloverCount, 3);
  assert.equal(survivedDone.spotlight, undefined);

  // Remapped focus session from dropped d-open -> surviving d-done
  assert.equal(res.changedDays.length, 1);
  assert.equal(res.days['2026-12-28'].sessions.find(s => s.id === 's-1')?.taskId, 't-fresh');
  assert.equal(res.days['2026-12-28'].sessions.find(s => s.id === 's-2')?.taskId, 'd-done');

  // Distinct dates and standalone tasks remain untouched
  assert.ok(res.tasks.find(t => t.id === 't-other-day'));
  assert.ok(res.tasks.find(t => t.id === 'solo-a'));
  assert.ok(res.tasks.find(t => t.id === 'solo-b'));
});

test('rolloverTo skips Bucket slices already on target date and keeps only newest candidate per sourceTaskId', () => {
  const list = [
    task({ id: 'b-existing', date: null }),
    task({ id: 's-target', sourceTaskId: 'b-existing', date: '2026-12-28' }),
    task({ id: 's-old-dup', sourceTaskId: 'b-existing', date: '2026-12-24' }),

    task({ id: 'b-two', date: null }),
    task({ id: 's-older', sourceTaskId: 'b-two', date: '2026-12-23' }),
    task({ id: 's-newer', sourceTaskId: 'b-two', date: '2026-12-26' }),

    task({ id: 'solo', date: '2026-12-25' }),
  ];

  const res = rolloverTo(list, ['s-old-dup', 's-older', 's-newer', 'solo'], '2026-12-28');
  assert.equal(res.movedCount, 2);
  assert.equal(res.tasks.find(t => t.id === 's-old-dup')?.date, '2026-12-24');
  assert.equal(res.tasks.find(t => t.id === 's-older')?.date, '2026-12-23');
  assert.equal(res.tasks.find(t => t.id === 's-newer')?.date, '2026-12-28');
  assert.equal(res.tasks.find(t => t.id === 'solo')?.date, '2026-12-28');
});

test('sync-merge.ts: deduplicates pulled Bucket slices, tombstones dropped IDs, and remaps remote focus sessions', () => {
  const localLedger = emptySyncLedger();
  localLedger.tasks['t-carried'] = 1000;
  localLedger.days['2026-12-28'] = 1000;

  const localCarried = task({
    id: 't-carried',
    sourceTaskId: 'parent-1',
    date: '2026-12-28',
    rolloverCount: 4,
    createdAt: '2026-12-18T09:00:00Z',
  });
  const remoteFresh = task({
    id: 't-remote-fresh',
    sourceTaskId: 'parent-1',
    date: '2026-12-28',
    rolloverCount: 0,
    createdAt: '2026-12-28T08:00:00Z',
  });

  const merged = mergePlannerChunks(
    {
      tasks: [localCarried],
      days: [
        {
          date: '2026-12-28',
          habits: {},
          note: '',
          sessions: [
            { id: 'fs-local', taskId: 't-carried', kind: 'focus', minutes: 25, endedAt: '2026-12-28T09:00:00Z', completed: true },
          ],
        },
      ],
      plans: [],
      settings: DEFAULT_SETTINGS,
      ledger: localLedger,
    },
    [
      {
        chunkId: 'tasks-2026-12',
        updatedAt: 2000,
        deleted: false,
        data: {
          v: 1,
          kind: 'tasks',
          records: {
            't-remote-fresh': { item: remoteFresh, _updatedAt: 2000 },
          },
        },
      },
      {
        chunkId: 'days-2026-12',
        updatedAt: 2000,
        deleted: false,
        data: {
          v: 1,
          kind: 'days',
          records: {
            '2026-12-28': {
              item: {
                date: '2026-12-28',
                habits: {},
                note: '',
                sessions: [
                  { id: 'fs-remote', taskId: 't-remote-fresh', kind: 'focus', minutes: 10, endedAt: '2026-12-28T10:00:00Z', completed: false },
                ],
              },
              _updatedAt: 2000,
            },
          },
        },
      },
    ],
  );

  assert.equal(merged.changed, true);
  assert.equal(merged.tasks.length, 1);
  assert.equal(merged.tasks[0].id, 't-carried');
  assert.equal(merged.ledger.deletedTasks['t-remote-fresh']?.chunkId, 'tasks-2026-12');
  assert.ok(merged.localWinsChunks.includes('tasks-2026-12'));
  assert.ok(merged.localWinsChunks.includes('days-2026-12'));
  const day = merged.days.find(d => d.date === '2026-12-28');
  assert.ok(day);
  assert.deepEqual(
    day.sessions.map(s => ({ id: s.id, taskId: s.taskId })),
    [
      { id: 'fs-local', taskId: 't-carried' },
      { id: 'fs-remote', taskId: 't-carried' },
    ],
  );
});

test('goalOptionsForDate orders current Week/Month/Quarter/Year first, appends other active periods, and respects currentGoalId', () => {
  const plans = {
    'W:2026-12-28': {
      id: 'W:2026-12-28',
      goals: [
        { id: 'g-w-open', title: 'Stabilize jobs', done: false },
        { id: 'g-w-done', title: 'Old weekly', done: true },
      ],
    },
    'M:2026-12': {
      id: 'M:2026-12',
      goals: [{ id: 'g-m-open', title: 'Close Dec', done: false }],
    },
    'Q:2026-Q4': {
      id: 'Q:2026-Q4',
      goals: [{ id: 'g-q-open', title: 'Finish Q4', done: false }],
    },
    'Y:2026': {
      id: 'Y:2026',
      goals: [{ id: 'g-y-open', title: 'Calm Year', done: false }],
    },
    'M:2027-01': {
      id: 'M:2027-01',
      goals: [{ id: 'g-jan', title: 'Medical tests', done: false }],
    },
    'Y:2027': {
      id: 'Y:2027',
      goals: [
        { id: 'g-2027', title: 'Son Passport', done: false },
        { id: 'g-2027-done', title: 'Already done', done: true },
      ],
    },
  };

  assert.deepEqual(goalOptionsForDate(plans, '2026-12-28'), [
    { id: 'g-w-open', label: 'Week: Stabilize jobs' },
    { id: 'g-m-open', label: 'Month: Close Dec' },
    { id: 'g-q-open', label: 'Quarter: Finish Q4' },
    { id: 'g-y-open', label: 'Year: Calm Year' },
    { id: 'g-jan', label: 'Jan 2027: Medical tests' },
    { id: 'g-2027', label: '2027: Son Passport' },
  ]);

  // Including a completed goal when currently linked to it keeps it selectable
  const withCompleted = goalOptionsForDate(plans, '2026-12-28', 'g-w-done');
  assert.ok(withCompleted.some(g => g.id === 'g-w-done' && g.label === 'Week: Old weekly'));
  assert.ok(!withCompleted.some(g => g.id === 'g-2027-done'));
});
