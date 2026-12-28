import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { shortDate } from '../../kit/dates';
import { ToastService } from '../../kit/toast.service';
import { toMinutes, toTime } from '../../domain/timeline';
import {
  addDays,
  durationChoices,
  formatDuration,
  isStuckTask,
  isWaitingTask,
  isoDateOfTimestamp,
  nextMonday,
  recurrenceShortLabel,
  type TaskPomodoro,
} from '../../domain/logic';
import {
  CATEGORIES,
  type CategoryId,
  type Priority,
  RECURRENCE_OPTIONS,
  type Recurrence,
  type TaskItem,
} from '../../domain/models';
import { FocusTimerService } from '../../services/focus-timer.service';
import { PlannerStateService } from '../../services/planner-state.service';

const SWIPE_COMMIT_PX = 90;
const SWIPE_MAX_PX = 130;

@Component({
  selector: 'dp-task-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (swipeX() !== 0) {
      <div class="swipe-hint" [class.is-armed]="swipeArmed()" [class.is-left]="swipeX() < 0" aria-hidden="true">
        {{ swipeX() > 0 ? (task().done ? 'Reopen' : 'Done') : 'Tomorrow' }}
      </div>
    }
    <article
      class="task-card"
      [class.is-done]="task().done"
      [class.is-conflict]="conflict()"
      [class.is-stuck]="isStuck()"
      [class.is-spotlight]="!!task().spotlight && !task().done"
      [class.is-waiting]="isWaiting()"
      [class.is-editing]="editing()"
      [class.is-focusing]="isFocusing()"
      [class.is-now]="now() && !task().done"
      [class.is-swiping]="swipeX() !== 0"
      [style.transform]="swipeX() ? 'translateX(' + swipeX() + 'px)' : null"
      (pointerdown)="onSwipeStart($event)"
      (pointermove)="onSwipeMove($event)"
      (pointerup)="onSwipeEnd()"
      (pointercancel)="cancelSwipe()"
      [attr.data-task]="task().id"
      [attr.data-cat]="task().category"
    >
      <div class="task-card-body flex items-start gap-2.5">
        <button
          type="button"
          class="tick"
          [attr.aria-pressed]="'' + task().done"
          [attr.aria-label]="(task().done ? 'Mark incomplete: ' : 'Complete ') + task().title"
          (click)="state.toggleDone(task().id)"
        >
          {{ task().done ? '✓' : '' }}
        </button>

        <div class="task-card-content flex-1 min-w-0">
          <div class="task-card-head flex flex-wrap items-start justify-between gap-2">
            <button
              type="button"
              class="task-title text-left font-semibold text-sm leading-snug bg-transparent border-0 p-0 cursor-pointer break-words min-w-0"
              [class.hover:underline]="!task().done"
              [class.line-through]="task().done"
              [attr.aria-expanded]="'' + editing()"
              [attr.aria-label]="'Edit ' + task().title"
              (click)="toggleEdit()"
            >
              {{ task().title }}
            </button>

            <div class="task-card-actions flex flex-wrap items-center gap-1 flex-none max-w-full">
              @if (!task().done) {
                @if (isWaiting()) {
                  <button
                    type="button"
                    class="btn btn-outline btn-xs"
                    data-testid="unblock-btn"
                    [attr.aria-label]="'Unblock ' + task().title"
                    (click)="state.setWaitingOn(task().id, null)"
                  >
                    Unblock
                  </button>
                } @else if (task().spotlight) {
                  <button
                    type="button"
                    class="btn btn-ghost btn-xs px-1"
                    [class.text-warning]="task().spotlight"
                    data-testid="spotlight-btn"
                    [attr.aria-pressed]="'' + !!task().spotlight"
                    [attr.aria-label]="(task().spotlight ? 'Clear main event: ' : 'Set as main event: ') + task().title"
                    title="Main event for this day"
                    (click)="state.setSpotlight(task().id)"
                  >
                    {{ task().spotlight ? '★' : '☆' }}
                  </button>
                }
                @if (isFocusing()) {
                  <span
                    class="badge badge-sm font-mono font-bold gap-1"
                    [class.badge-warning]="focusTimer.paused()"
                    [class.badge-primary]="!focusTimer.paused()"
                    data-testid="card-focus-countdown"
                  >
                    {{ focusTimer.formattedTime() }}
                  </span>
                  <button
                    type="button"
                    class="btn btn-error btn-outline btn-xs"
                    [attr.aria-label]="'Stop focus on ' + task().title"
                    (click)="focusTimer.stop()"
                  >
                    Stop
                  </button>
                } @else {
                  <button
                    type="button"
                    class="btn btn-primary btn-xs gap-1"
                    [class.btn-outline]="!task().spotlight"
                    [attr.aria-label]="'Focus on ' + task().title"
                    (click)="focusTimer.requestFocus(task())"
                  >
                    <svg class="w-2.5 h-2.5 fill-current" viewBox="0 0 12 12" aria-hidden="true">
                      <path d="M2.5 1.5L10.5 6L2.5 10.5Z" />
                    </svg>
                    Focus
                  </button>
                }
                <button
                  type="button"
                  class="btn btn-ghost btn-xs px-1.5"
                  data-testid="card-more-btn"
                  [attr.aria-expanded]="'' + moreOpen()"
                  [attr.aria-label]="'More actions for ' + task().title"
                  (click)="moreOpen.set(!moreOpen())"
                >
                  <svg class="w-4 h-4 fill-current" viewBox="0 0 16 16" aria-hidden="true">
                    <circle cx="3" cy="8" r="1.4" /><circle cx="8" cy="8" r="1.4" /><circle cx="13" cy="8" r="1.4" />
                  </svg>
                </button>
              }
            </div>
          </div>

          @if (isFocusing() && focusTimer.focusGoal()) {
            <p
              class="m-0 mt-1 text-xs font-medium text-primary break-words"
              data-testid="card-focus-goal"
            >
              Focusing on: {{ focusTimer.focusGoal() }}
            </p>
          }

          <div class="task-card-meta flex flex-wrap items-center gap-1.5 mt-1 text-xs muted">
            @if (task().startTime; as st) {
              <span
                class="task-card-time"
                data-testid="time-badge"
              >
                {{ st }}–{{ endTime() }}
              </span>
            } @else if (task().durationMin !== 30) {
              <span data-testid="duration-label">{{ formatDur(task().durationMin) }}</span>
            }

            @if (showCategory() && categoryMeta(); as cat) {
              <span class="badge badge-ghost badge-xs gap-1" data-testid="card-category-badge">
                <i class="cat-dot" [style.background]="'var(' + cat.colorVar + ')'"></i>
                {{ cat.label }}
              </span>
            }

            @if (task().priority === 'high') {
              <span class="badge badge-error badge-outline badge-xs">High</span>
            }

            @if (linkedGoalTitle(); as gTitle) {
              <span
                class="badge badge-secondary badge-outline badge-xs max-w-[190px] overflow-hidden justify-start"
                data-testid="goal-badge"
                [attr.title]="'Goal: ' + gTitle"
              >
                <span class="truncate">◎ {{ gTitle }}</span>
              </span>
            }

            @if (recurrenceLabel(); as recLabel) {
              <span class="badge badge-info badge-outline badge-xs" data-testid="recurrence-badge">↻ {{ recLabel }}</span>
            }

            @if (task().date === null) {
              <span class="badge badge-ghost badge-xs" data-testid="undated-badge">Anytime</span>
            } @else if (task().date !== state.selectedDate()) {
              <span class="badge badge-ghost badge-xs">{{ formatShort(task().date!) }}</span>
            }

            @if (completedOnOtherDay(); as doneDate) {
              <span class="badge badge-success badge-outline badge-xs" data-testid="completed-badge">
                Done {{ formatShort(doneDate) }}
              </span>
            }

            @if (isWaiting()) {
              <span class="badge badge-info badge-outline badge-xs" data-testid="waiting-badge">
                ⏳ Waiting: {{ task().waitingOn }}
              </span>
            }

            @if (conflict()) {
              <span class="badge badge-error badge-xs" data-testid="conflict-badge">Overlap</span>
            }

            @if (task().rolloverCount > 0) {
              <span
                class="badge badge-xs"
                [class.badge-warning]="isStuck()"
                [class.badge-outline]="!isStuck()"
                data-testid="rollover-badge"
              >
                ↻ {{ task().rolloverCount }}@if (isStuck()) { · Stuck }
              </span>
              @if (isStuck()) {
                <button
                  type="button"
                  class="btn btn-warning btn-outline btn-xs h-5 min-h-5 px-1.5"
                  data-testid="unstick-btn"
                  [attr.aria-expanded]="'' + unstickOpen()"
                  (click)="toggleUnstick()"
                >
                  Unstick
                </button>
              }
            }

            @if (pomodoroCount() > 0) {
              <span
                class="inline-flex flex-wrap items-center gap-1"
                data-testid="pomodoro-badges"
                [title]="focusedMin() + 'm focused'"
              >
                @for (p of visiblePomodoros(); track p.index) {
                  <span
                    class="badge badge-primary badge-xs font-mono font-bold"
                    data-testid="pomodoro-pill"
                    [attr.title]="pomodoroTooltip(p)"
                  >
                    P{{ p.index }}
                  </span>
                }
                @if (extraPomodoros() > 0) {
                  <span
                    class="badge badge-primary badge-outline badge-xs font-mono"
                    data-testid="pomodoro-overflow"
                  >
                    +{{ extraPomodoros() }}
                  </span>
                }
              </span>
            } @else if (focusedMin() > 0) {
              <span class="badge badge-primary badge-outline badge-xs" data-testid="focused-badge">
                {{ focusedMin() }}m focused
              </span>
            }

            @if (task().subtasks.length > 0) {
              <span class="muted">
                {{ doneSubtasks() }}/{{ task().subtasks.length }} steps
              </span>
            }
          </div>

          @if (!editing() && task().notes.trim()) {
            <p class="task-card-notes hidden m-0 text-xs muted break-words">
              {{ task().notes }}
            </p>
          }
        </div>
      </div>

      @if (moreOpen() && !task().done && !editing()) {
        <div class="task-card-more" data-testid="card-more-panel">
          @if (!isWaiting() && !task().spotlight && task().date !== null) {
            <button
              type="button"
              class="btn btn-outline btn-xs"
              data-testid="spotlight-btn"
              [attr.aria-label]="'Set as main event: ' + task().title"
              (click)="state.setSpotlight(task().id)"
            >
              ☆ Main event
            </button>
          }
          <button
            type="button"
            class="btn btn-outline btn-xs"
            [attr.aria-label]="'Move ' + task().title + ' to tomorrow'"
            (click)="moveTo(tomorrowIso())"
          >
            Tomorrow
          </button>
          @if (task().date !== null && !task().sourceTaskId) {
            <button
              type="button"
              class="btn btn-outline btn-xs"
              [attr.aria-label]="'Return ' + task().title + ' to bucket'"
              (click)="state.returnToBucket(task().id)"
            >
              Return to Bucket
            </button>
          }
          <button type="button" class="btn btn-outline btn-xs" (click)="toggleEdit()">Edit</button>
          @if (task().sourceTaskId) {
            <span class="text-xs muted" data-testid="from-bucket-badge">Pulled from your Bucket, which keeps the original.</span>
          }
        </div>
      }

      @if (isStuck() && unstickOpen()) {
        <div
          class="border-t border-warning/40 pt-2 flex flex-col gap-2"
          data-testid="unstick-panel"
        >
          <p class="text-xs muted m-0">
            Rolled over {{ task().rolloverCount }} times. Pick a small first step or clear it off today:
          </p>
          <form class="flex gap-1.5" (submit)="addFirstStep($event)">
            <input
              #firstStepInput
              type="text"
              class="input input-bordered input-xs flex-1 min-w-0 min-h-8"
              placeholder="Name one 10-min first step…"
              aria-label="First small step"
              data-testid="unstick-step-input"
              [value]="firstStepDraft()"
              (input)="firstStepDraft.set(asValue($event))"
            />
            <button
              type="submit"
              class="btn btn-primary btn-xs min-h-8 flex-none"
              data-testid="unstick-step-submit"
              [disabled]="!firstStepDraft().trim()"
            >
              + Step
            </button>
          </form>
          <div class="flex flex-wrap items-center gap-1.5">
            @if (task().date !== null && !task().sourceTaskId) {
              <button type="button" class="btn btn-outline btn-xs" (click)="parkStuckInBucket()">
                Park in Bucket
              </button>
            }
            <button type="button" class="btn btn-outline btn-xs" (click)="rescheduleFresh(nextMonIso())">
              Fresh start Next Mon
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-xs text-error"
              (click)="state.deleteTask(task().id)"
            >
              Drop it
            </button>
          </div>
        </div>
      }

      @if (editing()) {
        <div class="border-t border-base-300 pt-2.5 flex flex-col gap-2.5" data-testid="task-editor">
          <div class="flex flex-col gap-2">
            <label class="flex flex-col gap-1">
              <span class="text-xs muted">Title</span>
              <input
                type="text"
                class="input input-bordered input-sm w-full"
                aria-label="Edit task title"
                [value]="editTitle()"
                (input)="editTitle.set(asValue($event))"
              />
            </label>

            <div class="flex flex-wrap gap-2">
              <label class="flex flex-col gap-1">
                <span class="text-xs muted">Date</span>
                <div class="flex items-center gap-1">
                  <input
                    type="date"
                    class="input input-bordered input-sm w-auto"
                    aria-label="Edit task date"
                    [value]="editDate()"
                    (input)="editDate.set(asValue($event))"
                  />
                  @if (editDate() && !task().sourceTaskId) {
                    <button
                      type="button"
                      class="btn btn-ghost btn-xs"
                      aria-label="Clear task date"
                      (click)="clearEditDate()"
                    >
                      Clear
                    </button>
                  }
                </div>
              </label>

              <label class="flex flex-col gap-1">
                <span class="text-xs muted">Start time</span>
                <input
                  type="time"
                  class="input input-bordered input-sm w-auto"
                  aria-label="Edit start time"
                  [value]="editTime()"
                  (input)="editTime.set(asValue($event))"
                />
              </label>

              <label class="flex flex-col gap-1">
                <span class="text-xs muted">Takes</span>
                <select
                  class="select select-bordered select-sm w-auto"
                  aria-label="Edit duration"
                  (change)="editDuration.set(+asValue($event))"
                >
                  @for (d of durationOptions(); track d.min) {
                    <option [value]="d.min" [selected]="d.min === editDuration()">{{ d.label }}</option>
                  }
                </select>
              </label>

              <label class="flex flex-col gap-1">
                <span class="text-xs muted">Category</span>
                <select
                  class="select select-bordered select-sm w-auto"
                  aria-label="Edit category"
                  [value]="editCategory()"
                  (change)="editCategory.set(asCategory($event))"
                >
                  @for (c of categories; track c.id) {
                    <option [value]="c.id" [selected]="c.id === editCategory()">{{ c.label }}</option>
                  }
                </select>
              </label>

              <label class="flex flex-col gap-1">
                <span class="text-xs muted">Priority</span>
                <select
                  class="select select-bordered select-sm w-auto"
                  aria-label="Edit priority"
                  [value]="editPriority()"
                  (change)="editPriority.set(asPriority($event))"
                >
                  <option value="normal" [selected]="editPriority() === 'normal'">Normal</option>
                  <option value="high" [selected]="editPriority() === 'high'">High</option>
                </select>
              </label>

              @if (!task().sourceTaskId) {
                <label class="flex flex-col gap-1">
                  <span class="text-xs muted">Repeat</span>
                  <select
                    class="select select-bordered select-sm w-auto"
                    aria-label="Edit recurrence"
                    data-testid="edit-recurrence-select"
                    [value]="editRecurrence()"
                    (change)="editRecurrence.set(asRecurrence($event))"
                  >
                    @for (opt of recurrenceOptions; track opt.id) {
                      <option [value]="opt.id" [selected]="opt.id === editRecurrence()">{{ opt.label }}</option>
                    }
                  </select>
                </label>
              }

              @if (availableGoals().length > 0) {
                <label class="flex flex-col gap-1 min-w-0">
                  <span class="text-xs muted">Goal</span>
                  <select
                    class="select select-bordered select-sm w-auto max-w-[220px]"
                    aria-label="Edit linked goal"
                    data-testid="edit-goal-select"
                    [value]="editGoalId()"
                    (change)="editGoalId.set(asValue($event))"
                  >
                    <option value="">None</option>
                    @for (g of availableGoals(); track g.id) {
                      <option [value]="g.id" [selected]="g.id === editGoalId()">{{ g.label }}</option>
                    }
                  </select>
                </label>
              }
            </div>

            <label class="flex flex-col gap-1">
              <span class="text-xs muted">Waiting on (optional)</span>
              <input
                type="text"
                class="input input-bordered input-sm w-full"
                placeholder="e.g. PR review from Sam, delivery…"
                aria-label="Waiting on"
                [value]="editWaitingOn()"
                (input)="editWaitingOn.set(asValue($event))"
              />
            </label>

            <label class="flex flex-col gap-1">
              <span class="text-xs muted">Notes</span>
              <textarea
                rows="2"
                class="textarea textarea-bordered textarea-sm w-full"
                aria-label="Edit task notes"
                [value]="editNotes()"
                (input)="editNotes.set(asValue($event))"
              ></textarea>
            </label>

            <div class="flex flex-wrap gap-2">
              <button type="button" class="btn btn-primary btn-xs min-h-8" (click)="saveEdits()">
                Save changes
              </button>
              <button type="button" class="btn btn-ghost btn-xs min-h-8" (click)="editing.set(false)">
                Cancel
              </button>
            </div>
          </div>

          <div class="border-t border-base-300 pt-2 flex flex-col gap-1.5">
            <span class="text-xs font-semibold muted">Subtasks</span>
            @for (sub of task().subtasks; track sub.id) {
              <div class="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  class="checkbox checkbox-xs checkbox-primary"
                  [checked]="sub.done"
                  [attr.aria-label]="'Toggle subtask ' + sub.title"
                  (change)="state.toggleSubtask(task().id, sub.id)"
                />
                <span class="flex-1 break-words" [class.line-through]="sub.done" [class.muted]="sub.done">
                  {{ sub.title }}
                </span>
                <button
                  type="button"
                  class="btn btn-ghost btn-xs muted"
                  [attr.aria-label]="'Remove subtask ' + sub.title"
                  (click)="state.deleteSubtask(task().id, sub.id)"
                >
                  ×
                </button>
              </div>
            }
            <div class="flex gap-1.5">
              <input
                type="text"
                class="input input-bordered input-xs flex-1 min-h-8"
                placeholder="Add a step…"
                aria-label="New subtask"
                [value]="newSubtask()"
                (input)="newSubtask.set(asValue($event))"
                (keydown.enter)="addSubtask($event)"
              />
              <button type="button" class="btn btn-outline btn-xs min-h-8" (click)="addSubtask()">
                + Step
              </button>
            </div>
          </div>

          <div class="border-t border-base-300 pt-2 flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-xs muted">Move:</span>
              @if (task().date !== state.today()) {
                <button type="button" class="btn btn-outline btn-xs" (click)="moveTo(state.today())">
                  Today
                </button>
              }
              <button type="button" class="btn btn-outline btn-xs" (click)="moveTo(tomorrowIso())">
                Tomorrow
              </button>
              <button type="button" class="btn btn-outline btn-xs" (click)="moveTo(nextMonIso())">
                Next Mon
              </button>
              @if (task().date !== null && !task().sourceTaskId) {
                <button type="button" class="btn btn-outline btn-xs" (click)="returnToBucket()">
                  Bucket
                </button>
              }
            </div>

            <button
              type="button"
              class="btn btn-outline btn-xs"
              data-testid="save-template-btn"
              (click)="saveAsTemplate()"
            >
              Save template
            </button>

            <button
              type="button"
              class="btn btn-ghost btn-xs text-error"
              [attr.aria-label]="'Delete ' + task().title"
              (click)="state.deleteTask(task().id)"
            >
              Delete
            </button>
          </div>
        </div>
      }
      @if (isFocusing()) {
        <div class="task-card-focus-track" aria-hidden="true">
          <i class="task-card-focus-fill" [style.width.%]="focusTimer.progressPct()"></i>
        </div>
      }
    </article>
  `,
})
export class TaskCardComponent {
  readonly task = input.required<TaskItem>();
  readonly conflict = input(false);
  readonly showCategory = input(false);
  /** True while the clock is inside this task's time block. */
  readonly now = input(false);

  readonly state = inject(PlannerStateService);
  readonly focusTimer = inject(FocusTimerService);
  private readonly toast = inject(ToastService);

  readonly categories = CATEGORIES;
  readonly recurrenceOptions = RECURRENCE_OPTIONS;
  readonly categoryMeta = computed(() => CATEGORIES.find(c => c.id === this.task().category));
  readonly recurrenceLabel = computed(() => recurrenceShortLabel(this.task().recurrence));

  readonly editing = signal(false);
  readonly moreOpen = signal(false);

  // Touch swipe: right completes, left moves to tomorrow. Both are also buttons on the card.
  readonly swipeX = signal(0);
  readonly swipeArmed = computed(() => Math.abs(this.swipeX()) >= SWIPE_COMMIT_PX);
  private swipeOrigin: { x: number; y: number } | null = null;
  readonly unstickOpen = signal(false);
  readonly firstStepDraft = signal('');
  private readonly firstStepInputRef = viewChild<ElementRef<HTMLInputElement>>('firstStepInput');
  readonly isStuck = computed(() => isStuckTask(this.task()));
  readonly editTitle = signal('');
  readonly editDate = signal('');
  readonly editTime = signal('');
  readonly editDuration = signal(30);
  readonly durationOptions = computed(() => durationChoices(this.editDuration()));
  readonly editCategory = signal<CategoryId>('work');
  readonly editPriority = signal<Priority>('normal');
  readonly editRecurrence = signal<Recurrence>('none');
  readonly editGoalId = signal('');
  readonly editWaitingOn = signal('');
  readonly editNotes = signal('');
  readonly newSubtask = signal('');
  readonly isWaiting = computed(() => isWaitingTask(this.task()));
  readonly availableGoals = computed(() =>
    this.state.goalOptionsForDate(
      this.editDate() || this.task().date || this.state.selectedDate(),
      this.editGoalId(),
    ),
  );

  readonly focusedMin = computed(() => this.state.focusMinutesByTask()[this.task().id] ?? 0);
  readonly pomodoroSessions = computed(
    () => this.state.pomodoroSessionsByTask()[this.task().id] ?? [],
  );
  readonly pomodoroCount = computed(() => this.pomodoroSessions().length);
  readonly visiblePomodoros = computed(() => this.pomodoroSessions().slice(0, 4));
  readonly extraPomodoros = computed(() => Math.max(0, this.pomodoroCount() - 4));
  readonly doneSubtasks = computed(() => this.task().subtasks.filter(s => s.done).length);
  readonly isFocusing = computed(
    () => this.focusTimer.running() && this.focusTimer.activeTaskId() === this.task().id,
  );
  readonly completedDate = computed(() => isoDateOfTimestamp(this.task().completedAt));
  /** Only worth showing when a task was finished on a different day than planned. */
  readonly completedOnOtherDay = computed(() => {
    const done = this.task().done ? this.completedDate() : null;
    return done && done !== this.task().date ? done : null;
  });
  readonly endTime = computed(() => {
    const t = this.task();
    return t.startTime ? toTime(toMinutes(t.startTime) + t.durationMin) : '';
  });
  readonly linkedGoalTitle = computed(() => {
    const gid = this.task().goalId;
    return gid ? (this.state.goalTitleById()[gid] ?? null) : null;
  });
  readonly tomorrowIso = computed(() => addDays(this.state.today(), 1));
  readonly nextMonIso = computed(() => nextMonday(addDays(this.state.today(), 1)));

  formatDur(min: number): string {
    return formatDuration(min);
  }

  onSwipeStart(event: PointerEvent): void {
    const target = event.target as HTMLElement;
    if (event.pointerType !== 'touch' || this.editing() || target.closest('input, select, textarea')) return;
    this.swipeOrigin = { x: event.clientX, y: event.clientY };
  }

  onSwipeMove(event: PointerEvent): void {
    if (!this.swipeOrigin) return;
    const dx = event.clientX - this.swipeOrigin.x;
    const dy = event.clientY - this.swipeOrigin.y;
    if (this.swipeX() === 0) {
      if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    }
    // Finished tasks only swipe right (to reopen); they have nothing to postpone.
    const min = this.task().done ? 0 : -SWIPE_MAX_PX;
    this.swipeX.set(Math.max(min, Math.min(SWIPE_MAX_PX, dx)));
  }

  onSwipeEnd(): void {
    const dx = this.swipeX();
    const armed = this.swipeArmed();
    this.cancelSwipe();
    if (!armed) return;
    if (dx < 0) {
      void this.state.moveTask(this.task().id, this.tomorrowIso());
      return;
    }
    const { id, title, done } = this.task();
    const earlier = this.toast.action();
    void this.state.toggleDone(id).then(() => {
      // Recurring and Bucket tasks already show their own message.
      if (this.toast.visible() && this.toast.action() !== earlier) return;
      this.toast.show(done ? `Reopened “${title}”.` : `Finished “${title}”.`, {
        label: 'Undo',
        run: () => void this.state.toggleDone(id),
      });
    });
  }

  cancelSwipe(): void {
    this.swipeOrigin = null;
    this.swipeX.set(0);
  }

  formatShort(iso: string): string {
    return shortDate(iso);
  }

  pomodoroTooltip(p: TaskPomodoro): string {
    return p.focusGoal ? `P${p.index} (${p.minutes}m) · ${p.focusGoal}` : `P${p.index} (${p.minutes}m)`;
  }

  toggleEdit(): void {
    const next = !this.editing();
    if (next) {
      const t = this.task();
      this.editTitle.set(t.title);
      this.editDate.set(t.date ?? '');
      this.editTime.set(t.startTime ?? '');
      this.editDuration.set(t.durationMin);
      this.editCategory.set(t.category);
      this.editPriority.set(t.priority);
      this.editRecurrence.set(t.recurrence ?? 'none');
      this.editGoalId.set(t.goalId ?? '');
      this.editWaitingOn.set(t.waitingOn ?? '');
      this.editNotes.set(t.notes);
    }
    this.editing.set(next);
  }

  clearEditDate(): void {
    this.editDate.set('');
    this.editTime.set('');
  }

  asValue(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
  }

  asChecked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  asCategory(event: Event): CategoryId {
    return (event.target as HTMLSelectElement).value as CategoryId;
  }

  asPriority(event: Event): Priority {
    return (event.target as HTMLSelectElement).value as Priority;
  }

  asRecurrence(event: Event): Recurrence {
    return (event.target as HTMLSelectElement).value as Recurrence;
  }

  async saveAsTemplate(): Promise<void> {
    await this.state.saveTaskAsTemplate(this.task().id);
  }

  async saveEdits(): Promise<void> {
    const rawDate = this.editDate() || null;
    const rawTime = this.editTime() || null;
    const resolvedDate = rawDate ?? (this.task().sourceTaskId ? this.task().date : null);
    const ok = await this.state.updateTask(this.task().id, {
      title: this.editTitle(),
      date: resolvedDate,
      startTime: resolvedDate ? rawTime : null,
      durationMin: this.editDuration(),
      category: this.editCategory(),
      priority: this.editPriority(),
      waitingOn: this.editWaitingOn().trim() || null,
      notes: this.editNotes(),
      recurrence: this.task().sourceTaskId ? 'none' : this.editRecurrence(),
      goalId: this.editGoalId() || null,
    });
    if (ok) this.editing.set(false);
  }

  async addSubtask(event?: Event): Promise<void> {
    event?.preventDefault();
    const val = this.newSubtask().trim();
    if (!val) return;
    await this.state.addSubtask(this.task().id, val);
    this.newSubtask.set('');
  }

  moveTo(targetIso: string | null): void {
    void this.state.moveTask(this.task().id, targetIso);
    this.editing.set(false);
  }

  returnToBucket(): void {
    void this.state.returnToBucket(this.task().id);
    this.editing.set(false);
  }

  toggleUnstick(): void {
    const next = !this.unstickOpen();
    this.unstickOpen.set(next);
    if (next) {
      setTimeout(() => this.firstStepInputRef()?.nativeElement.focus(), 0);
    }
  }

  async addFirstStep(event: Event): Promise<void> {
    event.preventDefault();
    const val = this.firstStepDraft().trim();
    if (!val) return;
    await this.state.addSubtask(this.task().id, val);
    this.firstStepDraft.set('');
    this.unstickOpen.set(false);
  }

  parkStuckInBucket(): void {
    void this.state.returnToBucket(this.task().id);
    this.unstickOpen.set(false);
  }

  rescheduleFresh(targetIso: string): void {
    void this.state.updateTask(this.task().id, { date: targetIso, rolloverCount: 0 });
    this.unstickOpen.set(false);
  }
}
