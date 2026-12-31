import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { CloudSyncService } from '../kit/cloud-sync.service';
import { shortDate } from '../kit/dates';
import { ToastService } from '../kit/toast.service';
import {
  applyMonthPrefix,
  type BucketQuickFilter,
  bucketIdsInPlan,
  bucketProgress,
  bucketTasks,
  buildGoalTree,
  carryForwardPending,
  cleanSettings,
  deduplicatePulledSlices,
  effectiveBucketMonth,
  focusByTask,
  formatMonthKey,
  type GoalOption,
  goalOptionsForDate,
  goalProgressMap,
  isEmptyDayRecord,
  isMonthKey,
  localToday,
  mondayOf,
  monthKey,
  nextRecurringTask,
  overdueTasks,
  parseBackup,
  pomodoroSessionsByTask,
  pomodorosByTask,
  recurrenceShortLabel,
  rolloverTo,
  stripMonthPrefix,
  taskBucketStartInfo,
  tasksForDayView,
  top3CountOnScope,
  upcomingBucketTasks,
} from '../domain/logic';
import {
  type BackupData,
  type CategoryId,
  type ContextLens,
  type DayRecord,
  DEFAULT_SETTINGS,
  type FocusSession,
  type GoalItem,
  type HabitDef,
  MAX_GOALS,
  MAX_HABITS,
  MAX_SUBTASKS,
  MAX_TEMPLATES,
  MAX_TITLE_LEN,
  MAX_TOP3,
  type PeriodPlan,
  type PlannerSettings,
  type Priority,
  RECURRENCE_IDS,
  type Recurrence,
  type Subtask,
  type TaskItem,
  type TaskTemplate,
  type WeeklyReflection,
} from '../domain/models';
import { NativeIosService } from './native-ios.service';
import { PlannerStoreService } from './planner-store.service';

export interface NewTaskInput {
  title: string;
  date?: string | null;
  startTime?: string | null;
  durationMin?: number;
  priority?: Priority;
  top3?: boolean;
  category?: CategoryId;
  notes?: string;
  recurrence?: Recurrence;
  bucketMonth?: string | null;
  goalId?: string | null;
}

export interface GoalBuilderSeed {
  year?: number;
  quarter?: 1 | 2 | 3 | 4;
  month?: number; // 1..12
  annualGoalId?: string;
  quarterGoalId?: string;
  monthGoalId?: string;
  focusField?: 'annual' | 'quarter' | 'month' | 'tasks';
}

export interface RitualOpenRequest {
  mode: 'morning' | 'evening';
  date?: string;
  title?: string;
  lens?: ContextLens;
  groupBy?: 'category' | 'goal';
  quickFilter?: BucketQuickFilter;
  showUpcoming?: boolean;
  initialPane?: 'leftovers' | 'buckets' | 'plan';
}

export type TaskModalRequest =
  | { kind: 'add'; date?: string | null; category?: CategoryId }
  | { kind: 'edit'; taskId: string };

