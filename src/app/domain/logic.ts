// Pure TypeScript planning engine: calendar math, category+priority grouping,
// conflict detection, automatic daily carry-forward, focus totals, habit streaks,
// weekly review, and strict backup validation. Zero DOM dependencies.

import {
  addDays,
  daysBetween,
  fromIso,
  localToday,
  mondayOf,
  nextMonday,
  toIso,
  weekDates,
  weekdayOf,
} from '../kit/dates';
import { reminderDue } from '../kit/ics';
import {
  type BackupData,
  BREAK_PRESETS,
  CATEGORIES,
  CATEGORY_IDS,
  type CategoryId,
  type CategoryMeta,
  type ContextLens,
  type DayRecord,
  DEFAULT_REMINDER,
  DEFAULT_SETTINGS,
  FOCUS_PRESETS,
  type FocusSession,
  type GoalItem,
  type HabitDef,
  MAX_DURATION_MIN,
  MAX_GOALS,
  MAX_HABITS,
  MAX_NOTES_LEN,
  MAX_SUBTASKS,
  MAX_TEMPLATES,
  MAX_TITLE_LEN,
  MAX_TOP3,
  DURATION_PRESETS,
  MIN_DURATION_MIN,
  MIN_POMODORO_MINUTES,
  type PeriodPlan,
  type PlannerSettings,
  type Priority,
  RECURRENCE_IDS,
  RECURRENCE_OPTIONS,
  type Recurrence,
  STUCK_ROLLOVER_THRESHOLD,
  TASK_REMINDER_PRESETS,
  type Subtask,
  type TaskItem,
  type TaskTemplate,
  type WeeklyReflection,
  WORK_CATEGORY_IDS,
} from './models';

export {
  addDays,
  daysBetween,
  fromIso,
  localToday,
  mondayOf,
  nextMonday,
  reminderDue,
  toIso,
  weekDates,
  weekdayOf,
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const PLAN_ID_RE = /^(?:W:\d{4}-\d{2}-\d{2}|M:\d{4}-\d{2}|Q:\d{4}-Q[1-4]|Y:\d{4})$/;

export function isMonthKey(value: unknown): value is string {
  return typeof value === 'string' && MONTH_KEY_RE.test(value);
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) return false;
  const d = fromIso(value);
  return !Number.isNaN(d.getTime()) && toIso(d) === value;
}

/** Converts an ISO timestamp (or YYYY-MM-DD) to a local YYYY-MM-DD date string. */
export function isoDateOfTimestamp(value: string | null | undefined): string | null {
  if (!value) return null;
  if (isIsoDate(value)) return value;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return toIso(d);
}

export function isTime(value: unknown): value is string {
  return typeof value === 'string' && TIME_RE.test(value);
}

export function timeToMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

export function minutesToTime(totalMin: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMin)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `${h}h` : `${h}h ${rem}m`;
}

export function monthKey(iso: string): string {
  return iso.slice(0, 7);
}

