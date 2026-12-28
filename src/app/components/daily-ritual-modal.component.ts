import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { FocusTrapDirective } from './focus-trap.directive';
import { dayLetter, longDate, shortDate } from '../kit/dates';
import {
  type UpcomingBucketItem,
  addDays,
  bucketTasks,
  dayLoad,
  dayPomodoroCount,
  durationChoices,
  filterTasksByLens,
  formatDuration,
  groupTasksByCategory,
  groupTasksByGoal,
  isWaitingTask,
  mondayOf,
  recurrenceShortLabel,
  sortTasksByPriority,
  staleBucketTasks,
  tasksForDayView,
  upcomingBucketTasks,
  weekDates,
  weekPlanId,
} from '../domain/logic';
import {
  CATEGORIES,
  type CategoryId,
  type ContextLens,
  MAX_TITLE_LEN,
  type Recurrence,
  type TaskItem,
} from '../domain/models';
import { PlannerStateService } from '../services/planner-state.service';

@Component({
  selector: 'dp-daily-ritual-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, FocusTrapDirective],
  host: {
    '(document:keydown.escape)': 'close()',
  },
  template: `
    @if (mode(); as activeMode) {
      @if (activeMode === 'morning') {
        <div
          class="modal modal-open add-task-modal kickoff-modal"
          dpFocusTrap
          role="dialog"
          aria-modal="true"
          data-testid="morning-kickoff-dialog"
          aria-labelledby="ritual-heading"
        >
          <div class="modal-box kickoff-modal-box bg-base-100 text-base-content">
            <!-- Top Header -->
            <header class="kickoff-header px-3 sm:px-5 pb-3 border-b border-base-300 bg-base-100 flex flex-col gap-2.5">
              <div class="kickoff-head-row">
                <div class="kickoff-title">
                  <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <h2 id="ritual-heading" class="text-base sm:text-lg font-bold m-0 leading-tight">
                        ☀ Morning Kickoff
                      </h2>
                      <span class="badge badge-sm badge-ghost flex-none">
                        {{ totalBaseBucketCount() }} in buckets
                      </span>
                    </div>
                    <p class="text-xs muted m-0 truncate">{{ targetDayHeading() }}</p>
                  </div>
                </div>

                <button
                  type="button"
                  class="kickoff-close btn btn-ghost btn-xs btn-circle text-base flex-none"
                  aria-label="Close ritual dialog"
                  (click)="close()"
                >
                  ×
                </button>

                <div
                  class="kickoff-toggles kickoff-pick-only"
                  [class.is-off-step]="mobilePane() !== 'buckets' || !filtersOpen()"
                >
                  <!-- Lens toggle -->
                  <div
                    class="inline-flex p-0.5 rounded-lg bg-base-200 border border-base-300 gap-0.5"
                    role="group"
                    aria-label="Bucket context filter"
                  >
                    <button
                      type="button"
                      class="btn btn-xs border-0"
                      [class.btn-primary]="kickoffLens() === 'all'"
                      [class.btn-ghost]="kickoffLens() !== 'all'"
                      [attr.aria-pressed]="'' + (kickoffLens() === 'all')"
                      data-testid="kickoff-lens-all"
                      (click)="kickoffLens.set('all')"
                    >
                      All
                    </button>
                    <button
                      type="button"
                      class="btn btn-xs border-0"
                      [class.btn-primary]="kickoffLens() === 'work'"
                      [class.btn-ghost]="kickoffLens() !== 'work'"
                      [attr.aria-pressed]="'' + (kickoffLens() === 'work')"
                      data-testid="kickoff-lens-work"
                      (click)="kickoffLens.set('work')"
                    >
                      Work
                    </button>
                    <button
                      type="button"
                      class="btn btn-xs border-0"
                      [class.btn-primary]="kickoffLens() === 'personal'"
                      [class.btn-ghost]="kickoffLens() !== 'personal'"
                      [attr.aria-pressed]="'' + (kickoffLens() === 'personal')"
                      data-testid="kickoff-lens-personal"
                      (click)="kickoffLens.set('personal')"
                    >
                      Personal
                    </button>
                  </div>

                  <!-- Group toggle -->
                  <div
                    class="inline-flex p-0.5 rounded-lg bg-base-200 border border-base-300 gap-0.5"
                    role="group"
                    aria-label="Group bucket tasks"
                  >
                    <button
                      type="button"
                      class="btn btn-xs border-0"
                      [class.btn-primary]="groupBy() === 'category'"
                      [class.btn-ghost]="groupBy() !== 'category'"
                      [attr.aria-pressed]="'' + (groupBy() === 'category')"
                      data-testid="kickoff-group-category"
                      (click)="groupBy.set('category')"
                    >
                      By Category
                    </button>
                    <button
                      type="button"
                      class="btn btn-xs border-0"
                      [class.btn-primary]="groupBy() === 'goal'"
                      [class.btn-ghost]="groupBy() !== 'goal'"
                      [attr.aria-pressed]="'' + (groupBy() === 'goal')"
                      data-testid="kickoff-group-goal"
                      (click)="groupBy.set('goal')"
                    >
                      By Goal
                    </button>
                  </div>
                </div>
              </div>

              <!-- Search + Quick filters + Compass strip -->
              <div
                class="kickoff-pick-only flex flex-col gap-2 min-w-0"
                [class.is-off-step]="mobilePane() !== 'buckets'"
              >
                <div class="flex flex-col sm:flex-row sm:items-center gap-2 min-w-0">
                  <div class="flex items-center gap-2 flex-none w-full sm:w-auto">
                  <div class="relative flex-1 sm:flex-none sm:w-64">
                    <input
                      type="text"
                      class="input input-bordered input-xs w-full min-h-8 pr-6"
                      placeholder="Search buckets, categories, goals…"
                      aria-label="Filter bucket tasks"
                      data-testid="kickoff-bucket-filter"
                      [value]="bucketFilter()"
                      (input)="bucketFilter.set(asValue($event))"
                    />
                    @if (bucketFilter()) {
                      <button
                        type="button"
                        class="btn btn-ghost btn-xs btn-circle absolute right-0.5 top-1/2 -translate-y-1/2 h-6 w-6 min-h-0"
                        aria-label="Clear search"
                        (click)="bucketFilter.set('')"
                      >
                        ×
                      </button>
                    }
                  </div>
                  <button
                    type="button"
                    class="kickoff-filters-toggle btn btn-outline btn-sm flex-none"
                    data-testid="kickoff-filters-toggle"
                    [attr.aria-expanded]="'' + filtersOpen()"
                    (click)="filtersOpen.set(!filtersOpen())"
                  >
                    {{ filtersOpen() ? 'Hide filters' : 'Filters' }}
                  </button>
                  </div>

                  <div class="kickoff-filter-row kickoff-pick-only" [class.is-off-step]="!filtersOpen()">
                    <button
                      type="button"
                      class="btn btn-xs rounded-full"
                      [class.btn-primary]="quickFilter() === 'all'"
                      [class.btn-outline]="quickFilter() !== 'all'"
                      [attr.aria-pressed]="'' + (quickFilter() === 'all')"
                      data-testid="kickoff-filter-all"
                      (click)="quickFilter.set('all')"
                    >
                      All ({{ filterCounts().all }})
                    </button>
                    <button
                      type="button"
                      class="btn btn-xs rounded-full"
                      [class.btn-error]="quickFilter() === 'high'"
                      [class.btn-outline]="quickFilter() !== 'high'"
                      [attr.aria-pressed]="'' + (quickFilter() === 'high')"
                      data-testid="kickoff-filter-high"
                      (click)="quickFilter.set('high')"
                    >
                      High ({{ filterCounts().high }})
                    </button>
                    <button
                      type="button"
                      class="btn btn-xs rounded-full"
                      [class.btn-warning]="quickFilter() === 'stale'"
                      [class.btn-outline]="quickFilter() !== 'stale'"
                      [attr.aria-pressed]="'' + (quickFilter() === 'stale')"
                      data-testid="kickoff-filter-stale"
                      (click)="quickFilter.set('stale')"
                    >
                      Stale 14d+ ({{ filterCounts().stale }})
                    </button>
                    <button
                      type="button"
                      class="btn btn-xs rounded-full"
                      [class.btn-info]="quickFilter() === 'recurring'"
                      [class.btn-outline]="quickFilter() !== 'recurring'"
                      [attr.aria-pressed]="'' + (quickFilter() === 'recurring')"
                      data-testid="kickoff-filter-recurring"
                      (click)="quickFilter.set('recurring')"
                    >
                      Recurring ({{ filterCounts().recurring }})
                    </button>
                    <button
                      type="button"
                      class="btn btn-xs rounded-full"
                      [class.btn-secondary]="quickFilter() === 'goal'"
                      [class.btn-outline]="quickFilter() !== 'goal'"
                      [attr.aria-pressed]="'' + (quickFilter() === 'goal')"
                      data-testid="kickoff-filter-goal"
                      (click)="quickFilter.set('goal')"
                    >
                      Goal-linked ({{ filterCounts().goal }})
                    </button>
                    @if (upcomingCount() > 0) {
                      <button
                        type="button"
                        class="btn btn-xs rounded-full"
                        [class.btn-neutral]="showUpcoming()"
                        [class.btn-ghost]="!showUpcoming()"
                        [attr.aria-pressed]="'' + showUpcoming()"
                        data-testid="kickoff-toggle-upcoming"
                        (click)="showUpcoming.set(!showUpcoming())"
                      >
                        {{ showUpcoming() ? '✓ ' : '+ ' }}Upcoming ({{ upcomingCount() }})
                      </button>
                    }
                  </div>
                </div>

                @if (yesterdayCue()) {
                  <div class="kickoff-desktop-cue px-2.5 py-1.5 rounded-lg bg-base-200 border border-primary/40 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div class="min-w-0 flex-1 break-words">
                      <span class="font-semibold text-primary">First thing today:</span>
                      {{ yesterdayCue() }}
                    </div>
                    <button
                      type="button"
                      class="btn btn-primary btn-xs flex-none"
                      (click)="addYesterdayCueTask()"
                    >
                      + Add to {{ targetDayLabel() }}
                    </button>
                  </div>
                }

                @if (weeklyGoals().length > 0) {
                  <div class="flex flex-wrap items-center gap-1.5 min-w-0" data-testid="kickoff-weekly-goals">
                    <span class="text-[11px] font-semibold muted mr-0.5">
                      Week goals:
                    </span>
                    @for (g of weeklyGoals(); track g.id) {
                      <button
                        type="button"
                        class="btn btn-xs rounded-full max-w-full min-w-0 h-auto min-h-6 py-0.5 px-2 font-normal"
                        [class.btn-primary]="selectedGoalFilter() === g.id"
                        [class.btn-outline]="selectedGoalFilter() !== g.id"
                        [attr.aria-pressed]="'' + (selectedGoalFilter() === g.id)"
                        (click)="toggleGoalFilter(g.id)"
                      >
                        <span class="truncate max-w-[190px]">
                          {{ g.done ? '✓' : '○' }} {{ g.title }}
                        </span>
                        @if (goalProgressText(g.id); as gp) {
                          <span class="muted text-[11px] flex-none">{{ gp }}</span>
                        }
                      </button>
                    }
                    @if (selectedGoalFilter()) {
                      <button
                        type="button"
                        class="btn btn-ghost btn-xs text-xs"
                        (click)="selectedGoalFilter.set(null)"
                      >
                        Clear goal filter ×
                      </button>
                    }
                  </div>
                }
              </div>
            </header>

            <!-- Mobile pane switcher (< 1024px) -->
            <div
              class="kickoff-mobile-tabs p-1.5 gap-1.5 border-b border-base-300 bg-base-200/70"
              role="tablist"
              aria-label="Kickoff steps"
            >
              <button
                type="button"
                role="tab"
                class="btn btn-xs flex-1 border-0"
                [class.btn-primary]="mobilePane() === 'leftovers'"
                [class.btn-ghost]="mobilePane() !== 'leftovers'"
                [attr.aria-selected]="'' + (mobilePane() === 'leftovers')"
                data-testid="kickoff-mobile-tab-leftovers"
                (click)="mobilePane.set('leftovers')"
              >
                1. Leftovers ({{ leftoverCount() }})
              </button>
              <button
                type="button"
                role="tab"
                class="btn btn-xs flex-1 border-0"
                [class.btn-primary]="mobilePane() === 'buckets'"
                [class.btn-ghost]="mobilePane() !== 'buckets'"
                [attr.aria-selected]="'' + (mobilePane() === 'buckets')"
                data-testid="kickoff-mobile-tab-buckets"
                (click)="mobilePane.set('buckets')"
              >
                2. Pick
              </button>
              <button
                type="button"
                role="tab"
                class="btn btn-xs flex-1 border-0"
                [class.btn-primary]="mobilePane() === 'plan'"
                [class.btn-ghost]="mobilePane() !== 'plan'"
                [attr.aria-selected]="'' + (mobilePane() === 'plan')"
                data-testid="kickoff-mobile-tab-plan"
                (click)="mobilePane.set('plan')"
              >
                3. Check ({{ unfinishedActive().length }})
              </button>
            </div>

            <!-- Main Full-Screen Split Workspace -->
            <div class="kickoff-workspace bg-base-200/40">
              <!-- Phone step 1: what is left from before -->
              <section
                class="kickoff-leftovers p-3"
                [class.kickoff-pane-hidden]="mobilePane() !== 'leftovers'"
                data-testid="kickoff-leftovers-pane"
                aria-label="Leftovers"
              >
                @if (leftoverCount() === 0) {
                  <p class="m-0 py-6 text-center text-sm">Nothing left over. Go straight to picking today’s tasks.</p>
                } @else {
                  <p class="m-0 text-sm">Keep what still matters. Send the rest back or drop it.</p>
                  @if (yesterdayCue(); as cue) {
                    <div class="kickoff-leftover">
                      <span class="min-w-0 break-words"><b>First thing today:</b> {{ cue }}</span>
                      @if (cueAdded()) {
                        <span class="text-xs muted">Added</span>
                      } @else {
                        <button type="button" class="btn btn-primary btn-xs" (click)="addYesterdayCueTask()">
                          Add to {{ targetDayLabel() }}
                        </button>
                      }
                    </div>
                  }
                  <ng-container [ngTemplateOutlet]="carriedTpl" />
                }
              </section>

              <!-- Left Main Pane: Holistic Bucket Board -->
              <main
                class="kickoff-board-pane p-3 sm:p-4 lg:p-5"
                [class.kickoff-pane-hidden]="mobilePane() !== 'buckets'"
                data-testid="kickoff-bucket-board"
              >
                <p class="kickoff-pick-hint m-0 mb-3 text-sm">
                  Add about three things that matter most.
                  <b>{{ unfinishedActive().length }} planned so far.</b>
                </p>
                @if (filteredBucketTasks().length === 0) {
                  <div class="card bg-base-100 border border-base-300 p-6 sm:p-8 text-center flex flex-col items-center gap-2 max-w-md mx-auto my-6">
                    @if (totalBaseBucketCount() === 0) {
                      <p class="text-sm font-semibold m-0">Your buckets are clear!</p>
                      <p class="text-xs muted m-0">
                        Use the quick-add box in the {{ targetDayLabel() }} plan pane to add tasks directly.
                      </p>
                    } @else {
                      <p class="text-sm font-semibold m-0">No matching bucket tasks</p>
                      <p class="text-xs muted m-0">
                        Try clearing your search, lens, or quick filter.
                      </p>
                      <button
                        type="button"
                        class="btn btn-outline btn-xs mt-1"
                        (click)="resetFilters()"
                      >
                        Reset filters
                      </button>
                    }
                  </div>
                } @else if (groupBy() === 'category') {
                  <div class="kickoff-bucket-grid">
                    @for (group of categoryGroups(); track group.category.id) {
                      <section
                        class="kickoff-cat-card shadow-xs"
                        [attr.data-cat]="group.category.id"
                        data-testid="kickoff-cat-card"
                      >
                        <div class="kickoff-cat-head px-3 py-2 border-b border-base-300/70 flex items-center justify-between gap-2">
                          <h3 class="text-xs font-bold flex items-center gap-1.5 m-0 min-w-0">
                            <i class="cat-dot" [style.background]="'var(' + group.category.colorVar + ')'"></i>
                            <span class="truncate">{{ group.category.label }}</span>
                          </h3>
                          <span class="text-[11px] font-medium muted whitespace-nowrap flex-none">
                            @if (pulledCountIn(group.tasks) > 0) {
                              {{ pulledCountIn(group.tasks) }} pulled / {{ group.tasks.length }}
                            } @else {
                              {{ group.tasks.length }}
                            }
                          </span>
                        </div>
                        <div class="p-2 flex flex-col gap-1.5">
                          @for (t of group.tasks; track t.id) {
                            <ng-container
                              [ngTemplateOutlet]="bucketItemTpl"
                              [ngTemplateOutletContext]="{ $implicit: t, showCategory: false }"
                            />
                          }
                        </div>
                      </section>
                    }
                  </div>
                } @else {
                  <div class="kickoff-bucket-grid">
                    @for (group of goalGroups(); track group.goalId ?? '__unlinked__') {
                      <section
                        class="kickoff-cat-card shadow-xs"
                        data-testid="kickoff-goal-card"
                      >
                        <div class="px-3 py-2 border-b border-base-300 bg-base-200/50 flex items-start justify-between gap-2">
                          <div class="flex flex-col gap-0.5 min-w-0">
                            @if (group.periodLabel) {
                              <span class="badge badge-xs badge-primary badge-outline self-start">
                                {{ group.periodLabel }}
                              </span>
                            }
                            <h3 class="text-xs font-bold m-0 break-words leading-snug">
                              {{ group.title }}
                            </h3>
                          </div>
                          <span class="text-[11px] font-medium muted whitespace-nowrap flex-none pt-0.5">
                            @if (pulledCountIn(group.tasks) > 0) {
                              {{ pulledCountIn(group.tasks) }} pulled / {{ group.tasks.length }}
                            } @else {
                              {{ group.tasks.length }}
                            }
                          </span>
                        </div>
                        <div class="p-2 flex flex-col gap-1.5">
                          @for (t of group.tasks; track t.id) {
                            <ng-container
                              [ngTemplateOutlet]="bucketItemTpl"
                              [ngTemplateOutletContext]="{ $implicit: t, showCategory: true }"
                            />
                          }
                        </div>
                      </section>
                    }
                  </div>
                }
              </main>

              <!-- Right Rail: Target Day Strip, Capacity & Planned List -->
              <aside
                class="kickoff-plan-pane bg-base-100 p-3 sm:p-4 gap-3.5"
                [class.kickoff-pane-hidden]="mobilePane() !== 'plan'"
                data-testid="kickoff-plan-rail"
                aria-label="Target day plan"
              >
                <!-- 7-day strip -->
                <div class="flex flex-col gap-1.5">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-xs font-bold muted">
                      Planning for {{ targetDayLabel() }}
                    </span>
                    @if (activeTargetDate() !== selectedDate()) {
                      <button
                        type="button"
                        class="link text-xs muted"
                        (click)="targetDate.set(selectedDate())"
                      >
                        Reset
                      </button>
                    }
                  </div>
                  <div class="kickoff-week-strip" role="group" aria-label="Choose day to plan">
                    @for (d of weekStrip(); track d.iso) {
                      <button
                        type="button"
                        class="kickoff-day-btn"
                        [class.is-today]="d.isToday"
                        [class.is-selected]="d.iso === activeTargetDate()"
                        [attr.aria-label]="'Plan ' + d.label"
                        [attr.aria-pressed]="'' + (d.iso === activeTargetDate())"
                        [attr.data-testid]="'kickoff-day-' + d.iso"
                        (click)="targetDate.set(d.iso)"
                      >
                        <span class="text-[11px] muted leading-none">{{ d.letter }}</span>
                        <span class="text-xs font-bold leading-tight">{{ d.dayNum }}</span>
                        <span class="text-[11px] leading-none muted">
                          {{ d.count > 0 ? d.count : '·' }}
                        </span>
                      </button>
                    }
                  </div>
                </div>

                <!-- Capacity & balance -->
                <section
                  class="p-3 rounded-lg bg-base-200/60 border border-base-300 flex flex-col gap-2"
                  data-testid="kickoff-capacity-card"
                >
                  <div class="flex items-center justify-between gap-2 text-xs">
                    <span class="font-bold">
                      Capacity
                    </span>
                    <span
                      class="font-mono font-semibold"
                      [class.text-error]="targetDayLoad().overCapacity"
                    >
                      {{ formatDur(targetDayLoad().plannedMin) }} / {{ formatDur(state.settings().dailyCapacityMin) }}
                    </span>
                  </div>
                  <progress
                    class="progress w-full h-2"
                    [class.progress-error]="targetDayLoad().overCapacity"
                    [class.progress-primary]="!targetDayLoad().overCapacity"
                    [value]="capacityPct()"
                    max="100"
                    aria-label="Planned day capacity"
                  ></progress>
                  <div class="flex flex-wrap items-center justify-between gap-1.5 text-[11px] muted">
                    <span>
                      {{ targetDayLoad().totalCount }} {{ targetDayLoad().totalCount === 1 ? 'task' : 'tasks' }}
                      @if (targetDayLoad().overCapacity) {
                        <span class="text-error font-semibold">· Over capacity</span>
                      }
                    </span>
                    @if (targetCategoryDots().length > 0) {
                      <span class="inline-flex flex-wrap items-center gap-2">
                        @for (cd of targetCategoryDots(); track cd.id) {
                          <span class="inline-flex items-center gap-1" [title]="cd.label + ': ' + cd.count">
                            <i class="cat-dot" [style.background]="'var(' + cd.colorVar + ')'"></i>
                            <span>{{ cd.count }}</span>
                          </span>
                        }
                      </span>
                    }
                  </div>
                </section>

                <!-- Carried Over -->
                @if (carriedOver().length > 0) {
                  <section class="flex flex-col gap-1.5" data-testid="kickoff-carried-over">
                    <h3 class="text-xs font-bold text-warning m-0">
                      ↻ Carried over ({{ carriedOver().length }})
                    </h3>
                    <div class="flex flex-col gap-1">
                      <ng-container [ngTemplateOutlet]="carriedTpl" />
                    </div>
                  </section>
                }

                <!-- Planned list for target day -->
                <section class="flex flex-col gap-2 min-w-0" data-testid="kickoff-planned-list">
                  <div class="flex items-center justify-between gap-2">
                    <h3 class="text-xs font-bold muted m-0">
                      Planned for {{ targetDayLabel() }} ({{ unfinishedActive().length }})
                    </h3>
                    @if (spotlightTask()) {
                      <span class="badge badge-warning badge-xs flex-none">★ Main event set</span>
                    }
                  </div>

                  @if (unfinishedActive().length === 0) {
                    <p class="text-xs muted m-0 py-2">
                      Nothing planned yet. Pull items from any bucket on the left or add one below.
                    </p>
                  } @else {
                    <div class="flex flex-col gap-1.5">
                      @for (t of unfinishedActive(); track t.id) {
                        <div
                          class="p-2 rounded-lg border border-base-300 bg-base-100 flex items-start gap-2 text-xs"
                          [class.border-warning]="t.spotlight"
                          data-testid="kickoff-planned-item"
                        >
                          <button
                            type="button"
                            class="btn btn-ghost btn-xs px-1 min-h-0 h-5 flex-none"
                            [class.text-warning]="t.spotlight"
                            [class.muted]="!t.spotlight"
                            [attr.aria-label]="'Set Main event ' + t.title"
                            [attr.aria-pressed]="'' + Boolean(t.spotlight)"
                            [title]="t.spotlight ? 'Unset Main event' : 'Set as Main event'"
                            (click)="state.setSpotlight(t.id)"
                          >
                            {{ t.spotlight ? '★' : '☆' }}
                          </button>

                          <div class="min-w-0 flex-1 flex flex-col gap-0.5">
                            <div class="flex items-start gap-1.5 min-w-0">
                              <i
                                class="cat-dot mt-1"
                                [style.background]="'var(' + categoryColorVar(t.category) + ')'"
                              ></i>
                              <span class="font-medium break-words leading-snug min-w-0 flex-1">
                                {{ t.title }}
                              </span>
                            </div>
                            <div class="flex flex-wrap items-center gap-1.5 text-[11px] muted pl-3.5">
                              @if (t.startTime) {
                                <span class="font-mono">{{ t.startTime }}</span>
                              }
                              <select
                                class="select select-bordered select-xs w-auto"
                                data-testid="kickoff-duration"
                                [attr.aria-label]="'How long ' + t.title + ' takes'"
                                (change)="setDuration(t, $event)"
                              >
                                @for (d of durationChoices(t.durationMin); track d.min) {
                                  <option [value]="d.min" [selected]="d.min === t.durationMin">{{ d.label }}</option>
                                }
                              </select>
                              @if (t.sourceTaskId) {
                                <span class="badge badge-ghost badge-xs">From bucket</span>
                              }
                            </div>
                          </div>

                          @if (t.sourceTaskId) {
                            <button
                              type="button"
                              class="btn btn-ghost btn-xs px-1.5 min-h-0 h-6 flex-none muted"
                              [attr.aria-label]="'Remove ' + t.title + ' from ' + targetDayLabel()"
                              title="Remove from day (stays in bucket)"
                              (click)="state.deleteTask(t.id)"
                            >
                              ×
                            </button>
                          } @else {
                            <button
                              type="button"
                              class="btn btn-ghost btn-xs px-1.5 min-h-0 h-6 flex-none muted whitespace-nowrap"
                              [attr.aria-label]="'Return ' + t.title + ' to Bucket'"
                              title="Move back to bucket"
                              (click)="state.returnToBucket(t.id)"
                            >
                              → Bucket
                            </button>
                          }
                        </div>
                      }
                    </div>
                  }

                  @if (completedOnTargetCount() > 0 || waitingOnTarget().length > 0) {
                    <div class="flex flex-wrap items-center gap-2 text-[11px] muted pt-0.5">
                      @if (completedOnTargetCount() > 0) {
                        <span>✓ {{ completedOnTargetCount() }} already done</span>
                      }
                      @if (waitingOnTarget().length > 0) {
                        <span>⏳ {{ waitingOnTarget().length }} waiting on</span>
                      }
                    </div>
                  }

                  <!-- Inline quick add -->
                  <form class="flex gap-1.5 pt-2 border-t border-base-300" (submit)="addQuickTask($event)">
                    <input
                      type="text"
                      class="input input-bordered input-xs flex-1 min-w-0 min-h-8"
                      [attr.maxlength]="maxLen"
                      [placeholder]="'+ Add task to ' + targetDayLabel() + '…'"
                      [attr.aria-label]="'Add task to ' + targetDayLabel()"
                      data-testid="kickoff-quick-add-input"
                      [value]="quickTaskDraft()"
                      (input)="quickTaskDraft.set(asValue($event))"
                    />
                    <button
                      type="submit"
                      class="btn btn-outline btn-xs min-h-8 flex-none"
                      [disabled]="!quickTaskDraft().trim()"
                    >
                      Add
                    </button>
                  </form>
                </section>
              </aside>
            </div>

            <!-- Bottom Footer Bar -->
            <footer class="kickoff-footer px-3 sm:px-5 py-2.5 border-t border-base-300 bg-base-100 flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs min-w-0 flex-1">
                <span class="font-semibold whitespace-nowrap">
                  {{ targetDayLabel() }}: {{ unfinishedActive().length }} {{ unfinishedActive().length === 1 ? 'task' : 'tasks' }}
                </span>
                <span class="opacity-50">·</span>
                <span
                  class="font-mono whitespace-nowrap"
                  [class.text-error]="targetDayLoad().overCapacity"
                >
                  {{ formatDur(targetDayLoad().plannedMin) }} / {{ formatDur(state.settings().dailyCapacityMin) }}
                </span>
                @if (spotlightTask(); as sp) {
                  <span class="opacity-50 hidden sm:inline">·</span>
                  <span class="text-warning font-medium truncate max-w-[260px] hidden sm:inline">
                    ★ {{ sp.title }}
                  </span>
                }
              </div>

              @if (mobilePane() !== 'plan') {
                <button
                  type="button"
                  class="kickoff-next btn btn-primary btn-sm flex-none"
                  data-testid="kickoff-next-btn"
                  (click)="mobilePane.set(mobilePane() === 'leftovers' ? 'buckets' : 'plan')"
                >
                  Next: {{ mobilePane() === 'leftovers' ? 'pick tasks' : 'check the day' }}
                </button>
              }
              <button
                type="button"
                class="btn btn-primary btn-sm flex-none"
                [class.kickoff-start-wide]="mobilePane() !== 'plan'"
                data-testid="kickoff-start-day-btn"
                (click)="close()"
              >
                Start my day
              </button>
            </footer>
          </div>
        </div>

        <ng-template #carriedTpl>
                      @for (t of carriedOver(); track t.id) {
                        <div class="p-2 rounded-lg border border-warning/40 bg-warning/5 flex items-center justify-between gap-2 text-xs">
                          <div class="min-w-0 flex-1 flex items-center gap-1.5">
                            <span class="badge badge-warning badge-xs flex-none">↻{{ t.rolloverCount }}</span>
                            <span class="break-words leading-snug font-medium min-w-0">{{ t.title }}</span>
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
        </ng-template>

        <!-- Reusable Bucket Task Card Template -->
        <ng-template #bucketItemTpl let-t let-showCategory="showCategory">
          <div
            class="p-2 rounded-lg bg-base-100 border border-base-300/80 flex flex-col gap-1.5 min-w-0"
            [class.border-success/50]="pulledCopyByBucketId().has(t.id)"
            [class.bg-success/5]="pulledCopyByBucketId().has(t.id)"
            data-testid="kickoff-bucket-item"
          >
            <div class="flex items-start justify-between gap-2 min-w-0">
              <span class="text-xs sm:text-[13px] font-medium break-words leading-snug min-w-0 flex-1">
                {{ t.title }}
              </span>
              <span class="text-[11px] font-mono muted flex-none pt-0.5">
                {{ formatDur(t.durationMin) }}
              </span>
            </div>

            <div class="flex flex-wrap items-center gap-1 text-[11px]">
              @if (t.priority === 'high') {
                <span class="badge badge-error badge-outline badge-xs">High</span>
              }
              @if (showCategory) {
                <span class="badge badge-ghost badge-xs gap-1">
                  <i class="cat-dot w-2 h-2" [style.background]="'var(' + categoryColorVar(t.category) + ')'"></i>
                  {{ categoryLabel(t.category) }}
                </span>
              }
              @if (recurrenceLabel(t.recurrence); as rec) {
                <span class="badge badge-info badge-outline badge-xs">↻ {{ rec }}</span>
              }
              @if (!showCategory && t.goalId && state.goalTitleById()[t.goalId]) {
                <span
                  class="badge badge-secondary badge-outline badge-xs max-w-[190px] overflow-hidden justify-start"
                  [attr.title]="state.goalTitleById()[t.goalId]"
                >
                  <span class="truncate">↳ {{ state.goalTitleById()[t.goalId] }}</span>
                </span>
              }
              @if (upcomingInfoMap().get(t.id); as up) {
                <span class="badge badge-neutral badge-outline badge-xs">
                  Upcoming · {{ up.periodLabel }}
                </span>
              }
              @if (t.subtasks.length > 0) {
                <span class="badge badge-ghost badge-xs">{{ doneSubCount(t) }}/{{ t.subtasks.length }} steps</span>
              }
              @if (daysWorkedOf(t.id) > 0) {
                <span class="badge badge-ghost badge-xs">{{ daysWorkedOf(t.id) }}d worked</span>
              }
              @if (focusedOf(t.id) > 0) {
                <span class="badge badge-primary badge-outline badge-xs">{{ formatDur(focusedOf(t.id)) }}</span>
              }
              @if (staleMap().get(t.id); as idleDays) {
                <span class="badge badge-warning badge-outline badge-xs">{{ idleDays }}d idle</span>
              }
            </div>

            <div class="flex items-center justify-between gap-1.5 pt-0.5">
              @if (pulledCopyByBucketId().has(t.id)) {
                <span class="badge badge-success badge-outline badge-xs" data-testid="kickoff-in-plan-badge">
                  ✓ In plan
                </span>
                <button
                  type="button"
                  class="btn btn-ghost btn-xs px-1.5 min-h-0 h-6 text-[11px]"
                  [attr.aria-label]="'Remove ' + t.title + ' from ' + targetDayLabel()"
                  data-testid="kickoff-remove-pulled-btn"
                  (click)="removePulledCopy(t.id)"
                >
                  Remove ×
                </button>
              } @else if (doneBucketOnTarget().has(t.id)) {
                <span class="badge badge-success badge-outline badge-xs">Done ✓</span>
              } @else {
                <button
                  type="button"
                  class="btn btn-primary btn-outline btn-xs min-h-6 h-6 px-2 whitespace-nowrap"
                  [attr.aria-label]="'Pull ' + t.title + ' into ' + targetDayLabel()"
                  data-testid="kickoff-pull-btn"
                  (click)="state.pullToDate(t.id, activeTargetDate())"
                >
                  + {{ targetDayLabel() }}
                </button>
                <div class="flex items-center gap-0.5 flex-none">
                  <button
                    type="button"
                    class="btn btn-ghost btn-xs px-1.5 min-h-0 h-6 muted hover:text-success"
                    [attr.aria-label]="'Mark ' + t.title + ' done'"
                    title="Complete in bucket"
                    (click)="state.toggleDone(t.id)"
                  >
                    ✓
                  </button>
                  <button
                    type="button"
                    class="btn btn-ghost btn-xs px-1.5 min-h-0 h-6 muted hover:text-error"
                    [attr.aria-label]="'Drop ' + t.title"
                    title="Delete from bucket"
                    (click)="state.deleteTask(t.id)"
                  >
                    ×
                  </button>
                </div>
              }
            </div>
          </div>
        </ng-template>
      } @else {
        <!-- Compact Evening Shutdown Dialog (unchanged) -->
        <div
          class="modal modal-open add-task-modal"
          dpFocusTrap
          role="dialog"
          aria-modal="true"
          data-testid="evening-shutdown-dialog"
          aria-labelledby="ritual-heading"
        >
          <div class="modal-box max-w-lg border border-base-300 bg-base-100 text-base-content p-4 sm:p-5 flex flex-col gap-3.5">
            <div class="flex items-center justify-between gap-2 pb-2.5 border-b border-base-300">
              <h2 id="ritual-heading" class="text-base sm:text-lg font-bold m-0">
                ☾ Evening Shutdown
              </h2>
              <button
                type="button"
                class="btn btn-ghost btn-xs btn-circle text-base"
                aria-label="Close ritual dialog"
                (click)="close()"
              >
                ×
              </button>
            </div>

            <form class="flex flex-col gap-3" (submit)="saveShutdown($event)">
              <div class="flex flex-wrap items-center gap-2 p-2.5 rounded-lg bg-base-200 text-xs font-medium">
                <span>{{ dayLoadStats().doneCount }}/{{ dayLoadStats().totalCount }} tasks done</span>
                <span>·</span>
                <span>{{ formatDur(dayLoadStats().focusedMin) }} focused</span>
                <span>·</span>
                <span>{{ dayPomodoros() }} {{ dayPomodoros() === 1 ? 'focus session' : 'focus sessions' }}</span>
              </div>

              @if (state.activeHabits().length > 0) {
                <section class="flex flex-col gap-1.5">
                  <h3 class="text-xs font-bold muted m-0">
                    Check off today’s habits
                  </h3>
                  <div class="flex flex-wrap gap-1.5">
                    @for (h of state.activeHabits(); track h.id) {
                      <button
                        type="button"
                        class="btn btn-xs rounded-full chip-btn"
                        [class.btn-outline]="true"
                        [attr.aria-pressed]="'' + isHabitDone(h.id)"
                        (click)="state.toggleHabit(selectedDate(), h.id)"
                      >
                        {{ isHabitDone(h.id) ? '✓' : '○' }} {{ h.name }}
                      </button>
                    }
                  </div>
                </section>
              }

              @if (eveningUnfinishedActive().length > 0) {
                <section class="flex flex-col gap-1.5">
                  <h3 class="text-xs font-bold muted m-0">
                    Unfinished ({{ eveningUnfinishedActive().length }})
                  </h3>
                  @for (t of eveningUnfinishedActive(); track t.id) {
                    <div class="flex flex-wrap items-center justify-between gap-2 text-sm py-1 border-t border-base-300 first-of-type:border-t-0">
                      <span class="truncate flex-1 min-w-0">{{ t.title }}</span>
                      <div class="flex items-center gap-1 flex-none">
                        <button
                          type="button"
                          class="btn btn-outline btn-xs"
                          (click)="state.moveTask(t.id, tomorrowIso())"
                        >
                          → Tomorrow
                        </button>
                        @if (!t.sourceTaskId) {
                          <button
                            type="button"
                            class="btn btn-outline btn-xs"
                            (click)="state.returnToBucket(t.id)"
                          >
                            → Bucket
                          </button>
                        }
                      </div>
                    </div>
                  }
                </section>
              }

              <label class="flex flex-col gap-1">
                <span class="text-xs font-medium muted">First thing tomorrow</span>
                <input
                  type="text"
                  class="input input-bordered input-sm w-full min-h-10"
                  [attr.maxlength]="maxLen"
                  placeholder="One clear task to start with tomorrow morning…"
                  aria-label="First thing tomorrow"
                  data-testid="first-thing-tomorrow-input"
                  [value]="firstThingDraft()"
                  (input)="firstThingDraft.set(asValue($event))"
                />
              </label>

              <div class="flex items-center justify-end gap-2 pt-2 border-t border-base-300">
                <button type="button" class="btn btn-ghost btn-sm" (click)="close()">
                  Cancel
                </button>
                <button
                  type="submit"
                  class="btn btn-primary btn-sm"
                  data-testid="complete-shutdown-btn"
                >
                  Complete shutdown
                </button>
              </div>
            </form>
          </div>

          <button
            type="button"
            class="modal-backdrop bg-black/40 border-0 cursor-default"
            aria-label="Dismiss ritual dialog"
            (click)="close()"
          ></button>
        </div>
      }
    }
  `,
})
export class DailyRitualModalComponent {
  readonly selectedDate = input.required<string>();
  readonly state = inject(PlannerStateService);

