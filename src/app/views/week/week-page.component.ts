import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { shortDate } from '../../kit/dates';
import {
  addDays,
  bucketTasks,
  dayLoad,
  filterTasksByLens,
  formatDuration,
  mondayOf,
  monthKey,
  monthPlanId,
  quarterOfMonth,
  quarterPlanId,
  sortTasksByPriority,
  weekDates,
  weekPlanId,
  yearOf,
  yearPlanId,
} from '../../domain/logic';
import type { TaskItem } from '../../domain/models';
import { GoalLinkPanelComponent } from '../../components/goal-link-panel.component';
import { PlannerStateService } from '../../services/planner-state.service';

const SHORT_DAY = new Intl.DateTimeFormat('en-US', { weekday: 'short' });

@Component({
  selector: 'dp-week-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [GoalLinkPanelComponent],
  template: `
    <div class="flex items-center justify-center gap-3">
      <button
        type="button"
        class="btn btn-outline btn-xs min-h-8 w-8 px-0"
        aria-label="Previous week"
        (click)="shiftWeek(-7)"
      >
        ←
      </button>
      <div class="text-center min-w-0">
        <h1 class="text-xl font-bold tracking-tight m-0">{{ weekHeading() }}</h1>
        @if (state.weekMonday() !== currentMonday()) {
          <button type="button" class="link text-xs muted" (click)="jumpThisWeek()">
            This week →
          </button>
        }
      </div>
      <button
        type="button"
        class="btn btn-outline btn-xs min-h-8 w-8 px-0"
        aria-label="Next week"
        (click)="shiftWeek(7)"
      >
        →
      </button>
    </div>

    <!-- Context Lens Filter & Plan Week action -->
    <div class="flex flex-wrap items-center justify-center gap-2" data-testid="week-context-lens-bar">
      <div class="inline-flex p-0.5 rounded-lg bg-base-200 border border-base-300 gap-0.5" role="group" aria-label="Context filter">
        <button
          type="button"
          class="btn btn-xs border-0"
          [class.btn-neutral]="state.contextLens() === 'all'"
          [class.btn-ghost]="state.contextLens() !== 'all'"
          [attr.aria-pressed]="'' + (state.contextLens() === 'all')"
          (click)="state.setContextLens('all')"
        >
          All
        </button>
        <button
          type="button"
          class="btn btn-xs border-0"
          [class.btn-neutral]="state.contextLens() === 'work'"
          [class.btn-ghost]="state.contextLens() !== 'work'"
          [attr.aria-pressed]="'' + (state.contextLens() === 'work')"
          (click)="state.setContextLens('work')"
        >
          Work
        </button>
        <button
          type="button"
          class="btn btn-xs border-0"
          [class.btn-neutral]="state.contextLens() === 'personal'"
          [class.btn-ghost]="state.contextLens() !== 'personal'"
          [attr.aria-pressed]="'' + (state.contextLens() === 'personal')"
          (click)="state.setContextLens('personal')"
        >
          Personal
        </button>
      </div>
      <button
        type="button"
        class="btn btn-outline btn-xs"
        data-testid="week-plan-from-buckets-btn"
        (click)="openPlanWeek()"
      >
        Plan from buckets
      </button>
    </div>

    <!-- Weekly Goals & Load Summary -->
    <section class="card bg-base-100 border border-base-300" data-testid="week-goals">
      <div class="card-body p-4 gap-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-base font-bold m-0">Weekly goals</h2>
          <span class="text-xs muted">
            {{ weekTotals().done }}/{{ weekTotals().total }} tasks
          </span>
        </div>

        @for (g of goals(); track g.id) {
          <div class="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-1.5 sm:gap-2 text-sm">
            <div class="flex items-start sm:items-center gap-2 flex-1 min-w-0 sm:min-w-[180px]">
              <input
                type="checkbox"
                class="checkbox checkbox-sm checkbox-primary flex-none mt-0.5 sm:mt-0"
                [checked]="g.done"
                [attr.aria-label]="'Toggle weekly goal ' + g.title"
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
                  [class.btn-neutral]="linkingGoalId() === g.id"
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
                [attr.aria-label]="'Delete weekly goal ' + g.title"
                (click)="state.deleteGoal(planId(), g.id)"
              >
                ×
              </button>
            </div>
          </div>

          @if (linkingGoalId() === g.id) {
            <dp-goal-link-panel
              [goal]="g"
              [scopeDates]="weekDateList()"
              (closed)="linkingGoalId.set(null)"
            />
          }
        }

        <form class="flex flex-wrap gap-2" (submit)="addGoal($event)">
          <input
            type="text"
            class="input input-bordered input-sm flex-1 min-w-[140px] min-h-10"
            placeholder="Add a weekly goal…"
            aria-label="New weekly goal"
            [value]="goalDraft()"
            (input)="goalDraft.set(asValue($event))"
          />
          @if (weekParentOptions().length > 0) {
            <select
              class="select select-bordered select-sm min-h-10 max-w-[200px]"
              aria-label="Parent goal for new weekly goal"
              data-testid="week-parent-select"
              [value]="weekParentId()"
              (change)="weekParentId.set(asValue($event))"
            >
              <option value="">No parent</option>
              @for (opt of weekParentOptions(); track opt.id) {
                <option [value]="opt.id">{{ opt.label }}</option>
              }
            </select>
          }
          <button type="submit" class="btn btn-outline btn-sm min-h-10">Add</button>
        </form>
      </div>
    </section>

    <!-- Bucket tray (only visible when bucket tasks exist) -->
    @if (undatedList().length > 0) {
      <section class="card bg-base-100 border border-base-300" data-testid="week-undated">
        <div class="card-body p-3 gap-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              class="flex items-center gap-2 bg-transparent border-0 p-0 cursor-pointer text-sm font-bold"
              data-testid="week-bucket-toggle"
              [attr.aria-expanded]="'' + bucketOpen()"
              (click)="bucketOpen.set(!bucketOpen())"
            >
              {{ bucketOpen() ? '▾' : '▸' }} Bucket ({{ undatedList().length }})
            </button>
            <div class="flex items-center gap-2">
              @if (bucketOpen()) {
                <span class="week-drag-hint text-xs muted">Drag onto a day, or choose Schedule</span>
              }
              <button
                type="button"
                class="btn btn-outline btn-xs"
                data-testid="week-expand-bucket-btn"
                aria-label="Expand bucket view"
                (click)="openPlanWeek()"
              >
                Expand
              </button>
            </div>
          </div>
          @if (bucketOpen()) {
            <div class="week-bucket-list">
              @for (t of undatedList(); track t.id) {
                <div
                  class="week-bucket-item cat-tint"
                  [attr.data-cat]="t.category"
                  draggable="true"
                  (dragstart)="onDragStart($event, t)"
                  (dragend)="onDragEnd()"
                >
                  <span class="font-medium flex-1 min-w-0 break-words">{{ t.title }}</span>
                  @if (schedulingId() !== t.id) {
                    <button
                      type="button"
                      class="btn btn-outline btn-xs flex-none"
                      [attr.aria-label]="'Schedule ' + t.title"
                      (click)="schedulingId.set(t.id)"
                    >
                      Schedule
                    </button>
                  } @else {
                    <div class="flex flex-wrap items-center gap-1.5" data-testid="week-schedule-options">
                      <button type="button" class="btn btn-primary btn-xs" (click)="scheduleOn(t, state.today())">Today</button>
                      <button type="button" class="btn btn-outline btn-xs" (click)="scheduleOn(t, tomorrow())">Tomorrow</button>
                      <input
                        type="date"
                        class="input input-bordered input-xs w-auto"
                        [attr.aria-label]="'Pick a date for ' + t.title"
                        (change)="scheduleOn(t, asValue($event))"
                      />
                      <button type="button" class="btn btn-ghost btn-xs" (click)="schedulingId.set(null)">Cancel</button>
                    </div>
                  }
                </div>
              }
            </div>
          }
        </div>
      </section>
    }

    <!-- 7-Day Board -->
    <div class="week-grid">
      @for (col of columns(); track col.iso) {
        <section
          class="week-col"
          [class.is-today]="col.iso === state.today()"
          [class.is-past]="isCurrentWeek() && col.iso < state.today()"
          [class.is-empty]="col.tasks.length === 0 && addingDay() !== col.iso"
          [class.drag-over]="dragTarget() === col.iso"
          [attr.data-week-day]="col.iso"
          (dragover)="onDragOver($event, col.iso)"
          (dragleave)="onDragLeave($event, col.iso)"
          (drop)="onDrop($event, col.iso)"
        >
          <div class="flex items-center justify-between gap-1 whitespace-nowrap">
            <button
              type="button"
              class="font-bold text-xs text-left bg-transparent border-0 p-0 cursor-pointer hover:underline truncate"
              (click)="openInToday(col.iso)"
            >
              {{ col.label }}
            </button>
            @if (col.load.totalCount > 0) {
              <span class="text-xs flex-none muted">
                {{ col.load.doneCount }}/{{ col.load.totalCount }}
              </span>
            }
          </div>

          <progress
            class="week-progress progress progress-primary w-full h-1.5"
            [value]="col.load.doneCount"
            [max]="col.load.totalCount || 1"
          ></progress>

          <div class="week-tasks flex flex-col gap-1.5 flex-1">
            @for (t of col.tasks; track t.id) {
              <div
                class="week-task p-2 rounded-lg text-xs flex flex-col gap-1 cat-tint"
                [class.muted]="t.done"
                [attr.data-week-task]="t.id"
                [attr.data-cat]="t.category"
                draggable="true"
                (dragstart)="onDragStart($event, t)"
                (dragend)="onDragEnd()"
              >
                <div class="flex items-start gap-1.5">
                  <input
                    type="checkbox"
                    class="checkbox checkbox-xs checkbox-success mt-0.5"
                    [checked]="t.done"
                    [attr.aria-label]="'Complete ' + t.title"
                    (change)="state.toggleDone(t.id)"
                  />
                  <span class="flex-1 break-words font-medium" [class.line-through]="t.done" [class.is-done-text]="t.done">
                    {{ t.title }}
                  </span>
                </div>

                <div class="flex flex-wrap items-center justify-between gap-1 muted text-xs">
                  <span class="whitespace-nowrap">
                    @if (t.startTime) {
                      {{ t.startTime }}
                    }
                  </span>
                  <div class="flex items-center flex-none">
                    <button
                      type="button"
                      class="btn btn-ghost btn-xs px-0.5 min-h-6 h-6 w-5"
                      [attr.aria-label]="'Move ' + t.title + ' earlier'"
                      (click)="shiftTaskDay(t, -1)"
                    >
                      ←
                    </button>
                    <button
                      type="button"
                      class="btn btn-ghost btn-xs px-0.5 min-h-6 h-6 w-5"
                      [attr.aria-label]="'Move ' + t.title + ' later'"
                      (click)="shiftTaskDay(t, 1)"
                    >
                      →
                    </button>
                  </div>
                </div>
              </div>
            }
          </div>

          @if (addingDay() === col.iso) {
            <form class="flex gap-1 pt-1" (submit)="addDayTask($event, col.iso)">
              <input
                #dayAddInput
                type="text"
                class="input input-bordered input-xs flex-1 min-h-8"
                placeholder="Task title…"
                [attr.aria-label]="'Add task on ' + col.label"
                [value]="dayDrafts()[col.iso] ?? ''"
                (input)="setDayDraft(col.iso, asValue($event))"
                (keydown.escape)="cancelAddingDay()"
                (blur)="onDayInputBlur(col.iso)"
              />
            </form>
          } @else {
            <button
              type="button"
              class="btn btn-ghost btn-xs justify-start muted hover:opacity-100 mt-auto"
              [attr.aria-label]="'Add task on ' + col.label"
              (click)="startAddingDay(col.iso)"
            >
              + Add
            </button>
          }
        </section>
      }
    </div>
  `,
})
export class WeekPageComponent {
  readonly state = inject(PlannerStateService);
  private readonly router = inject(Router);
  private readonly dayAddInputRef = viewChild<ElementRef<HTMLInputElement>>('dayAddInput');

