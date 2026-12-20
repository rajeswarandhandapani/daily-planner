import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import {
  addDays,
  bucketIdsInPlan,
  dayLoad,
  dayPomodoroCount,
  filterTasksByLens,
  formatDuration,
  groupTasksByCategory,
  isWaitingTask,
  sortTasksByPriority,
  tasksForDayView,
} from '../domain/logic';
import { CATEGORIES, MAX_TITLE_LEN } from '../domain/models';
import { PlannerStateService } from '../services/planner-state.service';

@Component({
  selector: 'dp-daily-ritual-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown.escape)': 'close()',
  },
  template: `
    @if (mode(); as activeMode) {
      <div
        class="modal modal-open add-task-modal"
        role="dialog"
        aria-modal="true"
        [attr.data-testid]="activeMode === 'morning' ? 'morning-kickoff-dialog' : 'evening-shutdown-dialog'"
        [attr.aria-labelledby]="'ritual-heading'"
      >
        <div class="modal-box max-w-lg border border-base-300 bg-base-100 text-base-content p-4 sm:p-5 flex flex-col gap-3.5">
          <div class="flex items-center justify-between gap-2 pb-2.5 border-b border-base-300">
            <h2 id="ritual-heading" class="text-base sm:text-lg font-bold m-0">
              {{ activeMode === 'morning' ? '☀ Morning Kickoff' : '☾ Evening Shutdown' }}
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

          @if (activeMode === 'morning') {
            <div class="flex flex-col gap-3">
              @if (yesterdayCue()) {
                <div class="p-3 rounded-lg bg-base-200 border border-primary/40 flex flex-wrap items-center justify-between gap-2">
                  <div class="min-w-0 flex-1 text-sm break-words">
                    <span class="font-semibold text-primary">First thing today:</span>
                    {{ yesterdayCue() }}
                  </div>
                  <button
                    type="button"
                    class="btn btn-primary btn-xs flex-none"
                    (click)="addYesterdayCueTask()"
                  >
                    + Add to day
                  </button>
                </div>
              }

              @if (carriedOver().length > 0) {
                <section class="flex flex-col gap-1.5">
                  <h3 class="text-xs font-bold uppercase tracking-wide opacity-75 m-0">
                    Carried over ({{ carriedOver().length }})
                  </h3>
                  @for (t of carriedOver(); track t.id) {
                    <div class="flex flex-wrap items-center justify-between gap-2 text-sm py-1 border-t border-base-300 first-of-type:border-t-0">
                      <span class="truncate flex-1 min-w-0">{{ t.title }}</span>
                      <div class="flex items-center gap-1 flex-none">
                        @if (!t.sourceTaskId) {
                          <button type="button" class="btn btn-outline btn-xs" (click)="state.returnToBucket(t.id)">
                            → Bucket
                          </button>
                        }
                        <button type="button" class="btn btn-ghost btn-xs text-error" (click)="state.deleteTask(t.id)">
                          Drop
                        </button>
                      </div>
                    </div>
                  }
                </section>
              }

              @if (allPullableBucket().length > 0) {
                <section class="flex flex-col gap-1.5">
                  <h3 class="text-xs font-bold uppercase tracking-wide opacity-75 m-0">
                    Pull from Bucket ({{ allPullableBucket().length }})
                  </h3>
                  @if (allPullableBucket().length > 5) {
                    <input
                      type="text"
                      class="input input-bordered input-xs w-full min-h-8"
                      placeholder="Filter bucket tasks…"
                      aria-label="Filter bucket tasks"
                      data-testid="kickoff-bucket-filter"
                      [value]="bucketFilter()"
                      (input)="bucketFilter.set(asValue($event))"
                    />
                  }
                  <div class="max-h-60 overflow-y-auto flex flex-col gap-2.5 pr-1">
                    @if (pullGroups().length === 0) {
                      <p class="text-xs opacity-65 m-0 py-2">No matching bucket tasks.</p>
                    } @else {
                      @for (group of pullGroups(); track group.category.id) {
                        <div class="flex flex-col">
                          <div class="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wide opacity-75 pb-0.5">
                            <span class="inline-flex items-center gap-1.5">
                              <i class="cat-dot" [style.background]="'var(' + group.category.colorVar + ')'"></i>
                              {{ group.category.label }}
                            </span>
                            <span>{{ group.tasks.length }}</span>
                          </div>
                          @for (t of group.tasks; track t.id) {
                            <div class="flex items-center justify-between gap-2 text-sm py-1 border-t border-base-300 first-of-type:border-t-0">
                              <span class="truncate min-w-0 flex-1">{{ t.title }}</span>
                              <button
                                type="button"
                                class="btn btn-outline btn-xs flex-none"
                                (click)="state.pullToDate(t.id, selectedDate())"
                              >
                                + Pull
                              </button>
                            </div>
                          }
                        </div>
                      }
                    }
                  </div>
                </section>
              }

              @if (unfinishedActive().length > 0) {
                <section class="flex flex-col gap-1.5">
                  <h3 class="text-xs font-bold uppercase tracking-wide opacity-75 m-0">
                    Pick today’s Main event (optional)
                  </h3>
                  <div class="flex flex-wrap gap-1.5">
                    @for (t of unfinishedActive(); track t.id) {
                      <button
                        type="button"
                        class="btn btn-xs max-w-full"
                        [class.btn-warning]="t.spotlight"
                        [class.btn-outline]="!t.spotlight"
                        (click)="state.setSpotlight(t.id)"
                      >
                        <span class="truncate">{{ t.spotlight ? '★ ' : '☆ ' }}{{ t.title }}</span>
                      </button>
                    }
                  </div>
                </section>
              } @else if (!yesterdayCue() && allPullableBucket().length === 0) {
                <p class="text-sm opacity-75 m-0">
                  Fresh slate! Add one key task to kick off your day.
                </p>
              }

              <div class="flex justify-end pt-2 border-t border-base-300">
                <button type="button" class="btn btn-primary btn-sm" (click)="close()">
                  Start my day
                </button>
              </div>
            </div>
          } @else {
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
                  <h3 class="text-xs font-bold uppercase tracking-wide opacity-75 m-0">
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

              @if (unfinishedActive().length > 0) {
                <section class="flex flex-col gap-1.5">
                  <h3 class="text-xs font-bold uppercase tracking-wide opacity-75 m-0">
                    Unfinished ({{ unfinishedActive().length }})
                  </h3>
                  @for (t of unfinishedActive(); track t.id) {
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
                <span class="text-xs font-medium opacity-75">First thing tomorrow</span>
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
          }
        </div>

        <button
          type="button"
          class="modal-backdrop bg-black/40 border-0 cursor-default"
          aria-label="Dismiss ritual dialog"
          (click)="close()"
        ></button>
      </div>
    }
  `,
})
export class DailyRitualModalComponent {
  readonly selectedDate = input.required<string>();
  readonly state = inject(PlannerStateService);

