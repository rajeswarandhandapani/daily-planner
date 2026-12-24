import type { ReminderConfig } from '../kit/ics';

export type Priority = 'normal' | 'high';
export type Recurrence = 'none' | 'weekdays' | 'weekly' | 'biweekly' | 'monthly' | 'quarterly';
export type ContextLens = 'all' | 'work' | 'personal';

export const RECURRENCE_OPTIONS: readonly { id: Recurrence; label: string; shortLabel: string }[] = [
  { id: 'none', label: 'No repeat', shortLabel: '' },
  { id: 'weekdays', label: 'Weekdays (Mon–Fri)', shortLabel: 'Weekdays' },
  { id: 'weekly', label: 'Weekly', shortLabel: 'Weekly' },
  { id: 'biweekly', label: 'Every 2 weeks', shortLabel: 'Biweekly' },
  { id: 'monthly', label: 'Monthly', shortLabel: 'Monthly' },
  { id: 'quarterly', label: 'Quarterly', shortLabel: 'Quarterly' },
] as const;
export const RECURRENCE_IDS = new Set<Recurrence>(RECURRENCE_OPTIONS.map(r => r.id));
export type CategoryId =
  | 'parked'
  | 'work'
  | 'career'
  | 'personal'
  | 'household'
  | 'family'
  | 'children'
  | 'health'
  | 'finance'
  | 'errands';

export interface CategoryMeta {
  id: CategoryId;
  label: string;
  colorVar: string;
}

export const CATEGORIES: readonly CategoryMeta[] = [
  { id: 'parked', label: 'Parked', colorVar: '--dp-cat-parked' },
  { id: 'work', label: 'Work', colorVar: '--dp-cat-work' },
  { id: 'career', label: 'Career', colorVar: '--dp-cat-career' },
  { id: 'personal', label: 'Personal', colorVar: '--dp-cat-personal' },
  { id: 'household', label: 'Household', colorVar: '--dp-cat-household' },
  { id: 'family', label: 'Family', colorVar: '--dp-cat-family' },
  { id: 'children', label: 'Children', colorVar: '--dp-cat-children' },
  { id: 'health', label: 'Health', colorVar: '--dp-cat-health' },
  { id: 'finance', label: 'Finance', colorVar: '--dp-cat-finance' },
  { id: 'errands', label: 'Errands', colorVar: '--dp-cat-errands' },
] as const;

export const CATEGORY_IDS = new Set<CategoryId>(CATEGORIES.map(c => c.id));
export const WORK_CATEGORY_IDS: ReadonlySet<CategoryId> = new Set<CategoryId>(['work', 'career']);

export const MAX_TOP3 = 3;
export const MAX_SUBTASKS = 20;
export const MAX_GOALS = 10;
export const MAX_HABITS = 20;
export const MAX_TEMPLATES = 20;
export const MAX_TITLE_LEN = 180;
export const MAX_NOTES_LEN = 2000;
export const MIN_DURATION_MIN = 5;
export const MAX_DURATION_MIN = 480;
export const MIN_POMODORO_MINUTES = 15;
export const STUCK_ROLLOVER_THRESHOLD = 3;

export const DURATION_PRESETS = [15, 30, 45, 60, 90, 120, 180, 240] as const;
export const CAPACITY_PRESETS = [240, 300, 360, 420, 480, 600] as const;
export const FOCUS_PRESETS = [15, 25, 45, 50] as const;
export const BREAK_PRESETS = [5, 10] as const;
export const DAILY_FOCUS_TARGET_PRESETS = [0, 2, 4, 6, 8] as const;
/** Minutes before a task's start time; 0 reminds at the start time itself. */
export const TASK_REMINDER_PRESETS = [0, 5, 10, 15, 30] as const;
export const HABIT_WEEKLY_TARGETS = [7, 6, 5, 4, 3, 2, 1] as const;

export interface Subtask {
  id: string;
  title: string;
  done: boolean;
}

export interface TaskItem {
  id: string;
  /** Links a pulled daily plan task back to its parent task in the Unfinished Bucket. */
  sourceTaskId?: string | null;
  /** Optional link to an Annual, Quarterly, Monthly, or Weekly goal. */
  goalId?: string | null;
  title: string;
  /** ISO date YYYY-MM-DD when scheduled, or null when undated. */
  date: string | null;
  startTime: string | null; // HH:MM or null
  durationMin: number;
  priority: Priority;
  top3: boolean;
  category: CategoryId;
  subtasks: Subtask[];
  notes: string;
  done: boolean;
  completedAt: string | null;
  rolloverCount: number;
  order: number;
  createdAt: string;
  recurrence?: Recurrence;
  /** Optional YYYY-MM target month for undated monthly recurring tasks in the Bucket. */
  bucketMonth?: string;
  waitingOn?: string | null;
  spotlight?: boolean;
}

export interface FocusSession {
  id: string;
  taskId: string | null;
  kind: 'focus' | 'break';
  minutes: number;
  endedAt: string;
  completed?: boolean;
  /** Single focus intention chosen when starting this focus session. */
  focusGoal?: string;
}

export interface DayRecord {
  date: string;
  habits: Record<string, boolean>;
  note: string;
  sessions: FocusSession[];
  firstThingNext?: string;
  shutdownAt?: string;
}

export interface HabitDef {
  id: string;
  name: string;
  archived?: boolean;
  /** Target days per week (1..7). Defaults to 7 (daily) when omitted. */
  targetPerWeek?: number;
}

export interface TaskTemplate {
  id: string;
  title: string;
  category: CategoryId;
  priority: Priority;
  subtasks: string[];
  notes: string;
  recurrence?: Recurrence;
}

export interface GoalItem {
  id: string;
  title: string;
  done: boolean;
  /** Optional parent goal ID (e.g. Quarterly -> Annual, Monthly -> Quarterly, Weekly -> Monthly). */
  parentGoalId?: string | null;
}

export interface WeeklyReflection {
  wins: string;
  slipped: string;
  nextFocus: string;
}

export interface PeriodPlan {
  id: string; // 'W:YYYY-MM-DD' | 'M:YYYY-MM' | 'Q:YYYY-Q[1-4]' | 'Y:YYYY'
  goals: GoalItem[];
  reflection?: WeeklyReflection;
}

export interface PlannerSettings {
  dailyCapacityMin: number;
  focusMinutes: number;
  breakMinutes: number;
  dailyFocusTarget: number;
  beep: boolean;
  habits: HabitDef[];
  templates?: TaskTemplate[];
  reminder: ReminderConfig;
  /** Minutes before a scheduled task to remind, or null when off. */
  taskReminderMin: number | null;
}

export interface BackupData {
  app: 'daily-planner';
  version: number;
  exportedAt: string;
  tasks: TaskItem[];
  days: DayRecord[];
  plans: PeriodPlan[];
  settings: PlannerSettings;
}

export const DEFAULT_REMINDER: ReminderConfig = {
  enabled: false,
  time: '08:00',
  days: [1, 2, 3, 4, 5],
};

export const DEFAULT_SETTINGS: PlannerSettings = {
  dailyCapacityMin: 360,
  focusMinutes: 25,
  breakMinutes: 5,
  dailyFocusTarget: 4,
  beep: true,
  habits: [],
  reminder: { ...DEFAULT_REMINDER, days: [...DEFAULT_REMINDER.days] },
  taskReminderMin: null,
};