function uid(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

const CONTEXT_LENS_KEY = 'dp_context_lens';

function readStoredLens(): ContextLens {
  if (typeof localStorage === 'undefined') return 'all';
  try {
    const val = localStorage.getItem(CONTEXT_LENS_KEY);
    if (val === 'work' || val === 'personal' || val === 'all') return val;
  } catch {}
  return 'all';
}

function insertAt<T>(list: readonly T[], index: number, item: T): T[] {
  return [...list.slice(0, index), item, ...list.slice(index)];
}

@Injectable({ providedIn: 'root' })
export class PlannerStateService {
  private readonly store = inject(PlannerStoreService);
  private readonly toast = inject(ToastService);
  private readonly cloudSync = inject(CloudSyncService);
  private readonly nativeIos = inject(NativeIosService);

  readonly today = signal(localToday());
  readonly selectedDate = signal(localToday());
  readonly weekMonday = signal(mondayOf(localToday()));
  readonly month = signal(monthKey(localToday()));
  readonly contextLens = signal<ContextLens>(readStoredLens());
  readonly commandPaletteOpen = signal(false);
  readonly goalBuilderSeed = signal<GoalBuilderSeed | null>(null);
  readonly ritualRequest = signal<RitualOpenRequest | null>(null);
  readonly taskModalRequest = signal<TaskModalRequest | null>(null);

  readonly tasks = signal<TaskItem[]>([]);
  readonly days = signal<Record<string, DayRecord>>({});
  readonly plans = signal<Record<string, PeriodPlan>>({});
  readonly settings = signal<PlannerSettings>({ ...DEFAULT_SETTINGS });
  readonly lastBackup = signal<string | null>(null);
  readonly lastReminder = signal<string | null>(null);
  /** Incremented whenever all data is replaced (backup restore or erase) so drafts & timers reset. */
  readonly dataRevision = signal(0);

  readonly tasksByDate = computed(() => {
    const map: Record<string, TaskItem[]> = {};
    for (const t of this.tasks()) {
      if (t.date === null) continue;
      (map[t.date] ??= []).push(t);
    }
    return map;
  });

  readonly undatedTasks = computed(() => this.tasks().filter(t => t.date === null));
  readonly bucket = computed(() => bucketTasks(this.tasks(), this.selectedDate(), this.plans()));
  readonly upcomingBucket = computed(() =>
    upcomingBucketTasks(this.tasks(), this.selectedDate(), this.plans()),
  );
  readonly bucketStats = computed(() => bucketProgress(this.tasks(), this.days()));
  readonly goalStats = computed(() =>
    goalProgressMap(this.tasks(), this.days(), this.plans()),
  );
  readonly goalTree = computed(() =>
    buildGoalTree(this.plans(), this.tasks(), this.days(), { includeWeekly: false }),
  );
  readonly goalTitleById = computed(() => {
    const map: Record<string, string> = {};
    for (const p of Object.values(this.plans())) {
      for (const g of p.goals) map[g.id] = g.title;
    }
    return map;
  });
  readonly goalPlanIdById = computed(() => {
    const map: Record<string, string> = {};
    for (const p of Object.values(this.plans())) {
      for (const g of p.goals) map[g.id] = p.id;
    }
    return map;
  });
  readonly overdue = computed(() => overdueTasks(this.tasks(), this.today()));
  readonly focusMinutesByTask = computed(() => focusByTask(this.days()));
  readonly pomodorosByTask = computed(() => pomodorosByTask(this.days()));
  readonly pomodoroSessionsByTask = computed(() => pomodoroSessionsByTask(this.days()));
  readonly activeHabits = computed(() => this.settings().habits.filter(h => !h.archived));
  readonly templates = computed(() => this.settings().templates ?? []);
  readonly pendingTodayCount = computed(
    () => tasksForDayView(this.tasks(), this.today()).filter(t => !t.done).length,
  );
  readonly activeTimerMinutes = signal<number | null>(null);

  private initialized = false;
  private initStarted = false;
  private storeLoadSeq = 0;
  private reloadPromise: Promise<void> | null = null;
  private pendingCarryForwardAfterInit = false;
  private carryForwardInFlight = false;
  private readonly undoneCarryForward = new Map<string, Set<string>>();

  constructor() {
    effect(() => {
      const count = this.activeTimerMinutes() ?? this.pendingTodayCount();
      if (typeof navigator === 'undefined') return;
      const nav = navigator as Navigator & {
        setAppBadge?: (contents?: number) => Promise<void>;
        clearAppBadge?: () => Promise<void>;
      };
      if (count > 0) {
        nav.setAppBadge?.(count)?.catch(() => {});
      } else {
        nav.clearAppBadge?.()?.catch(() => {});
      }
    });
  }

  async init(): Promise<void> {
    if (this.initStarted) return;
    this.initStarted = true;
    const now = localToday();
    this.today.set(now);
    this.selectedDate.set(now);
    this.weekMonday.set(mondayOf(now));
    this.month.set(monthKey(now));

    const loadSeq = ++this.storeLoadSeq;
    const [tasks, dayList, planList, rawSettings, lastBackup, lastReminder] = await Promise.all([
      this.store.getAllTasks(),
      this.store.getAllDays(),
      this.store.getAllPlans(),
      this.store.getKv<PlannerSettings>('settings'),
      this.store.getKv<string>('lastBackup'),
      this.store.getKv<string>('lastReminder'),
    ]);

    if (loadSeq === this.storeLoadSeq) {
      this.tasks.set(tasks);
      const dayMap: Record<string, DayRecord> = {};
      for (const d of dayList) dayMap[d.date] = d;
      this.days.set(dayMap);

      const planMap: Record<string, PeriodPlan> = {};
      for (const p of planList) planMap[p.id] = p;
      this.plans.set(planMap);

      this.settings.set(cleanSettings(rawSettings));
    }
    this.lastBackup.set(lastBackup ?? null);
    this.lastReminder.set(lastReminder ?? null);

    if (this.reloadPromise) {
      await this.reloadPromise;
    }
    this.initialized = true;

    // Avoid racing ahead of an in-flight cloud sync pull on boot, which could carry forward
    // tasks that were already completed or deleted on another device. When signed in and syncing,
    // PlannerSyncService triggers runAutoCarryForward() as soon as the sync settles.
    const deferForSync =
      this.cloudSync.signedIn() &&
      this.cloudSync.isSyncInFlight() &&
      !this.pendingCarryForwardAfterInit;
    this.pendingCarryForwardAfterInit = false;
    if (!deferForSync) {
      await this.runAutoCarryForward(now);
    }
  }

  async reloadFromStore(opts?: { resetEphemeral?: boolean }): Promise<void> {
    const loadSeq = ++this.storeLoadSeq;
    const work = (async () => {
      const [tasks, dayList, planList, rawSettings] = await Promise.all([
        this.store.getAllTasks(),
        this.store.getAllDays(),
        this.store.getAllPlans(),
        this.store.getKv<PlannerSettings>('settings'),
      ]);
      if (loadSeq !== this.storeLoadSeq) return;
      this.tasks.set(tasks);
      const dayMap: Record<string, DayRecord> = {};
      for (const d of dayList) dayMap[d.date] = d;
      this.days.set(dayMap);

      const planMap: Record<string, PeriodPlan> = {};
      for (const p of planList) planMap[p.id] = p;
      this.plans.set(planMap);

      this.settings.set(cleanSettings(rawSettings));
      if (opts?.resetEphemeral !== false) {
        this.dataRevision.update(n => n + 1);
      }
    })();
    this.reloadPromise = work;
    try {
      await work;
    } finally {
      if (this.reloadPromise === work) {
        this.reloadPromise = null;
      }
    }
  }

  refreshTodayIfChanged(): void {
    const now = localToday();
    const prevToday = this.today();
    if (now !== prevToday) {
      const wasOnToday = this.selectedDate() === prevToday;
      const wasOnCurrentWeek = this.weekMonday() === mondayOf(prevToday);
      const wasOnCurrentMonth = this.month() === monthKey(prevToday);
      this.today.set(now);
      if (wasOnToday) this.selectedDate.set(now);
      if (wasOnCurrentWeek) this.weekMonday.set(mondayOf(now));
      if (wasOnCurrentMonth) this.month.set(monthKey(now));

      const online = typeof navigator === 'undefined' || navigator.onLine;
      if (this.cloudSync.signedIn() && online) {
        // Pull remote completions/deletions first; onSyncSettled runs carry-forward after merge.
        void this.cloudSync.syncNow({ silent: true });
      } else {
        void this.runAutoCarryForward(now);
      }
    }
  }

  private async deduplicateLocalSlices(): Promise<void> {
    const res = deduplicatePulledSlices(this.tasks(), this.days());
    if (!res.changed) return;

    this.tasks.set(res.tasks);
    this.days.set(res.days);
    if (res.updatedTasks.length > 0) {
      await this.store.putTasks(res.updatedTasks);
    }
    for (const rem of res.removed) {
      await this.store.deleteTask(rem.id);
    }
    for (const day of res.changedDays) {
      await this.store.putDay(day);
    }
  }

  async runAutoCarryForward(todayIso = this.today()): Promise<void> {
    if (!this.initialized) {
      this.pendingCarryForwardAfterInit = true;
      return;
    }
    if (this.carryForwardInFlight) return;
    this.carryForwardInFlight = true;
    try {
      await this.deduplicateLocalSlices();
      const skipIds = this.undoneCarryForward.get(todayIso);
      const res = carryForwardPending(this.tasks(), todayIso, skipIds);
      if (res.movedCount === 0) return;

      this.tasks.set(res.tasks);
      const movedSet = new Set(res.previous.map(p => p.id));
      await this.store.putTasks(res.tasks.filter(t => movedSet.has(t.id)));

      const msg = `Carried ${res.movedCount} pending ${res.movedCount === 1 ? 'task' : 'tasks'} to today.`;
      this.toast.show(msg, {
        label: 'Undo',
        run: () => {
          let skipped = this.undoneCarryForward.get(todayIso);
          if (!skipped) {
            skipped = new Set<string>();
            this.undoneCarryForward.set(todayIso, skipped);
          }
          for (const p of res.previous) skipped.add(p.id);
          const prevMap = new Map(res.previous.map(p => [p.id, p]));
          this.tasks.update(list => list.map(t => prevMap.get(t.id) ?? t));
          void this.store.putTasks(res.previous);
        },
      });
    } finally {
      this.carryForwardInFlight = false;
    }
  }

  openDate(iso: string): void {
    this.selectedDate.set(iso);
    this.weekMonday.set(mondayOf(iso));
    this.month.set(monthKey(iso));
  }

  setContextLens(lens: ContextLens): void {
    this.contextLens.set(lens);
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(CONTEXT_LENS_KEY, lens);
    } catch {}
  }

  openCommandPalette(): void {
    this.commandPaletteOpen.set(true);
  }

  closeCommandPalette(): void {
    this.commandPaletteOpen.set(false);
  }

  toggleCommandPalette(): void {
    this.commandPaletteOpen.update(v => !v);
  }

  goalOptionsForDate(anchorIso: string, currentGoalId?: string | null): GoalOption[] {
    return goalOptionsForDate(this.plans(), anchorIso, currentGoalId);
  }

  openGoalBuilder(seed: GoalBuilderSeed = {}): void {
    this.goalBuilderSeed.set({ ...seed });
  }

  closeGoalBuilder(): void {
    this.goalBuilderSeed.set(null);
  }

  openKickoff(opts: Omit<RitualOpenRequest, 'mode'> = {}): void {
    this.ritualRequest.set({ mode: 'morning', ...opts });
  }

  openShutdown(date?: string): void {
    this.ritualRequest.set({ mode: 'evening', date });
  }

  closeRitual(): void {
    this.ritualRequest.set(null);
  }

  openTaskModal(opts: { date?: string | null; category?: CategoryId } = {}): void {
    this.taskModalRequest.set({ kind: 'add', ...opts });
  }

  openEditTask(task: TaskItem): void {
    this.taskModalRequest.set({ kind: 'edit', taskId: task.id });
  }

  closeTaskModal(): void {
    this.taskModalRequest.set(null);
  }

  // --- Tasks ---

  async addTask(input: NewTaskInput): Promise<TaskItem | null> {
    const rawTitle = input.title.trim();
    if (!rawTitle) {
      this.toast.show('Enter a task title.');
      return null;
    }
    const targetDate = input.date ?? null;
    const wantTop3 = input.top3 === true;
    if (wantTop3 && top3CountOnScope(this.tasks(), targetDate) >= MAX_TOP3) {
      const scopeLabel = targetDate ? 'on that day' : 'among undated tasks';
      this.toast.show(`You already have ${MAX_TOP3} Top 3 priorities ${scopeLabel}.`);
      return null;
    }

    const rec: Recurrence =
      input.recurrence && RECURRENCE_IDS.has(input.recurrence) ? input.recurrence : 'none';
    const isMonthly = rec === 'monthly';
    const resolvedBucketMonth =
      isMonthly && targetDate === null
        ? isMonthKey(input.bucketMonth)
          ? input.bucketMonth
          : monthKey(this.selectedDate())
        : undefined;
    const prefixAnchor =
      targetDate ?? (resolvedBucketMonth ? `${resolvedBucketMonth}-01` : this.today());
    const finalTitle = isMonthly ? applyMonthPrefix(rawTitle, prefixAnchor) : rawTitle;

    const existingInScope = targetDate ? (this.tasksByDate()[targetDate] ?? []) : this.undatedTasks();
    const maxOrder = existingInScope.reduce((m, t) => Math.max(m, t.order), -1);
    const created: TaskItem = {
      id: uid('t'),
      title: finalTitle.slice(0, 180),
      date: targetDate,
      startTime: input.startTime || null,
      durationMin: Math.max(5, Math.min(480, Math.round(input.durationMin ?? 30))),
      priority: input.priority === 'high' ? 'high' : 'normal',
      top3: wantTop3,
      category: input.category ?? 'work',
      subtasks: [],
      notes: (input.notes ?? '').slice(0, 2000),
      done: false,
      completedAt: null,
      rolloverCount: 0,
      order: maxOrder + 1,
      createdAt: new Date().toISOString(),
      ...(input.goalId ? { goalId: input.goalId } : {}),
      ...(rec !== 'none' ? { recurrence: rec } : {}),
      ...(resolvedBucketMonth ? { bucketMonth: resolvedBucketMonth } : {}),
    };

    this.tasks.update(list => [...list, created]);
    await this.store.putTask(created);
    if (created.date === null) {
      const target = this.selectedDate();
      if (resolvedBucketMonth && resolvedBucketMonth > monthKey(target)) {
        this.toast.show(`Scheduled for ${formatMonthKey(resolvedBucketMonth)} Bucket.`);
      } else {
        const startInfo = taskBucketStartInfo(created, this.plans());
        if (startInfo && startInfo.startIso > target) {
          this.toast.show(`Scheduled for ${startInfo.periodLabel} (Upcoming).`);
        } else {
          this.toast.show('Added to Bucket.', {
            label: target === this.today() ? 'Pull to today' : 'Pull to day',
            run: () => void this.pullToDate(created.id, target),
          });
        }
      }
    }
    return created;
  }

  /** Quietly drops a mid-focus distracting thought into the Bucket without pulling focus away. */
  async parkThought(rawTitle: string, category: CategoryId = 'parked'): Promise<TaskItem | null> {
    const clean = rawTitle.trim().slice(0, MAX_TITLE_LEN);
    if (!clean) return null;

    const maxOrder = this.undatedTasks().reduce((m, t) => Math.max(m, t.order), -1);
    const created: TaskItem = {
      id: uid('t'),
      title: clean,
      date: null,
      startTime: null,
      durationMin: 30,
      priority: 'normal',
      top3: false,
      category,
      subtasks: [],
      notes: '',
      done: false,
      completedAt: null,
      rolloverCount: 0,
      order: maxOrder + 1,
      createdAt: new Date().toISOString(),
    };

    this.tasks.update(list => [...list, created]);
    await this.store.putTask(created);
    this.toast.show(`Parked in Bucket: “${created.title}”.`, {
      label: 'Undo',
      run: () => {
        this.tasks.update(list => list.filter(t => t.id !== created.id));
        void this.store.deleteTask(created.id);
      },
    });
    return created;
  }

  async updateTask(id: string, patch: Partial<TaskItem>): Promise<boolean> {
    const current = this.tasks().find(t => t.id === id);
    if (!current) return false;

    const targetDate = patch.date !== undefined ? patch.date : current.date;
    if (current.sourceTaskId && targetDate !== null && targetDate !== current.date) {
      const hasSibling = this.tasks().some(
        t => t.id !== id && t.date === targetDate && t.sourceTaskId === current.sourceTaskId,
      );
      if (hasSibling) {
        const destLabel = targetDate === this.today() ? 'Today' : shortDate(targetDate);
        this.toast.show(`“${current.title}” is already in ${destLabel}’s plan.`);
        return false;
      }
    }
    if (current.sourceTaskId && targetDate === null) {
      const hasParentInBucket = this.tasks().some(
        t => t.id === current.sourceTaskId && t.date === null,
      );
      if (hasParentInBucket) {
        this.toast.show('This task is already in your Bucket.');
        return false;
      }
    }
    const nextTop3 = patch.top3 ?? current.top3;
    if (nextTop3 && top3CountOnScope(this.tasks(), targetDate, id) >= MAX_TOP3) {
      this.toast.show(`Already ${MAX_TOP3} Top 3 priorities on that scope.`);
      return false;
    }

    const rawRec = patch.recurrence !== undefined ? patch.recurrence : current.recurrence;
    const nextRecurrence: Recurrence = rawRec && RECURRENCE_IDS.has(rawRec) ? rawRec : 'none';
    const isMonthly = nextRecurrence === 'monthly';
    let nextBucketMonth: string | undefined;
    if (isMonthly && targetDate === null) {
      if (patch.bucketMonth !== undefined) {
        nextBucketMonth = isMonthKey(patch.bucketMonth)
          ? patch.bucketMonth
          : monthKey(this.selectedDate());
      } else {
        nextBucketMonth =
          effectiveBucketMonth(current) ??
          (current.date ? monthKey(current.date) : monthKey(this.selectedDate()));
      }
    }

    let nextTitle = (patch.title ?? current.title).trim() || current.title;
    if (isMonthly) {
      const prefixAnchor =
        targetDate ?? (nextBucketMonth ? `${nextBucketMonth}-01` : this.today());
      nextTitle = applyMonthPrefix(nextTitle, prefixAnchor);
    } else if (current.recurrence === 'monthly') {
      nextTitle = stripMonthPrefix(nextTitle) || nextTitle;
    }

    const updated: TaskItem = {
      ...current,
      ...patch,
      date: targetDate,
      title: nextTitle.slice(0, 180) || current.title,
      durationMin: Math.max(5, Math.min(480, Math.round(patch.durationMin ?? current.durationMin))),
      notes: (patch.notes ?? current.notes).slice(0, 2000),
      subtasks: (patch.subtasks ?? current.subtasks).slice(0, MAX_SUBTASKS),
    };
    if (nextRecurrence !== 'none') updated.recurrence = nextRecurrence;
    else delete updated.recurrence;
    if (nextBucketMonth) updated.bucketMonth = nextBucketMonth;
    else delete updated.bucketMonth;
    if (patch.goalId === null || patch.goalId === '') {
      delete updated.goalId;
    } else if (patch.goalId) {
      updated.goalId = patch.goalId;
    }
    if (patch.waitingOn !== undefined) {
      const cleanWait = (patch.waitingOn ?? '').trim().slice(0, MAX_TITLE_LEN);
      if (cleanWait) {
        updated.waitingOn = cleanWait;
        delete updated.spotlight;
      } else {
        delete updated.waitingOn;
      }
    }
    if (patch.spotlight === true && !updated.waitingOn) {
      updated.spotlight = true;
    } else if (patch.spotlight === false) {
      delete updated.spotlight;
    }

    const parentId =
      updated.sourceTaskId ?? (updated.date === null && !updated.done ? updated.id : null);
    if (patch.goalId !== undefined && parentId) {
      const modified: TaskItem[] = [];
      this.tasks.update(list =>
        list.map(t => {
          if (t.id === id) {
            modified.push(updated);
            return updated;
          }
          const isOpenParent = t.id === parentId && t.date === null && !t.done;
          const isOpenSibling = t.sourceTaskId === parentId && !t.done;
          if (!isOpenParent && !isOpenSibling) return t;
          if ((t.goalId ?? null) === (updated.goalId ?? null)) return t;
          const next: TaskItem = { ...t };
          if (updated.goalId) next.goalId = updated.goalId;
          else delete next.goalId;
          modified.push(next);
          return next;
        }),
      );
      await this.store.putTasks(modified);
      return true;
    }

    this.tasks.update(list => list.map(t => (t.id === id ? updated : t)));
    await this.store.putTask(updated);
    return true;
  }

  private async spawnNextRecurringOccurrence(source: TaskItem): Promise<TaskItem | null> {
    if (!source.recurrence || source.recurrence === 'none') return null;
    const nextScope = source.date ? null : this.undatedTasks();
    const probe = nextRecurringTask(source, this.today(), uid('t'), 0);
    if (!probe) return null;
    const probeMonth = probe.bucketMonth ?? null;
    const exists = this.tasks().some(
      t =>
        !t.done &&
        t.recurrence === probe.recurrence &&
        t.date === probe.date &&
        effectiveBucketMonth(t) === probeMonth &&
        t.title === probe.title,
    );
    if (exists) return null;

    const existingInScope = probe.date ? (this.tasksByDate()[probe.date] ?? []) : (nextScope ?? []);
    const maxOrder = existingInScope.reduce((m, t) => Math.max(m, t.order), -1);
    const created: TaskItem = { ...probe, order: maxOrder + 1 };
    this.tasks.update(list => [...list, created]);
    await this.store.putTask(created);
    return created;
  }

  async toggleDone(id: string): Promise<void> {
    const current = this.tasks().find(t => t.id === id);
    if (!current) return;
    const done = !current.done;
    if (done) this.nativeIos.impactMedium();
    else this.nativeIos.impactLight();

    if (current.date === null && done) {
      const completedDate = this.today();
      const prevParent: TaskItem = {
        ...current,
        subtasks: current.subtasks.map(s => ({ ...s })),
      };

      const keepTop3 = current.top3 && top3CountOnScope(this.tasks(), completedDate, id) < MAX_TOP3;
      const updated: TaskItem = {
        ...current,
        date: completedDate,
        top3: keepTop3,
        done: true,
        completedAt: new Date().toISOString(),
      };

      // Deduplicate any linked daily copy on today and remove incomplete future copies;
      // keep past completed daily slices intact as historical proof of multi-day work.
      const removedCopies = this.tasks()
        .filter(
          t =>
            t.sourceTaskId === current.id &&
            (t.date === completedDate || (!t.done && t.date !== null && t.date > completedDate)),
        )
        .map(t => ({ ...t, subtasks: t.subtasks.map(s => ({ ...s })) }));
      const dupIds = new Set(removedCopies.map(t => t.id));

      const nextTasks = this.tasks()
        .filter(t => !dupIds.has(t.id))
        .map(t => (t.id === id ? updated : t));
      this.tasks.set(nextTasks);

      const prevChangedDays: DayRecord[] = [];
      const changedDays: DayRecord[] = [];
      if (dupIds.size > 0) {
        const nextDays = { ...this.days() };
        for (const [dKey, day] of Object.entries(nextDays)) {
          if (!day.sessions.some(s => s.taskId && dupIds.has(s.taskId))) continue;
          prevChangedDays.push({
            date: day.date,
            habits: { ...day.habits },
            note: day.note,
            sessions: day.sessions.map(s => ({ ...s })),
            ...(day.firstThingNext ? { firstThingNext: day.firstThingNext } : {}),
            ...(day.shutdownAt ? { shutdownAt: day.shutdownAt } : {}),
          });
          const patched: DayRecord = {
            ...day,
            sessions: day.sessions.map(s =>
              s.taskId && dupIds.has(s.taskId) ? { ...s, taskId: current.id } : s,
            ),
          };
          nextDays[dKey] = patched;
          changedDays.push(patched);
        }
        this.days.set(nextDays);
      }

      await this.store.putTask(updated);
      for (const dupId of dupIds) await this.store.deleteTask(dupId);
      for (const day of changedDays) await this.store.putDay(day);

      const spawned = await this.spawnNextRecurringOccurrence(current);

      const recLabel = spawned ? recurrenceShortLabel(spawned.recurrence).toLowerCase() : '';
      const msg = spawned
        ? spawned.bucketMonth && spawned.bucketMonth > monthKey(this.selectedDate())
          ? `Completed “${current.title}” — “${spawned.title}” scheduled for ${formatMonthKey(spawned.bucketMonth)} Bucket.`
          : `Completed “${current.title}” — next ${recLabel} “${spawned.title}” added to Bucket.`
        : `Completed “${current.title}” — saved on ${shortDate(completedDate)}.`;
      this.toast.show(msg, {
        label: 'Undo',
        run: () => {
          this.tasks.update(list => [
            ...list
              .filter(t => !spawned || t.id !== spawned.id)
              .map(t => (t.id === id ? prevParent : t)),
            ...removedCopies.filter(c => !list.some(t => t.id === c.id)),
          ]);
          if (prevChangedDays.length > 0) {
            this.days.update(map => {
              const next = { ...map };
              for (const day of prevChangedDays) next[day.date] = day;
              return next;
            });
          }
          void (async () => {
            if (spawned) await this.store.deleteTask(spawned.id);
            await this.store.putTasks([prevParent, ...removedCopies]);
            for (const day of prevChangedDays) await this.store.putDay(day);
          })();
        },
      });
      return;
    }

    const updated: TaskItem = {
      ...current,
      done,
      completedAt: done ? new Date().toISOString() : null,
    };
    this.tasks.update(list => list.map(t => (t.id === id ? updated : t)));
    await this.store.putTask(updated);

    // When finishing a daily slice of a multi-day Bucket task, offer 1-tap completion of the parent.
    if (done && current.sourceTaskId) {
      const parent = this.tasks().find(
        t => t.id === current.sourceTaskId && t.date === null && !t.done,
      );
      if (parent) {
        this.toast.show(`Done for today · “${current.title}”.`, {
          label: 'Finish in Bucket',
          run: () => void this.toggleDone(parent.id),
        });
        return;
      }
    }

    // When completing a recurring dated task, schedule the next occurrence automatically.
    if (done && current.recurrence && current.recurrence !== 'none') {
      const spawned = await this.spawnNextRecurringOccurrence(current);
      if (spawned) {
        const dest = spawned.date ? shortDate(spawned.date) : 'Bucket';
        const recLabel = recurrenceShortLabel(spawned.recurrence).toLowerCase();
        this.toast.show(`Next ${recLabel} task created: “${spawned.title}” (${dest}).`, {
          label: 'Undo',
          run: () => {
            this.tasks.update(list => list.filter(t => t.id !== spawned.id));
            void this.store.deleteTask(spawned.id);
          },
        });
      }
    }
  }

  async toggleTop3(id: string): Promise<void> {
    const current = this.tasks().find(t => t.id === id);
    if (!current) return;
    const nextTop3 = !current.top3;
    if (nextTop3 && top3CountOnScope(this.tasks(), current.date, id) >= MAX_TOP3) {
      this.toast.show(`You can pick at most ${MAX_TOP3} Top 3 priorities.`);
      return;
    }
    const updated: TaskItem = { ...current, top3: nextTop3 };
    this.tasks.update(list => list.map(t => (t.id === id ? updated : t)));
    await this.store.putTask(updated);
  }

  /** Marks a single daily task as the day's "Main event", clearing any previous spotlight on that date. */
  async setSpotlight(id: string): Promise<void> {
    const target = this.tasks().find(t => t.id === id);
    if (!target || target.done || target.date === null || target.waitingOn?.trim()) return;
    const nextVal = !target.spotlight;
    const changed: TaskItem[] = [];
    this.tasks.update(list =>
      list.map(t => {
        if (t.id === id) {
          const next: TaskItem = { ...t };
          if (nextVal) next.spotlight = true;
          else delete next.spotlight;
          changed.push(next);
          return next;
        }
        if (nextVal && t.date === target.date && t.spotlight) {
          const cleared: TaskItem = { ...t };
          delete cleared.spotlight;
          changed.push(cleared);
          return cleared;
        }
        return t;
      }),
    );
    if (changed.length > 0) {
      await this.store.putTasks(changed);
    }
    if (nextVal) {
      this.toast.show(`Main event set: “${target.title}”.`);
    }
  }

  async setWaitingOn(id: string, rawWaitingOn: string | null): Promise<void> {
    const current = this.tasks().find(t => t.id === id);
    if (!current) return;
    const clean = (rawWaitingOn ?? '').trim().slice(0, MAX_TITLE_LEN) || null;
    const ok = await this.updateTask(id, { waitingOn: clean });
    if (!ok) return;
    this.toast.show(
      clean
        ? `Waiting on: ${clean}`
        : `Moved “${current.title}” back to active plan.`,
    );
  }

  async deleteTask(id: string): Promise<void> {
    const target = this.tasks().find(t => t.id === id);
    if (!target) return;
    this.tasks.update(list => list.filter(t => t.id !== id));
    await this.store.deleteTask(id);
    this.toast.show(`Deleted “${target.title}”.`, {
      label: 'Undo',
      run: () => {
        this.tasks.update(list => [...list, target]);
        void this.store.putTask(target);
      },
    });
  }

  async moveTask(
    id: string,
    targetDate: string | null,
    { countRollover = false }: { countRollover?: boolean } = {},
  ): Promise<void> {
    const current = this.tasks().find(t => t.id === id);
    if (!current || current.date === targetDate) return;
    if (current.sourceTaskId && targetDate !== null) {
      const hasSibling = this.tasks().some(
        t => t.id !== id && t.date === targetDate && t.sourceTaskId === current.sourceTaskId,
      );
      if (hasSibling) {
        const destLabel = targetDate === this.today() ? 'Today' : shortDate(targetDate);
        this.toast.show(`“${current.title}” is already in ${destLabel}’s plan.`);
        return;
      }
    }
    if (current.sourceTaskId && targetDate === null) {
      const hasParentInBucket = this.tasks().some(
        t => t.id === current.sourceTaskId && t.date === null,
      );
      if (hasParentInBucket) {
        this.toast.show('This task is already in your Bucket.');
        return;
      }
    }
    const prev = { ...current, subtasks: current.subtasks.map(s => ({ ...s })) };

    let nextTop3 = current.top3;
    let demoted = false;
    if (nextTop3 && top3CountOnScope(this.tasks(), targetDate, id) >= MAX_TOP3) {
      nextTop3 = false;
      demoted = true;
    }

    const updated: TaskItem = {
      ...current,
      date: targetDate,
      top3: nextTop3,
      rolloverCount: countRollover ? current.rolloverCount + 1 : current.rolloverCount,
    };
    if (targetDate === null && current.recurrence === 'monthly' && current.date) {
      updated.bucketMonth = monthKey(current.date);
    } else if (targetDate !== null) {
      delete updated.bucketMonth;
    }

    this.tasks.update(list => list.map(t => (t.id === id ? updated : t)));
    await this.store.putTask(updated);

    const msg = demoted
      ? `Moved “${current.title}” (Top 3 cleared — target already has ${MAX_TOP3}).`
      : targetDate === null
        ? updated.bucketMonth && updated.bucketMonth > monthKey(this.selectedDate())
          ? `Returned “${current.title}” to ${formatMonthKey(updated.bucketMonth)} Bucket.`
          : `Returned “${current.title}” to Bucket.`
        : `Moved “${current.title}”.`;
    this.toast.show(msg, {
      label: 'Undo',
      run: () => {
        this.tasks.update(list => list.map(t => (t.id === id ? prev : t)));
        void this.store.putTask(prev);
      },
    });
  }

  async pullManyToDate(bucketIds: string[], targetDate: string): Promise<void> {
    if (!bucketIds.length) return;
    const all = this.tasks();
    const idSet = new Set(bucketIds);
    const sources = all.filter(t => idSet.has(t.id) && t.date === null && !t.done);
    if (!sources.length) return;

    const alreadyInPlan = bucketIdsInPlan(all, targetDate);
    let targetTop3 = top3CountOnScope(all, targetDate);
    const existingOnDay = this.tasksByDate()[targetDate] ?? [];
    let maxOrder = existingOnDay.reduce((m, t) => Math.max(m, t.order), -1);

    const created: TaskItem[] = [];
    for (const src of sources) {
      if (alreadyInPlan.has(src.id)) continue;
      alreadyInPlan.add(src.id);
      let wantTop3 = src.top3;
      if (wantTop3) {
        if (targetTop3 < MAX_TOP3) targetTop3 += 1;
        else wantTop3 = false;
      }
      maxOrder += 1;
      created.push({
        id: uid('t'),
        sourceTaskId: src.id,
        ...(src.goalId ? { goalId: src.goalId } : {}),
        title: src.title,
        date: targetDate,
        startTime: src.startTime,
        durationMin: src.durationMin,
        priority: src.priority,
        top3: wantTop3,
        category: src.category,
        subtasks: src.subtasks.map(s => ({ ...s })),
        notes: src.notes,
        done: false,
        completedAt: null,
        rolloverCount: 0,
        order: maxOrder,
        createdAt: new Date().toISOString(),
      });
    }

    if (created.length === 0) {
      this.toast.show('Selected task(s) are already in that day’s plan.');
      return;
    }

    this.tasks.update(list => [...list, ...created]);
    await this.store.putTasks(created);

    const createdIds = new Set(created.map(c => c.id));
    const destLabel = targetDate === this.today() ? 'Today' : targetDate;
    const label =
      created.length === 1
        ? `Pulled “${created[0].title}” to ${destLabel}.`
        : `Pulled ${created.length} tasks to ${destLabel}.`;
    this.toast.show(label, {
      label: 'Undo',
      run: () => {
        this.tasks.update(list => list.filter(t => !createdIds.has(t.id)));
        for (const id of createdIds) void this.store.deleteTask(id);
      },
    });
  }

  async pullToDate(id: string, targetDate: string): Promise<void> {
    await this.pullManyToDate([id], targetDate);
  }

  async returnToBucket(id: string): Promise<void> {
    const current = this.tasks().find(t => t.id === id);
    if (!current || current.date === null) return;
    const prev = { ...current, subtasks: current.subtasks.map(s => ({ ...s })) };
    const updated: TaskItem = {
      ...current,
      date: null,
      startTime: null,
    };
    if (current.recurrence === 'monthly') {
      updated.bucketMonth = monthKey(current.date);
    } else {
      delete updated.bucketMonth;
    }
    this.tasks.update(list => list.map(t => (t.id === id ? updated : t)));
    await this.store.putTask(updated);

    const msg =
      updated.bucketMonth && updated.bucketMonth > monthKey(this.selectedDate())
        ? `Returned “${current.title}” to ${formatMonthKey(updated.bucketMonth)} Bucket.`
        : `Returned “${current.title}” to Bucket.`;
    this.toast.show(msg, {
      label: 'Undo',
      run: () => {
        this.tasks.update(list => list.map(t => (t.id === id ? prev : t)));
        void this.store.putTask(prev);
      },
    });
  }

  async rolloverTasks(ids: string[], targetIso: string): Promise<void> {
    if (!ids.length) return;
    const res = rolloverTo(this.tasks(), ids, targetIso);
    if (res.movedCount === 0) {
      this.toast.show('Selected task(s) are already in that day’s plan.');
      return;
    }

    this.tasks.set(res.tasks);
    const movedSet = new Set(res.previous.map(p => p.id));
    await this.store.putTasks(res.tasks.filter(t => movedSet.has(t.id)));

    const base = `Moved ${res.movedCount} ${res.movedCount === 1 ? 'task' : 'tasks'}.`;
    const msg =
      res.demotedTop3Count > 0
        ? `${base} ${res.demotedTop3Count} cleared from Top 3 (max ${MAX_TOP3}/day).`
        : base;
    this.toast.show(msg, {
      label: 'Undo',
      run: () => {
        const prevMap = new Map(res.previous.map(p => [p.id, p]));
        this.tasks.update(list => list.map(t => prevMap.get(t.id) ?? t));
        void this.store.putTasks(res.previous);
      },
    });
  }

  private async syncSubtasks(taskId: string, nextSubtasks: Subtask[]): Promise<void> {
    const current = this.tasks().find(t => t.id === taskId);
    if (!current) return;
    const capped = nextSubtasks.slice(0, MAX_SUBTASKS);
    const parentId = current.sourceTaskId ?? (current.date === null ? current.id : null);

    if (!parentId) {
      await this.updateTask(taskId, { subtasks: capped });
      return;
    }

    const modified: TaskItem[] = [];
    this.tasks.update(list =>
      list.map(t => {
        const isTarget = t.id === taskId;
        const isParent = t.id === parentId && t.date === null && !t.done;
        const isActiveSibling = t.sourceTaskId === parentId && !t.done;
        if (!isTarget && !isParent && !isActiveSibling) return t;
        const next: TaskItem = { ...t, subtasks: capped.map(s => ({ ...s })) };
        modified.push(next);
        return next;
      }),
    );
    if (modified.length > 0) {
      await this.store.putTasks(modified);
    }
  }

  async addSubtask(taskId: string, title: string): Promise<void> {
    const clean = title.trim();
    if (!clean) return;
    const current = this.tasks().find(t => t.id === taskId);
    if (!current || current.subtasks.length >= MAX_SUBTASKS) return;
    const nextSub: Subtask = { id: uid('sub'), title: clean.slice(0, 180), done: false };
    await this.syncSubtasks(taskId, [...current.subtasks, nextSub]);
  }

  async toggleSubtask(taskId: string, subId: string): Promise<void> {
    const current = this.tasks().find(t => t.id === taskId);
    if (!current) return;
    this.nativeIos.impactLight();
    const subtasks = current.subtasks.map(s => (s.id === subId ? { ...s, done: !s.done } : s));
    await this.syncSubtasks(taskId, subtasks);
  }

  async deleteSubtask(taskId: string, subId: string): Promise<void> {
    const current = this.tasks().find(t => t.id === taskId);
    if (!current) return;
    const subtasks = current.subtasks.filter(s => s.id !== subId);
    await this.syncSubtasks(taskId, subtasks);
  }

  // --- Day Records (Habits, Notes, Focus Sessions) ---

  private getOrCreateDay(date: string): DayRecord {
    const existing = this.days()[date];
    return existing
      ? {
          date,
          habits: { ...existing.habits },
          note: existing.note,
          sessions: [...existing.sessions],
          ...(existing.firstThingNext ? { firstThingNext: existing.firstThingNext } : {}),
          ...(existing.shutdownAt ? { shutdownAt: existing.shutdownAt } : {}),
        }
      : { date, habits: {}, note: '', sessions: [] };
  }

  private async saveDay(record: DayRecord): Promise<void> {
    if (isEmptyDayRecord(record)) {
      this.days.update(map => {
        const next = { ...map };
        delete next[record.date];
        return next;
      });
      await this.store.deleteDay(record.date);
    } else {
      this.days.update(map => ({ ...map, [record.date]: record }));
      await this.store.putDay(record);
    }
  }

  async toggleHabit(date: string, habitId: string): Promise<void> {
    this.nativeIos.impactLight();
    const day = this.getOrCreateDay(date);
    if (day.habits[habitId]) delete day.habits[habitId];
    else day.habits[habitId] = true;
    await this.saveDay(day);
  }

  async saveDayNote(date: string, note: string): Promise<void> {
    const day = this.getOrCreateDay(date);
    day.note = note.slice(0, 2000);
    await this.saveDay(day);
  }

  async logSession(
    date: string,
    taskId: string | null,
    kind: 'focus' | 'break',
    minutes: number,
    completed?: boolean,
    focusGoal?: string,
    sessionId?: string,
  ): Promise<FocusSession> {
    const mins = Math.max(1, Math.min(480, Math.round(minutes)));
    const day = this.getOrCreateDay(date);
    const cleanGoal = focusGoal?.trim().slice(0, MAX_TITLE_LEN) ?? '';
    const session: FocusSession = {
      id: sessionId?.trim().slice(0, 64) || uid('fs'),
      taskId,
      kind,
      minutes: mins,
      endedAt: new Date().toISOString(),
      ...(typeof completed === 'boolean' ? { completed } : {}),
      ...(kind === 'focus' && cleanGoal ? { focusGoal: cleanGoal } : {}),
    };
    day.sessions.push(session);
    await this.saveDay(day);
    return session;
  }

  /** Extends an existing focus session in place (used for "+10m Keep flowing"). */
  async extendSession(date: string, sessionId: string, addMinutes: number): Promise<boolean> {
    const delta = Math.max(1, Math.round(addMinutes));
    const existing = this.days()[date];
    if (!existing) return false;
    const idx = existing.sessions.findIndex(s => s.id === sessionId);
    if (idx === -1) return false;
    const sessions = existing.sessions.map((s, i) =>
      i === idx
        ? { ...s, minutes: Math.min(480, s.minutes + delta), endedAt: new Date().toISOString() }
        : s,
    );
    await this.saveDay({
      date: existing.date,
      habits: { ...existing.habits },
      note: existing.note,
      sessions,
      ...(existing.firstThingNext ? { firstThingNext: existing.firstThingNext } : {}),
      ...(existing.shutdownAt ? { shutdownAt: existing.shutdownAt } : {}),
    });
    return true;
  }

  async saveDayShutdown(date: string, firstThingNext: string): Promise<void> {
    const day = this.getOrCreateDay(date);
    const clean = firstThingNext.trim().slice(0, MAX_TITLE_LEN);
    if (clean) day.firstThingNext = clean;
    else delete day.firstThingNext;
    day.shutdownAt = new Date().toISOString();
    await this.saveDay(day);
    this.toast.show('Day wrapped up — enjoy your evening.');
  }

  // --- Habits Management ---

  async addHabit(name: string, targetPerWeek = 7): Promise<boolean> {
    const clean = name.trim().slice(0, 80);
    if (!clean) {
      this.toast.show('Enter a habit name.');
      return false;
    }
    const cur = this.settings().habits;
    if (cur.length >= MAX_HABITS) {
      this.toast.show(`You can track up to ${MAX_HABITS} habits.`);
      return false;
    }
    if (cur.some(h => h.name.toLowerCase() === clean.toLowerCase())) {
      this.toast.show('That habit already exists.');
      return false;
    }
    const target = Math.max(1, Math.min(7, Math.round(targetPerWeek)));
    const nextHabit: HabitDef =
      target < 7
        ? { id: uid('hab'), name: clean, targetPerWeek: target }
        : { id: uid('hab'), name: clean };
    await this.updateSettings(prev => ({ ...prev, habits: [...prev.habits, nextHabit] }));
    return true;
  }

  async setHabitTarget(habitId: string, targetPerWeek: number): Promise<void> {
    const target = Math.max(1, Math.min(7, Math.round(targetPerWeek)));
    await this.updateSettings(prev => ({
      ...prev,
      habits: prev.habits.map(h => {
        if (h.id !== habitId) return h;
        const next: HabitDef = { ...h };
        if (target < 7) next.targetPerWeek = target;
        else delete next.targetPerWeek;
        return next;
      }),
    }));
  }

  async renameHabit(habitId: string, name: string): Promise<void> {
    const clean = name.trim().slice(0, 80);
    if (!clean) return;
    await this.updateSettings(prev => ({
      ...prev,
      habits: prev.habits.map(h => (h.id === habitId ? { ...h, name: clean } : h)),
    }));
  }

  async toggleHabitArchived(habitId: string): Promise<void> {
    await this.updateSettings(prev => ({
      ...prev,
      habits: prev.habits.map(h => (h.id === habitId ? { ...h, archived: !h.archived } : h)),
    }));
  }

  async deleteHabit(habitId: string): Promise<void> {
    const index = this.settings().habits.findIndex(h => h.id === habitId);
    if (index < 0) return;
    const removed = this.settings().habits[index];
    await this.updateSettings(prev => ({
      ...prev,
      habits: prev.habits.filter(h => h.id !== habitId),
    }));
    this.toast.show(`Deleted habit “${removed.name}”.`, {
      label: 'Undo',
      run: () =>
        void this.updateSettings(prev =>
          prev.habits.some(h => h.id === habitId)
            ? prev
            : { ...prev, habits: insertAt(prev.habits, index, removed) },
        ),
    });
  }

  // --- Checklist Templates ---

  async addTemplate(input: Omit<TaskTemplate, 'id'>): Promise<boolean> {
    const cleanTitle = input.title.trim().slice(0, MAX_TITLE_LEN);
    if (!cleanTitle) {
      this.toast.show('Enter a template title.');
      return false;
    }
    const cur = this.settings().templates ?? [];
    if (cur.length >= MAX_TEMPLATES) {
      this.toast.show(`You can save up to ${MAX_TEMPLATES} templates.`);
      return false;
    }
    const rec = input.recurrence && RECURRENCE_IDS.has(input.recurrence) ? input.recurrence : 'none';
    const tpl: TaskTemplate = {
      id: uid('tpl'),
      title: cleanTitle,
      category: input.category,
      priority: input.priority === 'high' ? 'high' : 'normal',
      subtasks: input.subtasks
        .map(s => s.trim().slice(0, MAX_TITLE_LEN))
        .filter(Boolean)
        .slice(0, MAX_SUBTASKS),
      notes: input.notes.slice(0, 2000),
      ...(rec !== 'none' ? { recurrence: rec } : {}),
    };
    await this.updateSettings(prev => ({
      ...prev,
      templates: [...(prev.templates ?? []), tpl],
    }));
    this.toast.show(`Template “${tpl.title}” saved.`);
    return true;
  }

  async saveTaskAsTemplate(taskId: string): Promise<boolean> {
    const t = this.tasks().find(x => x.id === taskId);
    if (!t) return false;
    return this.addTemplate({
      title: t.title,
      category: t.category,
      priority: t.priority,
      subtasks: t.subtasks.map(s => s.title),
      notes: t.notes,
      recurrence: t.recurrence,
    });
  }

  async deleteTemplate(templateId: string): Promise<void> {
    const index = (this.settings().templates ?? []).findIndex(t => t.id === templateId);
    if (index < 0) return;
    const removed = (this.settings().templates ?? [])[index];
    await this.updateSettings(prev => {
      const next = (prev.templates ?? []).filter(t => t.id !== templateId);
      const updated = { ...prev };
      if (next.length > 0) updated.templates = next;
      else delete updated.templates;
      return updated;
    });
    this.toast.show(`Deleted template “${removed.title}”.`, {
      label: 'Undo',
      run: () =>
        void this.updateSettings(prev => {
          const list = prev.templates ?? [];
          if (list.some(t => t.id === templateId)) return prev;
          return { ...prev, templates: insertAt(list, index, removed) };
        }),
    });
  }

  async createTaskFromTemplate(
    templateId: string,
    targetDate: string | null,
  ): Promise<TaskItem | null> {
    const tpl = this.templates().find(t => t.id === templateId);
    if (!tpl) return null;
    const created = await this.addTask({
      title: tpl.title,
      date: targetDate,
      category: tpl.category,
      priority: tpl.priority,
      notes: tpl.notes,
      recurrence: tpl.recurrence,
    });
    if (!created) return null;
    if (tpl.subtasks.length > 0) {
      const subtasks: Subtask[] = tpl.subtasks.map(s => ({
        id: uid('sub'),
        title: s,
        done: false,
      }));
      await this.updateTask(created.id, { subtasks });
    }
    this.toast.show(`Created “${created.title}” from template.`);
    return created;
  }

  // --- Period Plans (Weekly / Monthly Goals & Reflection) ---

  private getOrCreatePlan(id: string): PeriodPlan {
    const existing = this.plans()[id];
    return existing
      ? {
          id,
          goals: existing.goals.map(g => ({ ...g })),
          ...(existing.reflection ? { reflection: { ...existing.reflection } } : {}),
        }
      : { id, goals: [] };
  }

  private async savePlan(plan: PeriodPlan): Promise<void> {
    const hasReflection = Boolean(
      plan.reflection &&
        (plan.reflection.wins.trim() ||
          plan.reflection.slipped.trim() ||
          plan.reflection.nextFocus.trim()),
    );
    if (plan.goals.length === 0 && !hasReflection) {
      this.plans.update(map => {
        const next = { ...map };
        delete next[plan.id];
        return next;
      });
      await this.store.deletePlan(plan.id);
    } else {
      const cleaned: PeriodPlan = hasReflection
        ? { id: plan.id, goals: plan.goals, reflection: plan.reflection }
        : { id: plan.id, goals: plan.goals };
      this.plans.update(map => ({ ...map, [plan.id]: cleaned }));
      await this.store.putPlan(cleaned);
    }
  }

  async addGoal(
    planId: string,
    title: string,
    parentGoalId?: string | null,
  ): Promise<GoalItem | null> {
    const clean = title.trim().slice(0, 180);
    if (!clean) return null;
    const plan = this.getOrCreatePlan(planId);
    if (plan.goals.length >= MAX_GOALS) {
      this.toast.show(`Up to ${MAX_GOALS} goals per period.`);
      return null;
    }
    const cleanParent = parentGoalId?.trim() || null;
    const goal: GoalItem = {
      id: uid('g'),
      title: clean,
      done: false,
      ...(cleanParent ? { parentGoalId: cleanParent } : {}),
    };
    plan.goals.push(goal);
    await this.savePlan(plan);
    return goal;
  }

  async setGoalParent(
    planId: string,
    goalId: string,
    parentGoalId: string | null,
  ): Promise<void> {
    const plan = this.getOrCreatePlan(planId);
    const cleanParent = parentGoalId?.trim() || null;
    plan.goals = plan.goals.map(g => {
      if (g.id !== goalId) return g;
      const next: GoalItem = { id: g.id, title: g.title, done: g.done };
      if (cleanParent && cleanParent !== goalId) next.parentGoalId = cleanParent;
      return next;
    });
    await this.savePlan(plan);
  }

  async toggleGoal(planId: string, goalId: string): Promise<void> {
    const plan = this.getOrCreatePlan(planId);
    plan.goals = plan.goals.map(g => (g.id === goalId ? { ...g, done: !g.done } : g));
    await this.savePlan(plan);
  }

  async deleteGoal(planId: string, goalId: string): Promise<void> {
    const plan = this.getOrCreatePlan(planId);
    const index = plan.goals.findIndex(g => g.id === goalId);
    if (index < 0) return;
    const removed = plan.goals[index];
    plan.goals = plan.goals.filter(g => g.id !== goalId);
    await this.savePlan(plan);
    this.toast.show(`Deleted goal “${removed.title}”.`, {
      label: 'Undo',
      run: () => {
        const current = this.getOrCreatePlan(planId);
        if (current.goals.some(g => g.id === goalId)) return;
        current.goals = insertAt(current.goals, index, removed);
        void this.savePlan(current);
      },
    });
  }

  async saveReflection(planId: string, reflection: WeeklyReflection): Promise<void> {
    const plan = this.getOrCreatePlan(planId);
    plan.reflection = {
      wins: reflection.wins.slice(0, 2000),
      slipped: reflection.slipped.slice(0, 2000),
      nextFocus: reflection.nextFocus.slice(0, 2000),
    };
    await this.savePlan(plan);
  }

  // --- Settings, Backup, Restore & Erase ---

  async updateSettings(updater: (prev: PlannerSettings) => PlannerSettings): Promise<void> {
    const next = cleanSettings(updater(this.settings()));
    this.settings.set(next);
    await this.store.setKv('settings', next);
  }

  async recordBackupExported(isoTimestamp: string): Promise<void> {
    this.lastBackup.set(isoTimestamp);
    await this.store.setKv('lastBackup', isoTimestamp);
    this.toast.show('Backup downloaded.');
  }

  restoreFromBackupText(text: string): BackupData | null {
    try {
      return parseBackup(text);
    } catch (err) {
      this.toast.show(err instanceof Error ? err.message : 'Could not read backup file.');
      return null;
    }
  }

  async applyRestoredBackup(data: BackupData): Promise<void> {
    const rawDayMap: Record<string, DayRecord> = {};
    for (const d of data.days) rawDayMap[d.date] = d;
    const dedup = deduplicatePulledSlices(data.tasks, rawDayMap);
    const nextTasks = dedup.tasks;
    const nextDayMap = dedup.days;
    const nextDays = Object.values(nextDayMap);

    await this.store.replaceAll(nextTasks, nextDays, data.plans, data.settings);
    this.tasks.set(nextTasks);
    this.days.set(nextDayMap);
    const planMap: Record<string, PeriodPlan> = {};
    for (const p of data.plans) planMap[p.id] = p;
    this.plans.set(planMap);
    this.settings.set(data.settings);
    this.lastBackup.set(null);
    this.lastReminder.set(null);
    this.undoneCarryForward.clear();
    this.dataRevision.update(n => n + 1);
    this.toast.show('Backup restored.');
  }

  async clearLocalOnSignOut(): Promise<void> {
    await this.store.eraseAll();
    this.tasks.set([]);
    this.days.set({});
    this.plans.set({});
    this.settings.set(cleanSettings({}));
    try {
      localStorage.removeItem('dp-today-mode');
    } catch {}
    this.lastBackup.set(null);
    this.lastReminder.set(null);
    this.undoneCarryForward.clear();
    this.dataRevision.update(n => n + 1);
  }

  async eraseAllData(): Promise<void> {
    await this.clearLocalOnSignOut();
    this.toast.show('All data erased.');
  }
}