  readonly goalDraft = signal('');
  readonly linkingGoalId = signal<string | null>(null);
  readonly schedulingId = signal<string | null>(null);
  /** Phones start with the Bucket folded so the days are on the first screen. */
  readonly bucketOpen = signal(
    typeof matchMedia === 'undefined' || !matchMedia('(max-width: 1023px)').matches,
  );
  /** Past days only fold while looking at this week; an older week shows its tasks. */
  readonly isCurrentWeek = computed(() => this.columns().some(c => c.iso === this.state.today()));
  readonly tomorrow = computed(() => addDays(this.state.today(), 1));
  readonly weekParentId = signal('');
  readonly dayDrafts = signal<Record<string, string>>({});
  readonly addingDay = signal<string | null>(null);
  readonly draggingId = signal<string | null>(null);
  readonly dragTarget = signal<string | null>(null);

  readonly currentMonday = computed(() => mondayOf(this.state.today()));
  readonly planId = computed(() => weekPlanId(this.state.weekMonday()));
  readonly goals = computed(() => this.state.plans()[this.planId()]?.goals ?? []);
  readonly weekParentOptions = computed(() => {
    const monday = this.state.weekMonday();
    const ym = monthKey(monday);
    const q = quarterOfMonth(ym);
    const yr = yearOf(ym);
    const plans = this.state.plans();
    return [
      ...(plans[monthPlanId(ym)]?.goals ?? []).map(g => ({ id: g.id, label: `Month: ${g.title}` })),
      ...(plans[quarterPlanId(ym)]?.goals ?? []).map(g => ({ id: g.id, label: `Q${q}: ${g.title}` })),
      ...(plans[yearPlanId(ym)]?.goals ?? []).map(g => ({ id: g.id, label: `${yr}: ${g.title}` })),
    ];
  });
  readonly undatedList = computed(() => {
    const monday = this.state.weekMonday();
    const dates = weekDates(monday);
    const refIso = dates.includes(this.state.today()) ? this.state.today() : addDays(monday, 6);
    return filterTasksByLens(
      bucketTasks(this.state.tasks(), refIso, this.state.plans()),
      this.state.contextLens(),
    );
  });

