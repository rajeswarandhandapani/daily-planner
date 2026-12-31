import test from 'node:test';
import assert from 'node:assert/strict';
import { describeQuickParse, parseQuickTask } from '../src/app/domain/quick-parse.ts';
import { layoutTimeline, nextFreeSlot, timelineRange, toTime } from '../src/app/domain/timeline.ts';
import { bucketFilterCounts, durationChoices, filterBucketItems } from '../src/app/domain/logic.ts';

const WED = '2026-11-25';
const task = (id, startTime, durationMin = 30) => ({ id, startTime, durationMin });

test('typed shortcuts at the end of a title set date, time, length, category and priority', () => {
  assert.deepEqual(parseQuickTask('Dentist Fri 3pm 30m #health !', WED), {
    title: 'Dentist', date: '2026-11-27', startTime: '15:00', durationMin: 30, category: 'health', high: true,
  });
  assert.deepEqual(parseQuickTask('Call Sam at 9:15am', WED), { title: 'Call Sam', startTime: '09:15' });
  assert.deepEqual(parseQuickTask('Deep work tomorrow 1h30m', WED), {
    title: 'Deep work', date: '2026-11-26', durationMin: 90,
  });
  assert.equal(parseQuickTask('Standup Wed', WED).date, '2026-12-02', 'same weekday means next week');
  assert.equal(parseQuickTask('Lunch 12pm', WED).startTime, '12:00');
  assert.equal(parseQuickTask('Launch 12am', WED).startTime, '00:00');
});

test('ordinary titles are never rewritten', () => {
  for (const t of ['Review Friday report', 'File 2027 taxes', 'Ship Q4; budget, plan', 'Friday', 'Buy #7 filter',
    'Look at', 'Call 25pm', 'Fix #unknown', 'Read 0m', 'Meet mo', '']) {
    assert.equal(parseQuickTask(t, WED), null, t);
  }
});

test('the preview describes what was understood', () => {
  assert.equal(describeQuickParse(parseQuickTask('Dentist Fri 3pm 30m #health', WED)), 'Fri, Nov 27, 15:00, 30m, Health');
});

test('timeline puts overlapping blocks side by side and leaves back-to-back ones full width', () => {
  const byId = Object.fromEntries(
    layoutTimeline([task('c', '09:30'), task('a', '09:00', 60), task('b', '09:15', 15), task('d', '10:00'), task('x', null)])
      .map(b => [b.task.id, [b.lane, b.lanes]]),
  );
  assert.deepEqual(byId, { a: [0, 2], b: [1, 2], c: [1, 2], d: [0, 1] });
});

test('timeline range widens to fit early and late blocks', () => {
  assert.deepEqual(timelineRange([]), { from: 480, to: 1080 });
  assert.deepEqual(timelineRange(layoutTimeline([task('a', '06:30'), task('b', '21:45', 45)])), { from: 360, to: 1350 + 30 });
});

test('next free slot skips busy time and reports a full day', () => {
  const blocks = layoutTimeline([task('a', '09:00', 60), task('b', '10:15', 30)]);
  assert.equal(toTime(nextFreeSlot(blocks, 9 * 60 + 5, 30)), '10:45');
  assert.equal(toTime(nextFreeSlot(blocks, 9 * 60 + 5, 15)), '10:00');
  assert.equal(nextFreeSlot(blocks, 23 * 60 + 50, 30), null);
});

test('duration choices keep a custom length selectable', () => {
  assert.ok(durationChoices(25).some(d => d.min === 25 && d.label === '25m'));
  assert.equal(durationChoices(30).filter(d => d.min === 30).length, 1);
});

test('bucketFilterCounts and filterBucketItems count and filter bucket tasks accurately', () => {
  const sample = [
    { id: 'b1', title: 'Write Q1 spec', category: 'work', priority: 'high', recurrence: 'none', goalId: 'g1' },
    { id: 'b2', title: 'Renew passport', category: 'errands', priority: 'normal', recurrence: 'none', goalId: null },
    { id: 'b3', title: 'Pay electric bill', category: 'finance', priority: 'normal', recurrence: 'monthly', goalId: null },
    { id: 'b4', title: 'Weekly review prep', category: 'career', priority: 'high', recurrence: 'weekly', goalId: 'g2' },
  ];
  const staleMap = new Map([['b2', 18]]);
  const goalTitles = { g1: 'Ship calm tools', g2: 'Staff promotion' };

  assert.deepEqual(bucketFilterCounts(sample, staleMap), {
    all: 4,
    high: 2,
    stale: 1,
    recurring: 2,
    goal: 2,
  });
  assert.deepEqual(
    bucketFilterCounts(sample, new Set(['b2', 'b3'])),
    { all: 4, high: 2, stale: 2, recurring: 2, goal: 2 },
  );

  assert.deepEqual(
    filterBucketItems(sample, { quickFilter: 'high', staleIds: staleMap }).map(t => t.id),
    ['b1', 'b4'],
  );
  assert.deepEqual(
    filterBucketItems(sample, { quickFilter: 'stale', staleIds: staleMap }).map(t => t.id),
    ['b2'],
  );
  assert.deepEqual(
    filterBucketItems(sample, { quickFilter: 'recurring', staleIds: staleMap }).map(t => t.id),
    ['b3', 'b4'],
  );
  assert.deepEqual(
    filterBucketItems(sample, { quickFilter: 'goal', staleIds: staleMap }).map(t => t.id),
    ['b1', 'b4'],
  );
  assert.deepEqual(
    filterBucketItems(sample, { quickFilter: 'all', staleIds: staleMap, goalId: 'g1' }).map(t => t.id),
    ['b1'],
  );
  // Search matches title, category label, and linked goal title (case-insensitive)
  assert.deepEqual(
    filterBucketItems(sample, { quickFilter: 'all', staleIds: staleMap, query: 'PASSPORT', goalTitles }).map(t => t.id),
    ['b2'],
  );
  assert.deepEqual(
    filterBucketItems(sample, { quickFilter: 'all', staleIds: staleMap, query: 'finance', goalTitles }).map(t => t.id),
    ['b3'],
  );
  assert.deepEqual(
    filterBucketItems(sample, { quickFilter: 'all', staleIds: staleMap, query: 'promotion', goalTitles }).map(t => t.id),
    ['b4'],
  );
});
