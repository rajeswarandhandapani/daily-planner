import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FocusTrapDirective } from './focus-trap.directive';
import { ToastService } from '../kit/toast.service';
import {
  CATEGORIES,
  type CategoryId,
  MAX_TITLE_LEN,
} from '../domain/models';
import { formatPlanPeriodLabel, planStartIso, quarterOfMonth, yearOf } from '../domain/logic';
import { PlannerStateService } from '../services/planner-state.service';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const NEW_SENTINEL = '__new__';

@Component({
  selector: 'dp-goal-builder-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FocusTrapDirective],
  host: {
    '(document:keydown.escape)': 'onEscape()',
  },
  template: `
    @if (state.goalBuilderSeed()) {
      <div
        class="modal modal-open add-task-modal"
        dpFocusTrap
        role="dialog"
        aria-modal="true"
        aria-labelledby="goal-builder-heading"
        data-testid="goal-builder-dialog"
      >
        <div class="modal-box max-w-lg border border-base-300 bg-base-100 text-base-content p-4 sm:p-5 flex flex-col gap-3">
          <div class="flex items-center justify-between gap-2 pb-2.5 border-b border-base-300">
            <h2 id="goal-builder-heading" class="text-base sm:text-lg font-bold m-0">
              Add goal &amp; breakdown
            </h2>
            <button
              type="button"
              class="btn btn-ghost btn-xs btn-circle text-base"
              aria-label="Close goal builder"
              (click)="close()"
            >
              ×
            </button>
          </div>

          <form class="flex flex-col gap-3.5" (submit)="submit($event)">
            <!-- 1. Annual theme -->
            <div class="flex flex-col gap-1.5">
              <div class="flex items-center justify-between gap-2">
                <label class="text-xs font-semibold muted" for="gb-annual-select">
                  1. Annual theme
                </label>
                <select
                  class="select select-bordered select-xs w-auto"
                  aria-label="Annual theme year"
                  [value]="year()"
                  (change)="onYearChange(asValue($event))"
                >
                  @for (y of yearOptions(); track y) {
                    <option [value]="y" [selected]="y === year()">{{ y }}</option>
                  }
                </select>
              </div>
              <select
                id="gb-annual-select"
                class="select select-bordered select-sm w-full min-h-9"
                data-testid="gb-annual-select"
                [value]="annualChoice()"
                (change)="onAnnualChoiceChange(asValue($event))"
              >
                <option value="">Skip / None</option>
                <option value="__new__">+ Create new annual theme…</option>
                @for (g of annualGoals(); track g.id) {
                  <option [value]="g.id">{{ g.title }}</option>
                }
              </select>
              @if (annualChoice() === '__new__') {
                <input
                  #annualInput
                  type="text"
                  class="input input-bordered input-sm w-full min-h-9"
                  [attr.maxlength]="maxLen"
                  placeholder="e.g. Get healthier &amp; build energy"
                  aria-label="New annual theme title"
                  data-testid="gb-annual-input"
                  [value]="annualDraft()"
                  (input)="annualDraft.set(asValue($event))"
                />
              }
            </div>

            <!-- 2. Quarterly outcome -->
            <div class="flex flex-col gap-1.5">
              <div class="flex items-center justify-between gap-2">
                <label class="text-xs font-semibold muted" for="gb-quarter-select">
                  2. Quarterly outcome
                </label>
                <select
                  class="select select-bordered select-xs w-auto"
                  aria-label="Quarter"
                  [value]="quarter()"
                  (change)="onQuarterChange(asValue($event))"
                >
                  <option [value]="1" [selected]="quarter() === 1">Q1 {{ year() }}</option>
                  <option [value]="2" [selected]="quarter() === 2">Q2 {{ year() }}</option>
                  <option [value]="3" [selected]="quarter() === 3">Q3 {{ year() }}</option>
                  <option [value]="4" [selected]="quarter() === 4">Q4 {{ year() }}</option>
                </select>
              </div>
              <select
                id="gb-quarter-select"
                class="select select-bordered select-sm w-full min-h-9"
                data-testid="gb-quarter-select"
                [value]="quarterChoice()"
                (change)="onQuarterChoiceChange(asValue($event))"
              >
                <option value="">Skip / None</option>
                <option value="__new__">+ Create new quarterly outcome…</option>
                @for (g of quarterOptions(); track g.id) {
                  <option [value]="g.id">{{ g.title }}</option>
                }
              </select>
              @if (quarterChoice() === '__new__') {
                <input
                  #quarterInput
                  type="text"
                  class="input input-bordered input-sm w-full min-h-9"
                  [attr.maxlength]="maxLen"
                  placeholder="e.g. Complete full health checkup"
                  aria-label="New quarterly outcome title"
                  data-testid="gb-quarter-input"
                  [value]="quarterDraft()"
                  (input)="quarterDraft.set(asValue($event))"
                />
              }
            </div>

            <!-- 3. Monthly goal -->
            <div class="flex flex-col gap-1.5">
              <div class="flex items-center justify-between gap-2">
                <label class="text-xs font-semibold muted" for="gb-month-select">
                  3. Monthly goal
                </label>
                <select
                  class="select select-bordered select-xs w-auto"
                  aria-label="Month"
                  [value]="month()"
                  (change)="onMonthChange(asValue($event))"
                >
                  @for (m of quarterMonths(); track m.num) {
                    <option [value]="m.num" [selected]="m.num === month()">{{ m.label }} {{ year() }}</option>
                  }
                </select>
              </div>
              <select
                id="gb-month-select"
                class="select select-bordered select-sm w-full min-h-9"
                data-testid="gb-month-select"
                [value]="monthChoice()"
                (change)="monthChoice.set(asValue($event))"
              >
                <option value="">Skip / None</option>
                <option value="__new__">+ Create new monthly goal…</option>
                @for (g of monthOptions(); track g.id) {
                  <option [value]="g.id">{{ g.title }}</option>
                }
              </select>
              @if (monthChoice() === '__new__') {
                <input
                  #monthInput
                  type="text"
                  class="input input-bordered input-sm w-full min-h-9"
                  [attr.maxlength]="maxLen"
                  placeholder="e.g. Finish medical exams"
                  aria-label="New monthly goal title"
                  data-testid="gb-month-input"
                  [value]="monthDraft()"
                  (input)="monthDraft.set(asValue($event))"
                />
              }
            </div>

            <!-- 4. Tasks -->
            <div class="flex flex-col gap-1.5 pt-2 border-t border-base-300">
              <label class="text-xs font-semibold muted" for="gb-tasks-input">
                4. Tasks (optional, one per line)
              </label>
              <span class="text-[11px] muted" data-testid="gb-task-target-hint">
                {{ taskTargetHint() }}
              </span>
              <textarea
                #tasksInput
                id="gb-tasks-input"
                rows="3"
                class="textarea textarea-bordered textarea-sm w-full"
                placeholder="Book annual physical&#10;Complete CT Scan&#10;Schedule dentist cleaning"
                aria-label="Tasks for this goal"
                data-testid="gb-tasks-input"
                [value]="tasksDraft()"
                (input)="tasksDraft.set(asValue($event))"
              ></textarea>

              <div class="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div class="inline-flex p-0.5 rounded-lg bg-base-200 border border-base-300 gap-0.5" role="group" aria-label="Task destination">
                  <button
                    type="button"
                    class="btn btn-xs border-0"
                    [class.btn-primary]="taskDest() === 'bucket'"
                    [class.btn-ghost]="taskDest() !== 'bucket'"
                    [attr.aria-pressed]="'' + (taskDest() === 'bucket')"
                    data-testid="gb-dest-bucket"
                    (click)="taskDest.set('bucket')"
                  >
                    Bucket
                  </button>
                  <button
                    type="button"
                    class="btn btn-xs border-0"
                    [class.btn-primary]="taskDest() === 'today'"
                    [class.btn-ghost]="taskDest() !== 'today'"
                    [attr.aria-pressed]="'' + (taskDest() === 'today')"
                    data-testid="gb-dest-today"
                    (click)="taskDest.set('today')"
                  >
                    Today
                  </button>
                </div>

                <label class="flex items-center gap-1.5 text-xs">
                  <span class="muted">Category</span>
                  <select
                    class="select select-bordered select-xs w-auto"
                    aria-label="Task category"
                    [value]="category()"
                    (change)="setCategory(asValue($event))"
                  >
                    @for (c of categories; track c.id) {
                      <option [value]="c.id" [selected]="c.id === category()">{{ c.label }}</option>
                    }
                  </select>
                </label>
              </div>
            </div>

            <div class="flex items-center justify-end gap-2 pt-2 border-t border-base-300">
              <button type="button" class="btn btn-ghost btn-sm" (click)="close()">
                Cancel
              </button>
              <button
                type="submit"
                class="btn btn-primary btn-sm px-4"
                data-testid="gb-save-btn"
              >
                Save
              </button>
            </div>
          </form>
        </div>

        <button
          type="button"
          class="modal-backdrop bg-black/40 border-0 cursor-default"
          aria-label="Dismiss goal builder"
          (click)="close()"
        ></button>
      </div>
    }
  `,
})
export class GoalBuilderModalComponent {
  readonly state = inject(PlannerStateService);
  private readonly toast = inject(ToastService);

