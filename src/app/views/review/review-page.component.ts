import { NgTemplateOutlet } from '@angular/common';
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
  type GoalTreeNode,
  addDays,
  findGoalSubtree,
  flattenGoalNodes,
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
  imports: [NgTemplateOutlet],
  template: `
    <div class="flex justify-center">
      <div class="inline-flex flex-wrap justify-center p-0.5 rounded-lg bg-base-200 border border-base-300 gap-0.5" role="tablist" aria-label="Review period">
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
          [class.btn-primary]="mode() === 'goals'"
          [class.btn-ghost]="mode() !== 'goals'"
          [attr.aria-selected]="'' + (mode() === 'goals')"
          data-testid="review-mode-goals"
          (click)="mode.set('goals')"
        >
          Goals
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
          @if (trend().prevWeeksWithTasks > 0) {
            <span
              class="text-[11px] leading-tight"
              [class.text-success]="trend().deltaCompletionPct > 0"
              [class.text-error]="trend().deltaCompletionPct < 0"
              [class.opacity-65]="trend().deltaCompletionPct === 0"
              data-testid="kpi-completion-delta"
            >
              {{ formatSignedPct(trend().deltaCompletionPct) }} vs 4w avg
            </span>
          }
        </div>
      </div>
      <div class="card bg-base-100 border border-base-300 shadow-xs">
        <div class="card-body p-3 gap-0.5">
          <span class="text-xs opacity-70">Focused</span>
          <b class="text-lg" data-testid="kpi-focused">{{ formatDur(review().focusedMin) }}</b>
          @if (trend().prevWeeksWithFocus > 0) {
            <span
              class="text-[11px] leading-tight"
              [class.text-success]="trend().deltaMin > 0"
              [class.text-error]="trend().deltaMin < 0"
              [class.opacity-65]="trend().deltaMin === 0"
              data-testid="kpi-focused-delta"
            >
              {{ formatSignedDuration(trend().deltaMin) }} vs 4w avg
            </span>
          }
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

    <!-- Peak-Hours Chart (28d) -->
    @if (peakHoursTotal() > 0) {
      <section class="card bg-base-100 border border-base-300 shadow-xs" data-testid="peak-hours-card">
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
                    <span class="opacity-60 font-normal">({{ b.window }})</span>
                  </span>
                  <span class="opacity-75 whitespace-nowrap">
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

    @if (review().stuck.length > 0) {
      <section class="card bg-base-100 border border-warning/50 shadow-xs" data-testid="review-stuck-tasks">
        <div class="card-body p-4 gap-2.5">
          <div class="flex flex-col gap-0.5">
            <h2 class="text-base font-bold m-0">
              Chronic rollovers ({{ review().stuck.length }})
            </h2>
            <p class="text-xs opacity-70 m-0">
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

    @if (staleBucket().length > 0) {
      <section class="card bg-base-100 border border-base-300 shadow-xs" data-testid="review-stale-bucket">
        <div class="card-body p-4 gap-2.5">
          <div class="flex flex-col gap-0.5">
            <h2 class="text-base font-bold m-0">
              Stale Bucket radar ({{ staleBucket().length }})
            </h2>
            <p class="text-xs opacity-70 m-0">
              Untouched for 14+ days — pull onto today or clear them out.
            </p>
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
    } @else if (mode() === 'goals') {
      <!-- Goals & Themes Subtree Explorer -->
      <div class="flex flex-col gap-3.5" data-testid="goals-tree-panel">
        <div class="text-center flex flex-col gap-0.5">
          <h1 class="text-xl font-bold tracking-tight m-0">Goal Tree</h1>
          <p class="text-xs opacity-70 m-0">
            Pick a theme or goal to see completed vs uncompleted subtrees and tasks.
          </p>
        </div>

        @if (flatGoals().length === 0) {
          <section class="card bg-base-100 border border-base-300 shadow-xs">
            <div class="card-body p-6 text-center gap-3 items-center">
              <p class="text-sm opacity-75 m-0">
                No goals or themes yet. Add Annual themes, Quarterly outcomes, or Monthly goals in one place.
              </p>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                data-testid="open-goal-builder-btn"
                (click)="state.openGoalBuilder({ annualGoalId: '__new__', focusField: 'annual' })"
              >
                + Add goal
              </button>
            </div>
          </section>
        } @else {
          <div class="flex justify-end">
            <button
              type="button"
              class="btn btn-primary btn-sm"
              data-testid="open-goal-builder-btn"
              (click)="state.openGoalBuilder({ annualGoalId: '__new__', focusField: 'annual' })"
            >
              + Add goal
            </button>
          </div>
          <!-- Selector, Filter & Summary -->
          <section class="card bg-base-100 border border-base-300 shadow-xs">
            <div class="card-body p-4 gap-3">
              <div class="flex flex-wrap items-end justify-between gap-2.5">
                <label class="flex flex-col gap-1 flex-1 min-w-[200px]">
                  <span class="text-xs opacity-75 font-medium">Goal or theme</span>
                  <select
                    class="select select-bordered select-sm w-full min-h-9"
                    aria-label="Choose a goal or theme"
                    data-testid="goal-tree-selector"
                    [value]="selectedGoalId()"
                    (change)="selectedGoalId.set(asValue($event))"
                  >
                    <option value="">All goals &amp; themes</option>
                    @for (entry of flatGoals(); track entry.node.goal.id) {
                      <option [value]="entry.node.goal.id">
                        {{ indentPrefix(entry.depth) }}{{ entry.node.periodLabel }}: {{ entry.node.goal.title }}
                      </option>
                    }
                  </select>
                </label>

                <div class="inline-flex p-0.5 rounded-lg bg-base-200 border border-base-300 gap-0.5 flex-none" role="group" aria-label="Filter subtree items">
                  <button
                    type="button"
                    class="btn btn-xs border-0"
                    [class.btn-primary]="treeFilter() === 'all'"
                    [class.btn-ghost]="treeFilter() !== 'all'"
                    [attr.aria-pressed]="'' + (treeFilter() === 'all')"
                    data-testid="goal-tree-filter-all"
                    (click)="treeFilter.set('all')"
                  >
                    All
                  </button>
                  <button
                    type="button"
                    class="btn btn-xs border-0"
                    [class.btn-primary]="treeFilter() === 'open'"
                    [class.btn-ghost]="treeFilter() !== 'open'"
                    [attr.aria-pressed]="'' + (treeFilter() === 'open')"
                    data-testid="goal-tree-filter-open"
                    (click)="treeFilter.set('open')"
                  >
                    Uncompleted
                  </button>
                  <button
                    type="button"
                    class="btn btn-xs border-0"
                    [class.btn-primary]="treeFilter() === 'done'"
                    [class.btn-ghost]="treeFilter() !== 'done'"
                    [attr.aria-pressed]="'' + (treeFilter() === 'done')"
                    data-testid="goal-tree-filter-done"
                    (click)="treeFilter.set('done')"
                  >
                    Completed
                  </button>
                </div>
              </div>

              <!-- Roll-up summary -->
              <div class="flex flex-col gap-1.5 pt-2 border-t border-base-300" data-testid="goal-tree-summary">
                <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span class="font-semibold">{{ treeSummary().completionPct }}% complete</span>
                  <span class="opacity-75">
                    {{ treeSummary().doneTasks }} done · {{ treeSummary().openTasks }} remaining tasks
                    · {{ treeSummary().doneGoals }}/{{ treeSummary().totalGoals }} goals
                    @if (treeSummary().focusMinutes > 0) {
                      · {{ formatDur(treeSummary().focusMinutes) }} focused
                    }
                  </span>
                </div>
                <div class="w-full h-2 rounded bg-base-200 overflow-hidden">
                  <div
                    class="h-full rounded transition-all bg-primary"
                    [style.width.%]="treeSummary().completionPct"
                  ></div>
                </div>
              </div>
            </div>
          </section>

          <!-- Subtree View -->
          <section class="card bg-base-100 border border-base-300 shadow-xs" data-testid="goal-subtree-view">
            <div class="card-body p-4 gap-3">
              @if (visibleRoots().length === 0) {
                <p class="text-sm opacity-70 m-0 text-center py-3">
                  No {{ treeFilter() === 'done' ? 'completed' : 'uncompleted' }} items in this subtree.
                </p>
              } @else {
                <div class="flex flex-col gap-3">
                  @for (root of visibleRoots(); track root.goal.id) {
                    <ng-container
                      [ngTemplateOutlet]="treeNodeTpl"
                      [ngTemplateOutletContext]="{ $implicit: root, depth: 0 }"
                    />
                  }
                </div>
              }
            </div>
          </section>

          <ng-template #treeNodeTpl let-node let-depth="depth">
            <div [class]="depth > 0 ? 'border-l-2 border-base-300 pl-3 ml-2 flex flex-col gap-1.5' : 'flex flex-col gap-1.5'">
              <div class="flex flex-wrap items-center gap-2 py-1">
                @if (hasExpandableChildren(node)) {
                  <button
                    type="button"
                    class="btn btn-ghost btn-xs w-6 h-6 min-h-0 px-0 flex-none"
                    [attr.aria-expanded]="'' + !isCollapsed(node.goal.id)"
                    [attr.aria-label]="(isCollapsed(node.goal.id) ? 'Expand ' : 'Collapse ') + node.goal.title"
                    (click)="toggleCollapse(node.goal.id)"
                  >
                    {{ isCollapsed(node.goal.id) ? '▸' : '▾' }}
                  </button>
                } @else {
                  <span class="w-6 flex-none"></span>
                }
                <input
                  type="checkbox"
                  class="checkbox checkbox-xs checkbox-primary flex-none"
                  [checked]="node.goal.done"
                  [attr.aria-label]="'Toggle goal ' + node.goal.title"
                  (change)="state.toggleGoal(node.planId, node.goal.id)"
                />
                <span class="badge badge-ghost badge-xs flex-none">{{ node.periodLabel }}</span>
                <span
                  class="text-sm font-semibold flex-1 min-w-0 break-words"
                  [class.line-through]="node.goal.done"
                  [class.opacity-60]="node.goal.done"
                >
                  {{ node.goal.title }}
                </span>
                <span class="text-[11px] opacity-70 whitespace-nowrap flex-none">
                  @if (node.totalTasks > 0) {
                    {{ node.doneTasks }}/{{ node.totalTasks }} done
                  } @else {
                    {{ node.goal.done ? 'Done' : 'Open' }}
                  }
                  @if (node.focusMinutes > 0) {
                    · {{ formatDur(node.focusMinutes) }}
                  }
                </span>
                @if (node.scope === 'year' || node.scope === 'quarter') {
                  <button
                    type="button"
                    class="btn btn-outline btn-xs flex-none"
                    data-testid="tree-add-subgoal-btn"
                    [attr.aria-label]="'Add sub-goal under ' + node.goal.title"
                    (click)="openBuilderForNode(node, 'subgoal')"
                  >
                    + Sub-goal
                  </button>
                }
                @if (node.scope !== 'week') {
                  <button
                    type="button"
                    class="btn btn-ghost btn-xs flex-none"
                    data-testid="tree-add-task-btn"
                    [attr.aria-label]="'Add task under ' + node.goal.title"
                    (click)="openBuilderForNode(node, 'task')"
                  >
                    + Task
                  </button>
                }
              </div>

              @if (!isCollapsed(node.goal.id)) {
                @for (child of filteredChildren(node); track child.goal.id) {
                  <ng-container
                    [ngTemplateOutlet]="treeNodeTpl"
                    [ngTemplateOutletContext]="{ $implicit: child, depth: depth + 1 }"
                  />
                }

                @if (filteredNodeTasks(node).length > 0) {
                  <div class="border-l-2 border-base-200 pl-3 ml-5 flex flex-col gap-1">
                    @for (t of filteredNodeTasks(node); track t.id) {
                      <div class="flex items-center gap-2 text-xs py-0.5">
                        <input
                          type="checkbox"
                          class="checkbox checkbox-xs checkbox-success flex-none"
                          [checked]="t.done"
                          [attr.aria-label]="'Toggle task ' + t.title"
                          (change)="state.toggleDone(t.id)"
                        />
                        <span
                          class="flex-1 min-w-0 break-words"
                          [class.line-through]="t.done"
                          [class.opacity-60]="t.done"
                        >
                          {{ t.title }}
                        </span>
                        <span class="badge badge-ghost badge-xs flex-none">
                          {{ t.date ? formatShort(t.date) : 'Bucket' }}
                        </span>
                      </div>
                    }
                  </div>
                }
              }
            </div>
          </ng-template>
        }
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
              <p class="text-xs opacity-70 m-0">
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
          <div class="card bg-base-100 border border-base-300 shadow-xs">
            <div class="card-body p-3 gap-0.5">
              <span class="text-xs opacity-70">Focused</span>
              <b class="text-lg" data-testid="year-kpi-focused">{{ formatDur(yearData().totalFocusedMin) }}</b>
            </div>
          </div>
          <div class="card bg-base-100 border border-base-300 shadow-xs">
            <div class="card-body p-3 gap-0.5">
              <span class="text-xs opacity-70">Focus sessions</span>
              <b class="text-lg" data-testid="year-kpi-sessions">{{ yearData().focusSessions }}</b>
            </div>
          </div>
          <div class="card bg-base-100 border border-base-300 shadow-xs">
            <div class="card-body p-3 gap-0.5">
              <span class="text-xs opacity-70">Tasks done</span>
              <b class="text-lg" data-testid="year-kpi-done">{{ yearData().completedTasks }}</b>
            </div>
          </div>
          <div class="card bg-base-100 border border-base-300 shadow-xs">
            <div class="card-body p-3 gap-0.5">
              <span class="text-xs opacity-70">Active days</span>
              <b class="text-lg" data-testid="year-kpi-days">{{ yearData().activeDays }}d</b>
            </div>
          </div>
        </div>

        <!-- Year Category Breakdown -->
        @if (yearData().categories.length > 0) {
          <section class="card bg-base-100 border border-base-300 shadow-xs">
            <div class="card-body p-4 gap-3">
              <h2 class="text-base font-bold m-0">Where your year went</h2>
              @for (cat of yearData().categories; track cat.id) {
                <div class="flex flex-col gap-1">
                  <div class="flex flex-wrap items-center justify-between gap-1 text-xs">
                    <span class="inline-flex items-center gap-1.5 font-medium">
                      <i class="cat-dot" [style.background]="'var(' + cat.colorVar + ')'"></i>
                      {{ cat.label }}
                    </span>
                    <span class="opacity-75">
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
          <section class="card bg-base-100 border border-base-300 shadow-xs">
            <div class="card-body p-4 gap-2">
              <h2 class="text-base font-bold m-0">Habit highlights</h2>
              @for (h of yearData().topHabits; track h.id) {
                <div class="flex items-center justify-between gap-2 text-sm py-1 border-t border-base-300 first-of-type:border-t-0">
                  <span class="font-medium truncate">{{ h.name }}</span>
                  <span class="text-xs opacity-75 whitespace-nowrap">
                    {{ h.daysDone }} days · 🔥 {{ h.longestStreak }}d best
                  </span>
                </div>
              }
            </div>
          </section>
        }

        <!-- New Year Bucket Triage -->
        <section class="card bg-base-100 border border-base-300 shadow-xs" data-testid="year-bucket-triage">
          <div class="card-body p-4 gap-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-base font-bold m-0">
                Clean slate: Bucket triage ({{ triageItems().length }})
              </h2>
              @if (yearData().staleBucketIds.size > 0) {
                <button
                  type="button"
                  class="btn btn-outline btn-xs"
                  (click)="triageStaleOnly.set(!triageStaleOnly())"
                >
                  {{ triageStaleOnly() ? 'Show all' : 'Stale 14d+ (' + yearData().staleBucketIds.size + ')' }}
                </button>
              }
            </div>
            @if (triageItems().length === 0) {
              <p class="text-sm opacity-75 m-0">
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
        <section class="card bg-base-100 border border-base-300 shadow-xs" data-testid="new-year-reset-goals">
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
                  <span class="flex-1 min-w-0 break-words" [class.line-through]="g.done" [class.opacity-60]="g.done">
                    {{ g.title }}
                  </span>
                  <button
                    type="button"
                    class="btn btn-ghost btn-xs opacity-65"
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
                  <span class="flex-1 min-w-0 break-words" [class.line-through]="g.done" [class.opacity-60]="g.done">
                    {{ g.title }}
                  </span>
                  <button
                    type="button"
                    class="btn btn-ghost btn-xs opacity-65"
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
    }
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

  readonly mode = signal<'week' | 'goals' | 'year'>('week');
  readonly selectedGoalId = signal('');
  readonly treeFilter = signal<'all' | 'open' | 'done'>('all');
  readonly collapsedGoalIds = signal<Set<string>>(new Set());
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
    staleBucketTasks(this.state.tasks(), this.state.days(), this.state.today(), 14),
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
    ),
  );
  readonly nextYear = computed(() => this.reviewYear() + 1);
  readonly nextYearPlanId = computed(() => yearPlanId(`${this.nextYear()}-01`));
  readonly nextQ1PlanId = computed(() => quarterPlanId(`${this.nextYear()}-01`));
  readonly nextYearGoals = computed(() => this.state.plans()[this.nextYearPlanId()]?.goals ?? []);
  readonly nextQ1Goals = computed(() => this.state.plans()[this.nextQ1PlanId()]?.goals ?? []);
  readonly flatGoals = computed(() => flattenGoalNodes(this.state.goalTree()));
  readonly activeTreeRoots = computed<GoalTreeNode[]>(() => {
    const roots = this.state.goalTree();
    const sel = this.selectedGoalId();
    if (!sel) return roots;
    const found = findGoalSubtree(roots, sel);
    return found ? [found] : roots;
  });
  readonly visibleRoots = computed(() =>
    this.activeTreeRoots().filter(n => this.nodeMatchesFilter(n)),
  );
  readonly treeSummary = computed(() => {
    let totalGoals = 0;
    let doneGoals = 0;
    let totalTasks = 0;
    let doneTasks = 0;
    let focusMinutes = 0;
    for (const r of this.activeTreeRoots()) {
      totalGoals += r.totalGoals;
      doneGoals += r.doneGoals;
      totalTasks += r.totalTasks;
      doneTasks += r.doneTasks;
      focusMinutes += r.focusMinutes;
    }
    const openTasks = Math.max(0, totalTasks - doneTasks);
    const completionPct =
      totalTasks > 0
        ? Math.round((doneTasks / totalTasks) * 100)
        : totalGoals > 0
          ? Math.round((doneGoals / totalGoals) * 100)
          : 0;
    return { totalGoals, doneGoals, totalTasks, doneTasks, openTasks, focusMinutes, completionPct };
  });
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

  openBuilderForNode(node: GoalTreeNode, action: 'subgoal' | 'task'): void {
    const metaById = new Map<string, { planId: string; parentGoalId?: string | null }>();
    for (const plan of Object.values(this.state.plans())) {
      for (const g of plan.goals ?? []) {
        metaById.set(g.id, { planId: plan.id, parentGoalId: g.parentGoalId });
      }
    }

    let year = yearOf(this.state.today());
    let quarter: 1 | 2 | 3 | 4 = 1;
    let month = Number(this.state.today().slice(5, 7));
    let annualGoalId = '';
    let quarterGoalId = '';
    let monthGoalId = '';

    let cursor: string | null | undefined = node.goal.id;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const info = metaById.get(cursor);
      if (!info) break;
      const pid = info.planId;
      if (pid.startsWith('Y:')) {
        year = Number(pid.slice(2));
        annualGoalId = cursor;
      } else if (pid.startsWith('Q:')) {
        year = Number(pid.slice(2, 6));
        quarter = Number(pid.slice(8, 9)) as 1 | 2 | 3 | 4;
        month = (quarter - 1) * 3 + 1;
        quarterGoalId = cursor;
      } else if (pid.startsWith('M:')) {
        year = Number(pid.slice(2, 6));
        month = Number(pid.slice(7, 9));
        quarter = (Math.floor((month - 1) / 3) + 1) as 1 | 2 | 3 | 4;
        monthGoalId = cursor;
      }
      cursor = info.parentGoalId;
    }

    if (action === 'subgoal') {
      if (node.scope === 'year') {
        this.state.openGoalBuilder({
          year,
          quarter,
          month,
          annualGoalId,
          quarterGoalId: '__new__',
          focusField: 'quarter',
        });
      } else {
        this.state.openGoalBuilder({
          year,
          quarter,
          month,
          annualGoalId,
          quarterGoalId,
          monthGoalId: '__new__',
          focusField: 'month',
        });
      }
    } else {
      this.state.openGoalBuilder({
        year,
        quarter,
        month,
        annualGoalId,
        quarterGoalId,
        monthGoalId,
        focusField: 'tasks',
      });
    }
  }

  indentPrefix(depth: number): string {
    return depth > 0 ? `${'— '.repeat(depth)}` : '';
  }

  hasExpandableChildren(node: GoalTreeNode): boolean {
    return node.children.length > 0 || node.tasks.length > 0;
  }

  isCollapsed(goalId: string): boolean {
    return this.collapsedGoalIds().has(goalId);
  }

  toggleCollapse(goalId: string): void {
    this.collapsedGoalIds.update(prev => {
      const next = new Set(prev);
      if (next.has(goalId)) next.delete(goalId);
      else next.add(goalId);
      return next;
    });
  }

  filteredNodeTasks(node: GoalTreeNode) {
    const f = this.treeFilter();
    if (f === 'done') return node.completedTasks;
    if (f === 'open') return node.openTasks;
    return [...node.openTasks, ...node.completedTasks];
  }

  filteredChildren(node: GoalTreeNode): GoalTreeNode[] {
    return node.children.filter(c => this.nodeMatchesFilter(c));
  }

  private nodeMatchesFilter(node: GoalTreeNode): boolean {
    const f = this.treeFilter();
    if (f === 'all') return true;
    const goalMatch = f === 'done' ? node.goal.done : !node.goal.done;
    const taskMatch = f === 'done' ? node.completedTasks.length > 0 : node.openTasks.length > 0;
    return goalMatch || taskMatch || node.children.some(c => this.nodeMatchesFilter(c));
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
