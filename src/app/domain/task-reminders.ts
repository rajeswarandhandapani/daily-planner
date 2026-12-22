// Pure planning rules for "starts soon" reminders on tasks with a date and start time.

import { isIsoDate, isTime, isWaitingTask } from './logic';
import type { TaskItem } from './models';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** A missed reminder is still worth showing this long after it was due. */
export const TASK_REMINDER_GRACE_MS = 10 * MINUTE_MS;
export const TASK_REMINDER_SNOOZE_MIN = 10;
/** iOS keeps at most 64 pending notifications per app; leave room for the daily and focus ones. */
export const MAX_NATIVE_TASK_REMINDERS = 40;

/** Device-local record of what has been delivered (or handed to iOS) and snoozed, by reminder key. */
export interface TaskReminderMemory {
  fired: Record<string, number>;
  snoozed: Record<string, number>;
}

export interface PlannedTaskReminder {
  key: string;
  taskId: string;
  title: string;
  startTime: string;
  startMs: number;
  fireAt: number;
}

/** Includes the date and time, so rescheduling a task earns it a fresh reminder. */
export function taskReminderKey(task: Pick<TaskItem, 'id' | 'date' | 'startTime'>): string {
  return `${task.id}|${task.date ?? ''}|${task.startTime ?? ''}`;
}

/** Stable positive 32-bit notification ID, well clear of the fixed daily and focus timer IDs. */
export function taskReminderNotificationId(key: string): number {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (Math.imul(hash, 31) + key.charCodeAt(i)) >>> 0;
  return 100_000_000 + (hash % 1_000_000_000);
}

/** Every reminder not yet delivered or expired, soonest first. `fireAt` may already have passed. */
export function planTaskReminders(
  tasks: readonly TaskItem[],
  leadMin: number | null,
  nowMs: number,
  memory: TaskReminderMemory,
): PlannedTaskReminder[] {
  if (leadMin === null) return [];
  const out: PlannedTaskReminder[] = [];
  for (const t of tasks) {
    if (t.done || isWaitingTask(t) || !isIsoDate(t.date) || !isTime(t.startTime)) continue;
    const startMs = new Date(`${t.date}T${t.startTime}:00`).getTime();
    const key = taskReminderKey(t);
    const snoozedUntil: number | undefined = memory.snoozed[key];
    const fireAt = snoozedUntil ?? startMs - leadMin * MINUTE_MS;
    if (nowMs >= (snoozedUntil ?? startMs) + TASK_REMINDER_GRACE_MS) continue;

    // iOS deliveries are recorded ahead of time, so a future timestamp means "still pending".
    const firedAt: number | undefined = memory.fired[key];
    const delivered =
      firedAt !== undefined &&
      firedAt <= nowMs &&
      (snoozedUntil === undefined || firedAt >= snoozedUntil);
    if (delivered) continue;

    out.push({ key, taskId: t.id, title: t.title, startTime: t.startTime, startMs, fireAt });
  }
  return out.sort((a, b) => a.fireAt - b.fireAt || a.key.localeCompare(b.key));
}

/**
 * The reminders to hand to iOS. A task added inside its own lead window is reminded at its start
 * time instead; anything already started is left out, as iOS would deliver it immediately.
 */
export function nativeTaskReminders(
  planned: readonly PlannedTaskReminder[],
  nowMs: number,
): PlannedTaskReminder[] {
  return planned
    .map(p => (p.fireAt <= nowMs ? { ...p, fireAt: p.startMs } : p))
    .filter(p => p.fireAt > nowMs + 1000)
    .sort((a, b) => a.fireAt - b.fireAt)
    .slice(0, MAX_NATIVE_TASK_REMINDERS);
}

export function taskReminderText(
  reminder: Pick<PlannedTaskReminder, 'startMs' | 'startTime'>,
  atMs: number,
): string {
  const min = Math.round((reminder.startMs - atMs) / MINUTE_MS);
  if (min > 0) return `Starts in ${min} min · ${reminder.startTime}`;
  if (min === 0) return `Starting now · ${reminder.startTime}`;
  return `Planned for ${reminder.startTime}`;
}

/** Validates stored memory and drops entries too old to matter. */
export function cleanTaskReminderMemory(raw: unknown, nowMs: number): TaskReminderMemory {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const clean = (value: unknown): Record<string, number> => {
    if (!value || typeof value !== 'object') return {};
    return Object.fromEntries(
      Object.entries(value).filter(
        (entry): entry is [string, number] =>
          typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] > nowMs - 2 * DAY_MS,
      ),
    );
  };
  return { fired: clean(src['fired']), snoozed: clean(src['snoozed']) };
}
