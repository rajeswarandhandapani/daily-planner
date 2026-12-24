import { MIN_DURATION_MIN, type TaskItem } from './models';

export const TIMELINE_STEP_MIN = 15;
const DAY_MIN = 24 * 60;

export interface TimelineBlock {
  task: TaskItem;
  start: number;
  end: number;
  /** Column within a group of overlapping blocks, and how many columns that group needs. */
  lane: number;
  lanes: number;
}

export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function toTime(min: number): string {
  const clamped = Math.max(0, Math.min(DAY_MIN - TIMELINE_STEP_MIN, min));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

export function snapMinutes(min: number): number {
  return Math.round(min / TIMELINE_STEP_MIN) * TIMELINE_STEP_MIN;
}

/** Places timed tasks on a day, putting overlapping ones side by side. */
export function layoutTimeline(tasks: readonly TaskItem[]): TimelineBlock[] {
  const blocks = tasks
    .filter(t => t.startTime !== null)
    .map(task => {
      const start = toMinutes(task.startTime as string);
      const end = Math.min(DAY_MIN, start + Math.max(MIN_DURATION_MIN, task.durationMin));
      return { task, start, end, lane: 0, lanes: 1 };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);

  let group: TimelineBlock[] = [];
  let laneEnds: number[] = [];
  const closeGroup = () => {
    for (const b of group) b.lanes = laneEnds.length;
    group = [];
    laneEnds = [];
  };
  for (const b of blocks) {
    if (group.length && b.start >= Math.max(...laneEnds)) closeGroup();
    const free = laneEnds.findIndex(end => end <= b.start);
    b.lane = free >= 0 ? free : laneEnds.length;
    laneEnds[b.lane] = b.end;
    group.push(b);
  }
  closeGroup();
  return blocks;
}

/** Whole-hour window to draw: 08:00–18:00, widened to fit every block. */
export function timelineRange(blocks: readonly TimelineBlock[]): { from: number; to: number } {
  let from = 8 * 60;
  let to = 18 * 60;
  for (const b of blocks) {
    from = Math.min(from, Math.floor(b.start / 60) * 60);
    to = Math.max(to, Math.ceil(b.end / 60) * 60);
  }
  return { from, to };
}

/** First gap at or after `earliest` that fits `durationMin`, or null if the day has none. */
export function nextFreeSlot(
  blocks: readonly TimelineBlock[],
  earliest: number,
  durationMin: number,
): number | null {
  let at = Math.ceil(earliest / TIMELINE_STEP_MIN) * TIMELINE_STEP_MIN;
  for (const b of [...blocks].sort((x, y) => x.start - y.start)) {
    if (b.end <= at) continue;
    if (b.start >= at + durationMin) break;
    at = Math.ceil(b.end / TIMELINE_STEP_MIN) * TIMELINE_STEP_MIN;
  }
  return at + durationMin <= DAY_MIN ? at : null;
}
