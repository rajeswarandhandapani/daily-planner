import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { longDate } from '../../kit/dates';
import {
  formatDuration,
  monthGridDates,
  monthKey,
  monthPlanId,
  quarterOfMonth,
  quarterPlanId,
  shiftMonth,
  sortTasksByPriority,
  yearOf,
  yearPlanId,
} from '../../domain/logic';
import type { TaskItem } from '../../domain/models';
import { GoalLinkPanelComponent } from '../../components/goal-link-panel.component';
import { PlannerStateService } from '../../services/planner-state.service';

const WEEKDAY_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const MONTH_FMT = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' });

@Component({
  selector: 'dp-month-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [GoalLinkPanelComponent],
  template: `
    <div class="flex items-center justify-center gap-3">
      <button
        type="button"
        class="btn btn-outline btn-xs min-h-8 w-8 px-0"
        aria-label="Previous month"
        (click)="moveMonth(-1)"
      >
        ←
      </button>
      <div class="text-center min-w-0">
        <h1 class="text-xl font-bold tracking-tight m-0">{{ monthHeading() }}</h1>
        @if (state.month() !== currentMonth()) {
          <button type="button" class="link text-xs muted" (click)="jumpCurrentMonth()">
            This month →
          </button>
        }
      </div>
      <button
        type="button"
        class="btn btn-outline btn-xs min-h-8 w-8 px-0"
        aria-label="Next month"
        (click)="moveMonth(1)"
      >
        →
      </button>
    </div>

    <!-- Calendar Grid -->
    <section class="flex flex-col gap-1.5">
      <div class="month-grid text-center text-xs font-semibold muted">
        @for (w of weekdays; track w) {
          <div>{{ w }}</div>
        }
      </div>

      <div class="month-grid">
        @for (c of cells(); track c.iso) {
          <button
            type="button"
            class="month-cell"
            [class.outside]="!c.inMonth"
            [class.is-today]="c.iso === state.today()"
            [class.selected]="c.iso === selectedIso()"
            [class.drag-over]="dragTarget() === c.iso"
            [attr.data-month-day]="c.iso"
            [attr.aria-label]="c.ariaLabel"
            (click)="selectDay(c.iso)"
            (dragover)="onDragOver($event, c.iso)"
            (dragleave)="onDragLeave($event, c.iso)"
            (drop)="onDrop($event, c.iso)"
          >
            <div class="flex items-center justify-between w-full gap-1">
              <span class="text-xs font-bold">{{ c.dayNum }}</span>
              <div class="flex items-center gap-0.5 text-[11px]">
                @if (c.hasHabits) {
                  <span class="text-success">●</span>
                }
              </div>
            </div>

            @if (c.tasks.length > 0) {
              <div class="text-[11px] muted sm:hidden">
                {{ c.doneCount }}/{{ c.tasks.length }}
              </div>
              <div class="month-pills flex flex-col gap-0.5 w-full">
                @for (t of c.tasks.slice(0, 2); track t.id) {
                  <span class="month-pill" [class.line-through]="t.done" [class.is-done-text]="t.done" [attr.data-cat]="t.category">
                    {{ t.title }}
                  </span>
                }
                @if (c.tasks.length > 2) {
                  <span class="text-[11px] muted">+{{ c.tasks.length - 2 }} more</span>
                }
              </div>
            }
          </button>
        }
      </div>
    </section>

    <!-- Selected Day Inspector -->
    <section class="card bg-base-100 border border-base-300 shadow-xs" data-testid="month-inspector">
      <div class="card-body p-4 gap-3">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-base font-bold m-0">{{ selectedHeading() }}</h2>
          <button
            type="button"
            class="btn btn-primary btn-xs min-h-8"
            (click)="openDayInToday()"
          >
            Open day →
          </button>
        </div>

        @if (selectedTasks().length === 0) {
          <p class="text-sm muted m-0">No tasks on this date.</p>
        } @else {
          <div class="flex flex-col gap-2">
            @for (t of selectedTasks(); track t.id) {
              <div
                class="flex flex-col gap-2 p-2.5 rounded-lg cat-tint"
                [attr.data-cat]="t.category"
                draggable="true"
                (dragstart)="onDragStart($event, t)"
                (dragend)="onDragEnd()"
              >
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2 min-w-0 flex-1">
                    <input
                      type="checkbox"
                      class="checkbox checkbox-sm checkbox-success"
                      [checked]="t.done"
                      [attr.aria-label]="'Complete ' + t.title"
                      (change)="state.toggleDone(t.id)"
                    />
                    <span class="text-sm break-words flex-1" [class.line-through]="t.done" [class.is-done-text]="t.done">
                      {{ t.title }}
                    </span>
                  </div>

                  <div class="flex items-center gap-1.5 flex-none">
                    <button
                      type="button"
                      class="btn btn-outline btn-xs"
                      [attr.aria-label]="'Move ' + t.title"
                      (click)="toggleMoving(t.id)"
                    >
                      Move
                    </button>
                  </div>
                </div>

                @if (movingTaskId() === t.id) {
                  <div class="flex items-center justify-end gap-2 pt-1 border-t border-base-300">
                    <span class="text-xs muted">Pick date:</span>
                    <input
                      type="date"
                      class="input input-bordered input-xs w-auto"
                      [attr.aria-label]="'Move ' + t.title + ' to date'"
                      [value]="t.date ?? ''"
                      (change)="onMoveTaskDate(t, $event)"
                    />
                  </div>
                }
              </div>
            }
          </div>
        }

        <form class="flex gap-2" (submit)="addTaskToSelected($event)">
          <input
            type="text"
            class="input input-bordered input-sm flex-1 min-h-10"
            placeholder="Add task on this date…"
            aria-label="Add task on selected date"
            [value]="taskDraft()"
            (input)="taskDraft.set(asValue($event))"
          />
          <button type="submit" class="btn btn-outline btn-sm min-h-10">Add</button>
        </form>
      </div>
    </section>

    <!-- Monthly Goals -->
    <section class="card bg-base-100 border border-base-300 shadow-xs" data-testid="month-goals">
      <div class="card-body p-4 gap-3">
        <h2 class="text-base font-bold m-0">Monthly goals</h2>
        @for (g of goals(); track g.id) {
          <div class="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-1.5 sm:gap-2 text-sm">
            <div class="flex items-start sm:items-center gap-2 flex-1 min-w-0 sm:min-w-[180px]">
              <input
                type="checkbox"
                class="checkbox checkbox-sm checkbox-primary flex-none mt-0.5 sm:mt-0"
                [checked]="g.done"
                [attr.aria-label]="'Toggle monthly goal ' + g.title"
                (change)="state.toggleGoal(planId(), g.id)"
              />
              <span class="flex-1 min-w-0 break-words leading-snug" [class.line-through]="g.done" [class.muted]="g.done">
                {{ g.title }}
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-1.5 pl-7 sm:pl-0 sm:ml-auto flex-none">
              @if (g.parentGoalId && state.goalTitleById()[g.parentGoalId]) {
                <span
                  class="badge badge-ghost badge-xs max-w-[190px] overflow-hidden justify-start"
                  [attr.title]="'Under: ' + state.goalTitleById()[g.parentGoalId]"
                >
                  <span class="truncate">↳ {{ state.goalTitleById()[g.parentGoalId] }}</span>
                </span>
              }
              @if (goalProgressLabel(g.id); as prog) {
                <span class="badge badge-ghost badge-xs whitespace-nowrap" data-testid="goal-progress-badge">
                  {{ prog }}
                </span>
              }
              @if (!g.done) {
                <button
                  type="button"
                  class="btn btn-xs"
                  [class.btn-primary]="linkingGoalId() === g.id"
                  [class.btn-outline]="linkingGoalId() !== g.id"
                  data-testid="goal-link-tasks-btn"
                  [attr.aria-expanded]="'' + (linkingGoalId() === g.id)"
                  [attr.aria-label]="'Link tasks to ' + g.title"
                  (click)="toggleGoalLink(g.id)"
                >
                  Link tasks
                </button>
              }
              <button
                type="button"
                class="btn btn-ghost btn-xs muted"
                [attr.aria-label]="'Delete monthly goal ' + g.title"
                (click)="state.deleteGoal(planId(), g.id)"
              >
                ×
              </button>
            </div>
          </div>
          @if (linkingGoalId() === g.id) {
            <dp-goal-link-panel [goal]="g" (closed)="linkingGoalId.set(null)" />
          }
        }
        <form class="flex flex-wrap gap-2" (submit)="addGoal($event)">
          <input
            type="text"
            class="input input-bordered input-sm flex-1 min-w-[140px] min-h-10"
            placeholder="Add a monthly milestone…"
            aria-label="New monthly goal"
            [value]="goalDraft()"
            (input)="goalDraft.set(asValue($event))"
          />
          @if (monthParentOptions().length > 0) {
            <select
              class="select select-bordered select-sm min-h-10 max-w-[200px]"
              aria-label="Parent goal for new monthly goal"
              data-testid="month-parent-select"
              [value]="monthParentId()"
              (change)="monthParentId.set(asValue($event))"
            >
              <option value="">No parent</option>
              @for (opt of monthParentOptions(); track opt.id) {
                <option [value]="opt.id">{{ opt.label }}</option>
              }
            </select>
          }
          <button type="submit" class="btn btn-outline btn-sm min-h-10">Add</button>
        </form>
      </div>
    </section>

    <!-- Annual & Quarterly Compass -->
    <section class="card bg-base-100 border border-base-300 shadow-xs" data-testid="year-quarter-compass">
      <div class="card-body p-4 gap-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            class="flex items-center gap-2 text-left bg-transparent border-0 p-0 cursor-pointer font-bold text-base"
            [attr.aria-expanded]="'' + isCompassExpanded()"
            (click)="isCompassExpanded.set(!isCompassExpanded())"
          >
            <span>{{ isCompassExpanded() ? '▾' : '▸' }} {{ currentYear() }} &amp; Q{{ currentQuarter() }} Compass</span>
            @if (compassGoalCount() > 0) {
              <span class="badge badge-sm badge-ghost">{{ compassGoalCount() }}</span>
            }
          </button>
          <button
            type="button"
            class="btn btn-primary btn-xs"
            data-testid="month-open-goal-builder-btn"
            (click)="openGoalBuilder()"
          >
            + Add goal
          </button>
        </div>

        @if (isCompassExpanded()) {
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1 border-t border-base-300">
            <!-- Annual Themes -->
            <div class="flex flex-col gap-2 min-w-0" data-testid="year-goals">
              <h2 class="text-sm font-bold m-0">{{ currentYear() }} Annual themes</h2>
              @for (g of yearGoals(); track g.id) {
                <div class="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-1.5 sm:gap-2 text-sm">
                  <div class="flex items-start sm:items-center gap-2 flex-1 min-w-0 sm:min-w-[180px]">
                    <input
                      type="checkbox"
                      class="checkbox checkbox-sm checkbox-primary flex-none mt-0.5 sm:mt-0"
                      [checked]="g.done"
                      [attr.aria-label]="'Toggle annual goal ' + g.title"
                      (change)="state.toggleGoal(yPlanId(), g.id)"
                    />
                    <span class="flex-1 min-w-0 break-words leading-snug" [class.line-through]="g.done" [class.muted]="g.done">
                      {{ g.title }}
                    </span>
                  </div>
                  <div class="flex flex-wrap items-center gap-1.5 pl-7 sm:pl-0 sm:ml-auto flex-none">
                    @if (goalProgressLabel(g.id); as prog) {
                      <span class="badge badge-ghost badge-xs whitespace-nowrap" data-testid="goal-progress-badge">
                        {{ prog }}
                      </span>
                    }
                    @if (!g.done) {
                      <button
                        type="button"
                        class="btn btn-xs"
                        [class.btn-primary]="linkingGoalId() === g.id"
                        [class.btn-outline]="linkingGoalId() !== g.id"
                        data-testid="goal-link-tasks-btn"
                        [attr.aria-expanded]="'' + (linkingGoalId() === g.id)"
                        [attr.aria-label]="'Link tasks to ' + g.title"
                        (click)="toggleGoalLink(g.id)"
                      >
                        Link tasks
                      </button>
                    }
                    <button
                      type="button"
                      class="btn btn-ghost btn-xs muted"
                      [attr.aria-label]="'Delete annual goal ' + g.title"
                      (click)="state.deleteGoal(yPlanId(), g.id)"
                    >
                      ×
                    </button>
                  </div>
                </div>
                @if (linkingGoalId() === g.id) {
                  <dp-goal-link-panel [goal]="g" (closed)="linkingGoalId.set(null)" />
                }
              }
              <form class="flex gap-2" (submit)="addYearGoal($event)">
                <input
                  type="text"
                  class="input input-bordered input-sm flex-1 min-w-0 min-h-10"
                  placeholder="Add an annual theme or outcome…"
                  aria-label="New annual goal"
                  [value]="yearGoalDraft()"
                  (input)="yearGoalDraft.set(asValue($event))"
                />
                <button type="submit" class="btn btn-outline btn-sm min-h-10 flex-none">Add</button>
              </form>
            </div>

            <!-- Quarterly Outcomes -->
            <div class="flex flex-col gap-2 min-w-0" data-testid="quarter-goals">
              <h2 class="text-sm font-bold m-0">Q{{ currentQuarter() }} {{ currentYear() }} outcomes</h2>
              @for (g of quarterGoals(); track g.id) {
                <div class="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-1.5 sm:gap-2 text-sm">
                  <div class="flex items-start sm:items-center gap-2 flex-1 min-w-0 sm:min-w-[180px]">
                    <input
                      type="checkbox"
                      class="checkbox checkbox-sm checkbox-primary flex-none mt-0.5 sm:mt-0"
                      [checked]="g.done"
                      [attr.aria-label]="'Toggle quarterly goal ' + g.title"
                      (change)="state.toggleGoal(qPlanId(), g.id)"
                    />
                    <span class="flex-1 min-w-0 break-words leading-snug" [class.line-through]="g.done" [class.muted]="g.done">
                      {{ g.title }}
                    </span>
                  </div>
                  <div class="flex flex-wrap items-center gap-1.5 pl-7 sm:pl-0 sm:ml-auto flex-none">
                    @if (g.parentGoalId && state.goalTitleById()[g.parentGoalId]) {
                      <span
                        class="badge badge-ghost badge-xs max-w-[180px] overflow-hidden justify-start"
                        [attr.title]="'Under: ' + state.goalTitleById()[g.parentGoalId]"
                      >
                        <span class="truncate">↳ {{ state.goalTitleById()[g.parentGoalId] }}</span>
                      </span>
                    }
                    @if (goalProgressLabel(g.id); as prog) {
                      <span class="badge badge-ghost badge-xs whitespace-nowrap" data-testid="goal-progress-badge">
                        {{ prog }}
                      </span>
                    }
                    @if (!g.done) {
                      <button
                        type="button"
                        class="btn btn-xs"
                        [class.btn-primary]="linkingGoalId() === g.id"
                        [class.btn-outline]="linkingGoalId() !== g.id"
                        data-testid="goal-link-tasks-btn"
                        [attr.aria-expanded]="'' + (linkingGoalId() === g.id)"
                        [attr.aria-label]="'Link tasks to ' + g.title"
                        (click)="toggleGoalLink(g.id)"
                      >
                        Link tasks
                      </button>
                    }
                    <button
                      type="button"
                      class="btn btn-ghost btn-xs muted"
                      [attr.aria-label]="'Delete quarterly goal ' + g.title"
                      (click)="state.deleteGoal(qPlanId(), g.id)"
                    >
                      ×
                    </button>
                  </div>
                </div>
                @if (linkingGoalId() === g.id) {
                  <dp-goal-link-panel [goal]="g" (closed)="linkingGoalId.set(null)" />
                }
              }
              <form class="flex flex-wrap gap-2" (submit)="addQuarterGoal($event)">
                <input
                  type="text"
                  class="input input-bordered input-sm flex-1 min-w-[140px] min-h-10"
                  placeholder="Add a quarterly milestone…"
                  aria-label="New quarterly goal"
                  [value]="quarterGoalDraft()"
                  (input)="quarterGoalDraft.set(asValue($event))"
                />
                @if (yearGoals().length > 0) {
                  <select
                    class="select select-bordered select-sm min-h-10 max-w-[180px]"
                    aria-label="Parent annual theme"
                    data-testid="quarter-parent-select"
                    [value]="quarterParentId()"
                    (change)="quarterParentId.set(asValue($event))"
                  >
                    <option value="">No theme</option>
                    @for (yg of yearGoals(); track yg.id) {
                      <option [value]="yg.id">{{ yg.title }}</option>
                    }
                  </select>
                }
                <button type="submit" class="btn btn-outline btn-sm min-h-10 flex-none">Add</button>
              </form>
            </div>
          </div>
        }
      </div>
    </section>
  `,
})
export class MonthPageComponent {
  readonly state = inject(PlannerStateService);
  private readonly router = inject(Router);