export function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1, 12);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Advances an ISO date by `months`, clamping the day to the target month's last day (DST-safe). */
export function addMonthsIso(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const totalMonths = y * 12 + (m - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const maxDay = new Date(targetYear, targetMonth + 1, 0, 12).getDate();
  const clampedDay = Math.min(d, maxDay);
  return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const MONTH_PREFIX_RE = /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?:\s+\d{4})?\s*[-–:]\s*/i;

export function stripMonthPrefix(title: string): string {
  return title.replace(MONTH_PREFIX_RE, '').trim();
}

export function monthPrefixFor(isoDate: string): string {
  const m = Number(isoDate.slice(5, 7));
  return MONTH_SHORT[(m - 1 + 12) % 12] ?? 'Jan';
}

export function formatMonthKey(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  const label = MONTH_SHORT[(m - 1 + 12) % 12] ?? 'Jan';
  return `${label} ${y}`;
}

export function applyMonthPrefix(title: string, isoDate: string): string {
  const base = stripMonthPrefix(title);
  if (!base) return title.trim();
  return `${monthPrefixFor(isoDate)} - ${base}`;
}

/**
 * Returns the effective YYYY-MM bucket month for an undated task, or null if visible anytime.
 * Also infers next-month visibility for legacy monthly bucket tasks created before `bucketMonth`
 * existed (e.g. a "Jan - ..." task spawned during December).
 */
export function effectiveBucketMonth(
  task: Pick<TaskItem, 'date' | 'recurrence' | 'bucketMonth' | 'title' | 'createdAt'>,
): string | null {
  if (task.date !== null) return null;
  if (isMonthKey(task.bucketMonth)) return task.bucketMonth;
  if (task.recurrence !== 'monthly') return null;
  const createdIso = isoDateOfTimestamp(task.createdAt);
  if (!createdIso) return null;
  const nextYm = shiftMonth(monthKey(createdIso), 1);
  const match = task.title.match(MONTH_PREFIX_RE);
  if (match && match[0].slice(0, 3).toLowerCase() === monthPrefixFor(`${nextYm}-01`).toLowerCase()) {
    return nextYm;
  }
  return null;
}

/** Creates the next month's occurrence for a completed monthly recurring task. */
export function nextMonthlyTask(
  task: TaskItem,
  todayIso: string,
  nextId: string,
  nextOrder: number,
  createdAt = new Date().toISOString(),
): TaskItem {
  const existingMonth = task.date ? null : effectiveBucketMonth(task);
  const anchorIso = task.date ?? (existingMonth ? `${existingMonth}-01` : todayIso);
  const nextAnchor = addMonthsIso(anchorIso, 1);
  const nextDate = task.date ? nextAnchor : null;
  const nextBucketMonth = nextDate === null ? monthKey(nextAnchor) : undefined;
  return {
    id: nextId,
    ...(task.goalId ? { goalId: task.goalId } : {}),
    title: applyMonthPrefix(task.title, nextAnchor).slice(0, MAX_TITLE_LEN),
    date: nextDate,
    startTime: nextDate ? task.startTime : null,
    durationMin: task.durationMin,
    priority: task.priority,
    top3: false,
    category: task.category,
    subtasks: task.subtasks.map(s => ({ ...s, done: false })),
    notes: task.notes,
    done: false,
    completedAt: null,
    rolloverCount: 0,
    order: nextOrder,
    createdAt,
    recurrence: 'monthly',
    ...(nextBucketMonth ? { bucketMonth: nextBucketMonth } : {}),
  };
}

export function recurrenceShortLabel(recurrence: Recurrence | undefined): string {
  if (!recurrence || recurrence === 'none') return '';
  return RECURRENCE_OPTIONS.find(r => r.id === recurrence)?.shortLabel ?? '';
}

/** Advances an ISO date to the next Mon–Fri weekday. */
export function nextWeekdayIso(iso: string): string {
  const wd = weekdayOf(iso); // 0=Sun..6=Sat
  if (wd === 5) return addDays(iso, 3); // Fri -> Mon
  if (wd === 6) return addDays(iso, 2); // Sat -> Mon
  return addDays(iso, 1);
}

export function nextRecurringDate(
  anchorIso: string,
  recurrence: Exclude<Recurrence, 'none'>,
): string {
  switch (recurrence) {
    case 'weekdays':
      return nextWeekdayIso(anchorIso);
    case 'weekly':
      return addDays(anchorIso, 7);
    case 'biweekly':
      return addDays(anchorIso, 14);
    case 'monthly':
      return addMonthsIso(anchorIso, 1);
    case 'quarterly':
      return addMonthsIso(anchorIso, 3);
  }
}

/** Creates the next occurrence for any recurring task (weekdays, weekly, biweekly, monthly, quarterly). */
export function nextRecurringTask(
  task: TaskItem,
  todayIso: string,
  nextId: string,
  nextOrder: number,
  createdAt = new Date().toISOString(),
): TaskItem | null {
  const rec = task.recurrence;
  if (!rec || rec === 'none') return null;
  if (rec === 'monthly') {
    return nextMonthlyTask(task, todayIso, nextId, nextOrder, createdAt);
  }
  const anchorIso = task.date ?? todayIso;
  const nextAnchor = nextRecurringDate(anchorIso, rec);
  const nextDate = task.date ? nextAnchor : null;
  return {
    id: nextId,
    ...(task.goalId ? { goalId: task.goalId } : {}),
    title: task.title.slice(0, MAX_TITLE_LEN),
    date: nextDate,
    startTime: nextDate ? task.startTime : null,
    durationMin: task.durationMin,
    priority: task.priority,
    top3: false,
    category: task.category,
    subtasks: task.subtasks.map(s => ({ ...s, done: false })),
    notes: task.notes,
    done: false,
    completedAt: null,
    rolloverCount: 0,
    order: nextOrder,
    createdAt,
    recurrence: rec,
  };
}

/** Returns 35 or 42 Monday-to-Sunday ISO dates covering the entire month grid. */
export function monthGridDates(ym: string): string[] {
  const [y, m] = ym.split('-').map(Number);
  const firstIso = `${y}-${String(m).padStart(2, '0')}-01`;
  const lastDayDate = new Date(y, m, 0, 12);
  const lastIso = toIso(lastDayDate);
  const gridStart = mondayOf(firstIso);
  const lastWd = weekdayOf(lastIso); // 0=Sun..6=Sat
  const trailing = lastWd === 0 ? 0 : 7 - lastWd;
  const gridEnd = addDays(lastIso, trailing);
  const count = daysBetween(gridStart, gridEnd) + 1;
  return Array.from({ length: count }, (_, i) => addDays(gridStart, i));
}

export function weekPlanId(mondayIso: string): string {
  return `W:${mondayOf(mondayIso)}`;
}

export function monthPlanId(ym: string): string {
  return `M:${ym}`;
}

export function yearOf(ymOrIso: string): number {
  return Number(ymOrIso.slice(0, 4));
}

export function quarterOfMonth(ymOrIso: string): 1 | 2 | 3 | 4 {
  const m = Number(ymOrIso.slice(5, 7));
  return Math.max(1, Math.min(4, Math.floor((m - 1) / 3) + 1)) as 1 | 2 | 3 | 4;
}

export function quarterPlanId(ymOrIso: string): string {
  return `Q:${yearOf(ymOrIso)}-Q${quarterOfMonth(ymOrIso)}`;
}

export function yearPlanId(ymOrIso: string): string {
  return `Y:${yearOf(ymOrIso)}`;
}

export type GoalScope = 'year' | 'quarter' | 'month' | 'week';

export function goalScopeOfPlanId(planId: string): GoalScope {
  if (planId.startsWith('Y:')) return 'year';
  if (planId.startsWith('Q:')) return 'quarter';
  if (planId.startsWith('M:')) return 'month';
  return 'week';
}

export function formatPlanPeriodLabel(planId: string): string {
  if (planId.startsWith('Y:')) return planId.slice(2);
  if (planId.startsWith('Q:')) {
    const rest = planId.slice(2); // YYYY-QN
    const [yr, q] = rest.split('-');
    return q && yr ? `${q} ${yr}` : rest;
  }
  if (planId.startsWith('M:')) {
    const ym = planId.slice(2);
    return isMonthKey(ym) ? formatMonthKey(ym) : ym;
  }
  if (planId.startsWith('W:')) {
    const iso = planId.slice(2);
    if (isIsoDate(iso)) {
      const m = Number(iso.slice(5, 7));
      const d = Number(iso.slice(8, 10));
      return `Wk ${MONTH_SHORT[(m - 1 + 12) % 12] ?? ''} ${d}`;
    }
    return `Wk ${iso}`;
  }
  return planId;
}

export function planStartIso(planId: string): string | null {
  if (planId.startsWith('W:')) {
    const iso = planId.slice(2);
    return isIsoDate(iso) ? iso : null;
  }
  if (planId.startsWith('M:')) {
    const ym = planId.slice(2);
    return isMonthKey(ym) ? `${ym}-01` : null;
  }
  if (planId.startsWith('Q:')) {
    const match = /^Q:(\d{4})-Q([1-4])$/.exec(planId);
    if (!match) return null;
    const yr = match[1];
    const q = Number(match[2]);
    return `${yr}-${String((q - 1) * 3 + 1).padStart(2, '0')}-01`;
  }
  if (planId.startsWith('Y:')) {
    const yr = planId.slice(2);
    return /^\d{4}$/.test(yr) ? `${yr}-01-01` : null;
  }
  return null;
}

export interface GoalOption {
  id: string;
  label: string;
}

/**
 * Returns selectable goal options anchored around `anchorIso` (current Week -> Month -> Quarter -> Year),
 * followed by active goals from other periods (e.g. upcoming months/years) sorted chronologically.
 * Completed goals are omitted unless matching `currentGoalId`.
 */
export function goalOptionsForDate(
  plans: Record<string, PeriodPlan>,
  anchorIso: string,
  currentGoalId?: string | null,
): GoalOption[] {
  const ym = monthKey(anchorIso);
  const currentScopes: Array<{ id: string; tag: string }> = [
    { id: weekPlanId(anchorIso), tag: 'Week' },
    { id: monthPlanId(ym), tag: 'Month' },
    { id: quarterPlanId(ym), tag: 'Quarter' },
    { id: yearPlanId(ym), tag: 'Year' },
  ];
  const currentScopeIds = new Set(currentScopes.map(s => s.id));
  const seen = new Set<string>();
  const out: GoalOption[] = [];

  for (const scope of currentScopes) {
    for (const g of plans[scope.id]?.goals ?? []) {
      if (seen.has(g.id)) continue;
      if (g.done && g.id !== currentGoalId) continue;
      seen.add(g.id);
      out.push({ id: g.id, label: `${scope.tag}: ${g.title}` });
    }
  }

  const otherPlans = Object.values(plans)
    .filter(p => !currentScopeIds.has(p.id))
    .sort((a, b) => {
      const sa = planStartIso(a.id) ?? a.id;
      const sb = planStartIso(b.id) ?? b.id;
      return sa.localeCompare(sb) || a.id.localeCompare(b.id);
    });
  for (const plan of otherPlans) {
    const labelPrefix = formatPlanPeriodLabel(plan.id);
    for (const g of plan.goals ?? []) {
      if (seen.has(g.id)) continue;
      if (g.done && g.id !== currentGoalId) continue;
      seen.add(g.id);
      out.push({ id: g.id, label: `${labelPrefix}: ${g.title}` });
    }
  }

  if (currentGoalId && !seen.has(currentGoalId)) {
    for (const plan of Object.values(plans)) {
      const match = (plan.goals ?? []).find(g => g.id === currentGoalId);
      if (match) {
        out.push({ id: match.id, label: `${formatPlanPeriodLabel(plan.id)}: ${match.title}` });
        break;
      }
    }
  }

  return out;
}

interface GoalPlanMeta {
  planId: string;
  title: string;
}

function buildGoalPlanMap(plans?: Record<string, PeriodPlan>): Map<string, GoalPlanMeta> {
  const map = new Map<string, GoalPlanMeta>();
  if (!plans) return map;
  for (const plan of Object.values(plans)) {
    for (const g of plan.goals ?? []) {
      if (!map.has(g.id)) {
        map.set(g.id, { planId: plan.id, title: g.title });
      }
    }
  }
  return map;
}

export interface BucketStartInfo {
  startIso: string;
  periodLabel: string;
  reason: 'month' | 'goal';
  goalTitle: string | null;
}

function taskBucketStartInfoWithMap(
  task: Pick<TaskItem, 'date' | 'recurrence' | 'bucketMonth' | 'title' | 'createdAt' | 'goalId'>,
  goalMap: Map<string, GoalPlanMeta>,
): BucketStartInfo | null {
  if (task.date !== null) return null;
  const goalMeta = task.goalId ? goalMap.get(task.goalId) : undefined;
  const goalTitle = goalMeta?.title ?? null;

  const bm = effectiveBucketMonth(task);
  const monthCandidate: BucketStartInfo | null = bm
    ? { startIso: `${bm}-01`, periodLabel: formatMonthKey(bm), reason: 'month', goalTitle }
    : null;

  const goalStart = goalMeta ? planStartIso(goalMeta.planId) : null;
  const goalCandidate: BucketStartInfo | null =
    goalMeta && goalStart
      ? {
          startIso: goalStart,
          periodLabel: formatPlanPeriodLabel(goalMeta.planId),
          reason: 'goal',
          goalTitle,
        }
      : null;

  if (monthCandidate && goalCandidate) {
    return goalCandidate.startIso > monthCandidate.startIso ? goalCandidate : monthCandidate;
  }
  return monthCandidate ?? goalCandidate;
}

export function taskBucketStartInfo(
  task: Pick<TaskItem, 'date' | 'recurrence' | 'bucketMonth' | 'title' | 'createdAt' | 'goalId'>,
  plans?: Record<string, PeriodPlan>,
): BucketStartInfo | null {
  return taskBucketStartInfoWithMap(task, buildGoalPlanMap(plans));
}

const GOAL_SCOPE_RANK: Record<GoalScope, number> = {
  year: 0,
  quarter: 1,
  month: 2,
  week: 3,
};

export interface GoalProgress {
  totalTasks: number;
  doneTasks: number;
  focusSessions: number;
  focusMinutes: number;
}

/**
 * Computes execution proof per goalId across linked tasks and focus sessions.
 * Avoids double-counting daily slices whose Bucket parent already carries the same goalId.
 * When `plans` is provided, recursively rolls direct child goal stats up into ancestor goals.
 */
export function goalProgressMap(
  tasks: readonly TaskItem[],
  days: Record<string, DayRecord> = {},
  plans?: Record<string, PeriodPlan>,
): Record<string, GoalProgress> {
  const taskById = new Map<string, TaskItem>();
  for (const t of tasks) taskById.set(t.id, t);

  const direct = new Map<string, GoalProgress>();
  const ensureDirect = (goalId: string): GoalProgress => {
    let entry = direct.get(goalId);
    if (!entry) {
      entry = { totalTasks: 0, doneTasks: 0, focusSessions: 0, focusMinutes: 0 };
      direct.set(goalId, entry);
    }
    return entry;
  };

  for (const t of tasks) {
    if (!t.goalId) continue;
    if (t.sourceTaskId && taskById.get(t.sourceTaskId)?.goalId === t.goalId) {
      continue;
    }
    const entry = ensureDirect(t.goalId);
    entry.totalTasks += 1;
    if (t.done) entry.doneTasks += 1;
  }

  for (const day of Object.values(days)) {
    for (const s of day.sessions ?? []) {
      if (s.kind !== 'focus' || !s.taskId || s.minutes <= 0) continue;
      const task = taskById.get(s.taskId);
      const gid =
        task?.goalId ??
        (task?.sourceTaskId ? taskById.get(task.sourceTaskId)?.goalId : null) ??
        null;
      if (!gid) continue;
      const entry = ensureDirect(gid);
      entry.focusMinutes += s.minutes;
      if (isPomodoroSession(s)) entry.focusSessions += 1;
    }
  }

  if (!plans) {
    const out: Record<string, GoalProgress> = {};
    for (const [k, v] of direct.entries()) out[k] = v;
    return out;
  }

  const parentByGoal = new Map<string, string>();
  for (const plan of Object.values(plans)) {
    for (const g of plan.goals ?? []) {
      if (g.parentGoalId && g.parentGoalId !== g.id) {
        parentByGoal.set(g.id, g.parentGoalId);
      }
    }
  }

  const rolled = new Map<string, GoalProgress>();
  const ensureRolled = (goalId: string): GoalProgress => {
    let entry = rolled.get(goalId);
    if (!entry) {
      entry = { totalTasks: 0, doneTasks: 0, focusSessions: 0, focusMinutes: 0 };
      rolled.set(goalId, entry);
    }
    return entry;
  };

  for (const [goalId, stats] of direct.entries()) {
    let cursor: string | undefined = goalId;
    const visited = new Set<string>();
    while (cursor && !visited.has(cursor)) {
      visited.add(cursor);
      const target = ensureRolled(cursor);
      target.totalTasks += stats.totalTasks;
      target.doneTasks += stats.doneTasks;
      target.focusSessions += stats.focusSessions;
      target.focusMinutes += stats.focusMinutes;
      cursor = parentByGoal.get(cursor);
    }
  }

  const out: Record<string, GoalProgress> = {};
  for (const [k, v] of rolled.entries()) out[k] = v;
  return out;
}

export interface GoalTreeNode {
  goal: GoalItem;
  planId: string;
  scope: GoalScope;
  periodLabel: string;
  children: GoalTreeNode[];
  tasks: TaskItem[];
  completedTasks: TaskItem[];
  openTasks: TaskItem[];
  totalGoals: number;
  doneGoals: number;
  totalTasks: number;
  doneTasks: number;
  focusMinutes: number;
  completionPct: number;
}

export function buildGoalTree(
  plans: Record<string, PeriodPlan>,
  tasks: readonly TaskItem[],
  days: Record<string, DayRecord> = {},
  opts?: { includeWeekly?: boolean },
): GoalTreeNode[] {
  const includeWeekly = opts?.includeWeekly !== false;
  const weekParentMap = new Map<string, string>();
  if (!includeWeekly) {
    for (const plan of Object.values(plans)) {
      if (goalScopeOfPlanId(plan.id) !== 'week') continue;
      for (const g of plan.goals ?? []) {
        if (g.parentGoalId && g.parentGoalId !== g.id) {
          weekParentMap.set(g.id, g.parentGoalId);
        }
      }
    }
  }
  const remapGoalId = (goalId: string | null | undefined): string | null => {
    if (!goalId) return null;
    if (includeWeekly) return goalId;
    let cursor: string | undefined = goalId;
    const seen = new Set<string>();
    while (cursor && weekParentMap.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor);
      cursor = weekParentMap.get(cursor);
    }
    return cursor && !weekParentMap.has(cursor) ? cursor : null;
  };

  const taskById = new Map<string, TaskItem>();
  for (const t of tasks) taskById.set(t.id, t);

  const directTasksByGoal = new Map<string, TaskItem[]>();
  for (const t of tasks) {
    const rawGid = t.goalId;
    if (!rawGid) continue;
    const parentTaskGid = t.sourceTaskId ? taskById.get(t.sourceTaskId)?.goalId : undefined;
    if (t.sourceTaskId && parentTaskGid === rawGid) continue;
    const gid = remapGoalId(rawGid);
    if (!gid) continue;
    if (t.sourceTaskId && remapGoalId(parentTaskGid) === gid) continue;
    let list = directTasksByGoal.get(gid);
    if (!list) {
      list = [];
      directTasksByGoal.set(gid, list);
    }
    list.push(t);
  }

  const directFocusByGoal = new Map<string, number>();
  for (const day of Object.values(days)) {
    for (const s of day.sessions ?? []) {
      if (s.kind !== 'focus' || !s.taskId || s.minutes <= 0) continue;
      const task = taskById.get(s.taskId);
      const rawGid =
        task?.goalId ??
        (task?.sourceTaskId ? taskById.get(task.sourceTaskId)?.goalId : null) ??
        null;
      const gid = remapGoalId(rawGid);
      if (!gid) continue;
      directFocusByGoal.set(gid, (directFocusByGoal.get(gid) ?? 0) + s.minutes);
    }
  }

  const nodeById = new Map<string, GoalTreeNode>();
  for (const plan of Object.values(plans)) {
    const scope = goalScopeOfPlanId(plan.id);
    if (!includeWeekly && scope === 'week') continue;
    const periodLabel = formatPlanPeriodLabel(plan.id);
    for (const goal of plan.goals ?? []) {
      if (nodeById.has(goal.id)) continue;
      const sorted = sortTasksByPriority(directTasksByGoal.get(goal.id) ?? []);
      const openTasks = sorted.filter(t => !t.done);
      const completedTasks = sorted.filter(t => t.done);
      nodeById.set(goal.id, {
        goal,
        planId: plan.id,
        scope,
        periodLabel,
        children: [],
        tasks: sorted,
        completedTasks,
        openTasks,
        totalGoals: 1,
        doneGoals: goal.done ? 1 : 0,
        totalTasks: sorted.length,
        doneTasks: completedTasks.length,
        focusMinutes: directFocusByGoal.get(goal.id) ?? 0,
        completionPct: 0,
      });
    }
  }

  const isAncestor = (candidateAncestorId: string, nodeId: string): boolean => {
    let cursor = nodeById.get(candidateAncestorId)?.goal.parentGoalId ?? null;
    const seen = new Set<string>([candidateAncestorId]);
    while (cursor && !seen.has(cursor)) {
      if (cursor === nodeId) return true;
      seen.add(cursor);
      cursor = nodeById.get(cursor)?.goal.parentGoalId ?? null;
    }
    return false;
  };

  const roots: GoalTreeNode[] = [];
  for (const node of nodeById.values()) {
    const parentId = node.goal.parentGoalId ?? null;
    const parent =
      parentId && parentId !== node.goal.id && !isAncestor(parentId, node.goal.id)
        ? nodeById.get(parentId)
        : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }

  const sortNodes = (list: GoalTreeNode[]): void => {
    list.sort(
      (a, b) =>
        GOAL_SCOPE_RANK[a.scope] - GOAL_SCOPE_RANK[b.scope] ||
        a.planId.localeCompare(b.planId) ||
        a.goal.title.localeCompare(b.goal.title),
    );
    for (const n of list) sortNodes(n.children);
  };
  sortNodes(roots);

  const rollUp = (node: GoalTreeNode): void => {
    let totalGoals = 1;
    let doneGoals = node.goal.done ? 1 : 0;
    let totalTasks = node.tasks.length;
    let doneTasks = node.completedTasks.length;
    let focusMinutes = node.focusMinutes;

    for (const child of node.children) {
      rollUp(child);
      totalGoals += child.totalGoals;
      doneGoals += child.doneGoals;
      totalTasks += child.totalTasks;
      doneTasks += child.doneTasks;
      focusMinutes += child.focusMinutes;
    }

    node.totalGoals = totalGoals;
    node.doneGoals = doneGoals;
    node.totalTasks = totalTasks;
    node.doneTasks = doneTasks;
    node.focusMinutes = focusMinutes;
    if (totalTasks > 0) {
      node.completionPct = Math.round((doneTasks / totalTasks) * 100);
    } else if (totalGoals > 1) {
      node.completionPct = Math.round((doneGoals / totalGoals) * 100);
    } else {
      node.completionPct = node.goal.done ? 100 : 0;
    }
  };
  for (const r of roots) rollUp(r);

  return roots;
}