  readonly maxLen = MAX_TITLE_LEN;
  readonly Boolean = Boolean;

  readonly mode = signal<'morning' | 'evening' | null>(null);
  readonly firstThingDraft = signal('');

  // Morning Kickoff holistic workspace state
  readonly targetDate = signal('');
  readonly kickoffLens = signal<ContextLens>('all');
  readonly groupBy = signal<'category' | 'goal'>('category');
  readonly quickFilter = signal<'all' | 'high' | 'stale' | 'recurring' | 'goal'>('all');
  readonly selectedGoalFilter = signal<string | null>(null);
  readonly showUpcoming = signal(false);
  readonly bucketFilter = signal('');
  readonly mobilePane = signal<'leftovers' | 'buckets' | 'plan'>('buckets');
  /** Phones keep the bucket filters folded; wider screens always show them. */
  readonly filtersOpen = signal(false);
  readonly durationChoices = durationChoices;
  readonly quickTaskDraft = signal('');

  private readonly categoryMap = new Map(CATEGORIES.map(c => [c.id, c]));

  readonly activeTargetDate = computed(() => this.targetDate() || this.selectedDate());
  readonly targetDayLabel = computed(() =>
    this.activeTargetDate() === this.state.today() ? 'Today' : shortDate(this.activeTargetDate()),
  );
  readonly targetDayHeading = computed(() => longDate(this.activeTargetDate()));