  private readonly annualInput = viewChild<ElementRef<HTMLInputElement>>('annualInput');
  private readonly quarterInput = viewChild<ElementRef<HTMLInputElement>>('quarterInput');
  private readonly monthInput = viewChild<ElementRef<HTMLInputElement>>('monthInput');
  private readonly tasksInput = viewChild<ElementRef<HTMLTextAreaElement>>('tasksInput');

  readonly categories = CATEGORIES;
  readonly maxLen = MAX_TITLE_LEN;

  readonly year = signal(yearOf(this.state.today()));
  readonly quarter = signal<1 | 2 | 3 | 4>(quarterOfMonth(this.state.today()));
  readonly month = signal(Number(this.state.today().slice(5, 7)));

  readonly annualChoice = signal('');
  readonly quarterChoice = signal('');
  readonly monthChoice = signal('');
  readonly annualDraft = signal('');
  readonly quarterDraft = signal('');
  readonly monthDraft = signal('');
  readonly tasksDraft = signal('');
  readonly taskDest = signal<'bucket' | 'today'>('bucket');
  readonly category = signal<CategoryId>('work');

  readonly yearOptions = computed(() => {
    const base = yearOf(this.state.today());
    const cur = this.year();
    return [...new Set([base - 1, base, base + 1, base + 2, cur])].sort((a, b) => a - b);
  });