export function findGoalSubtree(
  roots: readonly GoalTreeNode[],
  goalId: string,
): GoalTreeNode | null {
  for (const n of roots) {
    if (n.goal.id === goalId) return n;
    const found = findGoalSubtree(n.children, goalId);
    if (found) return found;
  }
  return null;
}

export function flattenGoalNodes(
  roots: readonly GoalTreeNode[],
  depth = 0,
): Array<{ node: GoalTreeNode; depth: number }> {
  const out: Array<{ node: GoalTreeNode; depth: number }> = [];
  for (const n of roots) {
    out.push({ node: n, depth });
    out.push(...flattenGoalNodes(n.children, depth + 1));
  }
  return out;
}

/**
 * Sorts tasks by priority under a category or day:
 * Undone first -> Top 3 -> High priority -> Normal -> timed chronology -> order -> createdAt.
 */
export function sortTasksByPriority(tasks: readonly TaskItem[]): TaskItem[] {
  return [...tasks].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.top3 !== b.top3) return a.top3 ? -1 : 1;
    if (a.priority !== b.priority) return a.priority === 'high' ? -1 : 1;
    const aTimed = a.startTime !== null;
    const bTimed = b.startTime !== null;
    if (aTimed !== bTimed) return aTimed ? -1 : 1;
    if (a.startTime && b.startTime && a.startTime !== b.startTime) {
      return a.startTime < b.startTime ? -1 : 1;
    }
    if (a.order !== b.order) return a.order - b.order;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

/**
 * Sorts timed tasks chronologically across categories:
 * Undone first -> earliest startTime -> High priority -> order -> createdAt.
 */
export function sortTimedTasks(tasks: readonly TaskItem[]): TaskItem[] {
  return [...tasks].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    const cmpTime = (a.startTime ?? '').localeCompare(b.startTime ?? '');
    if (cmpTime !== 0) return cmpTime;
    if (a.priority !== b.priority) return a.priority === 'high' ? -1 : 1;
    if (a.order !== b.order) return a.order - b.order;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

export interface CategoryGroup {
  category: CategoryMeta;
  tasks: TaskItem[];
  doneCount: number;
  totalCount: number;
}

export function matchesContextLens(category: CategoryId, lens: ContextLens): boolean {
  if (lens === 'all') return true;
  if (lens === 'work') return WORK_CATEGORY_IDS.has(category);
  return !WORK_CATEGORY_IDS.has(category);
}

export function filterTasksByLens<T extends Pick<TaskItem, 'category'>>(
  tasks: readonly T[],
  lens: ContextLens,
): T[] {
  return lens === 'all' ? [...tasks] : tasks.filter(t => matchesContextLens(t.category, lens));
}

/** Groups tasks by Category (in CATEGORIES order) and sorts by Priority under each category. */
export function groupTasksByCategory(tasks: readonly TaskItem[]): CategoryGroup[] {
  const byCat = new Map<CategoryId, TaskItem[]>();
  for (const t of tasks) {
    const list = byCat.get(t.category) ?? [];
    list.push(t);
    byCat.set(t.category, list);
  }
  const groups: CategoryGroup[] = [];
  for (const cat of CATEGORIES) {
    const raw = byCat.get(cat.id);
    if (!raw || raw.length === 0) continue;
    const sorted = sortTasksByPriority(raw);
    groups.push({
      category: cat,
      tasks: sorted,
      doneCount: sorted.filter(t => t.done).length,
      totalCount: sorted.length,
    });
  }
  return groups;
}

export interface GoalBucketGroup {
  goalId: string | null;
  title: string;
  periodLabel: string | null;
  scopeRank: number;
  tasks: TaskItem[];
}

/**
 * Groups tasks by their linked goal (Year -> Quarter -> Month -> Week), placing
 * unlinked or orphaned tasks last under `Unlinked`. Tasks inside each group are
 * sorted by priority.
 */
export function groupTasksByGoal(
  tasks: readonly TaskItem[],
  plans: Record<string, PeriodPlan>,
): GoalBucketGroup[] {
  const goalMeta = new Map<
    string,
    { title: string; planId: string; scopeRank: number; periodLabel: string }
  >();
  for (const plan of Object.values(plans)) {
    const scopeRank = GOAL_SCOPE_RANK[goalScopeOfPlanId(plan.id)];
    const periodLabel = formatPlanPeriodLabel(plan.id);
    for (const g of plan.goals ?? []) {
      if (!goalMeta.has(g.id)) {
        goalMeta.set(g.id, { title: g.title, planId: plan.id, scopeRank, periodLabel });
      }
    }
  }

  const byKey = new Map<string, TaskItem[]>();
  for (const t of tasks) {
    const key = t.goalId && goalMeta.has(t.goalId) ? t.goalId : '__unlinked__';
    const list = byKey.get(key) ?? [];
    list.push(t);
    byKey.set(key, list);
  }

  const groups: Array<GoalBucketGroup & { sortPlanId: string }> = [];
  for (const [key, raw] of byKey.entries()) {
    const sorted = sortTasksByPriority(raw);
    if (key === '__unlinked__') {
      groups.push({
        goalId: null,
        title: 'Unlinked',
        periodLabel: null,
        scopeRank: 99,
        sortPlanId: '',
        tasks: sorted,
      });
    } else {
      const meta = goalMeta.get(key)!;
      groups.push({
        goalId: key,
        title: meta.title,
        periodLabel: meta.periodLabel,
        scopeRank: meta.scopeRank,
        sortPlanId: meta.planId,
        tasks: sorted,
      });
    }
  }

  groups.sort(
    (a, b) =>
      a.scopeRank - b.scopeRank ||
      a.sortPlanId.localeCompare(b.sortPlanId) ||
      a.title.localeCompare(b.title),
  );

  return groups.map(({ sortPlanId: _ignored, ...rest }) => rest);
}

/**
 * Returns tasks scheduled for `selectedIso`.
 * Undated tasks live in the Unfinished Bucket until pulled into a daily plan.
 */
export function tasksForDayView(
  allTasks: readonly TaskItem[],
  selectedIso: string,
  _todayIso?: string,
): TaskItem[] {
  return allTasks.filter(t => t.date === selectedIso);
}

/**
 * Returns incomplete undated tasks in the Unfinished Bucket, sorted by priority.
 * When `referenceIso` is provided, excludes tasks deferred to a future month (`bucketMonth`)
 * or linked to a goal whose period starts after `referenceIso`.
 */
export function bucketTasks(
  allTasks: readonly TaskItem[],
  referenceIso?: string,
  plans?: Record<string, PeriodPlan>,
): TaskItem[] {
  const goalMap = referenceIso && plans ? buildGoalPlanMap(plans) : new Map<string, GoalPlanMeta>();
  return sortTasksByPriority(
    allTasks.filter(t => {
      if (t.date !== null || t.done) return false;
      if (referenceIso) {
        const info = taskBucketStartInfoWithMap(t, goalMap);
        if (info && info.startIso > referenceIso) return false;
      }
      return true;
    }),
  );
}

export interface UpcomingBucketItem {
  task: TaskItem;
  startIso: string;
  periodLabel: string;
  goalTitle: string | null;
}

/**
 * Returns incomplete undated tasks scheduled for a future period (via `bucketMonth` or a
 * linked goal whose period starts after `referenceIso`), sorted soonest-first then by priority.
 */
export function upcomingBucketTasks(
  allTasks: readonly TaskItem[],
  referenceIso: string,
  plans?: Record<string, PeriodPlan>,
): UpcomingBucketItem[] {
  const goalMap = plans ? buildGoalPlanMap(plans) : new Map<string, GoalPlanMeta>();
  const items: UpcomingBucketItem[] = [];
  for (const t of allTasks) {
    if (t.date !== null || t.done) continue;
    const info = taskBucketStartInfoWithMap(t, goalMap);
    if (!info || info.startIso <= referenceIso) continue;
    items.push({
      task: t,
      startIso: info.startIso,
      periodLabel: info.periodLabel,
      goalTitle: info.goalTitle,
    });
  }
  return items.sort((a, b) => {
    if (a.startIso !== b.startIso) return a.startIso < b.startIso ? -1 : 1;
    if (a.task.priority !== b.task.priority) return a.task.priority === 'high' ? -1 : 1;
    if (a.task.order !== b.task.order) return a.task.order - b.task.order;
    return a.task.createdAt.localeCompare(b.task.createdAt);
  });
}

export type BucketQuickFilter = 'all' | 'high' | 'stale' | 'recurring' | 'goal';

export interface BucketFilterCounts {
  all: number;
  high: number;
  stale: number;
  recurring: number;
  goal: number;
}

const CATEGORY_LABEL_BY_ID: ReadonlyMap<CategoryId, string> = new Map(
  CATEGORIES.map(c => [c.id, c.label]),
);

/**
 * Counts how many bucket tasks match each quick-filter chip.
 */
export function bucketFilterCounts(
  tasks: readonly TaskItem[],
  staleIds: ReadonlySet<string> | ReadonlyMap<string, number>,
): BucketFilterCounts {
  let high = 0;
  let stale = 0;
  let recurring = 0;
  let goal = 0;
  for (const t of tasks) {
    if (t.priority === 'high') high += 1;
    if (staleIds.has(t.id)) stale += 1;
    if (t.recurrence && t.recurrence !== 'none') recurring += 1;
    if (t.goalId) goal += 1;
  }
  return { all: tasks.length, high, stale, recurring, goal };
}

/**
 * Filters bucket tasks by quick filter chip, optional goal ID, and search query
 * matching title, category label, or linked goal title.
 */
export function filterBucketItems(
  tasks: readonly TaskItem[],
  opts: {
    quickFilter: BucketQuickFilter;
    staleIds: ReadonlySet<string> | ReadonlyMap<string, number>;
    goalId?: string | null;
    query?: string;
    goalTitles?: Record<string, string>;
  },
): TaskItem[] {
  let list: readonly TaskItem[] = tasks;
  const qf = opts.quickFilter;
  if (qf === 'high') list = list.filter(t => t.priority === 'high');
  else if (qf === 'stale') list = list.filter(t => opts.staleIds.has(t.id));
  else if (qf === 'recurring') list = list.filter(t => Boolean(t.recurrence && t.recurrence !== 'none'));
  else if (qf === 'goal') list = list.filter(t => Boolean(t.goalId));

  if (opts.goalId) {
    list = list.filter(t => t.goalId === opts.goalId);
  }

  const q = opts.query?.trim().toLowerCase() ?? '';
  if (!q) return [...list];
  const goalTitles = opts.goalTitles ?? {};
  return list.filter(t => {
    if (t.title.toLowerCase().includes(q)) return true;
    if ((CATEGORY_LABEL_BY_ID.get(t.category) ?? '').toLowerCase().includes(q)) return true;
    const gTitle = t.goalId ? goalTitles[t.goalId] : undefined;
    return Boolean(gTitle && gTitle.toLowerCase().includes(q));
  });
}

/**
 * Returns the set of Bucket parent task IDs that already have a linked task
 * (pending or completed) on `targetIso`.
 */
export function bucketIdsInPlan(allTasks: readonly TaskItem[], targetIso: string): Set<string> {
  const ids = new Set<string>();
  for (const t of allTasks) {
    if (t.date === targetIso && t.sourceTaskId) {
      ids.add(t.sourceTaskId);
    }
  }
  return ids;
}

export interface BucketProgress {
  daysWorked: number;
  lastWorked: string | null;
  focusSessions: number;
  focusMinutes: number;
}

/**
 * Computes multi-day progress for Bucket parent tasks from their completed linked daily slices
 * and logged focus sessions (both on linked daily slices and directly on the bucket task).
 */
export function bucketProgress(
  allTasks: readonly TaskItem[],
  days: Record<string, DayRecord> = {},
): Record<string, BucketProgress> {
  const sourceByTask = new Map<string, string>();
  const bucketIds = new Set<string>();
  const parentIds = new Set<string>();
  const datesByParent = new Map<string, Set<string>>();
  const sessionsByParent = new Map<string, number>();
  const minutesByParent = new Map<string, number>();

  const addDate = (parentId: string, iso: string) => {
    let set = datesByParent.get(parentId);
    if (!set) {
      set = new Set<string>();
      datesByParent.set(parentId, set);
    }
    set.add(iso);
  };

  for (const t of allTasks) {
    if (t.sourceTaskId) {
      sourceByTask.set(t.id, t.sourceTaskId);
      if (t.done && t.date) {
        parentIds.add(t.sourceTaskId);
        addDate(t.sourceTaskId, t.date);
      }
    } else if (t.date === null) {
      bucketIds.add(t.id);
    }
  }

  for (const day of Object.values(days)) {
    for (const s of day.sessions ?? []) {
      if (s.kind !== 'focus' || !s.taskId || s.minutes <= 0) continue;
      const parentId = sourceByTask.get(s.taskId) ?? (bucketIds.has(s.taskId) ? s.taskId : null);
      if (!parentId) continue;
      parentIds.add(parentId);
      minutesByParent.set(parentId, (minutesByParent.get(parentId) ?? 0) + s.minutes);
      if (isPomodoroSession(s)) {
        sessionsByParent.set(parentId, (sessionsByParent.get(parentId) ?? 0) + 1);
      }
      if (isIsoDate(day.date)) {
        addDate(parentId, day.date);
      }
    }
  }

  const result: Record<string, BucketProgress> = {};
  for (const parentId of parentIds) {
    const sorted = [...(datesByParent.get(parentId) ?? [])].sort();
    result[parentId] = {
      daysWorked: sorted.length,
      lastWorked: sorted.at(-1) ?? null,
      focusSessions: sessionsByParent.get(parentId) ?? 0,
      focusMinutes: minutesByParent.get(parentId) ?? 0,
    };
  }
  return result;
}

/**
 * Returns IDs of timed, incomplete tasks whose [start, start + durationMin)
 * strictly overlaps another timed, incomplete task on the same day.
 * Back-to-back blocks (e.g. 09:00–09:30 and 09:30–10:00) do not conflict.
 */
export function detectConflicts(tasks: readonly TaskItem[]): Set<string> {
  const timed = tasks
    .filter(t => !t.done && t.startTime !== null && isTime(t.startTime))
    .map(t => {
      const start = timeToMinutes(t.startTime as string);
      const end = start + Math.max(MIN_DURATION_MIN, t.durationMin);
      return { id: t.id, start, end };
    })
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const conflicts = new Set<string>();
  for (let i = 0; i < timed.length; i++) {
    for (let j = i + 1; j < timed.length; j++) {
      if (timed[j].start >= timed[i].end) break;
      conflicts.add(timed[i].id);
      conflicts.add(timed[j].id);
    }
  }
  return conflicts;
}

/**
 * Computes total focused minutes per task from DayRecord focus sessions (breaks excluded).
 * When `tasks` is provided, also rolls up focus minutes from linked daily tasks (`sourceTaskId`)
 * onto their parent bucket task ID.
 */
export function focusByTask(
  days: Record<string, DayRecord>,
  tasks: readonly TaskItem[] = [],
): Record<string, number> {
  const sourceByTask = new Map<string, string>();
  for (const t of tasks) {
    if (t.sourceTaskId) sourceByTask.set(t.id, t.sourceTaskId);
  }
  const totals: Record<string, number> = {};
  for (const day of Object.values(days)) {
    for (const s of day.sessions ?? []) {
      if (s.kind !== 'focus' || !s.taskId || s.minutes <= 0) continue;
      totals[s.taskId] = (totals[s.taskId] ?? 0) + s.minutes;
      const parentId = sourceByTask.get(s.taskId);
      if (parentId) {
        totals[parentId] = (totals[parentId] ?? 0) + s.minutes;
      }
    }
  }
  return totals;
}

/**
 * Returns true if a session counts as a completed Pomodoro (`P1`, `P2`, ...):
 * any focus session finished naturally (`completed === true`) or stopped after >= 15 minutes.
 */
export function isPomodoroSession(
  session: Pick<FocusSession, 'kind' | 'minutes' | 'completed'>,
): boolean {
  return (
    session.kind === 'focus' &&
    (session.completed === true || session.minutes >= MIN_POMODORO_MINUTES)
  );
}

/**
 * Counts completed Pomodoros (`P1`, `P2`, ...) per individual task from DayRecord focus sessions.
 * Bucket parent totals are aggregated separately in `bucketProgress`.
 */
export function pomodorosByTask(days: Record<string, DayRecord>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const day of Object.values(days)) {
    for (const s of day.sessions ?? []) {
      if (!s.taskId || !isPomodoroSession(s)) continue;
      counts[s.taskId] = (counts[s.taskId] ?? 0) + 1;
    }
  }
  return counts;
}