  readonly dayTasks = computed(() =>
    sortTasksByPriority(tasksForDayView(this.state.tasks(), this.selectedDate())),
  );
  readonly eveningUnfinishedActive = computed(() =>
    this.dayTasks().filter(t => !t.done && !isWaitingTask(t)),
  );
  readonly tomorrowIso = computed(() => addDays(this.selectedDate(), 1));
  readonly yesterdayCue = computed(
    () => this.state.days()[addDays(this.activeTargetDate(), -1)]?.firstThingNext?.trim() || '',
  );

  // Target day planning data (morning workspace)
  readonly targetDayTasks = computed(() =>
    sortTasksByPriority(tasksForDayView(this.state.tasks(), this.activeTargetDate())),
  );
  readonly targetDayLoad = computed(() =>
    dayLoad(
      this.targetDayTasks(),
      this.state.days()[this.activeTargetDate()],
      this.state.settings().dailyCapacityMin,
    ),
  );
  readonly capacityPct = computed(() =>
    Math.min(
      100,
      Math.round(
        (this.targetDayLoad().plannedMin / Math.max(1, this.state.settings().dailyCapacityMin)) *
          100,
      ),
    ),
  );
  readonly targetCategoryDots = computed(() => {
    const counts = new Map<CategoryId, number>();
    for (const t of this.targetDayTasks()) {
      if (t.done) continue;
      counts.set(t.category, (counts.get(t.category) ?? 0) + 1);
    }
    return CATEGORIES.filter(c => counts.has(c.id)).map(c => ({
      id: c.id,
      label: c.label,
      colorVar: c.colorVar,
      count: counts.get(c.id)!,
    }));
  });
  readonly weekStrip = computed(() => {
    const byDate = this.state.tasksByDate();
    const todayIso = this.state.today();
    return weekDates(mondayOf(this.selectedDate())).map(iso => {
      const list = byDate[iso] ?? [];
      return {
        iso,
        letter: dayLetter(iso),
        dayNum: Number(iso.slice(8, 10)),
        label: longDate(iso),
        count: list.filter(t => !t.done).length,
        isToday: iso === todayIso,
      };
    });
  });