  readonly quarterMonths = computed(() => {
    const start = (this.quarter() - 1) * 3 + 1;
    return [start, start + 1, start + 2].map(num => ({
      num,
      label: MONTH_NAMES[num - 1],
    }));
  });

  readonly annualPlanId = computed(() => `Y:${this.year()}`);
  readonly quarterPlanId = computed(() => `Q:${this.year()}-Q${this.quarter()}`);
  readonly monthPlanId = computed(() => `M:${this.year()}-${String(this.month()).padStart(2, '0')}`);

  readonly annualGoals = computed(() => this.state.plans()[this.annualPlanId()]?.goals ?? []);

  readonly quarterOptions = computed(() => {
    const list = this.state.plans()[this.quarterPlanId()]?.goals ?? [];
    const annual = this.annualChoice();
    if (annual === NEW_SENTINEL) return [];
    if (annual) return list.filter(g => g.parentGoalId === annual);
    return list;
  });

  readonly monthOptions = computed(() => {
    const list = this.state.plans()[this.monthPlanId()]?.goals ?? [];
    const qtr = this.quarterChoice();
    const annual = this.annualChoice();
    if (qtr === NEW_SENTINEL) return [];
    if (qtr) return list.filter(g => g.parentGoalId === qtr);
    if (annual === NEW_SENTINEL) return [];
    if (annual) return list.filter(g => g.parentGoalId === annual);
    return list;
  });

  readonly targetPlanId = computed<string | null>(() => {
    if (this.monthChoice()) return this.monthPlanId();
    if (this.quarterChoice()) return this.quarterPlanId();
    if (this.annualChoice()) return this.annualPlanId();
    return null;
  });