  readonly maxLen = MAX_TITLE_LEN;
  readonly mode = signal<'morning' | 'evening' | null>(null);
  readonly firstThingDraft = signal('');
  readonly bucketFilter = signal('');
  private readonly categoryLabelMap: Record<string, string> = Object.fromEntries(
    CATEGORIES.map(c => [c.id, c.label.toLowerCase()]),
  );

  readonly dayTasks = computed(() =>
    sortTasksByPriority(tasksForDayView(this.state.tasks(), this.selectedDate())),
  );
  readonly carriedOver = computed(() =>
    this.dayTasks().filter(t => !t.done && t.rolloverCount > 0),
  );
  readonly unfinishedActive = computed(() =>
    this.dayTasks().filter(t => !t.done && !isWaitingTask(t)),
  );
  readonly tomorrowIso = computed(() => addDays(this.selectedDate(), 1));
  readonly yesterdayCue = computed(
    () => this.state.days()[addDays(this.selectedDate(), -1)]?.firstThingNext?.trim() || '',
  );
  readonly allPullableBucket = computed(() => {
    const inPlan = bucketIdsInPlan(this.dayTasks(), this.selectedDate());
    return filterTasksByLens(
      this.state.bucket().filter(t => !inPlan.has(t.id)),
      this.state.contextLens(),
    );
  });
  readonly pullSuggestions = computed(() => {
    const q = this.bucketFilter().trim().toLowerCase();
    const list = this.allPullableBucket();
    if (!q) return list;
    return list.filter(
      t =>
        t.title.toLowerCase().includes(q) ||
        (this.categoryLabelMap[t.category] ?? '').includes(q),
    );
  });
  readonly pullGroups = computed(() => groupTasksByCategory(this.pullSuggestions()));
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
    this.bucketFilter.set('');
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

  formatDur(min: number): string {
    return formatDuration(min);
  }

  asValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  isHabitDone(habitId: string): boolean {
    return Boolean(this.state.days()[this.selectedDate()]?.habits?.[habitId]);
  }

  async addYesterdayCueTask(): Promise<void> {
    const cue = this.yesterdayCue();
    if (!cue) return;
    await this.state.addTask({ title: cue, date: this.selectedDate() });
  }

  async saveShutdown(event: Event): Promise<void> {
    event.preventDefault();
    await this.state.saveDayShutdown(this.selectedDate(), this.firstThingDraft());
    this.close();
  }
}