  readonly carriedOver = computed(() =>
    this.targetDayTasks().filter(t => !t.done && t.rolloverCount > 0),
  );
  /** The cue counts as handled once a task with the same title is on the day. */
  readonly cueAdded = computed(() => {
    const cue = this.yesterdayCue();
    return this.targetDayTasks().some(t => t.title === cue);
  });
  readonly leftoverCount = computed(
    () => this.carriedOver().length + (this.yesterdayCue() && !this.cueAdded() ? 1 : 0),
  );
  readonly unfinishedActive = computed(() =>
    this.targetDayTasks().filter(t => !t.done && !isWaitingTask(t)),
  );
  readonly waitingOnTarget = computed(() => this.targetDayTasks().filter(isWaitingTask));
  readonly completedOnTargetCount = computed(() => this.targetDayTasks().filter(t => t.done).length);
  readonly spotlightTask = computed(() => this.unfinishedActive().find(t => t.spotlight) ?? null);

  readonly pulledCopyByBucketId = computed(() => {
    const map = new Map<string, TaskItem>();
    for (const t of this.targetDayTasks()) {
      if (!t.done && t.sourceTaskId) {
        map.set(t.sourceTaskId, t);
      }
    }
    return map;
  });
  readonly doneBucketOnTarget = computed(() => {
    const set = new Set<string>();
    for (const t of this.targetDayTasks()) {
      if (t.done && t.sourceTaskId) {
        set.add(t.sourceTaskId);
      }
    }
    return set;
  });