export interface TaskPomodoro {
  index: number;
  minutes: number;
  focusGoal?: string;
}

/**
 * Lists completed Pomodoro sessions (`P1`, `P2`, ...) per task in chronological order,
 * including each session's duration and optional single-thing `focusGoal`.
 */
export function pomodoroSessionsByTask(
  days: Record<string, DayRecord>,
): Record<string, TaskPomodoro[]> {
  const byTask: Record<string, Array<{ minutes: number; endedAt: string; focusGoal?: string }>> = {};
  for (const day of Object.values(days)) {
    for (const s of day.sessions ?? []) {
      if (!s.taskId || !isPomodoroSession(s)) continue;
      (byTask[s.taskId] ??= []).push({
        minutes: s.minutes,
        endedAt: s.endedAt,
        ...(s.focusGoal ? { focusGoal: s.focusGoal } : {}),
      });
    }
  }
  const result: Record<string, TaskPomodoro[]> = {};
  for (const [taskId, list] of Object.entries(byTask)) {
    list.sort((a, b) => a.endedAt.localeCompare(b.endedAt));
    result[taskId] = list.map((item, idx) => ({
      index: idx + 1,
      minutes: item.minutes,
      ...(item.focusGoal ? { focusGoal: item.focusGoal } : {}),
    }));
  }
  return result;
}

export function dayFocusMinutes(day: DayRecord | undefined): number {
  if (!day?.sessions?.length) return 0;
  let sum = 0;
  for (const s of day.sessions) {
    if (s.kind === 'focus' && s.minutes > 0) sum += s.minutes;
  }
  return sum;
}

export function dayPomodoroCount(day: DayRecord | undefined): number {
  if (!day?.sessions?.length) return 0;
  let count = 0;
  for (const s of day.sessions) {
    if (isPomodoroSession(s)) count += 1;
  }
  return count;
}

export interface DayLoad {
  totalCount: number;
  doneCount: number;
  plannedMin: number;
  doneMin: number;
  focusedMin: number;
  ratio: number;
  overCapacity: boolean;
}

export function dayLoad(
  tasksForDay: readonly TaskItem[],
  day: DayRecord | undefined,
  capacityMin: number,
): DayLoad {
  let doneCount = 0;
  let plannedMin = 0;
  let doneMin = 0;
  for (const t of tasksForDay) {
    plannedMin += t.durationMin;
    if (t.done) {
      doneCount += 1;
      doneMin += t.durationMin;
    }
  }
  const focusedMin = dayFocusMinutes(day);
  const totalCount = tasksForDay.length;
  const ratio = totalCount > 0 ? doneCount / totalCount : 0;
  return {
    totalCount,
    doneCount,
    plannedMin,
    doneMin,
    focusedMin,
    ratio,
    overCapacity: plannedMin > capacityMin,
  };
}

export type DayStatus = 'done' | 'partial' | 'planned' | 'open';

export function dayStatus(tasksForDay: readonly TaskItem[]): DayStatus {
  if (tasksForDay.length === 0) return 'open';
  const done = tasksForDay.filter(t => t.done).length;
  if (done === tasksForDay.length) return 'done';
  if (done > 0) return 'partial';
  return 'planned';
}

export function top3CountOnScope(
  tasks: readonly TaskItem[],
  date: string | null,
  excludeId?: string,
): number {
  let count = 0;
  for (const t of tasks) {
    if (t.date === date && t.top3 && t.id !== excludeId) count += 1;
  }
  return count;
}

/** True when an incomplete task is blocked waiting on an external dependency. */
export function isWaitingTask(task: Pick<TaskItem, 'done' | 'waitingOn'>): boolean {
  return !task.done && Boolean(task.waitingOn?.trim());
}

/** True when an incomplete non-waiting task has rolled over 3 or more times and needs unsticking. */
export function isStuckTask(task: Pick<TaskItem, 'done' | 'rolloverCount' | 'waitingOn'>): boolean {
  return !task.done && !isWaitingTask(task) && task.rolloverCount >= STUCK_ROLLOVER_THRESHOLD;
}

/** Returns incomplete tasks with rolloverCount >= 3, highest rolloverCount first. */
export function stuckTasks(tasks: readonly TaskItem[]): TaskItem[] {
  return tasks
    .filter(isStuckTask)
    .sort((a, b) => {
      if (b.rolloverCount !== a.rolloverCount) return b.rolloverCount - a.rolloverCount;
      if (a.priority !== b.priority) return a.priority === 'high' ? -1 : 1;
      return (a.date ?? '').localeCompare(b.date ?? '');
    });
}

/** Pending dated tasks strictly before `todayIso` (undated tasks are not overdue). */
export function overdueTasks(tasks: readonly TaskItem[], todayIso: string): TaskItem[] {
  return tasks
    .filter((t): t is TaskItem & { date: string } => !t.done && t.date !== null && t.date < todayIso)
    .sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.top3 !== b.top3) return a.top3 ? -1 : 1;
      if (a.startTime && b.startTime && a.startTime !== b.startTime) {
        return a.startTime < b.startTime ? -1 : 1;
      }
      return a.order - b.order;
    });
}

export interface RolloverResult {
  tasks: TaskItem[];
  movedCount: number;
  demotedTop3Count: number;
  previous: TaskItem[];
}

export interface DeduplicateSlicesResult {
  tasks: TaskItem[];
  days: Record<string, DayRecord>;
  removed: TaskItem[];
  updatedTasks: TaskItem[];
  changedDays: DayRecord[];
  changed: boolean;
}

/**
 * Collapses duplicate Bucket-linked slices that share the same `(sourceTaskId, date)` into a
 * single deterministic survivor, merging non-empty metadata and re-pointing any logged focus
 * sessions on `days` from dropped duplicate IDs to the survivor ID.
 */
export function deduplicatePulledSlices(
  allTasks: readonly TaskItem[],
  days: Record<string, DayRecord> = {},
): DeduplicateSlicesResult {
  const groups = new Map<string, TaskItem[]>();
  for (const t of allTasks) {
    if (t.date === null || !t.sourceTaskId) continue;
    const key = `${t.sourceTaskId}\0${t.date}`;
    let list = groups.get(key);
    if (!list) {
      list = [];
      groups.set(key, list);
    }
    list.push(t);
  }

  const focusMinByTask = new Map<string, number>();
  for (const day of Object.values(days)) {
    for (const s of day.sessions ?? []) {
      if (s.kind !== 'focus' || !s.taskId || s.minutes <= 0) continue;
      focusMinByTask.set(s.taskId, (focusMinByTask.get(s.taskId) ?? 0) + s.minutes);
    }
  }

  const removed: TaskItem[] = [];
  const updatedTasks: TaskItem[] = [];
  const removedIds = new Set<string>();
  const survivorReplacements = new Map<string, TaskItem>();
  const droppedToSurvivor = new Map<string, string>();

  for (const list of groups.values()) {
    if (list.length <= 1) continue;
    const sorted = [...list].sort((a, b) => {
      if (a.done !== b.done) return a.done ? -1 : 1;
      const fa = focusMinByTask.get(a.id) ?? 0;
      const fb = focusMinByTask.get(b.id) ?? 0;
      if (fa !== fb) return fb - fa;
      if (a.rolloverCount !== b.rolloverCount) return b.rolloverCount - a.rolloverCount;
      const createdCmp = a.createdAt.localeCompare(b.createdAt);
      if (createdCmp !== 0) return createdCmp;
      return a.id.localeCompare(b.id);
    });

    const survivor = sorted[0];
    const dropped = sorted.slice(1);
    const merged: TaskItem = {
      ...survivor,
      subtasks: survivor.subtasks.map(s => ({ ...s })),
    };

    let maxRollover = merged.rolloverCount;
    let hasHigh = merged.priority === 'high';
    let hasTop3 = merged.top3;
    let hasSpotlight = merged.spotlight === true;
    let bestSubtasks = merged.subtasks;

    for (const d of dropped) {
      removed.push(d);
      removedIds.add(d.id);
      droppedToSurvivor.set(d.id, survivor.id);

      if (d.rolloverCount > maxRollover) maxRollover = d.rolloverCount;
      if (d.priority === 'high') hasHigh = true;
      if (d.top3) hasTop3 = true;
      if (d.spotlight === true) hasSpotlight = true;
      if (merged.startTime === null && d.startTime !== null) merged.startTime = d.startTime;
      if (!merged.waitingOn?.trim() && d.waitingOn?.trim()) {
        merged.waitingOn = d.waitingOn.trim();
      }
      if (!merged.notes.trim() && d.notes.trim()) merged.notes = d.notes;
      if (d.subtasks.length > bestSubtasks.length) {
        bestSubtasks = d.subtasks.map(s => ({ ...s }));
      }
    }

    merged.rolloverCount = maxRollover;
    merged.priority = hasHigh ? 'high' : merged.priority;
    merged.top3 = hasTop3;
    merged.subtasks = bestSubtasks;
    if (hasSpotlight && !merged.done && !isWaitingTask(merged)) {
      merged.spotlight = true;
    } else if (merged.spotlight) {
      delete merged.spotlight;
    }

    if (JSON.stringify(merged) !== JSON.stringify(survivor)) {
      survivorReplacements.set(survivor.id, merged);
      updatedTasks.push(merged);
    }
  }

  if (removed.length === 0) {
    return {
      tasks: [...allTasks],
      days,
      removed: [],
      updatedTasks: [],
      changedDays: [],
      changed: false,
    };
  }

  const nextTasks = allTasks
    .filter(t => !removedIds.has(t.id))
    .map(t => survivorReplacements.get(t.id) ?? t);

  const nextDays: Record<string, DayRecord> = { ...days };
  const changedDays: DayRecord[] = [];
  for (const [dateKey, day] of Object.entries(days)) {
    if (!day.sessions?.some(s => s.taskId && droppedToSurvivor.has(s.taskId))) continue;
    const cloned: DayRecord = {
      date: day.date,
      habits: { ...day.habits },
      note: day.note,
      sessions: day.sessions.map(s => {
        const mapped = s.taskId ? droppedToSurvivor.get(s.taskId) : undefined;
        return mapped ? { ...s, taskId: mapped } : { ...s };
      }),
      ...(day.firstThingNext ? { firstThingNext: day.firstThingNext } : {}),
      ...(day.shutdownAt ? { shutdownAt: day.shutdownAt } : {}),
    };
    nextDays[dateKey] = cloned;
    changedDays.push(cloned);
  }

  return {
    tasks: nextTasks,
    days: nextDays,
    removed,
    updatedTasks,
    changedDays,
    changed: true,
  };
}