  readonly weekdays = WEEKDAY_HEADERS;
  readonly goalDraft = signal('');
  readonly yearGoalDraft = signal('');
  readonly quarterGoalDraft = signal('');
  readonly quarterParentId = signal('');
  readonly monthParentId = signal('');
  readonly isCompassExpanded = signal(true);
  readonly linkingGoalId = signal<string | null>(null);
  readonly taskDraft = signal('');
  readonly selectedIso = signal(this.state.selectedDate());
  readonly movingTaskId = signal<string | null>(null);
  readonly draggingId = signal<string | null>(null);
  readonly dragTarget = signal<string | null>(null);

  readonly currentMonth = computed(() => monthKey(this.state.today()));
  readonly currentYear = computed(() => yearOf(this.state.month()));
  readonly currentQuarter = computed(() => quarterOfMonth(this.state.month()));
  readonly yPlanId = computed(() => yearPlanId(this.state.month()));
  readonly qPlanId = computed(() => quarterPlanId(this.state.month()));
  readonly planId = computed(() => monthPlanId(this.state.month()));
  readonly yearGoals = computed(() => this.state.plans()[this.yPlanId()]?.goals ?? []);
  readonly quarterGoals = computed(() => this.state.plans()[this.qPlanId()]?.goals ?? []);
  readonly goals = computed(() => this.state.plans()[this.planId()]?.goals ?? []);
  readonly monthParentOptions = computed(() => [
    ...this.quarterGoals().map(g => ({ id: g.id, label: `Q${this.currentQuarter()}: ${g.title}` })),
    ...this.yearGoals().map(g => ({ id: g.id, label: `${this.currentYear()}: ${g.title}` })),
  ]);
  readonly compassGoalCount = computed(() => this.yearGoals().length + this.quarterGoals().length);