  // Bucket board data
  readonly staleMap = computed(() => {
    const map = new Map<string, number>();
    for (const item of staleBucketTasks(
      this.state.tasks(),
      this.state.days(),
      this.state.today(),
      14,
      this.state.plans(),
    )) {
      map.set(item.task.id, item.daysIdle);
    }
    return map;
  });
  readonly upcomingList = computed(() =>
    upcomingBucketTasks(this.state.tasks(), this.activeTargetDate(), this.state.plans()),
  );
  readonly upcomingCount = computed(() => this.upcomingList().length);
  readonly upcomingInfoMap = computed(() => {
    const map = new Map<string, UpcomingBucketItem>();
    for (const item of this.upcomingList()) {
      map.set(item.task.id, item);
    }
    return map;
  });

  readonly weeklyGoals = computed(
    () => this.state.plans()[weekPlanId(this.activeTargetDate())]?.goals ?? [],
  );

  readonly rawBucketPool = computed(() => {
    const current = bucketTasks(this.state.tasks(), this.activeTargetDate(), this.state.plans());
    if (!this.showUpcoming()) return current;
    const seen = new Set(current.map(t => t.id));
    const extras = this.upcomingList()
      .map(item => item.task)
      .filter(t => !seen.has(t.id));
    return [...current, ...extras];
  });
  readonly totalBaseBucketCount = computed(() => this.rawBucketPool().length);

