import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { dayLetter, longDate, shortDate } from '../../kit/dates';
import { ToastService } from '../../kit/toast.service';
import {
  addDays,
  bucketIdsInPlan,
  dayLoad,
  dayPomodoroCount,
  dayStatus,
  detectConflicts,
  filterTasksByLens,
  focusLogForDates,
  formatDayFocusMarkdown,
  formatDuration,
  groupTasksByCategory,
  isWaitingTask,
  matchesContextLens,
  mondayOf,
  recurrenceShortLabel,
  sortTasksByPriority,
  sortTimedTasks,
  tasksForDayView,
  weekDates,
  weekPlanId,
} from '../../domain/logic';
import type { Recurrence, TaskItem } from '../../domain/models';
import { type QuickParse, describeQuickParse, parseQuickTask } from '../../domain/quick-parse';
import { toMinutes } from '../../domain/timeline';
import { copyTextToClipboard } from '../../services/clipboard';
import { PlannerStateService } from '../../services/planner-state.service';
import { GoalLinkPanelComponent } from '../../components/goal-link-panel.component';
import { DayTimelineComponent } from './day-timeline.component';
import { HabitStripComponent } from './habit-strip.component';
import { TaskCardComponent } from './task-card.component';

const PLAN_VIEW_KEY = 'dp_plan_view';

type PlanView = 'list' | 'board' | 'timeline';