  readonly monthHeading = computed(() => {
    const [y, m] = this.state.month().split('-').map(Number);
    return MONTH_FMT.format(new Date(y, m - 1, 1, 12));
  });

  readonly cells = computed(() => {
    const ym = this.state.month();
    const byDate = this.state.tasksByDate();
    const days = this.state.days();
    return monthGridDates(ym).map(iso => {
      const tasks = sortTasksByPriority(byDate[iso] ?? []);
      const doneCount = tasks.filter(t => t.done).length;
      const hasTop3 = tasks.some(t => t.top3);
      const hasHabits = Object.values(days[iso]?.habits ?? {}).some(Boolean);
      return {
        iso,
        dayNum: Number(iso.slice(8, 10)),
        inMonth: iso.startsWith(ym),
        tasks,
        doneCount,
        hasTop3,
        hasHabits,
        ariaLabel: `${longDate(iso)}, ${tasks.length} tasks`,
      };
    });
  });

  readonly selectedHeading = computed(() => longDate(this.selectedIso()));
  readonly selectedTasks = computed(() =>
    sortTasksByPriority(this.state.tasksByDate()[this.selectedIso()] ?? []),
  );

  formatDur(min: number): string {
    return formatDuration(min);
  }

  asValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  moveMonth(delta: number): void {
    const next = shiftMonth(this.state.month(), delta);
    this.state.month.set(next);
    this.selectedIso.set(`${next}-01`);
  }