  readonly futureBucketStartLabel = computed<string | null>(() => {
    if (this.taskDest() !== 'bucket') return null;
    const pid = this.targetPlanId();
    if (!pid) return null;
    const start = planStartIso(pid);
    if (!start || start <= this.state.today()) return null;
    return formatPlanPeriodLabel(pid);
  });

  readonly taskTargetHint = computed(() => {
    const mChoice = this.monthChoice();
    const qChoice = this.quarterChoice();
    const aChoice = this.annualChoice();
    const mShort = MONTH_SHORT[this.month() - 1] ?? '';
    const futureLabel = this.futureBucketStartLabel();
    const suffix = futureLabel ? ` · appears in Bucket starting ${futureLabel}` : '';

    if (mChoice === NEW_SENTINEL) {
      const label = this.monthDraft().trim() || 'new monthly goal';
      return `Tasks link to: ${mShort} ${this.year()} — ${label}${suffix}`;
    }
    if (mChoice) {
      const title = this.state.goalTitleById()[mChoice] ?? 'selected monthly goal';
      return `Tasks link to: ${mShort} ${this.year()} — ${title}${suffix}`;
    }
    if (qChoice === NEW_SENTINEL) {
      const label = this.quarterDraft().trim() || 'new quarterly outcome';
      return `Tasks link to: Q${this.quarter()} ${this.year()} — ${label}${suffix}`;
    }
    if (qChoice) {
      const title = this.state.goalTitleById()[qChoice] ?? 'selected quarterly outcome';
      return `Tasks link to: Q${this.quarter()} ${this.year()} — ${title}${suffix}`;
    }
    if (aChoice === NEW_SENTINEL) {
      const label = this.annualDraft().trim() || 'new annual theme';
      return `Tasks link to: ${this.year()} — ${label}${suffix}`;
    }
    if (aChoice) {
      const title = this.state.goalTitleById()[aChoice] ?? 'selected annual theme';
      return `Tasks link to: ${this.year()} — ${title}${suffix}`;
    }
    return 'No goal selected — tasks will be saved unlinked.';
  });

  constructor() {
    effect(() => {
      const seed = this.state.goalBuilderSeed();
      if (!seed) return;

      const today = this.state.today();
      const y = seed.year ?? yearOf(today);
      const q = (seed.quarter ?? quarterOfMonth(today)) as 1 | 2 | 3 | 4;
      const qStart = (q - 1) * 3 + 1;
      const defaultMonth = Number(today.slice(5, 7));
      const rawMonth = seed.month ?? defaultMonth;
      const m = rawMonth >= qStart && rawMonth <= qStart + 2 ? rawMonth : qStart;

      this.year.set(y);
      this.quarter.set(q);
      this.month.set(m);
      this.annualChoice.set(seed.annualGoalId ?? '');
      this.quarterChoice.set(seed.quarterGoalId ?? '');
      this.monthChoice.set(seed.monthGoalId ?? '');
      this.annualDraft.set('');
      this.quarterDraft.set('');
      this.monthDraft.set('');
      this.tasksDraft.set('');
      this.taskDest.set('bucket');
      this.category.set(this.state.contextLens() === 'personal' ? 'personal' : 'work');

      setTimeout(() => {
        if (seed.focusField === 'annual') this.annualInput()?.nativeElement.focus();
        else if (seed.focusField === 'quarter') this.quarterInput()?.nativeElement.focus();
        else if (seed.focusField === 'month') this.monthInput()?.nativeElement.focus();
        else if (seed.focusField === 'tasks') this.tasksInput()?.nativeElement.focus();
      }, 0);
    });
  }

  onEscape(): void {
    if (this.state.goalBuilderSeed()) this.close();
  }

  close(): void {
    this.state.closeGoalBuilder();
  }

  asValue(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
  }

  setCategory(val: string): void {
    this.category.set(val as CategoryId);
  }

  onYearChange(raw: string): void {
    const nextYear = Number(raw);
    if (!Number.isFinite(nextYear)) return;
    this.year.set(nextYear);
    this.annualChoice.set('');
    this.quarterChoice.set('');
    this.monthChoice.set('');
  }