export function rolloverTo(
  allTasks: readonly TaskItem[],
  ids: readonly string[],
  targetIso: string,
): RolloverResult {
  const idSet = new Set(ids);
  const alreadyInTarget = bucketIdsInPlan(allTasks, targetIso);
  const newestCandidateBySource = new Map<string, TaskItem>();
  for (const t of allTasks) {
    if (!idSet.has(t.id) || t.date === targetIso || !t.sourceTaskId) continue;
    if (alreadyInTarget.has(t.sourceTaskId)) continue;
    const prev = newestCandidateBySource.get(t.sourceTaskId);
    if (
      !prev ||
      (t.date ?? '') > (prev.date ?? '') ||
      (t.date === prev.date && t.createdAt > prev.createdAt)
    ) {
      newestCandidateBySource.set(t.sourceTaskId, t);
    }
  }

  const eligibleIds = new Set<string>();
  for (const t of allTasks) {
    if (!idSet.has(t.id) || t.date === targetIso) continue;
    if (t.sourceTaskId) {
      if (alreadyInTarget.has(t.sourceTaskId)) continue;
      if (newestCandidateBySource.get(t.sourceTaskId)?.id !== t.id) continue;
    }
    eligibleIds.add(t.id);
  }

  const previous: TaskItem[] = [];
  let targetTop3 = top3CountOnScope(allTasks, targetIso);
  let movedCount = 0;
  let demotedTop3Count = 0;

  const updated = allTasks.map(t => {
    if (!eligibleIds.has(t.id)) return t;
    previous.push({ ...t, subtasks: t.subtasks.map(s => ({ ...s })) });
    movedCount += 1;
    let nextTop3 = t.top3;
    if (nextTop3) {
      if (targetTop3 < MAX_TOP3) {
        targetTop3 += 1;
      } else {
        nextTop3 = false;
        demotedTop3Count += 1;
      }
    }
    return {
      ...t,
      date: targetIso,
      top3: nextTop3,
      rolloverCount: isWaitingTask(t) ? t.rolloverCount : t.rolloverCount + 1,
    };
  });

  return { tasks: updated, movedCount, demotedTop3Count, previous };
}

/**
 * Automatically carries all pending dated tasks from previous days forward to `todayIso`.
 * Skips explicitly excluded task IDs (e.g. undone in the current session), overdue Bucket slices
 * whose parent is already completed or already in today's plan, and duplicate overdue slices of
 * the same Bucket parent (carrying forward only the most recent slice).
 */
export function carryForwardPending(
  allTasks: readonly TaskItem[],
  todayIso: string,
  excludeIds?: ReadonlySet<string>,
): RolloverResult {
  const pending = overdueTasks(allTasks, todayIso).filter(t => !excludeIds?.has(t.id));
  if (pending.length === 0) {
    return { tasks: [...allTasks], movedCount: 0, demotedTop3Count: 0, previous: [] };
  }

  const doneTaskIds = new Set<string>();
  for (const t of allTasks) {
    if (t.done) doneTaskIds.add(t.id);
  }
  const alreadyInTodayPlan = bucketIdsInPlan(allTasks, todayIso);

  // If multiple incomplete overdue slices share the same Bucket parent, carry forward only the newest one.
  const newestOverdueBySource = new Map<string, TaskItem>();
  for (const t of pending) {
    if (!t.sourceTaskId) continue;
    const prev = newestOverdueBySource.get(t.sourceTaskId);
    if (
      !prev ||
      (t.date ?? '') > (prev.date ?? '') ||
      (t.date === prev.date && t.createdAt > prev.createdAt)
    ) {
      newestOverdueBySource.set(t.sourceTaskId, t);
    }
  }

  const eligibleIds: string[] = [];
  for (const t of pending) {
    if (t.sourceTaskId) {
      if (doneTaskIds.has(t.sourceTaskId)) continue;
      if (alreadyInTodayPlan.has(t.sourceTaskId)) continue;
      if (newestOverdueBySource.get(t.sourceTaskId)?.id !== t.id) continue;
    }
    eligibleIds.push(t.id);
  }

  if (eligibleIds.length === 0) {
    return { tasks: [...allTasks], movedCount: 0, demotedTop3Count: 0, previous: [] };
  }

  return rolloverTo(allTasks, eligibleIds, todayIso);
}