  jumpCurrentMonth(): void {
    this.state.month.set(this.currentMonth());
    this.selectedIso.set(this.state.today());
  }

  selectDay(iso: string): void {
    this.selectedIso.set(iso);
    this.movingTaskId.set(null);
  }

  toggleMoving(taskId: string): void {
    this.movingTaskId.update(cur => (cur === taskId ? null : taskId));
  }

  openDayInToday(): void {
    this.state.openDate(this.selectedIso());
    void this.router.navigateByUrl('/');
  }

  async addGoal(event: Event): Promise<void> {
    event.preventDefault();
    const val = this.goalDraft().trim();
    if (!val) return;
    await this.state.addGoal(this.planId(), val, this.monthParentId() || null);
    this.goalDraft.set('');
    this.monthParentId.set('');
  }

  async addYearGoal(event: Event): Promise<void> {
    event.preventDefault();
    const val = this.yearGoalDraft().trim();
    if (!val) return;
    await this.state.addGoal(this.yPlanId(), val);
    this.yearGoalDraft.set('');
  }

  async addQuarterGoal(event: Event): Promise<void> {
    event.preventDefault();
    const val = this.quarterGoalDraft().trim();
    if (!val) return;
    await this.state.addGoal(this.qPlanId(), val, this.quarterParentId() || null);
    this.quarterGoalDraft.set('');
    this.quarterParentId.set('');
  }

