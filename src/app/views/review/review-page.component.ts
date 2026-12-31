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
  focusTimeOfDay,
  formatDuration,
  formatWeeklySummaryMarkdown,
  formatYearReviewMarkdown,
  mondayOf,
  niceHourScale,
  planningStreak,
  quarterPlanId,
  staleBucketTasks,
  weekPlanId,
  weeklyFocusTrend,
  weeklyReview,
  yearOf,
  yearPlanId,
  yearReview,
} from '../../domain/logic';
import { copyTextToClipboard } from '../../services/clipboard';
import { PlannerStateService } from '../../services/planner-state.service';

const MONTH_SHORT_FMT = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' });

@Component({
  selector: 'dp-review-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex justify-center">
      <div class="inline-flex p-0.5 rounded-lg bg-base-200 border border-base-300 gap-0.5" role="tablist" aria-label="Review period">
        <button
          type="button"
          role="tab"
          class="btn btn-sm border-0"
          [class.btn-primary]="mode() === 'week'"
          [class.btn-ghost]="mode() !== 'week'"
          [attr.aria-selected]="'' + (mode() === 'week')"
          data-testid="review-mode-weekly"
          (click)="mode.set('week')"
        >
          Weekly
        </button>
        <button
          type="button"
          role="tab"
          class="btn btn-sm border-0"
          [class.btn-primary]="mode() === 'year'"
          [class.btn-ghost]="mode() !== 'year'"
          [attr.aria-selected]="'' + (mode() === 'year')"
          data-testid="review-mode-year"
          (click)="mode.set('year')"
        >
          Year in Review
        </button>
      </div>
    </div>

    @if (mode() === 'week') {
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
        <p class="text-xs muted m-0">{{ weekRangeLabel() }}</p>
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

    <section class="card bg-base-100 border border-base-300" data-testid="review-takeaway">
      <div class="card-body p-4 gap-1">
        <h2 class="text-base font-bold m-0">{{ takeaway().headline }}</h2>
        @if (takeaway().detail) {
          <p class="text-sm m-0">{{ takeaway().detail }}</p>
        }
      </div>
    </section>

    <!-- KPI Grid -->
    <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
      <div class="card bg-base-100 border border-base-300">
        <div class="card-body p-3 gap-0.5">
          <span class="text-xs muted">Streak</span>
          <b class="text-lg" data-testid="kpi-streak">{{ streak() }}d</b>
        </div>
      </div>
      <div class="card bg-base-100 border border-base-300">
        <div class="card-body p-3 gap-0.5">
          <span class="text-xs muted">Completion</span>
          <b class="text-lg" data-testid="kpi-completion">{{ review().completionPct }}%</b>
          @if (trend().prevWeeksWithTasks > 0) {
            <span
              class="text-xs leading-tight"
              [class.text-success]="trend().deltaCompletionPct > 0"
              [class.text-error]="trend().deltaCompletionPct < 0"
              [class.muted]="trend().deltaCompletionPct === 0"
              data-testid="kpi-completion-delta"
            >
              {{ formatSignedPct(trend().deltaCompletionPct) }} vs 4w avg
            </span>
          }
        </div>
      </div>
      <div class="card bg-base-100 border border-base-300">
        <div class="card-body p-3 gap-0.5">
          <span class="text-xs muted">Focused</span>
          <b class="text-lg" data-testid="kpi-focused">{{ formatDur(review().focusedMin) }}</b>
          @if (trend().prevWeeksWithFocus > 0) {
            <span
              class="text-xs leading-tight"
              [class.text-success]="trend().deltaMin > 0"
              [class.text-error]="trend().deltaMin < 0"
              [class.muted]="trend().deltaMin === 0"
              data-testid="kpi-focused-delta"
            >
              {{ formatSignedDuration(trend().deltaMin) }} vs 4w avg
            </span>
          }
        </div>
      </div>
      <div class="card bg-base-100 border border-base-300">
        <div class="card-body p-3 gap-0.5">
          <span class="text-xs muted">Habits</span>
          <b class="text-lg" data-testid="kpi-habits">{{ review().habitPct }}%</b>
        </div>
      </div>
    </div>

    <!-- Weekly Review 2-column workspace -->
    <div class="review-grid">
      <div class="review-col">
    <!-- Weekly Reflection -->
    <section class="card bg-base-100 border border-base-300" data-testid="weekly-reflection">
      <div class="card-body p-4 gap-3">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-base font-bold m-0">Weekly reflection</h2>
          <span class="text-xs muted" data-testid="reflection-status">{{ reflStatus() }}</span>
        </div>

        <label class="flex flex-col gap-1">
          <span class="text-xs muted">What went well?</span>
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
          <span class="text-xs muted">What slipped and why?</span>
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
          <span class="text-xs muted">Top focus for next week</span>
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
    @if (review().stuck.length > 0) {
      <section class="card bg-base-100 border border-warning/50" data-testid="review-stuck-tasks">
        <div class="card-body p-4 gap-2.5">
          <div class="flex flex-col gap-0.5">
            <h2 class="text-base font-bold m-0">
              Chronic rollovers ({{ review().stuck.length }})
            </h2>
            <p class="text-xs muted m-0">
              Rolled over 3+ times — break into a smaller step, park in Bucket, or drop.
            </p>
          </div>
          <div class="flex flex-col gap-1.5 text-sm">
            @for (t of review().stuck; track t.id) {
              <div class="flex flex-wrap items-center justify-between gap-2 py-1.5 border-t border-base-300 first-of-type:border-t-0">
                <div class="flex items-center gap-2 min-w-0 flex-1">
                  <span class="truncate font-medium">{{ t.title }}</span>
                  <span class="badge badge-warning badge-xs flex-none">↻ {{ t.rolloverCount }}</span>
                </div>
                <div class="flex items-center gap-1 flex-none">
                  @if (!t.sourceTaskId) {
                    <button
                      type="button"
                      class="btn btn-outline btn-xs"
                      (click)="state.returnToBucket(t.id)"
                    >
                      → Bucket
                    </button>
                  }
                  <button
                    type="button"
                    class="btn btn-ghost btn-xs text-error"
                    (click)="state.deleteTask(t.id)"
                  >
                    Drop
                  </button>
                </div>
              </div>
            }
          </div>
        </div>
      </section>
    }

    @if (review().unfinished.length > 0) {
      <section class="card bg-base-100 border border-base-300" data-testid="review-unfinished">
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
                <span class="text-xs muted flex-none">{{ t.date ? formatShort(t.date) : 'Anytime' }}</span>
              </div>
            }
          </div>
        </div>
      </section>
    }

    @if (staleBucket().length > 0) {
      <section class="card bg-base-100 border border-base-300" data-testid="review-stale-bucket">
        <div class="card-body p-4 gap-2.5">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="flex flex-col gap-0.5 min-w-0 flex-1">
              <h2 class="text-base font-bold m-0">
                Stale Bucket radar ({{ staleBucket().length }})
              </h2>
              <p class="text-xs muted m-0">
                Untouched for 14+ days — pull onto today or clear them out.
              </p>
            </div>
            <button
              type="button"
              class="btn btn-outline btn-xs flex-none"
              data-testid="review-triage-stale-btn"
              (click)="openBucketTriage(true)"
            >
              Triage full board
            </button>
          </div>
          <div class="flex flex-col gap-1.5 text-sm">
            @for (item of staleBucket().slice(0, 6); track item.task.id) {
              <div class="flex flex-wrap items-center justify-between gap-2 py-1.5 border-t border-base-300 first-of-type:border-t-0">
                <div class="flex items-center gap-2 min-w-0 flex-1">
                  <span class="truncate font-medium">{{ item.task.title }}</span>
                  <span class="badge badge-ghost badge-xs flex-none">{{ item.daysIdle }}d idle</span>
                </div>
                <div class="flex items-center gap-1 flex-none">
                  <button
                    type="button"
                    class="btn btn-outline btn-xs"
                    (click)="state.pullToDate(item.task.id, state.today())"
                  >
                    Pull to today
                  </button>
                  <button
                    type="button"
                    class="btn btn-ghost btn-xs text-error"
                    (click)="state.deleteTask(item.task.id)"
                  >
                    Drop
                  </button>
                </div>
              </div>
            }
          </div>
        </div>
      </section>
    }

    <button
      type="button"
      class="review-details-toggle btn btn-outline btn-sm self-center"
      data-testid="review-details-toggle"
      [attr.aria-expanded]="'' + detailsOpen()"
      (click)="detailsOpen.set(!detailsOpen())"
    >
      {{ detailsOpen() ? 'Hide details' : 'Show charts and focus log' }}
    </button>
      </div>

      <div
        class="review-col review-details-col"
        [class.is-collapsed]="!detailsOpen()"
        data-testid="review-details-col"
      >
    <!-- 14-Day SVG Focus Chart -->
    <section class="card bg-base-100 border border-base-300">
      <div class="card-body p-4 gap-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-base font-bold m-0">14-day focus</h2>
          <div class="flex flex-wrap items-center gap-3 text-xs muted">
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

    <!-- Peak-Hours Chart (28d) -->
    @if (peakHoursTotal() > 0) {
      <section class="card bg-base-100 border border-base-300" data-testid="peak-hours-card">
        <div class="card-body p-4 gap-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-base font-bold m-0">When you actually focus (28d)</h2>
            @if (topPeakBucket(); as peak) {
              <span class="badge badge-primary badge-outline badge-sm font-medium" data-testid="peak-hours-badge">
                Peak: {{ peak.label }} ({{ peak.pct }}%)
              </span>
            }
          </div>
          <div class="flex flex-col gap-2.5">
            @for (b of peakHours(); track b.id) {
              <div class="flex flex-col gap-1">
                <div class="flex items-center justify-between gap-2 text-xs">
                  <span class="font-medium">
                    {{ b.label }}
                    <span class="muted font-normal">({{ b.window }})</span>
                  </span>
                  <span class="muted whitespace-nowrap">
                    {{ formatDur(b.minutes) }} · {{ b.pct }}%
                  </span>
                </div>
                <div class="w-full h-2.5 rounded bg-base-200 overflow-hidden">
                  <div
                    class="h-full rounded transition-all"
                    [style.width.%]="b.pct"
                    [style.background]="b.id === topPeakBucket()?.id ? 'var(--dp-focus)' : 'color-mix(in srgb, var(--dp-focus) 55%, transparent)'"
                  ></div>
                </div>
              </div>
            }
          </div>
        </div>
      </section>
    }

    <!-- Category Breakdown (progress bar reflects completion %) -->
    @if (review().categories.length > 0) {
      <section class="card bg-base-100 border border-base-300" data-testid="category-breakdown">
        <div class="card-body p-4 gap-3">
          <h2 class="text-base font-bold m-0">By category</h2>
          @for (cat of review().categories; track cat.id) {
            <div class="flex flex-col gap-1">
              <div class="flex items-center justify-between text-xs">
                <span class="inline-flex items-center gap-1.5 font-medium">
                  <i class="cat-dot" [style.background]="'var(' + cat.colorVar + ')'"></i>
                  {{ cat.label }}
                </span>
                <span class="muted">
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

    <!-- 7-Day Habit Scorecard -->
    @if (review().habitRows.length > 0) {
      <section class="card bg-base-100 border border-base-300">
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
                    <td class="text-right font-mono" [class.text-success]="row.met" [class.font-bold]="row.met">
                      {{ row.doneCount }}/{{ row.targetPerWeek }}@if (row.met) { ✓ }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      </section>
    }

    <!-- Focus log -->
    @if (weekFocusLog().length > 0) {
      <section class="card bg-base-100 border border-base-300" data-testid="review-focus-log">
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
                  <span class="font-mono muted flex-none pt-0.5">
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
                      <div class="muted break-words">{{ entry.taskTitle }}</div>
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
      </div>
    </div>
    } @else {
      <!-- Year in Review & New Year Reset -->
      <div class="flex flex-col gap-3.5" data-testid="year-review-panel">
        <div class="flex items-center justify-center gap-3">
          <button
            type="button"
            class="btn btn-outline btn-xs min-h-8 w-8 px-0"
            aria-label="Previous review year"
            (click)="shiftYear(-1)"
          >
            ←
          </button>
          <div class="text-center min-w-0">
            <h1 class="text-xl font-bold tracking-tight m-0">{{ reviewYear() }} Year in Review</h1>
            @if (yearData().bestMonth; as bm) {
              <p class="text-xs muted m-0">
                Best month: {{ formatMonthLabel(bm.ym) }} ({{ formatDur(bm.focusedMin) }} focused)
              </p>
            }
          </div>
          <button
            type="button"
            class="btn btn-outline btn-xs min-h-8 w-8 px-0"
            aria-label="Next review year"
            (click)="shiftYear(1)"
          >
            →
          </button>
        </div>

        <div class="flex justify-center">
          <button
            type="button"
            class="btn btn-outline btn-xs min-h-8"
            data-testid="copy-year-summary-btn"
            (click)="copyYearSummary()"
          >
            Copy year summary
          </button>
        </div>

        <!-- Year KPI Grid -->
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div class="card bg-base-100 border border-base-300">
            <div class="card-body p-3 gap-0.5">
              <span class="text-xs muted">Focused</span>
              <b class="text-lg" data-testid="year-kpi-focused">{{ formatDur(yearData().totalFocusedMin) }}</b>
            </div>
          </div>
          <div class="card bg-base-100 border border-base-300">
            <div class="card-body p-3 gap-0.5">
              <span class="text-xs muted">Focus sessions</span>
              <b class="text-lg" data-testid="year-kpi-sessions">{{ yearData().focusSessions }}</b>
            </div>
          </div>
          <div class="card bg-base-100 border border-base-300">
            <div class="card-body p-3 gap-0.5">
              <span class="text-xs muted">Tasks done</span>
              <b class="text-lg" data-testid="year-kpi-done">{{ yearData().completedTasks }}</b>
            </div>
          </div>
          <div class="card bg-base-100 border border-base-300">
            <div class="card-body p-3 gap-0.5">
              <span class="text-xs muted">Active days</span>
              <b class="text-lg" data-testid="year-kpi-days">{{ yearData().activeDays }}d</b>
            </div>
          </div>
        </div>

        <div class="review-grid">
          <div class="review-col">
        <!-- Year Category Breakdown -->
        @if (yearData().categories.length > 0) {
          <section class="card bg-base-100 border border-base-300">
            <div class="card-body p-4 gap-3">
              <h2 class="text-base font-bold m-0">Where your year went</h2>
              @for (cat of yearData().categories; track cat.id) {
                <div class="flex flex-col gap-1">
                  <div class="flex flex-wrap items-center justify-between gap-1 text-xs">
                    <span class="inline-flex items-center gap-1.5 font-medium">
                      <i class="cat-dot" [style.background]="'var(' + cat.colorVar + ')'"></i>
                      {{ cat.label }}
                    </span>
                    <span class="muted">
                      {{ cat.doneTasks }} done
                      @if (cat.focusedMin > 0) {
                        · {{ formatDur(cat.focusedMin) }} focused
                      }
                    </span>
                  </div>
                  <div class="w-full h-2 rounded bg-base-200 overflow-hidden">
                    <div
                      class="h-full rounded transition-all"
                      [style.width.%]="yearCategoryPct(cat)"
                      [style.background]="'var(' + cat.colorVar + ')'"
                    ></div>
                  </div>
                </div>
              }
            </div>
          </section>
        }

        <!-- Habit Highlights -->
        @if (yearData().topHabits.length > 0) {
          <section class="card bg-base-100 border border-base-300">
            <div class="card-body p-4 gap-2">
              <h2 class="text-base font-bold m-0">Habit highlights</h2>
              @for (h of yearData().topHabits; track h.id) {
                <div class="flex items-center justify-between gap-2 text-sm py-1 border-t border-base-300 first-of-type:border-t-0">
                  <span class="font-medium truncate">{{ h.name }}</span>
                  <span class="text-xs muted whitespace-nowrap">
                    {{ h.daysDone }} days, best streak {{ h.longestStreak }}
                  </span>
                </div>
              }
            </div>
          </section>
        }
          </div>

          <div class="review-col">
        <!-- New Year Bucket Triage -->
        <section class="card bg-base-100 border border-base-300" data-testid="year-bucket-triage">
          <div class="card-body p-4 gap-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold m-0">
                Clean slate: Bucket triage ({{ triageItems().length }})
              </h2>
              <div class="flex flex-wrap items-center gap-1.5">
                @if (yearData().staleBucketIds.size > 0) {
                  <button
                    type="button"
                    class="btn btn-outline btn-xs"
                    (click)="triageStaleOnly.set(!triageStaleOnly())"
                  >
                    {{ triageStaleOnly() ? 'Show all' : 'Stale 14d+ (' + yearData().staleBucketIds.size + ')' }}
                  </button>
                }
                <button
                  type="button"
                  class="btn btn-outline btn-xs"
                  data-testid="year-triage-board-btn"
                  (click)="openBucketTriage(triageStaleOnly())"
                >
                  Full board
                </button>
              </div>
            </div>
            @if (triageItems().length === 0) {
              <p class="text-sm muted m-0">
                Bucket is clean and ready for {{ nextYear() }}.
              </p>
            } @else {
              <div class="flex flex-col gap-2">
                @for (t of triageItems(); track t.id) {
                  <div class="flex flex-wrap items-center justify-between gap-2 py-1.5 border-t border-base-300 first-of-type:border-t-0">
                    <div class="flex items-center gap-2 min-w-0 flex-1">
                      <span class="text-sm font-medium break-words">{{ t.title }}</span>
                      @if (yearData().staleBucketIds.has(t.id)) {
                        <span class="badge badge-warning badge-outline badge-xs flex-none">Stale</span>
                      }
                    </div>
                    <div class="flex items-center gap-1 flex-none">
                      <button
                        type="button"
                        class="btn btn-outline btn-xs"
                        (click)="keepBucketTask(t.id)"
                      >
                        Keep
                      </button>
                      <button
                        type="button"
                        class="btn btn-outline btn-success btn-xs"
                        (click)="state.toggleDone(t.id)"
                      >
                        Done
                      </button>
                      <button
                        type="button"
                        class="btn btn-ghost btn-xs text-error"
                        (click)="state.deleteTask(t.id)"
                      >
                        Drop
                      </button>
                    </div>
                  </div>
                }
              </div>
            }
          </div>
        </section>

        <!-- Next Year Planning -->
        <section class="card bg-base-100 border border-base-300" data-testid="new-year-reset-goals">
          <div class="card-body p-4 gap-4">
            <h2 class="text-base font-bold m-0">Set up {{ nextYear() }}</h2>

            <div class="flex flex-col gap-2">
              <h3 class="text-sm font-semibold m-0">{{ nextYear() }} Annual themes</h3>
              @for (g of nextYearGoals(); track g.id) {
                <div class="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    class="checkbox checkbox-sm checkbox-primary flex-none"
                    [checked]="g.done"
                    (change)="state.toggleGoal(nextYearPlanId(), g.id)"
                  />
                  <span class="flex-1 min-w-0 break-words" [class.line-through]="g.done" [class.muted]="g.done">
                    {{ g.title }}
                  </span>
                  <button
                    type="button"
                    class="btn btn-ghost btn-xs muted"
                    (click)="state.deleteGoal(nextYearPlanId(), g.id)"
                  >
                    ×
                  </button>
                </div>
              }
              <form class="flex gap-2" (submit)="addNextYearGoal($event)">
                <input
                  type="text"
                  class="input input-bordered input-sm flex-1 min-w-0 min-h-10"
                  [placeholder]="'Add a ' + nextYear() + ' theme…'"
                  aria-label="New next-year theme"
                  [value]="nextYearGoalDraft()"
                  (input)="nextYearGoalDraft.set(asValue($event))"
                />
                <button type="submit" class="btn btn-outline btn-sm min-h-10 flex-none">Add</button>
              </form>
            </div>

            <div class="flex flex-col gap-2 pt-3 border-t border-base-300">
              <h3 class="text-sm font-semibold m-0">Q1 {{ nextYear() }} outcomes</h3>
              @for (g of nextQ1Goals(); track g.id) {
                <div class="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    class="checkbox checkbox-sm checkbox-primary flex-none"
                    [checked]="g.done"
                    (change)="state.toggleGoal(nextQ1PlanId(), g.id)"
                  />
                  <span class="flex-1 min-w-0 break-words" [class.line-through]="g.done" [class.muted]="g.done">
                    {{ g.title }}
                  </span>
                  <button
                    type="button"
                    class="btn btn-ghost btn-xs muted"
                    (click)="state.deleteGoal(nextQ1PlanId(), g.id)"
                  >
                    ×
                  </button>
                </div>
              }
              <form class="flex flex-wrap gap-2" (submit)="addNextQ1Goal($event)">
                <input
                  type="text"
                  class="input input-bordered input-sm flex-1 min-w-[140px] min-h-10"
                  [placeholder]="'Add a Q1 ' + nextYear() + ' outcome…'"
                  aria-label="New next-year Q1 outcome"
                  [value]="nextQ1GoalDraft()"
                  (input)="nextQ1GoalDraft.set(asValue($event))"
                />
                @if (nextYearGoals().length > 0) {
                  <select
                    class="select select-bordered select-sm min-h-10 max-w-[180px]"
                    aria-label="Parent next-year theme"
                    [value]="nextQ1ParentId()"
                    (change)="nextQ1ParentId.set(asValue($event))"
                  >
                    <option value="">No theme</option>
                    @for (yg of nextYearGoals(); track yg.id) {
                      <option [value]="yg.id">{{ yg.title }}</option>
                    }
                  </select>
                }
                <button type="submit" class="btn btn-outline btn-sm min-h-10 flex-none">Add</button>
              </form>
            </div>
          </div>
        </section>
          </div>
        </div>
      </div>
    }
  `,
})
export class ReviewPageComponent {
  readonly state = inject(PlannerStateService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  readonly detailsOpen = signal(false);
  /** One sentence worth remembering, plus the most useful thing to act on. */
  readonly takeaway = computed(() => {
    const r = this.review();
    const total = r.categories.reduce((n, c) => n + c.totalTasks, 0);
    const done = r.categories.reduce((n, c) => n + c.doneTasks, 0);
    if (total === 0) {
      return { headline: 'Nothing was planned this week.', detail: 'Add a few tasks and this page will show how it went.' };
    }
    const focus = r.focusedMin > 0 ? ` and focused for ${formatDuration(r.focusedMin)}` : '';
    const headline = `You finished ${done} of ${total} ${total === 1 ? 'task' : 'tasks'}${focus}.`;
    const stuck = r.stuck[0];
    const peak = this.topPeakBucket();
    const detail = stuck
      ? `“${stuck.title}” has rolled over ${stuck.rolloverCount} times. Decide what to do with it below.`
      : peak
        ? `You focus most in the ${peak.label.toLowerCase()}. Protect that time next week.`
        : '';
    return { headline, detail };
  });

  readonly chartW = 560;
  readonly chartH = 190;
  readonly padL = 42;
  readonly padR = 12;
  readonly padT = 14;
  readonly padB = 24;

  readonly mode = signal<'week' | 'year'>('week');
  readonly reviewYear = signal(yearOf(this.state.today()));
  readonly keptBucketIds = signal<Set<string>>(new Set());
  readonly triageStaleOnly = signal(false);
  readonly nextYearGoalDraft = signal('');
  readonly nextQ1GoalDraft = signal('');
  readonly nextQ1ParentId = signal('');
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

  readonly trend = computed(() =>
    weeklyFocusTrend(
      this.state.tasks(),
      this.state.days(),
      this.state.weekMonday(),
      this.state.settings().habits,
    ),
  );

  readonly peakHours = computed(() => {
    const weekEnd = addDays(this.state.weekMonday(), 6);
    const today = this.state.today();
    const endIso = weekEnd < today ? weekEnd : today;
    return focusTimeOfDay(this.state.days(), endIso, 28);
  });

  readonly peakHoursTotal = computed(() =>
    this.peakHours().reduce((sum, b) => sum + b.minutes, 0),
  );

  readonly topPeakBucket = computed(() => {
    let best: ReturnType<typeof this.peakHours>[number] | null = null;
    for (const b of this.peakHours()) {
      if (b.minutes > 0 && (!best || b.minutes > best.minutes)) {
        best = b;
      }
    }
    return best;
  });

  readonly staleBucket = computed(() =>
    staleBucketTasks(
      this.state.tasks(),
      this.state.days(),
      this.state.today(),
      14,
      this.state.plans(),
    ),
  );

  readonly weekFocusLog = computed(() =>
    focusLogForDates(this.review().dates, this.state.days(), this.state.tasks()),
  );
  readonly visibleFocusLog = computed(() =>
    this.showAllFocusLog() ? this.weekFocusLog() : this.weekFocusLog().slice(0, 8),
  );

  readonly yearData = computed(() =>
    yearReview(
      this.state.tasks(),
      this.state.days(),
      this.state.settings().habits,
      this.reviewYear(),
      this.state.today(),
      this.state.plans(),
    ),
  );
  readonly nextYear = computed(() => this.reviewYear() + 1);
  readonly nextYearPlanId = computed(() => yearPlanId(`${this.nextYear()}-01`));
  readonly nextQ1PlanId = computed(() => quarterPlanId(`${this.nextYear()}-01`));
  readonly nextYearGoals = computed(() => this.state.plans()[this.nextYearPlanId()]?.goals ?? []);
  readonly nextQ1Goals = computed(() => this.state.plans()[this.nextQ1PlanId()]?.goals ?? []);
  readonly triageItems = computed(() => {
    const kept = this.keptBucketIds();
    const stale = this.yearData().staleBucketIds;
    return this.state
      .bucket()
      .filter(t => !kept.has(t.id) && (!this.triageStaleOnly() || stale.has(t.id)));
  });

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

  formatSignedDuration(deltaMin: number): string {
    if (deltaMin === 0) return '0m';
    return `${deltaMin > 0 ? '+' : '−'}${formatDuration(Math.abs(deltaMin))}`;
  }

  formatSignedPct(deltaPct: number): string {
    if (deltaPct === 0) return '0%';
    return `${deltaPct > 0 ? '+' : '−'}${Math.abs(deltaPct)}%`;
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

  asValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  shiftYear(delta: number): void {
    this.reviewYear.update(y => y + delta);
    this.keptBucketIds.set(new Set());
  }

  formatMonthLabel(ym: string): string {
    const [y, m] = ym.split('-').map(Number);
    return MONTH_SHORT_FMT.format(new Date(y, m - 1, 1, 12));
  }

  yearCategoryPct(cat: { doneTasks: number; focusedMin: number }): number {
    const cats = this.yearData().categories;
    const hasFocus = cats.some(c => c.focusedMin > 0);
    const val = hasFocus ? cat.focusedMin : cat.doneTasks;
    const max = Math.max(1, ...cats.map(c => (hasFocus ? c.focusedMin : c.doneTasks)));
    return Math.round((val / max) * 100);
  }

  keepBucketTask(id: string): void {
    this.keptBucketIds.update(prev => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }

  openBucketTriage(staleOnly: boolean): void {
    this.state.openKickoff({
      date: this.state.today(),
      title: 'Bucket Triage',
      quickFilter: staleOnly ? 'stale' : 'all',
      initialPane: 'buckets',
    });
  }

  async addNextYearGoal(event: Event): Promise<void> {
    event.preventDefault();
    const val = this.nextYearGoalDraft().trim();
    if (!val) return;
    await this.state.addGoal(this.nextYearPlanId(), val);
    this.nextYearGoalDraft.set('');
  }

  async addNextQ1Goal(event: Event): Promise<void> {
    event.preventDefault();
    const val = this.nextQ1GoalDraft().trim();
    if (!val) return;
    await this.state.addGoal(this.nextQ1PlanId(), val, this.nextQ1ParentId() || null);
    this.nextQ1GoalDraft.set('');
    this.nextQ1ParentId.set('');
  }

  async copyYearSummary(): Promise<void> {
    const md = formatYearReviewMarkdown(
      this.yearData(),
      this.nextYearGoals(),
      this.nextQ1Goals(),
    );
    const ok = await copyTextToClipboard(md);
    this.toast.show(ok ? 'Copied year-in-review summary.' : 'Could not copy to clipboard.');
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