export function habitStreak(
  days: Record<string, DayRecord>,
  habitId: string,
  todayIso: string,
): number {
  let cursor = todayIso;
  if (!days[cursor]?.habits?.[habitId]) {
    cursor = addDays(todayIso, -1);
  }
  let streak = 0;
  while (days[cursor]?.habits?.[habitId]) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export function habitTargetPerWeek(habit: Pick<HabitDef, 'targetPerWeek'>): number {
  const n = habit.targetPerWeek;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 7 ? n : 7;
}

export function habitWeekDoneCount(
  days: Record<string, DayRecord>,
  habitId: string,
  refIso: string,
): number {
  let count = 0;
  for (const d of weekDates(mondayOf(refIso))) {
    if (days[d]?.habits?.[habitId]) count += 1;
  }
  return count;
}

export function habitWeeklyStreak(
  days: Record<string, DayRecord>,
  habit: Pick<HabitDef, 'id' | 'targetPerWeek'>,
  todayIso: string,
): number {
  const target = habitTargetPerWeek(habit);
  let cursorMonday = mondayOf(todayIso);
  if (habitWeekDoneCount(days, habit.id, cursorMonday) < target) {
    cursorMonday = addDays(cursorMonday, -7);
  }
  let streak = 0;
  for (let i = 0; i < 260; i++) {
    if (habitWeekDoneCount(days, habit.id, cursorMonday) < target) break;
    streak += 1;
    cursorMonday = addDays(cursorMonday, -7);
  }
  return streak;
}

export function habitHasHistory(days: Record<string, DayRecord>, habitId: string): boolean {
  for (const day of Object.values(days)) {
    if (day.habits?.[habitId]) return true;
  }
  return false;
}

export function planningStreak(tasks: readonly TaskItem[], todayIso: string): number {
  const completedDates = new Set<string>();
  for (const t of tasks) {
    if (!t.done) continue;
    const d = t.date ?? isoDateOfTimestamp(t.completedAt);
    if (d && isIsoDate(d)) completedDates.add(d);
  }
  let cursor = todayIso;
  if (!completedDates.has(cursor)) {
    cursor = addDays(todayIso, -1);
  }
  let streak = 0;
  while (completedDates.has(cursor)) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export interface CategoryBreakdown {
  id: CategoryId;
  label: string;
  colorVar: string;
  totalTasks: number;
  doneTasks: number;
  completionPct: number;
  plannedMin: number;
  focusedMin: number;
}

export interface HabitWeekRow {
  habit: HabitDef;
  checks: boolean[];
  doneCount: number;
  targetPerWeek: number;
  met: boolean;
}

export interface WeeklyReviewData {
  monday: string;
  dates: string[];
  totalTasks: number;
  doneTasks: number;
  completionPct: number;
  plannedMin: number;
  focusedMin: number;
  categories: CategoryBreakdown[];
  unfinished: TaskItem[];
  stuck: TaskItem[];
  habitRows: HabitWeekRow[];
  habitPct: number;
}

export function weeklyReview(
  tasks: readonly TaskItem[],
  days: Record<string, DayRecord>,
  mondayIso: string,
  habits: readonly HabitDef[],
): WeeklyReviewData {
  const monday = mondayOf(mondayIso);
  const dates = weekDates(monday);
  const dateSet = new Set(dates);
  const weekTasks = tasks.filter(t => t.date !== null && dateSet.has(t.date));
  const doneTasks = weekTasks.filter(t => t.done).length;
  const totalTasks = weekTasks.length;
  const completionPct = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;

  let plannedMin = 0;
  for (const t of weekTasks) plannedMin += t.durationMin;

  const taskById = new Map<string, TaskItem>();
  for (const t of tasks) taskById.set(t.id, t);

  let focusedMin = 0;
  const catFocusInWeek = new Map<CategoryId, number>();
  for (const d of dates) {
    const rec = days[d];
    if (!rec?.sessions) continue;
    for (const s of rec.sessions) {
      if (s.kind !== 'focus' || s.minutes <= 0) continue;
      focusedMin += s.minutes;
      if (s.taskId) {
        const linked = taskById.get(s.taskId);
        if (linked) {
          catFocusInWeek.set(linked.category, (catFocusInWeek.get(linked.category) ?? 0) + s.minutes);
        }
      }
    }
  }

  const catMap = new Map<CategoryId, CategoryBreakdown>();
  for (const c of CATEGORIES) {
    catMap.set(c.id, {
      id: c.id,
      label: c.label,
      colorVar: c.colorVar,
      totalTasks: 0,
      doneTasks: 0,
      completionPct: 0,
      plannedMin: 0,
      focusedMin: catFocusInWeek.get(c.id) ?? 0,
    });
  }
  for (const t of weekTasks) {
    const row = catMap.get(t.category);
    if (!row) continue;
    row.totalTasks += 1;
    if (t.done) row.doneTasks += 1;
    row.plannedMin += t.durationMin;
  }
  const categories = [...catMap.values()]
    .filter(c => c.totalTasks > 0 || c.focusedMin > 0)
    .map(c => ({
      ...c,
      completionPct: c.totalTasks > 0 ? Math.round((c.doneTasks / c.totalTasks) * 100) : 0,
    }))
    .sort((a, b) => b.plannedMin - a.plannedMin || b.totalTasks - a.totalTasks);

  const unfinished = weekTasks
    .filter(t => !t.done)
    .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || (a.top3 === b.top3 ? 0 : a.top3 ? -1 : 1));
  const stuck = stuckTasks(weekTasks);

  const activeHabits = habits.filter(h => !h.archived);
  let habitAchieved = 0;
  let habitTargetTotal = 0;
  const habitRows: HabitWeekRow[] = activeHabits.map(habit => {
    const checks = dates.map(d => Boolean(days[d]?.habits?.[habit.id]));
    const doneCount = checks.filter(Boolean).length;
    const targetPerWeek = habitTargetPerWeek(habit);
    habitAchieved += Math.min(doneCount, targetPerWeek);
    habitTargetTotal += targetPerWeek;
    return { habit, checks, doneCount, targetPerWeek, met: doneCount >= targetPerWeek };
  });
  const habitPct = habitTargetTotal > 0 ? Math.round((habitAchieved / habitTargetTotal) * 100) : 0;

  return {
    monday,
    dates,
    totalTasks,
    doneTasks,
    completionPct,
    plannedMin,
    focusedMin,
    categories,
    unfinished,
    stuck,
    habitRows,
    habitPct,
  };
}

export interface FocusDayPoint {
  date: string;
  focusedMin: number;
  plannedMin: number;
  doneCount: number;
}

export function focusSeries(
  days: Record<string, DayRecord>,
  tasks: readonly TaskItem[],
  endIso: string,
  numDays = 14,
): FocusDayPoint[] {
  const count = Math.max(1, Math.round(numDays));
  const startIso = addDays(endIso, -(count - 1));
  const dates = Array.from({ length: count }, (_, i) => addDays(startIso, i));
  const byDate = new Map<string, { plannedMin: number; doneCount: number }>();
  for (const d of dates) byDate.set(d, { plannedMin: 0, doneCount: 0 });

  for (const t of tasks) {
    if (!t.date) continue;
    const slot = byDate.get(t.date);
    if (!slot) continue;
    slot.plannedMin += t.durationMin;
    if (t.done) slot.doneCount += 1;
  }

  return dates.map(date => {
    const slot = byDate.get(date)!;
    return {
      date,
      focusedMin: dayFocusMinutes(days[date]),
      plannedMin: slot.plannedMin,
      doneCount: slot.doneCount,
    };
  });
}

/** Computes clean hour-aligned scale steps (e.g. 60m, 120m, 180m) for the focus/planned SVG chart. */
export function niceHourScale(peakMin: number): { step: number; top: number } {
  const target = Math.max(120, peakMin);
  const candidates = [60, 120, 180, 240];
  const step = candidates.find(s => Math.ceil(target / s) <= 4) ?? 240;
  const top = Math.ceil(target / step) * step;
  return { step, top };
}

export interface TimeOfDayBucket {
  id: 'morning' | 'midday' | 'afternoon' | 'evening';
  label: string;
  window: string;
  minutes: number;
  sessions: number;
  pct: number;
}

export function focusTimeOfDay(
  days: Record<string, DayRecord>,
  endIso: string,
  numDays = 28,
): TimeOfDayBucket[] {
  const buckets: TimeOfDayBucket[] = [
    { id: 'morning', label: 'Morning', window: '5am–12pm', minutes: 0, sessions: 0, pct: 0 },
    { id: 'midday', label: 'Midday', window: '12pm–3pm', minutes: 0, sessions: 0, pct: 0 },
    { id: 'afternoon', label: 'Afternoon', window: '3pm–6pm', minutes: 0, sessions: 0, pct: 0 },
    { id: 'evening', label: 'Evening', window: '6pm+', minutes: 0, sessions: 0, pct: 0 },
  ];
  const count = Math.max(1, Math.round(numDays));
  const startIso = addDays(endIso, -(count - 1));
  let totalMin = 0;

  for (let i = 0; i < count; i++) {
    const date = addDays(startIso, i);
    const rec = days[date];
    if (!rec?.sessions?.length) continue;
    for (const s of rec.sessions) {
      if (s.kind !== 'focus' || s.minutes <= 0) continue;
      const dt = new Date(s.endedAt);
      if (Number.isNaN(dt.getTime())) continue;
      const hour = dt.getHours();
      const idx =
        hour >= 5 && hour < 12 ? 0 : hour >= 12 && hour < 15 ? 1 : hour >= 15 && hour < 18 ? 2 : 3;
      buckets[idx].minutes += s.minutes;
      buckets[idx].sessions += 1;
      totalMin += s.minutes;
    }
  }

  for (const b of buckets) {
    b.pct = totalMin > 0 ? Math.round((b.minutes / totalMin) * 100) : 0;
  }
  return buckets;
}

export interface WeeklyTrendDelta {
  avgPrev4WeeksMin: number;
  deltaMin: number;
  prevWeeksWithFocus: number;
  avgPrev4WeeksCompletionPct: number;
  deltaCompletionPct: number;
  prevWeeksWithTasks: number;
}

export function weeklyFocusTrend(
  tasks: readonly TaskItem[],
  days: Record<string, DayRecord>,
  mondayIso: string,
  habits: readonly HabitDef[] = [],
): WeeklyTrendDelta {
  const monday = mondayOf(mondayIso);
  const current = weeklyReview(tasks, days, monday, habits);
  let focusSum = 0;
  let prevWeeksWithFocus = 0;
  let completionSum = 0;
  let prevWeeksWithTasks = 0;

  for (let i = 1; i <= 4; i++) {
    const prev = weeklyReview(tasks, days, addDays(monday, -7 * i), habits);
    if (prev.focusedMin > 0) {
      focusSum += prev.focusedMin;
      prevWeeksWithFocus += 1;
    }
    if (prev.totalTasks > 0) {
      completionSum += prev.completionPct;
      prevWeeksWithTasks += 1;
    }
  }

  const avgPrev4WeeksMin = prevWeeksWithFocus > 0 ? Math.round(focusSum / prevWeeksWithFocus) : 0;
  const avgPrev4WeeksCompletionPct =
    prevWeeksWithTasks > 0 ? Math.round(completionSum / prevWeeksWithTasks) : 0;

  return {
    avgPrev4WeeksMin,
    deltaMin: prevWeeksWithFocus > 0 ? current.focusedMin - avgPrev4WeeksMin : 0,
    prevWeeksWithFocus,
    avgPrev4WeeksCompletionPct,
    deltaCompletionPct:
      prevWeeksWithTasks > 0 ? current.completionPct - avgPrev4WeeksCompletionPct : 0,
    prevWeeksWithTasks,
  };
}

export interface StaleBucketItem {
  task: TaskItem;
  daysIdle: number;
  lastActiveIso: string;
}

export function staleBucketTasks(
  tasks: readonly TaskItem[],
  days: Record<string, DayRecord>,
  todayIso: string,
  thresholdDays = 14,
  plans?: Record<string, PeriodPlan>,
): StaleBucketItem[] {
  const progress = bucketProgress(tasks, days);
  const items: StaleBucketItem[] = [];
  for (const t of bucketTasks(tasks, todayIso, plans)) {
    const lastActiveIso = progress[t.id]?.lastWorked ?? isoDateOfTimestamp(t.createdAt) ?? todayIso;
    const daysIdle = daysBetween(lastActiveIso, todayIso);
    if (daysIdle >= thresholdDays) {
      items.push({ task: t, daysIdle, lastActiveIso });
    }
  }
  return items.sort((a, b) => b.daysIdle - a.daysIdle || a.task.title.localeCompare(b.task.title));
}

export type SearchHitKind = 'task' | 'bucket' | 'note' | 'focus' | 'goal';

export interface SearchHit {
  kind: SearchHitKind;
  id: string;
  title: string;
  subtitle: string;
  date: string | null;
  taskId?: string;
  planId?: string;
  done?: boolean;
  category?: CategoryId;
  colorVar?: string;
  score: number;
}

export function searchPlanner(
  query: string,
  tasks: readonly TaskItem[],
  days: Record<string, DayRecord>,
  plans: Record<string, PeriodPlan> = {},
  limit = 24,
): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const matchesAll = (text: string): boolean => {
    const lower = text.toLowerCase();
    return tokens.every(tok => lower.includes(tok));
  };

  const catById = new Map<CategoryId, CategoryMeta>();
  for (const c of CATEGORIES) catById.set(c.id, c);

  const taskById = new Map<string, TaskItem>();
  for (const t of tasks) taskById.set(t.id, t);

  const hits: SearchHit[] = [];

  // 1. Tasks & Bucket items
  for (const t of tasks) {
    const haystack = [
      t.title,
      t.notes,
      t.waitingOn ?? '',
      ...t.subtasks.map(s => s.title),
    ].join(' ');
    if (!matchesAll(haystack)) continue;

    const titleLower = t.title.toLowerCase();
    let score = 20;
    if (titleLower.startsWith(q)) score = 100;
    else if (titleLower.includes(q)) score = 60;
    else if (matchesAll(t.title)) score = 40;

    if (!t.done) score += 15;
    const isOpenBucket = t.date === null && !t.done;
    if (isOpenBucket) score += 5;

    const cat = catById.get(t.category);
    const parts: string[] = [t.date === null ? 'Bucket' : t.date];
    if (cat) parts.push(cat.label);
    if (t.done) parts.push('Done');
    if (t.waitingOn && matchesAll(t.waitingOn)) {
      parts.push(`Waiting: ${t.waitingOn}`);
    }

    hits.push({
      kind: isOpenBucket ? 'bucket' : 'task',
      id: `${isOpenBucket ? 'bucket' : 'task'}:${t.id}`,
      title: t.title,
      subtitle: parts.join(' · '),
      date: t.date,
      taskId: t.id,
      done: t.done,
      category: t.category,
      colorVar: cat?.colorVar,
      score,
    });
  }

  // 2. Daily notes & 3. Focus log entries
  for (const day of Object.values(days)) {
    const note = day.note?.trim();
    if (note && matchesAll(note)) {
      const flat = note.replace(/\s+/g, ' ');
      const snippet = flat.length > 80 ? `${flat.slice(0, 77)}…` : flat;
      hits.push({
        kind: 'note',
        id: `note:${day.date}`,
        title: snippet,
        subtitle: `Daily note · ${day.date}`,
        date: day.date,
        score: 35,
      });
    }

    for (const s of day.sessions ?? []) {
      if (s.kind !== 'focus' || s.minutes <= 0) continue;
      const focusGoal = s.focusGoal?.trim() ?? '';
      if (!focusGoal) continue;
      const linkedTitle = s.taskId ? taskById.get(s.taskId)?.title : undefined;
      const combined = linkedTitle ? `${focusGoal} ${linkedTitle}` : focusGoal;
      if (!matchesAll(combined)) continue;

      const subParts = [`Focus`, day.date, formatDuration(s.minutes)];
      if (linkedTitle && linkedTitle !== focusGoal) subParts.push(linkedTitle);

      hits.push({
        kind: 'focus',
        id: `focus:${s.id}`,
        title: focusGoal || linkedTitle || 'Focus session',
        subtitle: subParts.join(' · '),
        date: day.date,
        taskId: s.taskId ?? undefined,
        score: focusGoal.toLowerCase().includes(q) ? 55 : 25,
      });
    }
  }

  // 4. Goals
  for (const p of Object.values(plans)) {
    for (const g of p.goals ?? []) {
      if (!matchesAll(g.title)) continue;
      const score = (g.title.toLowerCase().startsWith(q) ? 80 : 45) + (g.done ? 0 : 10);
      hits.push({
        kind: 'goal',
        id: `goal:${p.id}:${g.id}`,
        title: g.title,
        subtitle: `Goal · ${p.id}${g.done ? ' · Done' : ''}`,
        date: null,
        planId: p.id,
        done: g.done,
        score,
      });
    }
  }

  return hits
    .sort(
      (a, b) =>
        b.score - a.score ||
        (b.date ?? '').localeCompare(a.date ?? '') ||
        a.title.localeCompare(b.title),
    )
    .slice(0, Math.max(1, limit));
}

export interface FocusLogEntry {
  id: string;
  date: string;
  timeLabel: string;
  minutes: number;
  taskId: string | null;
  taskTitle: string;
  focusGoal: string | null;
  category: CategoryId | null;
  categoryLabel: string;
  colorVar: string | null;
  completed: boolean;
}

export function localTimeOfTimestamp(value: string | null | undefined): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function focusLogForDates(
  dates: readonly string[],
  days: Record<string, DayRecord>,
  tasks: readonly TaskItem[],
): FocusLogEntry[] {
  const taskById = new Map<string, TaskItem>();
  for (const t of tasks) taskById.set(t.id, t);
  const catById = new Map<CategoryId, CategoryMeta>();
  for (const c of CATEGORIES) catById.set(c.id, c);

  const entries: FocusLogEntry[] = [];
  for (const date of dates) {
    const rec = days[date];
    if (!rec?.sessions?.length) continue;
    const focusSessions = rec.sessions
      .filter(s => s.kind === 'focus' && s.minutes > 0)
      .sort((a, b) => a.endedAt.localeCompare(b.endedAt));
    for (const s of focusSessions) {
      const task = s.taskId ? taskById.get(s.taskId) : undefined;
      const cat = task ? catById.get(task.category) : undefined;
      const focusGoal = s.focusGoal?.trim() || null;
      entries.push({
        id: s.id,
        date,
        timeLabel: localTimeOfTimestamp(s.endedAt),
        minutes: s.minutes,
        taskId: s.taskId,
        taskTitle: task?.title ?? (focusGoal || 'Focus session'),
        focusGoal,
        category: cat?.id ?? null,
        categoryLabel: cat?.label ?? 'Other',
        colorVar: cat?.colorVar ?? null,
        completed: isPomodoroSession(s),
      });
    }
  }
  return entries;
}

export function formatDayFocusMarkdown(
  date: string,
  entries: readonly FocusLogEntry[],
  doneTasks: readonly TaskItem[] = [],
): string {
  const totalMin = entries.reduce((sum, e) => sum + e.minutes, 0);
  const catById = new Map<CategoryId, CategoryMeta>();
  for (const c of CATEGORIES) catById.set(c.id, c);

  const lines: string[] = [
    `## Focus Log — ${date} (${formatDuration(totalMin)} · ${entries.length} ${entries.length === 1 ? 'session' : 'sessions'})`,
  ];

  for (const e of entries) {
    const prefix = e.timeLabel ? `${e.timeLabel} · ` : '';
    const detail = e.focusGoal && e.focusGoal !== e.taskTitle ? ` — ${e.focusGoal}` : '';
    lines.push(`- ${prefix}**${e.taskTitle}**${detail} (${formatDuration(e.minutes)})`);
  }

  if (doneTasks.length > 0) {
    lines.push('', '### Completed');
    for (const t of doneTasks) {
      const catLabel = catById.get(t.category)?.label;
      lines.push(catLabel ? `- [x] ${t.title} (${catLabel})` : `- [x] ${t.title}`);
    }
  }

  return lines.join('\n').trim();
}