  onAnnualChoiceChange(val: string): void {
    this.annualChoice.set(val);
    if (this.quarterChoice() !== NEW_SENTINEL) {
      this.quarterChoice.set('');
    }
    if (this.monthChoice() !== NEW_SENTINEL) {
      this.monthChoice.set('');
    }
  }

  onQuarterChange(raw: string): void {
    const q = Number(raw) as 1 | 2 | 3 | 4;
    if (q < 1 || q > 4) return;
    this.quarter.set(q);
    const qStart = (q - 1) * 3 + 1;
    if (this.month() < qStart || this.month() > qStart + 2) {
      this.month.set(qStart);
    }
    this.quarterChoice.set('');
    this.monthChoice.set('');
  }

  onQuarterChoiceChange(val: string): void {
    this.quarterChoice.set(val);
    if (this.monthChoice() !== NEW_SENTINEL) {
      this.monthChoice.set('');
    }
  }

  onMonthChange(raw: string): void {
    const m = Number(raw);
    if (!Number.isFinite(m) || m < 1 || m > 12) return;
    this.month.set(m);
    this.monthChoice.set('');
  }

  async submit(event: Event): Promise<void> {
    event.preventDefault();

    let goalsCreated = 0;
    let annualId: string | null = null;
    if (this.annualChoice() === NEW_SENTINEL) {
      const title = this.annualDraft().trim();
      if (title) {
        const g = await this.state.addGoal(this.annualPlanId(), title);
        if (g) {
          annualId = g.id;
          goalsCreated += 1;
        }
      }
    } else if (this.annualChoice()) {
      annualId = this.annualChoice();
    }

    let quarterId: string | null = null;
    if (this.quarterChoice() === NEW_SENTINEL) {
      const title = this.quarterDraft().trim();
      if (title) {
        const g = await this.state.addGoal(this.quarterPlanId(), title, annualId);
        if (g) {
          quarterId = g.id;
          goalsCreated += 1;
        }
      }
    } else if (this.quarterChoice()) {
      quarterId = this.quarterChoice();
    }

    let monthId: string | null = null;
    if (this.monthChoice() === NEW_SENTINEL) {
      const title = this.monthDraft().trim();
      if (title) {
        const g = await this.state.addGoal(
          this.monthPlanId(),
          title,
          quarterId ?? annualId,
        );
        if (g) {
          monthId = g.id;
          goalsCreated += 1;
        }
      }
    } else if (this.monthChoice()) {
      monthId = this.monthChoice();
    }

    const targetGoalId = monthId ?? quarterId ?? annualId;
    const targetPlanId = monthId
      ? this.monthPlanId()
      : quarterId
        ? this.quarterPlanId()
        : annualId
          ? this.annualPlanId()
          : null;
    const taskLines = this.tasksDraft()
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);

    let tasksCreated = 0;
    const destDate = this.taskDest() === 'today' ? this.state.today() : null;
    for (const line of taskLines) {
      const created = await this.state.addTask({
        title: line,
        date: destDate,
        category: this.category(),
        goalId: targetGoalId,
      });
      if (created) tasksCreated += 1;
    }

    if (goalsCreated === 0 && tasksCreated === 0) {
      this.toast.show('Enter a goal title or at least one task.');
      return;
    }

    const parts: string[] = [];
    if (goalsCreated > 0) parts.push(`${goalsCreated} ${goalsCreated === 1 ? 'goal' : 'goals'}`);
    if (tasksCreated > 0) parts.push(`${tasksCreated} ${tasksCreated === 1 ? 'task' : 'tasks'}`);
    const targetStart = targetPlanId ? planStartIso(targetPlanId) : null;
    const upcomingSuffix =
      tasksCreated > 0 &&
      destDate === null &&
      targetPlanId &&
      targetStart &&
      targetStart > this.state.today()
        ? ` (Upcoming · starts ${formatPlanPeriodLabel(targetPlanId)})`
        : '';
    this.toast.show(`Saved ${parts.join(' and ')}.${upcomingSuffix}`);
    this.close();
  }
}