  readonly baseBucketTasks = computed(() =>
    filterTasksByLens(this.rawBucketPool(), this.kickoffLens()),
  );

  readonly filterCounts = computed(() => {
    const list = this.baseBucketTasks();
    const stale = this.staleMap();
    let high = 0;
    let staleCount = 0;
    let recurring = 0;
    let goal = 0;
    for (const t of list) {
      if (t.priority === 'high') high += 1;
      if (stale.has(t.id)) staleCount += 1;
      if (t.recurrence && t.recurrence !== 'none') recurring += 1;
      if (t.goalId) goal += 1;
    }
    return { all: list.length, high, stale: staleCount, recurring, goal };
  });

  readonly filteredBucketTasks = computed(() => {
    let list = this.baseBucketTasks();
    const qf = this.quickFilter();
    const stale = this.staleMap();
    if (qf === 'high') list = list.filter(t => t.priority === 'high');
    else if (qf === 'stale') list = list.filter(t => stale.has(t.id));
    else if (qf === 'recurring') list = list.filter(t => t.recurrence && t.recurrence !== 'none');
    else if (qf === 'goal') list = list.filter(t => Boolean(t.goalId));

    const goalId = this.selectedGoalFilter();
    if (goalId) {
      list = list.filter(t => t.goalId === goalId);
    }

    const q = this.bucketFilter().trim().toLowerCase();
    if (!q) return list;
    const goalTitles = this.state.goalTitleById();
    return list.filter(t => {
      if (t.title.toLowerCase().includes(q)) return true;
      if ((this.categoryMap.get(t.category)?.label ?? '').toLowerCase().includes(q)) return true;
      const gTitle = t.goalId ? goalTitles[t.goalId] : undefined;
      return Boolean(gTitle && gTitle.toLowerCase().includes(q));
    });
  });