export function formatWeeklySummaryMarkdown(
  review: WeeklyReviewData,
  entries: readonly FocusLogEntry[],
  goals: readonly GoalItem[] = [],
  reflection?: WeeklyReflection,
): string {
  const endDate = review.dates[review.dates.length - 1] ?? review.monday;
  const lines: string[] = [
    `## Weekly Summary — ${review.monday} to ${endDate}`,
    `- **Focused:** ${formatDuration(review.focusedMin)} (${entries.length} ${entries.length === 1 ? 'session' : 'sessions'}) · **Tasks:** ${review.doneTasks}/${review.totalTasks} (${review.completionPct}%) · **Habits:** ${review.habitPct}%`,
  ];

  if (goals.length > 0) {
    lines.push('', '### Weekly Goals');
    for (const g of goals) {
      lines.push(`- [${g.done ? 'x' : ' '}] ${g.title}`);
    }
  }

  if (entries.length > 0) {
    lines.push('', '### Focus Highlights');
    const grouped = new Map<string, { label: string; totalMin: number; subjects: Map<string, number> }>();
    const orderKeys: string[] = [...CATEGORIES.map(c => c.id), '__other__'];
    for (const e of entries) {
      const key = e.category ?? '__other__';
      let bucket = grouped.get(key);
      if (!bucket) {
        bucket = { label: e.categoryLabel, totalMin: 0, subjects: new Map() };
        grouped.set(key, bucket);
      }
      bucket.totalMin += e.minutes;
      const subject =
        e.focusGoal && e.focusGoal !== e.taskTitle
          ? `${e.taskTitle} — ${e.focusGoal}`
          : e.taskTitle;
      bucket.subjects.set(subject, (bucket.subjects.get(subject) ?? 0) + e.minutes);
    }
    for (const key of orderKeys) {
      const bucket = grouped.get(key);
      if (!bucket) continue;
      lines.push(`- **${bucket.label}** (${formatDuration(bucket.totalMin)})`);
      for (const [subject, mins] of bucket.subjects.entries()) {
        lines.push(`  - ${subject} (${formatDuration(mins)})`);
      }
    }
  }

  const wins = reflection?.wins.trim();
  const slipped = reflection?.slipped.trim();
  const nextFocus = reflection?.nextFocus.trim();
  if (wins || slipped || nextFocus) {
    lines.push('', '### Reflection');
    if (wins) lines.push(`- **Wins:** ${wins}`);
    if (slipped) lines.push(`- **Slipped:** ${slipped}`);
    if (nextFocus) lines.push(`- **Next week:** ${nextFocus}`);
  }

  return lines.join('\n').trim();
}

export interface YearCategorySummary {
  id: CategoryId;
  label: string;
  colorVar: string;
  doneTasks: number;
  focusedMin: number;
}

export interface YearHabitSummary {
  id: string;
  name: string;
  daysDone: number;
  longestStreak: number;
}

export interface YearReviewData {
  year: number;
  activeDays: number;
  totalFocusedMin: number;
  focusSessions: number;
  completedTasks: number;
  bestMonth: { ym: string; focusedMin: number } | null;
  categories: YearCategorySummary[];
  topHabits: YearHabitSummary[];
  staleBucketIds: Set<string>;
}

export function yearReview(
  tasks: readonly TaskItem[],
  days: Record<string, DayRecord>,
  habits: readonly HabitDef[],
  year: number,
  todayIso: string,
  plans?: Record<string, PeriodPlan>,
): YearReviewData {
  const prefix = `${year}-`;
  const taskById = new Map<string, TaskItem>();
  for (const t of tasks) taskById.set(t.id, t);

  const activeDates = new Set<string>();
  const monthFocus = new Map<string, number>();
  const catMap = new Map<CategoryId, YearCategorySummary>();
  for (const c of CATEGORIES) {
    catMap.set(c.id, {
      id: c.id,
      label: c.label,
      colorVar: c.colorVar,
      doneTasks: 0,
      focusedMin: 0,
    });
  }

  let totalFocusedMin = 0;
  let focusSessions = 0;
  for (const day of Object.values(days)) {
    if (!day.date.startsWith(prefix)) continue;
    if (Object.values(day.habits ?? {}).some(Boolean)) {
      activeDates.add(day.date);
    }
    for (const s of day.sessions ?? []) {
      if (s.kind !== 'focus' || s.minutes <= 0) continue;
      activeDates.add(day.date);
      totalFocusedMin += s.minutes;
      const ym = day.date.slice(0, 7);
      monthFocus.set(ym, (monthFocus.get(ym) ?? 0) + s.minutes);
      if (isPomodoroSession(s)) focusSessions += 1;
      if (s.taskId) {
        const linked = taskById.get(s.taskId);
        const row = linked ? catMap.get(linked.category) : undefined;
        if (row) row.focusedMin += s.minutes;
      }
    }
  }

  let completedTasks = 0;
  for (const t of tasks) {
    if (!t.done) continue;
    const doneDate = isoDateOfTimestamp(t.completedAt) ?? t.date;
    if (!doneDate || !doneDate.startsWith(prefix)) continue;
    completedTasks += 1;
    activeDates.add(doneDate);
    const row = catMap.get(t.category);
    if (row) row.doneTasks += 1;
  }

  let bestMonth: { ym: string; focusedMin: number } | null = null;
  const sortedMonths = [...monthFocus.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  for (const [ym, mins] of sortedMonths) {
    if (mins > 0 && (!bestMonth || mins > bestMonth.focusedMin)) {
      bestMonth = { ym, focusedMin: mins };
    }
  }

  const categories = [...catMap.values()]
    .filter(c => c.doneTasks > 0 || c.focusedMin > 0)
    .sort((a, b) => b.focusedMin - a.focusedMin || b.doneTasks - a.doneTasks);

  const topHabits: YearHabitSummary[] = [];
  for (const h of habits) {
    const doneDates = Object.values(days)
      .filter(d => d.date.startsWith(prefix) && d.habits?.[h.id])
      .map(d => d.date)
      .sort();
    if (doneDates.length === 0) continue;
    let longest = 1;
    let current = 1;
    for (let i = 1; i < doneDates.length; i++) {
      if (daysBetween(doneDates[i - 1], doneDates[i]) === 1) {
        current += 1;
        if (current > longest) longest = current;
      } else {
        current = 1;
      }
    }
    topHabits.push({
      id: h.id,
      name: h.name,
      daysDone: doneDates.length,
      longestStreak: longest,
    });
  }
  topHabits.sort((a, b) => b.daysDone - a.daysDone || b.longestStreak - a.longestStreak);

  const progress = bucketProgress(tasks, days);
  const staleBucketIds = new Set<string>();
  for (const t of bucketTasks(tasks, todayIso, plans)) {
    const lastActive = progress[t.id]?.lastWorked ?? isoDateOfTimestamp(t.createdAt) ?? todayIso;
    if (daysBetween(lastActive, todayIso) >= 14) {
      staleBucketIds.add(t.id);
    }
  }

  return {
    year,
    activeDays: activeDates.size,
    totalFocusedMin,
    focusSessions,
    completedTasks,
    bestMonth,
    categories,
    topHabits,
    staleBucketIds,
  };
}

export function formatYearReviewMarkdown(
  data: YearReviewData,
  nextYearGoals: readonly GoalItem[] = [],
  q1Goals: readonly GoalItem[] = [],
): string {
  const lines: string[] = [
    `## ${data.year} Year in Review`,
    `- **Focused:** ${formatDuration(data.totalFocusedMin)} (${data.focusSessions} ${data.focusSessions === 1 ? 'session' : 'sessions'}) · **Tasks done:** ${data.completedTasks} · **Active days:** ${data.activeDays}`,
  ];
  if (data.bestMonth) {
    lines.push(`- **Best month:** ${data.bestMonth.ym} (${formatDuration(data.bestMonth.focusedMin)} focused)`);
  }
  if (data.categories.length > 0) {
    lines.push('', '### Categories');
    for (const c of data.categories) {
      lines.push(
        `- **${c.label}:** ${c.doneTasks} done · ${formatDuration(c.focusedMin)} focused`,
      );
    }
  }
  if (data.topHabits.length > 0) {
    lines.push('', '### Top Habits');
    for (const h of data.topHabits) {
      lines.push(`- **${h.name}:** ${h.daysDone} days (best streak ${h.longestStreak}d)`);
    }
  }
  if (nextYearGoals.length > 0) {
    lines.push('', `### ${data.year + 1} Annual Themes`);
    for (const g of nextYearGoals) {
      lines.push(`- [${g.done ? 'x' : ' '}] ${g.title}`);
    }
  }
  if (q1Goals.length > 0) {
    lines.push('', `### Q1 ${data.year + 1} Outcomes`);
    for (const g of q1Goals) {
      lines.push(`- [${g.done ? 'x' : ' '}] ${g.title}`);
    }
  }
  return lines.join('\n').trim();
}

export interface ReminderSummary {
  title: string;
  body: string;
  allTop3Done: boolean;
}

export function reminderSummary(
  tasks: readonly TaskItem[],
  todayIso: string,
  plans?: Record<string, PeriodPlan>,
): ReminderSummary {
  const todays = sortTasksByPriority(tasksForDayView(tasks, todayIso));
  const bucketCount = bucketTasks(tasks, todayIso, plans).length;
  const top3 = todays.filter(t => t.top3);
  const allTop3Done = top3.length > 0 && top3.every(t => t.done);
  const remaining = todays.filter(t => !t.done);

  if (todays.length === 0) {
    return {
      title: 'Plan your day',
      body:
        bucketCount > 0
          ? `${bucketCount} ${bucketCount === 1 ? 'task' : 'tasks'} waiting in your Bucket.`
          : 'Pick your Top 3 priorities and organize today.',
      allTop3Done: false,
    };
  }
  const topNames = top3
    .filter(t => !t.done)
    .map(t => t.title)
    .slice(0, 3);
  const countText = `${remaining.length} ${remaining.length === 1 ? 'task' : 'tasks'} left`;
  return {
    title: topNames.length > 0 ? `Plan your day: ${countText}` : `Today: ${countText}`,
    body: topNames.length > 0 ? `Top 3: ${topNames.join(' · ')}` : 'Open Daily Planner to review today.',
    allTop3Done,
  };
}

export function isEmptyDayRecord(day: DayRecord | undefined): boolean {
  if (!day) return true;
  const hasHabits = Object.values(day.habits ?? {}).some(Boolean);
  const hasNote = Boolean(day.note?.trim());
  const hasSessions = (day.sessions?.length ?? 0) > 0;
  const hasFirstThing = Boolean(day.firstThingNext?.trim());
  const hasShutdown = Boolean(day.shutdownAt);
  return !hasHabits && !hasNote && !hasSessions && !hasFirstThing && !hasShutdown;
}

// --- Sanitization & Backup ---

const trimCap = (val: unknown, max: number): string =>
  typeof val === 'string' ? val.trim().slice(0, max) : '';

const clampInt = (val: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
};

export function cleanSettings(raw: unknown): PlannerSettings {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const dailyCapacityMin = clampInt(src['dailyCapacityMin'], 240, 600, DEFAULT_SETTINGS.dailyCapacityMin);
  const focusRaw = Number(src['focusMinutes']);
  const focusMinutes = (FOCUS_PRESETS as readonly number[]).includes(focusRaw)
    ? focusRaw
    : DEFAULT_SETTINGS.focusMinutes;
  const breakRaw = Number(src['breakMinutes']);
  const breakMinutes = (BREAK_PRESETS as readonly number[]).includes(breakRaw)
    ? breakRaw
    : DEFAULT_SETTINGS.breakMinutes;
  const dailyFocusTarget = clampInt(
    src['dailyFocusTarget'],
    0,
    12,
    DEFAULT_SETTINGS.dailyFocusTarget,
  );
  const beep = typeof src['beep'] === 'boolean' ? src['beep'] : DEFAULT_SETTINGS.beep;

  const habits: HabitDef[] = [];
  const seenHabitIds = new Set<string>();
  if (Array.isArray(src['habits'])) {
    for (const item of src['habits']) {
      if (habits.length >= MAX_HABITS) break;
      if (!item || typeof item !== 'object') continue;
      const h = item as Record<string, unknown>;
      const id = trimCap(h['id'], 64);
      const name = trimCap(h['name'], 80);
      if (!id || !name || seenHabitIds.has(id)) continue;
      seenHabitIds.add(id);
      const def: HabitDef = { id, name };
      if (h['archived'] === true) def.archived = true;
      const target = Number(h['targetPerWeek']);
      if (Number.isInteger(target) && target >= 1 && target <= 6) {
        def.targetPerWeek = target;
      }
      habits.push(def);
    }
  }

  const rSrc =
    src['reminder'] && typeof src['reminder'] === 'object'
      ? (src['reminder'] as Record<string, unknown>)
      : {};
  const daysRaw = Array.isArray(rSrc['days']) ? rSrc['days'] : DEFAULT_REMINDER.days;
  const rDays: number[] = [];
  for (const d of daysRaw) {
    if (typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6 && !rDays.includes(d)) {
      rDays.push(d);
    }
  }
  const reminder = {
    enabled: typeof rSrc['enabled'] === 'boolean' ? rSrc['enabled'] : DEFAULT_REMINDER.enabled,
    time: isTime(rSrc['time']) ? rSrc['time'] : DEFAULT_REMINDER.time,
    days: rDays,
  };

  const taskReminderMin =
    TASK_REMINDER_PRESETS.find(min => min === src['taskReminderMin']) ?? null;

  const templates: TaskTemplate[] = [];
  const seenTplIds = new Set<string>();
  if (Array.isArray(src['templates'])) {
    for (const item of src['templates']) {
      if (templates.length >= MAX_TEMPLATES) break;
      if (!item || typeof item !== 'object') continue;
      const tpl = item as Record<string, unknown>;
      const id = trimCap(tpl['id'], 64);
      const title = trimCap(tpl['title'], MAX_TITLE_LEN);
      if (!id || !title || seenTplIds.has(id)) continue;
      seenTplIds.add(id);
      const category: CategoryId = CATEGORY_IDS.has(tpl['category'] as CategoryId)
        ? (tpl['category'] as CategoryId)
        : 'work';
      const priority: Priority = tpl['priority'] === 'high' ? 'high' : 'normal';
      const subtasks: string[] = [];
      if (Array.isArray(tpl['subtasks'])) {
        for (const s of tpl['subtasks']) {
          if (subtasks.length >= MAX_SUBTASKS) break;
          const cleanSub = trimCap(s, MAX_TITLE_LEN);
          if (cleanSub) subtasks.push(cleanSub);
        }
      }
      const notes = typeof tpl['notes'] === 'string' ? tpl['notes'].slice(0, MAX_NOTES_LEN) : '';
      const recRaw = tpl['recurrence'] as Recurrence;
      const cleanedTpl: TaskTemplate = { id, title, category, priority, subtasks, notes };
      if (RECURRENCE_IDS.has(recRaw) && recRaw !== 'none') {
        cleanedTpl.recurrence = recRaw;
      }
      templates.push(cleanedTpl);
    }
  }

  return {
    dailyCapacityMin,
    focusMinutes,
    breakMinutes,
    dailyFocusTarget,
    beep,
    habits,
    ...(templates.length > 0 ? { templates } : {}),
    reminder,
    taskReminderMin,
  };
}

function cleanTask(raw: unknown): TaskItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  const id = trimCap(t['id'], 64);
  const title = trimCap(t['title'], MAX_TITLE_LEN);
  if (!id || !title) return null;

  let date: string | null = null;
  if (t['date'] !== null && t['date'] !== undefined && t['date'] !== '') {
    if (!isIsoDate(t['date'])) return null;
    date = t['date'];
  }

  const startTime = isTime(t['startTime']) ? t['startTime'] : null;
  const durationMin = clampInt(t['durationMin'], MIN_DURATION_MIN, MAX_DURATION_MIN, 30);
  const priority: Priority = t['priority'] === 'high' ? 'high' : 'normal';
  const top3 = t['top3'] === true;
  const category: CategoryId = CATEGORY_IDS.has(t['category'] as CategoryId)
    ? (t['category'] as CategoryId)
    : 'work';

  const subtasks: Subtask[] = [];
  const seenSub = new Set<string>();
  if (Array.isArray(t['subtasks'])) {
    for (const sRaw of t['subtasks']) {
      if (subtasks.length >= MAX_SUBTASKS) break;
      if (!sRaw || typeof sRaw !== 'object') continue;
      const s = sRaw as Record<string, unknown>;
      const sid = trimCap(s['id'], 64);
      const stitle = trimCap(s['title'], MAX_TITLE_LEN);
      if (!sid || !stitle || seenSub.has(sid)) continue;
      seenSub.add(sid);
      subtasks.push({ id: sid, title: stitle, done: s['done'] === true });
    }
  }

  const notes = typeof t['notes'] === 'string' ? t['notes'].slice(0, MAX_NOTES_LEN) : '';
  const done = t['done'] === true;
  const completedAt = done && typeof t['completedAt'] === 'string' ? t['completedAt'].slice(0, 40) : null;
  const rolloverCount = clampInt(t['rolloverCount'], 0, 999, 0);
  const order = clampInt(t['order'], 0, 100000, 0);
  const sourceTaskId = trimCap(t['sourceTaskId'], 64) || null;
  const goalId = trimCap(t['goalId'], 64) || null;
  const waitingOn = trimCap(t['waitingOn'], MAX_TITLE_LEN) || null;
  const createdAt =
    typeof t['createdAt'] === 'string' && t['createdAt']
      ? t['createdAt'].slice(0, 40)
      : `${date ?? localToday()}T09:00:00.000Z`;

  const cleaned: TaskItem = {
    id,
    title,
    date,
    startTime,
    durationMin,
    priority,
    top3,
    category,
    subtasks,
    notes,
    done,
    completedAt,
    rolloverCount,
    order,
    createdAt,
  };
  if (sourceTaskId) cleaned.sourceTaskId = sourceTaskId;
  if (goalId) cleaned.goalId = goalId;
  if (waitingOn) cleaned.waitingOn = waitingOn;
  if (t['spotlight'] === true) cleaned.spotlight = true;
  const recRaw = t['recurrence'] as Recurrence;
  if (RECURRENCE_IDS.has(recRaw) && recRaw !== 'none') cleaned.recurrence = recRaw;
  if (date === null && cleaned.recurrence === 'monthly' && isMonthKey(t['bucketMonth'])) {
    cleaned.bucketMonth = t['bucketMonth'];
  }
  return cleaned;
}