  openGoalBuilder(): void {
    this.state.openGoalBuilder({
      year: this.currentYear(),
      quarter: this.currentQuarter(),
      month: Number(this.state.month().slice(5, 7)),
      annualGoalId: '__new__',
      focusField: 'annual',
    });
  }

  toggleGoalLink(goalId: string): void {
    this.linkingGoalId.update(cur => (cur === goalId ? null : goalId));
  }

  goalProgressLabel(goalId: string): string {
    const p = this.state.goalStats()[goalId];
    if (!p) return '';
    const parts: string[] = [];
    if (p.totalTasks > 0) parts.push(`${p.doneTasks}/${p.totalTasks} tasks`);
    if (p.focusSessions > 0) {
      parts.push(`${p.focusSessions} focus · ${formatDuration(p.focusMinutes)}`);
    } else if (p.focusMinutes > 0) {
      parts.push(`${formatDuration(p.focusMinutes)} focused`);
    }
    return parts.join(' · ');
  }

  async addTaskToSelected(event: Event): Promise<void> {
    event.preventDefault();
    const val = this.taskDraft().trim();
    if (!val) return;
    const created = await this.state.addTask({ title: val, date: this.selectedIso() });
    if (created) this.taskDraft.set('');
  }

  onMoveTaskDate(task: TaskItem, event: Event): void {
    const val = (event.target as HTMLInputElement).value;
    if (val) {
      void this.state.moveTask(task.id, val);
      this.movingTaskId.set(null);
    }
  }

  onDragStart(event: DragEvent, task: TaskItem): void {
    this.draggingId.set(task.id);
    event.dataTransfer?.setData('text/plain', task.id);
  }

  onDragEnd(): void {
    this.draggingId.set(null);
    this.dragTarget.set(null);
  }

  onDragOver(event: DragEvent, iso: string): void {
    event.preventDefault();
    this.dragTarget.set(iso);
  }

  onDragLeave(event: DragEvent, iso: string): void {
    const current = event.currentTarget as HTMLElement | null;
    const related = event.relatedTarget as Node | null;
    if (current && related && current.contains(related)) return;
    if (this.dragTarget() === iso) this.dragTarget.set(null);
  }

  onDrop(event: DragEvent, iso: string): void {
    event.preventDefault();
    const id = event.dataTransfer?.getData('text/plain') || this.draggingId();
    this.draggingId.set(null);
    this.dragTarget.set(null);
    if (id) void this.state.moveTask(id, iso);
  }
}