  readonly categoryGroups = computed(() => groupTasksByCategory(this.filteredBucketTasks()));
  readonly goalGroups = computed(() =>
    groupTasksByGoal(this.filteredBucketTasks(), this.state.plans()),
  );

  // Evening shutdown stats
  readonly dayLoadStats = computed(() =>
    dayLoad(
      this.dayTasks(),
      this.state.days()[this.selectedDate()],
      this.state.settings().dailyCapacityMin,
    ),
  );
  readonly dayPomodoros = computed(() =>
    dayPomodoroCount(this.state.days()[this.selectedDate()]),
  );

  openMorning(): void {
    this.targetDate.set(this.selectedDate());
    this.kickoffLens.set('all');
    this.groupBy.set('category');
    this.quickFilter.set('all');
    this.selectedGoalFilter.set(null);
    this.showUpcoming.set(false);
    this.bucketFilter.set('');
    this.mobilePane.set(this.leftoverCount() > 0 ? 'leftovers' : 'buckets');
    this.quickTaskDraft.set('');
    this.mode.set('morning');
  }

  openEvening(): void {
    this.firstThingDraft.set(this.state.days()[this.selectedDate()]?.firstThingNext ?? '');
    this.mode.set('evening');
  }

  close(): void {
    if (this.mode() !== null) {
      this.mode.set(null);
    }
  }