function cleanDayRecord(raw: unknown): DayRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  if (!isIsoDate(d['date'])) return null;

  const habits: Record<string, boolean> = {};
  if (d['habits'] && typeof d['habits'] === 'object') {
    for (const [k, v] of Object.entries(d['habits'] as Record<string, unknown>)) {
      const key = trimCap(k, 64);
      if (key && v === true) habits[key] = true;
    }
  }

  const note = typeof d['note'] === 'string' ? d['note'].slice(0, MAX_NOTES_LEN) : '';
  const sessions: FocusSession[] = [];
  const seenSess = new Set<string>();
  if (Array.isArray(d['sessions'])) {
    for (const sRaw of d['sessions']) {
      if (sessions.length >= 200) break;
      if (!sRaw || typeof sRaw !== 'object') continue;
      const s = sRaw as Record<string, unknown>;
      const sid = trimCap(s['id'], 64);
      const rawMin = Number(s['minutes']);
      if (!sid || !Number.isFinite(rawMin) || rawMin < 1 || seenSess.has(sid)) continue;
      const minutes = Math.min(480, Math.round(rawMin));
      seenSess.add(sid);
      const kind = s['kind'] === 'break' ? 'break' : 'focus';
      const taskId = typeof s['taskId'] === 'string' && s['taskId'].trim() ? s['taskId'].trim().slice(0, 64) : null;
      const endedAt = typeof s['endedAt'] === 'string' && s['endedAt'] ? s['endedAt'].slice(0, 40) : `${d['date']}T12:00:00.000Z`;
      const completed = typeof s['completed'] === 'boolean' ? s['completed'] : undefined;
      const focusGoal = trimCap(s['focusGoal'], MAX_TITLE_LEN);
      const cleanedSession: FocusSession = { id: sid, taskId, kind, minutes, endedAt };
      if (completed !== undefined) cleanedSession.completed = completed;
      if (focusGoal) cleanedSession.focusGoal = focusGoal;
      sessions.push(cleanedSession);
    }
  }

  const firstThingNext = trimCap(d['firstThingNext'], MAX_TITLE_LEN);
  const shutdownAt =
    typeof d['shutdownAt'] === 'string' && d['shutdownAt'] ? d['shutdownAt'].slice(0, 40) : '';
  const rec: DayRecord = { date: d['date'], habits, note, sessions };
  if (firstThingNext) rec.firstThingNext = firstThingNext;
  if (shutdownAt) rec.shutdownAt = shutdownAt;
  return isEmptyDayRecord(rec) ? null : rec;
}

function cleanPeriodPlan(raw: unknown): PeriodPlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (typeof p['id'] !== 'string' || !PLAN_ID_RE.test(p['id'])) return null;
  if (p['id'].startsWith('W:') && !isIsoDate(p['id'].slice(2))) return null;
  if (p['id'].startsWith('M:') && !MONTH_KEY_RE.test(p['id'].slice(2))) return null;

  const goals: GoalItem[] = [];
  const seenGoals = new Set<string>();
  if (Array.isArray(p['goals'])) {
    for (const gRaw of p['goals']) {
      if (goals.length >= MAX_GOALS) break;
      if (!gRaw || typeof gRaw !== 'object') continue;
      const g = gRaw as Record<string, unknown>;
      const gid = trimCap(g['id'], 64);
      const title = trimCap(g['title'], MAX_TITLE_LEN);
      if (!gid || !title || seenGoals.has(gid)) continue;
      seenGoals.add(gid);
      const parentGoalId = trimCap(g['parentGoalId'], 64);
      goals.push({
        id: gid,
        title,
        done: g['done'] === true,
        ...(parentGoalId && parentGoalId !== gid ? { parentGoalId } : {}),
      });
    }
  }

  let reflection: WeeklyReflection | undefined;
  if (p['id'].startsWith('W:') && p['reflection'] && typeof p['reflection'] === 'object') {
    const r = p['reflection'] as Record<string, unknown>;
    const wins = typeof r['wins'] === 'string' ? r['wins'].slice(0, MAX_NOTES_LEN) : '';
    const slipped = typeof r['slipped'] === 'string' ? r['slipped'].slice(0, MAX_NOTES_LEN) : '';
    const nextFocus = typeof r['nextFocus'] === 'string' ? r['nextFocus'].slice(0, MAX_NOTES_LEN) : '';
    if (wins.trim() || slipped.trim() || nextFocus.trim()) {
      reflection = { wins, slipped, nextFocus };
    }
  }

  if (goals.length === 0 && !reflection) return null;
  return reflection ? { id: p['id'], goals, reflection } : { id: p['id'], goals };
}

export function makeBackup(
  tasks: readonly TaskItem[],
  days: readonly DayRecord[],
  plans: readonly PeriodPlan[],
  settings: PlannerSettings,
  exportedAt = new Date().toISOString(),
): string {
  const payload: BackupData = {
    app: 'daily-planner',
    version: 1,
    exportedAt,
    tasks: [...tasks],
    days: days.filter(d => !isEmptyDayRecord(d)),
    plans: [...plans],
    settings,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseBackup(text: string): BackupData {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('This file is not a Daily Planner backup.');
  }
  if (!raw || typeof raw !== 'object') {
    throw new Error('This file is not a Daily Planner backup.');
  }
  const obj = raw as Record<string, unknown>;
  if (obj['app'] !== 'daily-planner' || !Array.isArray(obj['tasks'])) {
    throw new Error('This file is not a Daily Planner backup.');
  }

  const tasks: TaskItem[] = [];
  const seenTasks = new Set<string>();
  const top3PerScope = new Map<string, number>();
  for (const item of obj['tasks']) {
    const cleaned = cleanTask(item);
    if (!cleaned || seenTasks.has(cleaned.id)) continue;
    seenTasks.add(cleaned.id);
    if (cleaned.top3) {
      const scope = cleaned.date ?? '__undated__';
      const n = top3PerScope.get(scope) ?? 0;
      if (n >= MAX_TOP3) {
        cleaned.top3 = false;
      } else {
        top3PerScope.set(scope, n + 1);
      }
    }
    tasks.push(cleaned);
  }

  const days: DayRecord[] = [];
  const seenDays = new Set<string>();
  if (Array.isArray(obj['days'])) {
    for (const item of obj['days']) {
      const cleaned = cleanDayRecord(item);
      if (!cleaned || seenDays.has(cleaned.date)) continue;
      seenDays.add(cleaned.date);
      days.push(cleaned);
    }
  }

  const plans: PeriodPlan[] = [];
  const seenPlans = new Set<string>();
  if (Array.isArray(obj['plans'])) {
    for (const item of obj['plans']) {
      const cleaned = cleanPeriodPlan(item);
      if (!cleaned || seenPlans.has(cleaned.id)) continue;
      seenPlans.add(cleaned.id);
      plans.push(cleaned);
    }
  }

  const settings = cleanSettings(obj['settings']);
  const exportedAt =
    typeof obj['exportedAt'] === 'string' ? obj['exportedAt'].slice(0, 40) : new Date().toISOString();

  return {
    app: 'daily-planner',
    version: 1,
    exportedAt,
    tasks,
    days,
    plans,
    settings,
  };
}

/** Duration choices for a picker, always including the task's current (possibly custom) length. */
export function durationChoices(current: number): { min: number; label: string }[] {
  const all = new Set<number>([...DURATION_PRESETS, current]);
  return [...all].sort((a, b) => a - b).map(min => ({ min, label: formatDuration(min) }));
}