  readonly weekHeading = computed(() => {
    const start = this.state.weekMonday();
    const end = addDays(start, 6);
    return `${shortDate(start)} – ${shortDate(end)}`;
  });

  readonly columns = computed(() => {
    const dates = weekDates(this.state.weekMonday());
    const byDate = this.state.tasksByDate();
    const days = this.state.days();
    const cap = this.state.settings().dailyCapacityMin;
    return dates.map(iso => {
      const tasks = filterTasksByLens(
        sortTasksByPriority(byDate[iso] ?? []),
        this.state.contextLens(),
      );
      const dt = new Date(`${iso}T12:00:00`);
      const label = `${SHORT_DAY.format(dt)} ${Number(iso.slice(8, 10))}`;
      return {
        iso,
        label,
        tasks,
        load: dayLoad(tasks, days[iso], cap),
      };
    });
  });

  readonly weekDateList = computed(() => weekDates(this.state.weekMonday()));

  readonly weekTotals = computed(() => {
    let total = 0;
    let done = 0;
    let planned = 0;
    for (const c of this.columns()) {
      total += c.load.totalCount;
      done += c.load.doneCount;
      planned += c.load.plannedMin;
    }
    return { total, done, planned };
  });

  formatDur(min: number): string {
    return formatDuration(min);
  }

  asValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  shiftWeek(deltaDays: number): void {
    this.state.weekMonday.set(addDays(this.state.weekMonday(), deltaDays));
  }

  jumpThisWeek(): void {
    this.state.weekMonday.set(this.currentMonday());
  }

  openInToday(iso: string): void {
    this.state.openDate(iso);
    void this.router.navigateByUrl('/');
  }

  openPlanWeek(): void {
    const monday = this.state.weekMonday();
    const dates = weekDates(monday);
    const anchor = dates.includes(this.state.today()) ? this.state.today() : monday;
    this.state.openKickoff({
      date: anchor,
      title: 'Plan Week',
      lens: this.state.contextLens(),
      initialPane: 'buckets',
    });
  }

  async addGoal(event: Event): Promise<void> {
    event.preventDefault();
    const val = this.goalDraft().trim();
    if (!val) return;
    await this.state.addGoal(this.planId(), val, this.weekParentId() || null);
    this.goalDraft.set('');
    this.weekParentId.set('');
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

  startAddingDay(iso: string): void {
    this.addingDay.set(iso);
    setTimeout(() => this.dayAddInputRef()?.nativeElement.focus(), 0);
  }

  cancelAddingDay(): void {
    this.addingDay.set(null);
  }

  onDayInputBlur(iso: string): void {
    if (this.addingDay() === iso && !(this.dayDrafts()[iso] ?? '').trim()) {
      this.addingDay.set(null);
    }
  }

  setDayDraft(iso: string, val: string): void {
    this.dayDrafts.update(m => ({ ...m, [iso]: val }));
  }

  async addDayTask(event: Event, iso: string): Promise<void> {
    event.preventDefault();
    const title = (this.dayDrafts()[iso] ?? '').trim();
    if (!title) return;
    const created = await this.state.addTask({ title, date: iso });
    if (created) {
      this.setDayDraft(iso, '');
      this.addingDay.set(null);
    }
  }

  scheduleOn(task: TaskItem, iso: string): void {
    if (!iso) return;
    this.schedulingId.set(null);
    void this.state.pullToDate(task.id, iso);
  }

  shiftTaskDay(task: TaskItem, delta: number): void {
    if (!task.date) return;
    void this.state.moveTask(task.id, addDays(task.date, delta));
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
    if (!id) return;
    const item = this.state.tasks().find(t => t.id === id);
    if (item?.date === null) void this.state.pullToDate(id, iso);
    else void this.state.moveTask(id, iso);
  }
}
