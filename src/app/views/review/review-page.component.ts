import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { barPath, pointerIn } from '../../kit/chart-kit';
import { dayLetter, shortDate } from '../../kit/dates';
import { ToastService } from '../../kit/toast.service';
import {
  addDays,
  focusLogForDates,
  focusSeries,
  formatDuration,
  formatWeeklySummaryMarkdown,
  mondayOf,
  niceHourScale,
  planningStreak,
  weekPlanId,
  weeklyReview,
} from '../../domain/logic';
import { copyTextToClipboard } from '../../services/clipboard';
import { PlannerStateService } from '../../services/planner-state.service';

@Component({
  selector: 'dp-review-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex items-center justify-center gap-3">
      <button
        type="button"
        class="btn btn-outline btn-xs min-h-8 w-8 px-0"
        aria-label="Previous review week"
        (click)="shiftWeek(-7)"
      >
        ←
      </button>
      <div class="text-center min-w-0">
        <h1 class="text-xl font-bold tracking-tight m-0">Weekly Review</h1>
        <p class="text-xs opacity-70 m-0">{{ weekRangeLabel() }}</p>
      </div>
      <button
        type="button"
        class="btn btn-outline btn-xs min-h-8 w-8 px-0"
        aria-label="Next review week"
        (click)="shiftWeek(7)"
      >
        →
      </button>
    </div>

    <!-- KPI Grid -->
    <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
      <div class="card bg-base-100 border border-base-300 shadow-xs">
        <div class="card-body p-3 gap-0.5">
          <span class="text-xs opacity-70">Streak</span>
          <b class="text-lg" data-testid="kpi-streak">{{ streak() }}d</b>
        </div>
      </div>
      <div class="card bg-base-100 border border-base-300 shadow-xs">
        <div class="card-body p-3 gap-0.5">
          <span class="text-xs opacity-70">Completion</span>
          <b class="text-lg" data-testid="kpi-completion">{{ review().completionPct }}%</b>
        </div>
      </div>
      <div class="card bg-base-100 border border-base-300 shadow-xs">
        <div class="card-body p-3 gap-0.5">
          <span class="text-xs opacity-70">Focused</span>
          <b class="text-lg" data-testid="kpi-focused">{{ formatDur(review().focusedMin) }}</b>
        </div>
      </div>
      <div class="card bg-base-100 border border-base-300 shadow-xs">
        <div class="card-body p-3 gap-0.5">
          <span class="text-xs opacity-70">Habits</span>
          <b class="text-lg" data-testid="kpi-habits">{{ review().habitPct }}%</b>
        </div>
      </div>
    </div>

    <!-- 14-Day SVG Focus Chart -->
    <section class="card bg-base-100 border border-base-300 shadow-xs">
      <div class="card-body p-4 gap-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-base font-bold m-0">14-day focus</h2>
          <div class="flex flex-wrap items-center gap-3 text-xs opacity-75">
            <span class="inline-flex items-center gap-1">
              <i class="cat-dot" style="background: var(--dp-focus)"></i> Focused
            </span>
          </div>
        </div>

        <div class="chart-plot" (pointerleave)="tip.set(null)">
          <svg
            [attr.viewBox]="'0 0 ' + chartW + ' ' + chartH"
            role="img"
            aria-label="14-day focus minutes bar chart"
            (pointermove)="onChartPointer($event)"
          >
            @for (tick of chartTicks(); track tick.y) {
              <line class="grid" [attr.x1]="padL" [attr.x2]="chartW - padR" [attr.y1]="tick.y" [attr.y2]="tick.y" />
              <text class="axis" [attr.x]="padL - 6" [attr.y]="tick.y + 4" text-anchor="end">
                {{ tick.label }}
              </text>
            }

            @for (bar of chartBars(); track bar.date) {
              @if (bar.focusPath) {
                <path class="bar-focus" [attr.d]="bar.focusPath" />
              }
              @if (bar.showLabel) {
                <text class="axis" [attr.x]="bar.cx" [attr.y]="chartH - 6" text-anchor="middle">
                  {{ bar.label }}
                </text>
              }
            }
          </svg>

          @if (tip(); as t) {
            <div class="chart-tip" [style.left.px]="t.x" [style.top.px]="t.y">
              <b>{{ t.label }}</b><br />
              Focused {{ formatDur(t.focusedMin) }} · {{ t.doneCount }} {{ t.doneCount === 1 ? 'task' : 'tasks' }} done
            </div>
          }
        </div>
      </div>
    </section>

    <!-- Category Breakdown (progress bar reflects completion %) -->
    @if (review().categories.length > 0) {
      <section class="card bg-base-100 border border-base-300 shadow-xs" data-testid="category-breakdown">
        <div class="card-body p-4 gap-3">
          <h2 class="text-base font-bold m-0">By category</h2>
          @for (cat of review().categories; track cat.id) {
            <div class="flex flex-col gap-1">
              <div class="flex items-center justify-between text-xs">
                <span class="inline-flex items-center gap-1.5 font-medium">
                  <i class="cat-dot" [style.background]="'var(' + cat.colorVar + ')'"></i>
                  {{ cat.label }}
                </span>
                <span class="opacity-75">
                  {{ cat.doneTasks }}/{{ cat.totalTasks }} done ({{ cat.completionPct }}%)
                  @if (cat.focusedMin > 0) {
                    · {{ formatDur(cat.focusedMin) }} focused
                  }
                </span>
              </div>
              <div class="w-full h-2 rounded bg-base-200 overflow-hidden">
                <div
                  class="h-full rounded transition-all"
                  [style.width.%]="cat.completionPct"
                  [style.background]="'var(' + cat.colorVar + ')'"
                ></div>
              </div>
            </div>
          }
        </div>
      </section>
    }

    <!-- Unfinished tasks rollover -->
    @if (weekFocusLog().length > 0) {
      <section class="card bg-base-100 border border-base-300 shadow-xs" data-testid="review-focus-log">
        <div class="card-body p-4 gap-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-base font-bold m-0">
              Focus log ({{ weekFocusLog().length }})
            </h2>
            <button
              type="button"
              class="btn btn-outline btn-xs min-h-8"
              data-testid="copy-weekly-summary-btn"
              (click)="copyWeeklySummary()"
            >
              Copy weekly summary
            </button>
          </div>
          <div class="flex flex-col gap-1.5 text-xs">
            @for (entry of visibleFocusLog(); track entry.id) {
              <div class="flex items-start justify-between gap-2 py-1 border-t border-base-300 first-of-type:border-t-0">
                <div class="flex items-start gap-2 min-w-0 flex-1">
                  <span class="font-mono opacity-60 flex-none pt-0.5">
                    {{ formatShort(entry.date) }}@if (entry.timeLabel) { · {{ entry.timeLabel }}}
                  </span>
                  @if (entry.colorVar) {
                    <i class="cat-dot mt-1" [style.background]="'var(' + entry.colorVar + ')'"></i>
                  }
                  <div class="min-w-0 flex-1">
                    <div class="font-medium break-words">
                      {{ entry.focusGoal || entry.taskTitle }}
                    </div>
                    @if (entry.focusGoal && entry.focusGoal !== entry.taskTitle) {
                      <div class="opacity-65 break-words">{{ entry.taskTitle }}</div>
                    }
                  </div>
                </div>
                <span class="badge badge-ghost badge-xs font-mono flex-none">
                  {{ formatDur(entry.minutes) }}
                </span>
              </div>
            }
          </div>
          @if (weekFocusLog().length > 8) {
            <div>
              <button
                type="button"
                class="btn btn-ghost btn-xs"
                (click)="showAllFocusLog.set(!showAllFocusLog())"
              >
                {{ showAllFocusLog() ? 'Show fewer' : 'Show all (' + weekFocusLog().length + ')' }}
              </button>
            </div>
          }
        </div>
      </section>
    }

    @if (review().unfinished.length > 0) {
      <section class="card bg-base-100 border border-base-300 shadow-xs" data-testid="review-unfinished">
        <div class="card-body p-4 gap-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-base font-bold m-0">
              Unfinished this week ({{ review().unfinished.length }})
            </h2>
            <button
              type="button"
              class="btn btn-outline btn-xs min-h-8"
              (click)="moveUnfinishedNextMonday()"
            >
              Move to next Monday
            </button>
          </div>
          <div class="flex flex-col gap-1.5 text-sm">
            @for (t of review().unfinished; track t.id) {
              <div class="flex items-center justify-between gap-2 py-1 border-t border-base-300 first-of-type:border-t-0">
                <span class="truncate">{{ t.title }}</span>
                <span class="text-xs opacity-65 flex-none">{{ t.date ? formatShort(t.date) : 'Anytime' }}</span>
              </div>
            }
          </div>
        </div>
      </section>
    }

    <!-- 7-Day Habit Scorecard -->
    @if (review().habitRows.length > 0) {
      <section class="card bg-base-100 border border-base-300 shadow-xs">
        <div class="card-body p-4 gap-2">
          <h2 class="text-base font-bold m-0">Habit scorecard</h2>
          <div class="overflow-x-auto">
            <table class="table table-xs w-full">
              <thead>
                <tr>
                  <th>Habit</th>
                  @for (d of review().dates; track d) {
                    <th class="text-center">{{ letterOf(d) }}</th>
                  }
                  <th class="text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                @for (row of review().habitRows; track row.habit.id) {
                  <tr>
                    <td class="font-medium">{{ row.habit.name }}</td>
                    @for (done of row.checks; track $index) {
                      <td class="text-center">{{ done ? '✓' : '·' }}</td>
                    }
                    <td class="text-right font-mono">{{ row.doneCount }}/7</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      </section>
    }

    <!-- Weekly Reflection -->
    <section class="card bg-base-100 border border-base-300 shadow-xs" data-testid="weekly-reflection">
      <div class="card-body p-4 gap-3">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-base font-bold m-0">Weekly reflection</h2>
          <span class="text-xs opacity-65" data-testid="reflection-status">{{ reflStatus() }}</span>
        </div>

        <label class="flex flex-col gap-1">
          <span class="text-xs opacity-75">What went well?</span>
          <textarea
            rows="2"
            class="textarea textarea-bordered w-full"
            placeholder="Highlights or wins from this week…"
            aria-label="What went well"
            [value]="wins()"
            (input)="onReflInput('wins', $event)"
            (blur)="flushRefl()"
          ></textarea>
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs opacity-75">What slipped and why?</span>
          <textarea
            rows="2"
            class="textarea textarea-bordered w-full"
            placeholder="Blockers or over-committed areas…"
            aria-label="What slipped and why"
            [value]="slipped()"
            (input)="onReflInput('slipped', $event)"
            (blur)="flushRefl()"
          ></textarea>
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs opacity-75">Top focus for next week</span>
          <textarea
            rows="2"
            class="textarea textarea-bordered w-full"
            placeholder="One clear priority for next week…"
            aria-label="Top focus for next week"
            [value]="nextFocus()"
            (input)="onReflInput('nextFocus', $event)"
            (blur)="flushRefl()"
          ></textarea>
        </label>
      </div>
    </section>
  `,
})
export class ReviewPageComponent {
  readonly state = inject(PlannerStateService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  readonly chartW = 560;
  readonly chartH = 190;
  readonly padL = 42;
  readonly padR = 12;
  readonly padT = 14;
  readonly padB = 24;

  readonly tip = signal<{ x: number; y: number; label: string; focusedMin: number; doneCount: number } | null>(null);
  readonly showAllFocusLog = signal(false);
  readonly wins = signal('');
  readonly slipped = signal('');
  readonly nextFocus = signal('');
  readonly reflStatus = signal('');

  private reflTimer: ReturnType<typeof setTimeout> | null = null;
  private loadedPlanId = '';
  private loadedRevision = -1;
  private lastSyncedRefl = { wins: '', slipped: '', nextFocus: '' };

  readonly planId = computed(() => weekPlanId(this.state.weekMonday()));
  readonly weekRangeLabel = computed(() => {
    const start = this.state.weekMonday();
    return `${shortDate(start)} – ${shortDate(addDays(start, 6))}`;
  });

  readonly streak = computed(() => planningStreak(this.state.tasks(), this.state.today()));

  readonly review = computed(() =>
    weeklyReview(
      this.state.tasks(),
      this.state.days(),
      this.state.weekMonday(),
      this.state.settings().habits,
    ),
  );

  readonly weekFocusLog = computed(() =>
    focusLogForDates(this.review().dates, this.state.days(), this.state.tasks()),
  );
  readonly visibleFocusLog = computed(() =>
    this.showAllFocusLog() ? this.weekFocusLog() : this.weekFocusLog().slice(0, 8),
  );

  readonly series = computed(() => {
    const weekEnd = addDays(this.state.weekMonday(), 6);
    const today = this.state.today();
    const endIso = weekEnd < today ? weekEnd : today;
    return focusSeries(this.state.days(), this.state.tasks(), endIso, 14);
  });

  readonly scale = computed(() => {
    let peak = 120;
    for (const p of this.series()) {
      peak = Math.max(peak, p.focusedMin);
    }
    return niceHourScale(peak);
  });

  readonly chartTicks = computed(() => {
    const { step, top } = this.scale();
    const plotH = this.chartH - this.padT - this.padB;
    const ticks: { y: number; label: string }[] = [];
    for (let v = 0; v <= top; v += step) {
      const y = this.padT + plotH * (1 - v / top);
      ticks.push({ y, label: formatDuration(v) });
    }
    return ticks;
  });

  readonly chartBars = computed(() => {
    const pts = this.series();
    const { top } = this.scale();
    const plotW = this.chartW - this.padL - this.padR;
    const plotH = this.chartH - this.padT - this.padB;
    const base = this.padT + plotH;
    const slotW = plotW / pts.length;
    const barW = Math.max(6, Math.min(20, slotW * 0.56));

    return pts.map((p, idx) => {
      const cx = this.padL + slotW * (idx + 0.5);
      const x = cx - barW / 2;
      const focusY = base - (p.focusedMin / top) * plotH;
      return {
        ...p,
        cx,
        label: shortDate(p.date).replace(/\s+/, ' '),
        showLabel: idx === 0 || idx === 6 || idx === pts.length - 1,
        focusPath: p.focusedMin > 0 ? barPath(x, base, focusY, barW, 3) : '',
      };
    });
  });

  constructor() {
    effect(() => {
      const id = this.planId();
      const rev = this.state.dataRevision();
      const refl = this.state.plans()[id]?.reflection;
      const nextRefl = {
        wins: refl?.wins ?? '',
        slipped: refl?.slipped ?? '',
        nextFocus: refl?.nextFocus ?? '',
      };
      if (id !== this.loadedPlanId || rev !== this.loadedRevision) {
        if (this.loadedPlanId && id !== this.loadedPlanId) {
          this.flushRefl();
        }
        this.loadedPlanId = id;
        this.loadedRevision = rev;
        this.lastSyncedRefl = nextRefl;
        this.wins.set(nextRefl.wins);
        this.slipped.set(nextRefl.slipped);
        this.nextFocus.set(nextRefl.nextFocus);
        this.reflStatus.set('');
      } else if (
        !this.reflTimer &&
        (nextRefl.wins !== this.lastSyncedRefl.wins ||
          nextRefl.slipped !== this.lastSyncedRefl.slipped ||
          nextRefl.nextFocus !== this.lastSyncedRefl.nextFocus) &&
        this.wins() === this.lastSyncedRefl.wins &&
        this.slipped() === this.lastSyncedRefl.slipped &&
        this.nextFocus() === this.lastSyncedRefl.nextFocus
      ) {
        this.lastSyncedRefl = nextRefl;
        this.wins.set(nextRefl.wins);
        this.slipped.set(nextRefl.slipped);
        this.nextFocus.set(nextRefl.nextFocus);
        this.reflStatus.set('');
      }
    });

    this.destroyRef.onDestroy(() => {
      this.flushRefl();
    });
  }

  formatDur(min: number): string {
    return formatDuration(min);
  }

  formatShort(iso: string): string {
    return shortDate(iso);
  }

  letterOf(iso: string): string {
    return dayLetter(iso);
  }

  shiftWeek(deltaDays: number): void {
    this.flushRefl();
    this.state.weekMonday.set(addDays(this.state.weekMonday(), deltaDays));
  }

  moveUnfinishedNextMonday(): void {
    const ids = this.review().unfinished.map(t => t.id);
    const target = addDays(mondayOf(this.state.weekMonday()), 7);
    void this.state.rolloverTasks(ids, target);
  }

  async copyWeeklySummary(): Promise<void> {
    const plan = this.state.plans()[this.planId()];
    const md = formatWeeklySummaryMarkdown(
      this.review(),
      this.weekFocusLog(),
      plan?.goals ?? [],
      plan?.reflection,
    );
    const ok = await copyTextToClipboard(md);
    this.toast.show(ok ? 'Copied weekly summary.' : 'Could not copy to clipboard.');
  }

  onChartPointer(event: PointerEvent): void {
    const svg = event.currentTarget as SVGSVGElement;
    const { x } = pointerIn(svg, event);
    const rect = svg.getBoundingClientRect();
    const ratio = rect.width > 0 ? this.chartW / rect.width : 1;
    const svgX = x * ratio;
    const plotW = this.chartW - this.padL - this.padR;
    const idx = Math.floor(((svgX - this.padL) / plotW) * this.series().length);
    const pt = this.series()[idx];
    if (!pt) {
      this.tip.set(null);
      return;
    }
    this.tip.set({
      x: Math.min(Math.max(8, x - 40), Math.max(8, rect.width - 170)),
      y: 8,
      label: shortDate(pt.date),
      focusedMin: pt.focusedMin,
      doneCount: pt.doneCount,
    });
  }

  onReflInput(field: 'wins' | 'slipped' | 'nextFocus', event: Event): void {
    const val = (event.target as HTMLTextAreaElement).value;
    if (field === 'wins') this.wins.set(val);
    else if (field === 'slipped') this.slipped.set(val);
    else this.nextFocus.set(val);
    this.reflStatus.set('Saving…');
    if (this.reflTimer) clearTimeout(this.reflTimer);
    const id = this.planId();
    this.reflTimer = setTimeout(() => {
      this.reflTimer = null;
      const payload = {
        wins: this.wins(),
        slipped: this.slipped(),
        nextFocus: this.nextFocus(),
      };
      this.lastSyncedRefl = payload;
      void this.state.saveReflection(id, payload).then(() => {
        if (this.loadedPlanId === id) this.reflStatus.set('Saved');
      });
    }, 400);
  }

  flushRefl(): void {
    if (!this.reflTimer) return;
    clearTimeout(this.reflTimer);
    this.reflTimer = null;
    const id = this.loadedPlanId || this.planId();
    const payload = {
      wins: this.wins(),
      slipped: this.slipped(),
      nextFocus: this.nextFocus(),
    };
    this.lastSyncedRefl = payload;
    void this.state.saveReflection(id, payload).then(() => {
      if (this.loadedPlanId === id) this.reflStatus.set('Saved');
    });
  }
}