function minutesNow(): number {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

function readStoredPlanView(): PlanView {
  if (typeof localStorage === 'undefined') return 'list';
  try {
    const val = localStorage.getItem(PLAN_VIEW_KEY);
    if (val === 'board' || val === 'list' || val === 'timeline') return val;
  } catch {}
  return 'list';
}

@Component({
  selector: 'dp-today-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TaskCardComponent,
    HabitStripComponent,
    DayTimelineComponent,
    GoalLinkPanelComponent,
  ],
  template: `
    <!-- Command Center Header: Date Switcher, 7-Day Strip & Top-Right Add Task Button -->
    <header class="today-header">
      <div class="today-header-date">
        <div class="flex items-center gap-1.5 max-w-full min-w-0">
          <button
            type="button"
            class="btn btn-ghost btn-xs min-h-8 w-8 px-0 flex-none"
            aria-label="Previous day"
            (click)="shiftDay(-1)"
          >
            ←
          </button>
          <h1 class="text-xl font-bold tracking-tight m-0 truncate">{{ heading() }}</h1>
          <button
            type="button"
            class="btn btn-ghost btn-xs min-h-8 w-8 px-0 flex-none"
            aria-label="Next day"
            (click)="shiftDay(1)"
          >
            →
          </button>
        </div>
        @if (state.selectedDate() !== state.today()) {
          <button
            type="button"
            class="link text-xs muted"
            (click)="selectDate(state.today())"
          >
            Back to today →
          </button>
        }
      </div>

      <!-- 7-day strip with day numbers -->
      <div class="strip today-header-strip" role="group" aria-label="This week">
        @for (d of stripDays(); track d.iso) {
          <button
            type="button"
            class="cell"
            [attr.data-date]="d.iso"
            [attr.data-s]="d.status"
            [class.is-today]="d.iso === state.today()"
            [class.selected]="d.iso === state.selectedDate()"
            [attr.aria-label]="d.label"
            (click)="selectDate(d.iso)"
          >
            <span class="flex flex-col items-center leading-tight">
              <span class="text-xs muted">{{ d.letter }}</span>
              <span class="text-xs font-bold">{{ d.dayNum }}</span>
            </span>
          </button>
        }
      </div>

      <div class="today-header-action">
        <button
          type="button"
          class="btn btn-ghost btn-sm min-h-9 gap-1.5 px-2.5"
          data-testid="open-command-palette-btn"
          aria-label="Search and commands"
          title="Search and commands (Cmd/Ctrl+K)"
          (click)="state.openCommandPalette()"
        >
          <svg class="w-5 h-5 stroke-current fill-none" viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" />
          </svg>
          <kbd class="hidden md:inline-flex kbd kbd-xs">⌘K</kbd>
        </button>
      <button
        type="button"
        class="btn btn-primary btn-sm min-h-9 px-3.5 gap-1.5 whitespace-nowrap add-fab"
        data-testid="add-task-fab"
        aria-label="Add task"
        title="Add task (N)"
        (click)="state.openTaskModal()"
      >
        <svg
          class="w-4 h-4 stroke-current fill-none flex-none"
          viewBox="0 0 24 24"
          stroke-width="2.5"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M12 5v14M5 12h14" />
        </svg>
        <span>Add task</span>
      </button>
      </div>
    </header>

    <!-- Compact Daily Habits Strip -->
    <dp-habit-strip [date]="state.selectedDate()" />

    <!-- Main 2-Column Split Workspace -->
    <div class="flex flex-wrap items-center justify-between gap-2" data-testid="context-lens-bar">
      <div class="inline-flex p-0.5 rounded-lg bg-base-100 border border-base-300 gap-0.5" role="group" aria-label="Context filter">
        <button
          type="button"
          class="btn btn-xs border-0 px-2"
          [class.btn-primary]="state.contextLens() === 'all'"
          [class.btn-ghost]="state.contextLens() !== 'all'"
          [attr.aria-pressed]="'' + (state.contextLens() === 'all')"
          data-testid="lens-all"
          (click)="state.setContextLens('all')"
        >
          All
        </button>
        <button
          type="button"
          class="btn btn-xs border-0 px-2"
          [class.btn-primary]="state.contextLens() === 'work'"
          [class.btn-ghost]="state.contextLens() !== 'work'"
          [attr.aria-pressed]="'' + (state.contextLens() === 'work')"
          data-testid="lens-work"
          (click)="state.setContextLens('work')"
        >
          Work
        </button>
        <button
          type="button"
          class="btn btn-xs border-0 px-2"
          [class.btn-primary]="state.contextLens() === 'personal'"
          [class.btn-ghost]="state.contextLens() !== 'personal'"
          [attr.aria-pressed]="'' + (state.contextLens() === 'personal')"
          data-testid="lens-personal"
          (click)="state.setContextLens('personal')"
        >
          Personal
        </button>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        @if (hiddenByLensCount() > 0) {
          <span class="text-xs muted flex items-center gap-1.5" data-testid="lens-hidden-hint">
            <span>{{ hiddenByLensCount() }} hidden by {{ state.contextLens() === 'work' ? 'Work' : 'Personal' }} filter</span>
            <button type="button" class="link" (click)="state.setContextLens('all')">Show all</button>
          </span>
        }
        <button
          type="button"
          class="btn btn-outline btn-xs px-2.5"
          data-testid="open-kickoff-btn"
          (click)="state.openKickoff({ date: state.selectedDate() })"
        >
          Kickoff
        </button>
        <button
          type="button"
          class="btn btn-xs btn-outline px-2.5"
          [class.btn-success]="isShutdownDone()"
          data-testid="open-shutdown-btn"
          (click)="state.openShutdown(state.selectedDate())"
        >
          {{ isShutdownDone() ? 'Wrapped ✓' : 'Wrap up' }}
        </button>
      </div>
    </div>

    @if (showHandoffBanner()) {
      <div
        class="card bg-base-100 border border-primary/40"
        data-testid="morning-handoff-banner"
      >
        <div class="card-body py-2.5 px-3.5 flex-row flex-wrap items-center justify-between gap-2">
          <span class="text-xs sm:text-sm min-w-0 flex-1 break-words">
            <span class="font-semibold text-primary">First thing today:</span>
            {{ yesterdayHandoff() }}
          </span>
          <div class="flex items-center gap-1.5 flex-none">
            <button
              type="button"
              class="btn btn-primary btn-xs"
              data-testid="handoff-add-task-btn"
              (click)="addHandoffTask()"
            >
              + Add task
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-xs"
              aria-label="Dismiss morning handoff"
              (click)="dismissHandoff()"
            >
              ×
            </button>
          </div>
        </div>
      </div>
    }

    <div class="today-grid">
      <!-- Primary Left Column: Daily Plan -->
      <div class="today-main">
        <section
          class="card bg-base-100 border border-base-300"
          [class.sticky-board-panel]="planView() === 'board'"
          data-testid="daily-plan-panel"
        >
          <div class="card-body p-3.5 sm:p-5 gap-3.5 sm:gap-4">
            <!-- Daily Plan Header -->
            <div class="plan-head flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-col gap-0.5 min-w-0">
                <h2 class="text-sm sm:text-base font-bold m-0">Daily plan</h2>
                @if (load().totalCount > 0 || load().focusedMin > 0) {
                  <span class="text-xs muted" data-testid="today-progress-summary">
                    {{ load().doneCount }}/{{ load().totalCount }} done
                    @if (load().focusedMin > 0) {
                      · {{ formatDur(load().focusedMin) }} focused
                    }
                    @if (load().plannedMin > load().doneMin) {
                      · <span data-testid="time-left">{{ formatDur(load().plannedMin - load().doneMin) }} left</span>
                    }
                  </span>
                }
              </div>

              <div class="plan-head-tools flex items-center gap-2 flex-wrap">
                @if (dailyFocusTarget() > 0) {
                  <div
                    class="deep-work-meter"
                    [class.is-met]="focusTargetMet()"
                    data-testid="daily-focus-target"
                    [attr.data-met]="'' + focusTargetMet()"
                    [attr.title]="'Daily deep-work target: ' + dayPomodoros() + '/' + dailyFocusTarget() + ' focus sessions' + (load().focusedMin > 0 ? ' (' + formatDur(load().focusedMin) + ' focused)' : '')"
                  >
                    <span class="deep-work-dots" aria-hidden="true">
                      @for (filled of focusTargetDots(); track $index) {
                        <i class="deep-work-dot" [class.filled]="filled"></i>
                      }
                    </span>
                    <span class="text-xs font-medium whitespace-nowrap">
                      {{ dayPomodoros() }}/{{ dailyFocusTarget() }} deep work@if (focusTargetMet()) { ✓ }
                    </span>
                  </div>
                }

                <div
                  class="plan-view-toggle p-0.5 rounded-lg bg-base-200 border border-base-300 gap-0.5"
                  role="group"
                  aria-label="Daily plan layout"
                  data-testid="plan-view-toggle"
                >
                  <button
                    type="button"
                    class="btn btn-xs border-0"
                    [class.btn-neutral]="planView() === 'list'"
                    [class.btn-ghost]="planView() !== 'list'"
                    [attr.aria-pressed]="'' + (planView() === 'list')"
                    data-testid="plan-view-list"
                    (click)="setPlanView('list')"
                  >
                    List
                  </button>
                  <button
                    type="button"
                    class="btn btn-xs border-0 plan-view-board"
                    [class.btn-neutral]="planView() === 'board'"
                    [class.btn-ghost]="planView() !== 'board'"
                    [attr.aria-pressed]="'' + (planView() === 'board')"
                    data-testid="plan-view-board"
                    (click)="setPlanView('board')"
                  >
                    Board
                  </button>
                  <button
                    type="button"
                    class="btn btn-xs border-0"
                    [class.btn-neutral]="planView() === 'timeline'"
                    [class.btn-ghost]="planView() !== 'timeline'"
                    [attr.aria-pressed]="'' + (planView() === 'timeline')"
                    data-testid="plan-view-timeline"
                    (click)="setPlanView('timeline')"
                  >
                    Timeline
                  </button>
                </div>
              </div>
            </div>

            @if (load().totalCount > 0) {
              <progress
                class="progress progress-primary w-full h-1.5"
                [value]="load().doneCount"
                [max]="load().totalCount"
                aria-label="Daily task completion"
              ></progress>
            }

            @if (filteredTasks().length === 0) {
              <div class="py-4 text-center text-sm muted">
                @if (visibleTasks().length > 0 && state.contextLens() !== 'all') {
                  No {{ state.contextLens() === 'work' ? 'Work' : 'Personal' }} tasks for {{ pullTargetLabel() }}.
                  <button type="button" class="link ml-1" (click)="state.setContextLens('all')">Show all</button>
                } @else if (state.bucket().length > 0) {
                  No tasks scheduled for {{ pullTargetLabel() }} yet. Pull tasks from your Bucket or click + Add task.
                } @else {
                  No tasks planned for {{ pullTargetLabel() }} yet. Click + Add task (or press N) to add one.
                }
              </div>
            } @else {
              <div class="flex flex-col gap-4">
                @if (activeFilteredTasks().length === 0 && waitingTasks().length === 0) {
                  <p class="m-0 py-3 text-center text-sm" data-testid="plan-all-done">
                    Everything planned for {{ pullTargetLabel() }} is done.
                  </p>
                }

                @if (planView() === 'timeline') {
                  <dp-day-timeline
                    [tasks]="timelineTasks()"
                    [nowMin]="isToday() ? nowMin() : null"
                    (edit)="state.openEditTask($event)"
                  />
                } @else {
                @if (spotlightTask(); as main) {
                  <section class="flex flex-col gap-2 pb-2 border-b border-base-300" data-testid="spotlight-section">
                    <div class="flex items-center justify-between gap-2">
                      <h3 class="text-xs font-bold flex items-center gap-1.5 m-0 text-warning">
                        <span>★ Main event</span>
                      </h3>
                    </div>
                    <dp-task-card [task]="main" [conflict]="conflicts().has(main.id)" [showCategory]="true" />
                  </section>
                }

                @if (scheduledTasks().length > 0) {
                  <section class="flex flex-col gap-2" data-testid="scheduled-section">
                    <div class="flex items-center justify-between gap-2">
                      <h3 class="text-xs font-bold flex items-center gap-1.5 m-0">
                        <span>Scheduled</span>
                      </h3>
                      <span class="text-xs muted">{{ scheduledTasks().length }}</span>
                    </div>
                    <div
                      [class.plan-list-grid]="planView() === 'list'"
                      [class.sticky-board-grid]="planView() === 'board'"
                    >
                      @for (t of scheduledTasks(); track t.id) {
                        <dp-task-card [task]="t" [conflict]="conflicts().has(t.id)" [showCategory]="true" [now]="isNow(t)" />
                      }
                    </div>
                  </section>
                }

                @if (untimedGroups().length > 0) {
                  <div
                    class="flex flex-col gap-4"
                    [class.pt-2]="scheduledTasks().length > 0"
                    [class.border-t]="scheduledTasks().length > 0"
                    [class.border-base-300]="scheduledTasks().length > 0"
                  >
                    @for (group of untimedGroups(); track group.category.id) {
                      <section
                        class="dp-cat-card"
                        [attr.data-category]="group.category.id"
                        [attr.data-cat]="group.category.id"
                      >
                        <div class="dp-cat-head px-3.5 py-2.5 border-b border-base-300/70 flex items-center justify-between gap-2">
                          <h3 class="text-xs font-bold flex items-center gap-1.5 m-0">
                            <i class="cat-dot" [style.background]="'var(' + group.category.colorVar + ')'"></i>
                            <span>{{ group.category.label }}</span>
                          </h3>
                          <span class="text-xs muted">{{ group.totalCount }}</span>
                        </div>
                        <div
                          class="p-3"
                          [class.plan-list-grid]="planView() === 'list'"
                          [class.sticky-board-grid]="planView() === 'board'"
                        >
                          @for (t of group.tasks; track t.id) {
                            <dp-task-card [task]="t" [conflict]="false" />
                          }
                        </div>
                      </section>
                    }
                  </div>
                }

                }

                @if (waitingTasks().length > 0) {
                  <section class="flex flex-col gap-2 pt-2 border-t border-base-300" data-testid="waiting-section">
                    <button
                      type="button"
                      class="flex items-center gap-2 text-left bg-transparent border-0 p-0 cursor-pointer text-xs font-bold muted"
                      data-testid="waiting-section-toggle"
                      [attr.aria-expanded]="'' + isWaitingExpanded()"
                      (click)="isWaitingExpanded.set(!isWaitingExpanded())"
                    >
                      <span>{{ isWaitingExpanded() ? '▾' : '▸' }} Waiting on</span>
                      <span class="badge badge-xs badge-ghost">{{ waitingTasks().length }}</span>
                    </button>
                    @if (isWaitingExpanded()) {
                      <div
                        [class.plan-list-grid]="planView() === 'list'"
                        [class.sticky-board-grid]="planView() === 'board'"
                      >
                        @for (t of waitingTasks(); track t.id) {
                          <dp-task-card [task]="t" [conflict]="false" [showCategory]="true" />
                        }
                      </div>
                    }
                  </section>
                }

                @if (doneTasks().length > 0 && planView() !== 'timeline') {
                  <section class="flex flex-col gap-2 pt-2 border-t border-base-300" data-testid="done-section">
                    <button
                      type="button"
                      class="flex items-center gap-2 text-left bg-transparent border-0 p-0 cursor-pointer text-xs font-bold"
                      data-testid="done-section-toggle"
                      [attr.aria-expanded]="'' + isDoneExpanded()"
                      (click)="isDoneExpanded.set(!isDoneExpanded())"
                    >
                      {{ isDoneExpanded() ? '▾' : '▸' }} {{ doneTasks().length }} done
                    </button>
                    @if (isDoneExpanded()) {
                      <div class="plan-list-grid">
                        @for (t of doneTasks(); track t.id) {
                          <dp-task-card [task]="t" [showCategory]="true" />
                        }
                      </div>
                    }
                  </section>
                }
              </div>
            }

            <form
              class="flex gap-2 pt-2 border-t border-base-300"
              data-testid="inline-quick-add-form"
              (submit)="submitInlineTask($event)"
            >
              <input
                type="text"
                class="input input-bordered input-sm flex-1 min-w-0 min-h-9"
                [placeholder]="'+ Quick add to ' + pullTargetLabel() + '…'"
                aria-label="Quick add task to selected day"
                data-testid="inline-quick-add-input"
                [value]="inlineTaskDraft()"
                (input)="onInlineInput($event)"
              />
              <button
                type="submit"
                class="btn btn-outline btn-sm min-h-9 flex-none"
                [disabled]="!inlineTaskDraft().trim()"
              >
                Add
              </button>
            </form>
            @if (inlineParse(); as p) {
              <p class="m-0 -mt-1 text-xs flex flex-wrap items-center gap-x-2" data-testid="quick-parse-preview">
                <span>Adds “{{ p.title }}” with {{ describe(p) }}.</span>
                <button type="button" class="link" (click)="keepInlineAsTyped.set(true)">Keep as typed</button>
              </p>
            }
          </div>
        </section>

        @if (todayFocusLog().length > 0) {
          <section class="card bg-base-100 border border-base-300" data-testid="today-focus-log">
            <div class="card-body p-3 sm:p-4 gap-2.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  class="flex items-center gap-2 text-left bg-transparent border-0 p-0 cursor-pointer font-bold text-sm"
                  data-testid="today-focus-log-toggle"
                  [attr.aria-expanded]="'' + isFocusLogExpanded()"
                  (click)="toggleFocusLog()"
                >
                  <span>{{ isFocusLogExpanded() ? '▾' : '▸' }} Focus log</span>
                  <span class="badge badge-sm badge-ghost">
                    {{ todayFocusLog().length }} {{ todayFocusLog().length === 1 ? 'session' : 'sessions' }} · {{ formatDur(todayFocusTotalMin()) }}
                  </span>
                </button>

                <button
                  type="button"
                  class="btn btn-outline btn-xs min-h-8"
                  data-testid="copy-day-summary-btn"
                  (click)="copyDaySummary()"
                >
                  Copy summary
                </button>
              </div>

              @if (isFocusLogExpanded()) {
                <div class="flex flex-col gap-1.5 pt-1 border-t border-base-300" data-testid="today-focus-log-list">
                  @for (entry of todayFocusLog(); track entry.id) {
                    <div class="flex items-start justify-between gap-2 text-xs py-1">
                      <div class="flex items-start gap-2 min-w-0 flex-1">
                        @if (entry.timeLabel) {
                          <span class="font-mono muted flex-none pt-0.5">{{ entry.timeLabel }}</span>
                        }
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
              }
            </div>
          </section>
        }
      </div>

      <!-- Context Right Rail: Weekly Goals, Bucket, Upcoming & Daily Note -->
      <aside class="today-rail" aria-label="Planning sidebar">
        <!-- This Week's Goals -->
        <section class="card bg-base-100 border border-base-300" data-testid="today-week-goals">
          <div class="card-body p-3 sm:p-4 gap-2.5">
            <div class="flex items-center justify-between gap-2">
              <h2 class="text-sm sm:text-base font-bold m-0">This week’s goals</h2>
              <a routerLink="/plan/week" class="link text-xs muted whitespace-nowrap">
                @if (weeklyGoals().length > 0) {
                  {{ weeklyGoalsDone() }}/{{ weeklyGoals().length }} · Week →
                } @else {
                  Set in Week →
                }
              </a>
            </div>
            @if (weeklyGoals().length === 0) {
              <p class="text-xs muted m-0">
                Keep your weekly targets visible while planning each day.
              </p>
            } @else {
              <div class="flex flex-col gap-2.5">
                @for (g of weeklyGoals(); track g.id) {
                  <div class="p-2.5 rounded-lg bg-base-200/45 border border-base-300/80 flex flex-col gap-2 min-w-0">
                    <label class="flex items-start gap-2 cursor-pointer min-w-0">
                      <input
                        type="checkbox"
                        class="checkbox checkbox-xs checkbox-primary flex-none mt-0.5"
                        [checked]="g.done"
                        [attr.aria-label]="'Toggle weekly goal ' + g.title"
                        (change)="state.toggleGoal(currentWeekPlanId(), g.id)"
                      />
                      <span class="text-xs sm:text-[13px] font-medium leading-snug flex-1 min-w-0 break-words" [class.line-through]="g.done" [class.muted]="g.done">
                        {{ g.title }}
                      </span>
                    </label>
                    @if (goalProgressLabel(g.id) || !g.done) {
                      <div class="pl-6 flex flex-wrap items-center justify-between gap-1.5 min-w-0">
                        @if (goalProgressLabel(g.id); as prog) {
                          <span class="badge badge-ghost badge-xs whitespace-nowrap" data-testid="goal-progress-badge">
                            {{ prog }}
                          </span>
                        } @else {
                          <span></span>
                        }
                        @if (!g.done) {
                          <button
                            type="button"
                            class="btn btn-xs px-2 flex-none"
                            [class.btn-neutral]="linkingGoalId() === g.id"
                            [class.btn-outline]="linkingGoalId() !== g.id"
                            data-testid="goal-link-tasks-btn"
                            [attr.aria-expanded]="'' + (linkingGoalId() === g.id)"
                            [attr.aria-label]="'Link tasks to goal ' + g.title"
                            (click)="toggleGoalLink(g.id)"
                          >
                            Link tasks
                          </button>
                        }
                      </div>
                    }
                    @if (linkingGoalId() === g.id) {
                      <dp-goal-link-panel
                        [goal]="g"
                        [scopeDates]="[state.selectedDate()]"
                        (closed)="linkingGoalId.set(null)"
                      />
                    }
                  </div>
                }
              </div>
            }
          </div>
        </section>

        <!-- Bucket (grouped by category & priority; multi-select pull into Daily plan) -->
        @if (filteredBucket().length > 0) {
          <section class="card bg-base-100 border border-base-300" data-testid="bucket-panel">
            <div class="card-body p-3.5 sm:p-5 gap-3.5 sm:gap-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  class="flex items-center gap-2 text-left bg-transparent border-0 p-0 cursor-pointer font-bold text-sm"
                  [attr.aria-expanded]="'' + isBucketExpanded()"
                  (click)="toggleBucket()"
                >
                  <span>{{ isBucketExpanded() ? '▾' : '▸' }} Bucket</span>
                  <span class="badge badge-sm badge-ghost">
                    @if (state.contextLens() !== 'all' && filteredBucket().length !== state.bucket().length) {
                      {{ filteredBucket().length }}/{{ state.bucket().length }}
                    } @else {
                      {{ filteredBucket().length }}
                    }
                  </span>
                </button>

                <div class="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    class="btn btn-outline btn-xs"
                    data-testid="expand-bucket-btn"
                    aria-label="Expand bucket view"
                    (click)="expandBucket()"
                  >
                    Expand
                  </button>
                  @if (isBucketExpanded() && pullableBucketIds().length > 1) {
                    <button
                      type="button"
                      class="btn btn-ghost btn-xs"
                      [attr.aria-label]="allPullableSelected() ? 'Clear bucket selection' : 'Select all bucket tasks'"
                      (click)="toggleSelectAllBucket()"
                    >
                      {{ allPullableSelected() ? 'Clear' : 'Select all' }}
                    </button>
                  }
                  @if (selectedBucketCount() > 0) {
                    <button
                      type="button"
                      class="btn btn-primary btn-xs min-h-8"
                      data-testid="pull-selected-btn"
                      (click)="pullSelected()"
                    >
                      + Pull selected ({{ selectedBucketCount() }})
                    </button>
                  }
                </div>
              </div>

              @if (isBucketExpanded()) {
                <div class="bucket-scroll-area flex flex-col gap-3">
                  @for (group of bucketCategoryGroups(); track group.category.id) {
                    <section
                      class="dp-cat-card"
                      [attr.data-bucket-category]="group.category.id"
                      [attr.data-cat]="group.category.id"
                    >
                      <div class="dp-cat-head px-3.5 py-2.5 border-b border-base-300/70 flex items-center justify-between gap-2">
                        <h3 class="text-xs font-bold flex items-center gap-1.5 m-0">
                          <i class="cat-dot" [style.background]="'var(' + group.category.colorVar + ')'"></i>
                          <span>{{ group.category.label }}</span>
                        </h3>
                        <span class="text-xs muted">{{ group.totalCount }}</span>
                      </div>

                      <div class="p-2.5 flex flex-col gap-2">
                      @for (t of group.tasks; track t.id) {
                        <div
                          class="p-2.5 rounded-lg bg-base-100 border border-base-300/80 flex items-center justify-between gap-2.5"
                          [attr.data-bucket-task]="t.id"
                          [attr.data-cat]="t.category"
                        >
                          <div class="flex items-start gap-2 min-w-0 flex-1">
                            @if (!inPlanOnSelectedDate().has(t.id)) {
                              <input
                                type="checkbox"
                                class="checkbox checkbox-sm checkbox-primary mt-0.5 flex-none"
                                [checked]="selectedBucketIds().has(t.id)"
                                [attr.aria-label]="'Select ' + t.title + ' to pull'"
                                (change)="toggleBucketSelection(t.id)"
                              />
                            }
                            <div class="min-w-0 flex-1">
                              <button
                                type="button"
                                class="text-sm font-semibold leading-snug break-words text-left bg-transparent border-0 p-0 cursor-pointer hover:underline"
                                (click)="state.openEditTask(t)"
                              >
                                {{ t.title }}
                              </button>
                              <div class="flex flex-wrap items-center gap-1.5 mt-0.5 text-xs muted">
                                @if (t.priority === 'high') {
                                  <span class="badge badge-error badge-outline badge-xs">High</span>
                                }
                                @if (recurrenceLabel(t.recurrence); as recLabel) {
                                  <span class="badge badge-info badge-outline badge-xs" data-testid="bucket-recurrence-badge">↻ {{ recLabel }}</span>
                                }
                                @if (t.subtasks.length > 0) {
                                  <span>{{ doneSubCount(t) }}/{{ t.subtasks.length }} steps</span>
                                }
                                @if (daysWorkedOf(t.id) > 0) {
                                  <span class="badge badge-ghost badge-xs" data-testid="bucket-days-worked">
                                    {{ daysWorkedOf(t.id) }}d worked
                                  </span>
                                }
                                @if (focusSessionsOf(t.id) > 0) {
                                  <span
                                    class="badge badge-primary badge-outline badge-xs"
                                    data-testid="bucket-focus-sessions"
                                    [title]="formatDur(focusedOf(t.id)) + ' total focused'"
                                  >
                                    {{ focusSessionsOf(t.id) }} {{ focusSessionsOf(t.id) === 1 ? 'focus session' : 'focus sessions' }}@if (focusedOf(t.id) > 0) { · {{ formatDur(focusedOf(t.id)) }}}
                                  </span>
                                } @else if (focusedOf(t.id) > 0) {
                                  <span class="badge badge-primary badge-outline badge-xs" data-testid="bucket-focused-badge">
                                    {{ formatDur(focusedOf(t.id)) }} focused
                                  </span>
                                }
                              </div>
                            </div>
                          </div>

                          <div class="flex items-center gap-1 flex-none">
                            @if (pulledOnSelectedDate().has(t.id)) {
                              <span class="badge badge-success badge-outline badge-xs" data-testid="in-plan-badge">
                                In plan
                              </span>
                            } @else if (doneOnSelectedDate().has(t.id)) {
                              <span class="badge badge-success badge-outline badge-xs" data-testid="done-today-badge">
                                {{ state.selectedDate() === state.today() ? 'Done today ✓' : 'Done ✓' }}
                              </span>
                            } @else {
                              <button
                                type="button"
                                class="btn btn-outline btn-xs min-h-7 whitespace-nowrap"
                                [attr.aria-label]="'Pull ' + t.title + ' into plan'"
                                (click)="pullOne(t.id)"
                              >
                                + {{ pullTargetLabel() }}
                              </button>
                            }
                          </div>
                        </div>
                      }
                      </div>
                    </section>
                  }
                </div>
              }
            </div>
          </section>
        }

        <!-- Upcoming (future goals & future-month recurring tasks) -->
        @if (filteredUpcomingBucket().length > 0) {
          <section class="card bg-base-100 border border-base-300" data-testid="upcoming-bucket-panel">
            <div class="card-body p-3.5 sm:p-5 gap-3.5 sm:gap-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  class="flex items-center gap-2 text-left bg-transparent border-0 p-0 cursor-pointer font-bold text-sm"
                  data-testid="upcoming-bucket-toggle"
                  [attr.aria-expanded]="'' + isUpcomingExpanded()"
                  (click)="toggleUpcoming()"
                >
                  <span>{{ isUpcomingExpanded() ? '▾' : '▸' }} Upcoming</span>
                  <span class="badge badge-sm badge-ghost">
                    @if (state.contextLens() !== 'all' && filteredUpcomingBucket().length !== state.upcomingBucket().length) {
                      {{ filteredUpcomingBucket().length }}/{{ state.upcomingBucket().length }}
                    } @else {
                      {{ filteredUpcomingBucket().length }}
                    }
                  </span>
                </button>
                <span class="text-xs muted">Future goals &amp; months</span>
              </div>

              @if (isUpcomingExpanded()) {
                <div class="flex flex-col gap-2" data-testid="upcoming-bucket-list">
                  @for (item of filteredUpcomingBucket(); track item.task.id) {
                    <div
                      class="p-2.5 rounded-lg cat-tint flex items-center justify-between gap-2.5"
                      [attr.data-upcoming-task]="item.task.id"
                      [attr.data-cat]="item.task.category"
                    >
                      <div class="min-w-0 flex-1">
                        <button
                          type="button"
                          class="text-sm font-semibold leading-snug break-words text-left bg-transparent border-0 p-0 cursor-pointer hover:underline"
                          (click)="state.openEditTask(item.task)"
                        >
                          {{ item.task.title }}
                        </button>
                        <div class="flex flex-wrap items-center gap-1.5 mt-0.5 text-xs muted">
                          <span class="badge badge-ghost badge-xs whitespace-nowrap" data-testid="upcoming-period-badge">
                            Starts {{ item.periodLabel }}
                          </span>
                          @if (item.goalTitle) {
                            <span
                              class="badge badge-ghost badge-xs max-w-[180px] overflow-hidden justify-start"
                              [attr.title]="item.goalTitle"
                            >
                              <span class="truncate">◎ {{ item.goalTitle }}</span>
                            </span>
                          }
                          @if (item.task.priority === 'high') {
                            <span class="badge badge-error badge-outline badge-xs">High</span>
                          }
                          @if (recurrenceLabel(item.task.recurrence); as recLabel) {
                            <span class="badge badge-info badge-outline badge-xs">↻ {{ recLabel }}</span>
                          }
                        </div>
                      </div>

                      <div class="flex items-center gap-1 flex-none">
                        @if (pulledOnSelectedDate().has(item.task.id)) {
                          <span class="badge badge-success badge-outline badge-xs" data-testid="in-plan-badge">
                            In plan
                          </span>
                        } @else if (doneOnSelectedDate().has(item.task.id)) {
                          <span class="badge badge-success badge-outline badge-xs" data-testid="done-today-badge">
                            {{ state.selectedDate() === state.today() ? 'Done today ✓' : 'Done ✓' }}
                          </span>
                        } @else {
                          <button
                            type="button"
                            class="btn btn-outline btn-xs min-h-7 whitespace-nowrap"
                            [attr.aria-label]="'Pull ' + item.task.title + ' into plan'"
                            (click)="pullOne(item.task.id)"
                          >
                            + {{ pullTargetLabel() }}
                          </button>
                        }
                      </div>
                    </div>
                  }
                </div>
              }
            </div>
          </section>
        }

        <!-- Daily Note (expanded by default) -->
        <section class="card bg-base-100 border border-base-300" data-testid="daily-note-card">
          <div class="card-body p-3 sm:p-4 gap-2">
            <div class="flex items-center justify-between gap-2">
              <button
                type="button"
                class="flex items-center gap-2 text-left bg-transparent border-0 p-0 cursor-pointer font-bold text-sm"
                data-testid="daily-note-toggle"
                [attr.aria-expanded]="'' + isNoteExpanded()"
                (click)="toggleNote()"
              >
                <span>{{ isNoteExpanded() ? '▾' : '▸' }} Daily note</span>
              </button>
              <span class="text-xs muted" data-testid="note-status">{{ noteStatus() }}</span>
            </div>
            @if (isNoteExpanded()) {
              <textarea
                id="day-note"
                rows="3"
                class="textarea textarea-bordered textarea-sm w-full"
                placeholder="Wins, blockers, or shutdown notes for this day…"
                aria-label="Note for this day"
                [value]="noteDraft()"
                (input)="onNoteInput($event)"
                (blur)="flushNote()"
              ></textarea>
            }
          </div>
        </section>
      </aside>
    </div>
  `,
})
export class TodayPageComponent {
  readonly state = inject(PlannerStateService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  readonly noteDraft = signal('');
  readonly noteStatus = signal('');
  readonly planView = signal<PlanView>(readStoredPlanView());
  readonly isNoteExpanded = signal(true);
  readonly inlineTaskDraft = signal('');
  readonly isBucketExpanded = signal(true);
  readonly isUpcomingExpanded = signal(true);
  readonly isFocusLogExpanded = signal(false);
  readonly isWaitingExpanded = signal(false);
  readonly isDoneExpanded = signal(true);
  readonly keepInlineAsTyped = signal(false);
  readonly nowMin = signal(minutesNow());
  readonly dismissedHandoffDate = signal<string | null>(null);
  readonly selectedBucketIds = signal<Set<string>>(new Set());
  readonly linkingGoalId = signal<string | null>(null);

  private noteTimer: ReturnType<typeof setTimeout> | null = null;
  private noteDate = '';
  private loadedRevision = -1;
  private lastSyncedNote = '';

  readonly isToday = computed(() => this.state.selectedDate() === this.state.today());

  readonly heading = computed(() => {
    const iso = this.state.selectedDate();
    return iso === this.state.today() ? `Today, ${shortDate(iso)}` : longDate(iso);
  });

  readonly pullTargetLabel = computed(() =>
    this.state.selectedDate() === this.state.today()
      ? 'Today'
      : shortDate(this.state.selectedDate()),
  );

  readonly stripDays = computed(() => {
    const monday = mondayOf(this.state.selectedDate());
    const byDate = this.state.tasksByDate();
    return weekDates(monday).map(iso => ({
      iso,
      letter: dayLetter(iso),
      dayNum: Number(iso.slice(8, 10)),
      label: longDate(iso),
      status: dayStatus(byDate[iso] ?? []),
    }));
  });

  readonly visibleTasks = computed(() =>
    sortTasksByPriority(tasksForDayView(this.state.tasks(), this.state.selectedDate())),
  );

  readonly filteredTasks = computed(() =>
    filterTasksByLens(this.visibleTasks(), this.state.contextLens()),
  );

  readonly filteredBucket = computed(() =>
    filterTasksByLens(this.state.bucket(), this.state.contextLens()),
  );

  readonly filteredUpcomingBucket = computed(() => {
    const lens = this.state.contextLens();
    return this.state.upcomingBucket().filter(item => matchesContextLens(item.task.category, lens));
  });

  readonly hiddenByLensCount = computed(
    () =>
      this.visibleTasks().length -
      this.filteredTasks().length +
      (this.state.bucket().length - this.filteredBucket().length),
  );

  readonly load = computed(() =>
    dayLoad(
      this.visibleTasks(),
      this.state.days()[this.state.selectedDate()],
      this.state.settings().dailyCapacityMin,
    ),
  );

  readonly dailyFocusTarget = computed(() => this.state.settings().dailyFocusTarget);
  readonly dayPomodoros = computed(() =>
    dayPomodoroCount(this.state.days()[this.state.selectedDate()]),
  );
  readonly focusTargetDots = computed(() =>
    Array.from({ length: this.dailyFocusTarget() }, (_, i) => i < this.dayPomodoros()),
  );
  readonly focusTargetMet = computed(
    () => this.dailyFocusTarget() > 0 && this.dayPomodoros() >= this.dailyFocusTarget(),
  );

  readonly todayFocusLog = computed(() =>
    focusLogForDates([this.state.selectedDate()], this.state.days(), this.state.tasks()),
  );
  readonly todayFocusTotalMin = computed(() =>
    this.todayFocusLog().reduce((sum, e) => sum + e.minutes, 0),
  );

  readonly pulledOnSelectedDate = computed(() => {
    const ids = new Set<string>();
    for (const t of this.visibleTasks()) {
      if (!t.done && t.sourceTaskId) ids.add(t.sourceTaskId);
    }
    return ids;
  });

  readonly doneOnSelectedDate = computed(() => {
    const ids = new Set<string>();
    for (const t of this.visibleTasks()) {
      if (t.done && t.sourceTaskId) ids.add(t.sourceTaskId);
    }
    return ids;
  });

  readonly inPlanOnSelectedDate = computed(() =>
    bucketIdsInPlan(this.visibleTasks(), this.state.selectedDate()),
  );

  readonly bucketCategoryGroups = computed(() => groupTasksByCategory(this.filteredBucket()));

  readonly pullableBucketIds = computed(() => {
    const inPlan = this.inPlanOnSelectedDate();
    return this.filteredBucket()
      .filter(t => !inPlan.has(t.id))
      .map(t => t.id);
  });

  readonly selectedBucketCount = computed(() => {
    const pullable = new Set(this.pullableBucketIds());
    let count = 0;
    for (const id of this.selectedBucketIds()) {
      if (pullable.has(id)) count += 1;
    }
    return count;
  });

  readonly allPullableSelected = computed(() => {
    const ids = this.pullableBucketIds();
    return ids.length > 0 && ids.every(id => this.selectedBucketIds().has(id));
  });

  readonly yesterdayHandoff = computed(
    () => this.state.days()[addDays(this.state.selectedDate(), -1)]?.firstThingNext?.trim() || '',
  );
  readonly showHandoffBanner = computed(
    () => Boolean(this.yesterdayHandoff()) && this.dismissedHandoffDate() !== this.state.selectedDate(),
  );
  readonly isShutdownDone = computed(
    () => Boolean(this.state.days()[this.state.selectedDate()]?.shutdownAt),
  );

  readonly waitingTasks = computed(() => this.filteredTasks().filter(isWaitingTask));
  readonly activeFilteredTasks = computed(() =>
    this.filteredTasks().filter(t => !t.done && !isWaitingTask(t)),
  );
  readonly doneTasks = computed(() => this.filteredTasks().filter(t => t.done));
  readonly timelineTasks = computed(() => [...this.activeFilteredTasks(), ...this.doneTasks()]);
  readonly inlineParse = computed(() =>
    this.keepInlineAsTyped() ? null : parseQuickTask(this.inlineTaskDraft(), this.state.today()),
  );
  readonly spotlightTask = computed(
    () => this.activeFilteredTasks().find(t => t.spotlight) ?? null,
  );
  readonly remainingActiveTasks = computed(() => {
    const spId = this.spotlightTask()?.id;
    return spId
      ? this.activeFilteredTasks().filter(t => t.id !== spId)
      : this.activeFilteredTasks();
  });

  readonly conflicts = computed(() => detectConflicts(this.activeFilteredTasks()));

  readonly currentWeekPlanId = computed(() => weekPlanId(this.state.selectedDate()));
  readonly weeklyGoals = computed(() => this.state.plans()[this.currentWeekPlanId()]?.goals ?? []);
  readonly weeklyGoalsDone = computed(() => this.weeklyGoals().filter(g => g.done).length);

  readonly scheduledTasks = computed(() =>
    sortTimedTasks(this.remainingActiveTasks().filter(t => t.startTime !== null)),
  );
  readonly untimedGroups = computed(() =>
    groupTasksByCategory(this.remainingActiveTasks().filter(t => t.startTime === null)),
  );

  constructor() {
    effect(() => {
      const iso = this.state.selectedDate();
      const rev = this.state.dataRevision();
      const saved = this.state.days()[iso]?.note ?? '';
      if (iso !== this.noteDate || rev !== this.loadedRevision) {
        if (this.noteDate && iso !== this.noteDate) {
          this.flushNote();
        }
        this.noteDate = iso;
        this.loadedRevision = rev;
        this.lastSyncedNote = saved;
        this.noteDraft.set(saved);
        this.noteStatus.set('');
      } else if (
        saved !== this.lastSyncedNote &&
        !this.noteTimer &&
        this.noteDraft() === this.lastSyncedNote
      ) {
        this.lastSyncedNote = saved;
        this.noteDraft.set(saved);
        this.noteStatus.set('');
      }
    });

    const clock = setInterval(() => this.nowMin.set(minutesNow()), 30_000);
    this.destroyRef.onDestroy(() => clearInterval(clock));

    if (typeof document !== 'undefined') {
      const onKey = (e: KeyboardEvent) => {
        if (e.key !== 'n' || e.ctrlKey || e.metaKey || e.altKey) return;
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (
          this.state.taskModalRequest() ||
          this.state.ritualRequest() ||
          this.state.commandPaletteOpen() ||
          this.state.goalBuilderSeed()
        ) {
          return;
        }
        e.preventDefault();
        this.state.openTaskModal();
      };
      document.addEventListener('keydown', onKey);
      this.destroyRef.onDestroy(() => {
        document.removeEventListener('keydown', onKey);
        this.flushNote();
      });
    } else {
      this.destroyRef.onDestroy(() => this.flushNote());
    }
  }

  formatDur(min: number): string {
    return formatDuration(min);
  }

  recurrenceLabel(rec: Recurrence | undefined): string {
    return recurrenceShortLabel(rec);
  }

  doneSubCount(t: TaskItem): number {
    return t.subtasks.filter(s => s.done).length;
  }

  focusedOf(taskId: string): number {
    return this.state.bucketStats()[taskId]?.focusMinutes ?? 0;
  }

  focusSessionsOf(taskId: string): number {
    return this.state.bucketStats()[taskId]?.focusSessions ?? 0;
  }

  daysWorkedOf(taskId: string): number {
    return this.state.bucketStats()[taskId]?.daysWorked ?? 0;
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

  toggleGoalLink(goalId: string): void {
    this.linkingGoalId.update(cur => (cur === goalId ? null : goalId));
  }

  setPlanView(mode: PlanView): void {
    this.planView.set(mode);
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(PLAN_VIEW_KEY, mode);
    } catch {}
  }

  toggleNote(): void {
    this.isNoteExpanded.update(open => !open);
  }

  asInputValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  async submitInlineTask(event: Event): Promise<void> {
    event.preventDefault();
    const typed = this.inlineTaskDraft().trim();
    if (!typed) return;
    const parsed = this.inlineParse();
    const date = parsed?.date ?? this.state.selectedDate();
    const created = await this.state.addTask({
      title: parsed?.title ?? typed,
      date,
      startTime: parsed?.startTime ?? null,
      durationMin: parsed?.durationMin,
      priority: parsed?.high ? 'high' : 'normal',
      category: parsed?.category ?? (this.state.contextLens() === 'personal' ? 'personal' : 'work'),
    });
    if (!created) return;
    this.inlineTaskDraft.set('');
    this.keepInlineAsTyped.set(false);
    if (date !== this.state.selectedDate()) {
      this.toast.show(`Added “${created.title}” to ${shortDate(date)}.`, {
        label: 'Open day',
        run: () => this.selectDate(date),
      });
    }
  }

  onInlineInput(event: Event): void {
    const val = this.asInputValue(event);
    this.inlineTaskDraft.set(val);
    if (!val.trim()) this.keepInlineAsTyped.set(false);
  }

  describe(p: QuickParse): string {
    return describeQuickParse(p);
  }

  isNow(t: TaskItem): boolean {
    if (!this.isToday() || !t.startTime) return false;
    const start = toMinutes(t.startTime);
    return this.nowMin() >= start && this.nowMin() < start + t.durationMin;
  }

  toggleBucket(): void {
    this.isBucketExpanded.update(open => !open);
  }

  expandBucket(): void {
    this.state.openKickoff({
      date: this.state.selectedDate(),
      title: 'Buckets',
      lens: this.state.contextLens(),
      initialPane: 'buckets',
    });
  }

  toggleUpcoming(): void {
    this.isUpcomingExpanded.update(open => !open);
  }

  toggleFocusLog(): void {
    this.isFocusLogExpanded.update(open => !open);
  }

  dismissHandoff(): void {
    this.dismissedHandoffDate.set(this.state.selectedDate());
  }

  async addHandoffTask(): Promise<void> {
    const title = this.yesterdayHandoff();
    if (!title) return;
    const created = await this.state.addTask({ title, date: this.state.selectedDate() });
    if (created) this.dismissHandoff();
  }

  async copyDaySummary(): Promise<void> {
    const md = formatDayFocusMarkdown(
      this.state.selectedDate(),
      this.todayFocusLog(),
      this.visibleTasks().filter(t => t.done),
    );
    const ok = await copyTextToClipboard(md);
    this.toast.show(ok ? 'Copied daily focus summary.' : 'Could not copy to clipboard.');
  }

  toggleBucketSelection(id: string): void {
    if (this.inPlanOnSelectedDate().has(id)) return;
    this.selectedBucketIds.update(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  toggleSelectAllBucket(): void {
    const ids = this.pullableBucketIds();
    if (this.allPullableSelected()) {
      this.selectedBucketIds.set(new Set());
    } else {
      this.selectedBucketIds.set(new Set(ids));
    }
  }

  pullOne(id: string): void {
    this.selectedBucketIds.update(prev => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    void this.state.pullToDate(id, this.state.selectedDate());
  }

  pullSelected(): void {
    const pullable = new Set(this.pullableBucketIds());
    const ids = [...this.selectedBucketIds()].filter(id => pullable.has(id));
    if (!ids.length) return;
    this.selectedBucketIds.set(new Set());
    void this.state.pullManyToDate(ids, this.state.selectedDate());
  }

  selectDate(iso: string): void {
    this.flushNote();
    this.state.openDate(iso);
  }

  shiftDay(delta: number): void {
    this.selectDate(addDays(this.state.selectedDate(), delta));
  }

  onNoteInput(event: Event): void {
    const val = (event.target as HTMLTextAreaElement).value;
    this.noteDraft.set(val);
    this.noteStatus.set('Saving…');
    if (this.noteTimer) clearTimeout(this.noteTimer);
    const date = this.state.selectedDate();
    this.noteTimer = setTimeout(() => {
      this.noteTimer = null;
      this.lastSyncedNote = val;
      void this.state.saveDayNote(date, val).then(() => {
        if (this.noteDate === date) this.noteStatus.set('Saved');
      });
    }, 400);
  }

  flushNote(): void {
    if (!this.noteTimer) return;
    clearTimeout(this.noteTimer);
    this.noteTimer = null;
    const date = this.noteDate || this.state.selectedDate();
    const draft = this.noteDraft();
    this.lastSyncedNote = draft;
    void this.state.saveDayNote(date, draft).then(() => {
      if (this.noteDate === date) this.noteStatus.set('Saved');
    });
  }
}