  resetFilters(): void {
    this.kickoffLens.set('all');
    this.quickFilter.set('all');
    this.selectedGoalFilter.set(null);
    this.bucketFilter.set('');
  }

  toggleGoalFilter(goalId: string): void {
    this.selectedGoalFilter.update(cur => (cur === goalId ? null : goalId));
  }

  pulledCountIn(tasks: readonly TaskItem[]): number {
    const pulled = this.pulledCopyByBucketId();
    let count = 0;
    for (const t of tasks) {
      if (pulled.has(t.id)) count += 1;
    }
    return count;
  }

  async removePulledCopy(bucketId: string): Promise<void> {
    const copy = this.pulledCopyByBucketId().get(bucketId);
    if (!copy) return;
    await this.state.deleteTask(copy.id);
  }

  formatDur(min: number): string {
    return formatDuration(min);
  }

  categoryLabel(cat: CategoryId): string {
    return this.categoryMap.get(cat)?.label ?? cat;
  }

  categoryColorVar(cat: CategoryId): string {
    return this.categoryMap.get(cat)?.colorVar ?? '--dp-cat-work';
  }

  recurrenceLabel(rec: Recurrence | undefined): string {
    return recurrenceShortLabel(rec);
  }

  doneSubCount(t: TaskItem): number {
    return t.subtasks.filter(s => s.done).length;
  }

  daysWorkedOf(taskId: string): number {
    return this.state.bucketStats()[taskId]?.daysWorked ?? 0;
  }

  focusedOf(taskId: string): number {
    return this.state.bucketStats()[taskId]?.focusMinutes ?? 0;
  }

  goalProgressText(goalId: string): string {
    const stats = this.state.goalStats()[goalId];
    if (!stats || stats.totalTasks === 0) return '';
    return `${stats.doneTasks}/${stats.totalTasks}`;
  }

  asValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  setDuration(task: TaskItem, event: Event): void {
    const durationMin = Number((event.target as HTMLSelectElement).value);
    void this.state.updateTask(task.id, { durationMin });
  }

  isHabitDone(habitId: string): boolean {
    return Boolean(this.state.days()[this.selectedDate()]?.habits?.[habitId]);
  }

  async addYesterdayCueTask(): Promise<void> {
    const cue = this.yesterdayCue();
    if (!cue) return;
    await this.state.addTask({ title: cue, date: this.activeTargetDate() });
  }

  async addQuickTask(event: Event): Promise<void> {
    event.preventDefault();
    const title = this.quickTaskDraft().trim();
    if (!title) return;
    const created = await this.state.addTask({ title, date: this.activeTargetDate() });
    if (created) this.quickTaskDraft.set('');
  }

  async saveShutdown(event: Event): Promise<void> {
    event.preventDefault();
    await this.state.saveDayShutdown(this.selectedDate(), this.firstThingDraft());
    this.close();
  }
}
