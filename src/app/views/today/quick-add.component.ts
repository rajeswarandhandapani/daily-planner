import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { shortDate } from '../../kit/dates';
import {
  CATEGORIES,
  type CategoryId,
  DURATION_PRESETS,
  type Priority,
} from '../../domain/models';
import { formatDuration } from '../../domain/logic';
import { FocusTimerService } from '../../services/focus-timer.service';
import { PlannerStateService } from '../../services/planner-state.service';

@Component({
  selector: 'dp-quick-add',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- Floating '+' button -->
    <button
      type="button"
      class="btn btn-primary fab-add p-0"
      [class.has-focus]="focusTimer.running()"
      data-testid="add-task-fab"
      aria-label="Add task"
      title="Add task (N)"
      (click)="openModal()"
    >
      <svg
        class="w-6 h-6 stroke-current fill-none"
        viewBox="0 0 24 24"
        stroke-width="2.5"
        stroke-linecap="round"
        aria-hidden="true"
      >
        <path d="M12 5v14M5 12h14" />
      </svg>
    </button>

    <!-- Add Task Popup Modal -->
    @if (open()) {
      <div
        class="modal modal-open add-task-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-task-heading"
        data-testid="quick-add-dialog"
      >
        <div class="modal-box max-w-lg border border-base-300 bg-base-100 text-base-content p-4 sm:p-5">
          <div class="flex items-center justify-between gap-2 pb-3 border-b border-base-300">
            <h2 id="add-task-heading" class="text-base sm:text-lg font-bold m-0">Add task</h2>
            <button
              type="button"
              class="btn btn-ghost btn-xs btn-circle text-base"
              aria-label="Close add task dialog"
              (click)="closeModal()"
            >
              ×
            </button>
          </div>

          <form class="flex flex-col gap-3.5 pt-3.5" (submit)="submit($event, true)">
            <label class="flex flex-col gap-1">
              <span class="text-xs font-medium opacity-75">Title</span>
              <input
                #titleInput
                type="text"
                class="input input-bordered w-full min-h-11"
                placeholder="What needs to get done?"
                aria-label="New task title"
                [value]="title()"
                (input)="title.set(asValue($event))"
              />
            </label>

            <!-- Schedule -->
            <div class="flex flex-col gap-1.5">
              <div class="flex flex-wrap items-end gap-2 text-xs">
                <label class="flex flex-col gap-1">
                  <span class="opacity-75">Date</span>
                  <input
                    type="date"
                    class="input input-bordered input-sm min-h-9 w-auto"
                    aria-label="Task date"
                    [value]="taskDate()"
                    (input)="taskDate.set(asValue($event))"
                  />
                </label>

                <button
                  type="button"
                  class="btn btn-sm btn-outline chip-btn min-h-9"
                  aria-label="Set date to selected day"
                  [attr.aria-pressed]="'' + (taskDate() === selectedDate())"
                  (click)="toggleTodayDate()"
                >
                  {{ selectedDate() === state.today() ? 'Today' : 'This day' }}
                </button>

                <label class="flex flex-col gap-1">
                  <span class="opacity-75">Start time</span>
                  <input
                    type="time"
                    class="input input-bordered input-sm min-h-9 w-auto"
                    aria-label="Task start time"
                    [value]="startTime()"
                    (input)="onTimeInput($event)"
                  />
                </label>
              </div>
              <span class="text-xs opacity-65">{{ destinationHint() }}</span>
            </div>

            <!-- Category, Duration & Priority -->
            <div class="flex flex-wrap items-end gap-2 text-xs">
              <label class="flex flex-col gap-1">
                <span class="opacity-75">Category</span>
                <select
                  class="select select-bordered select-sm min-h-9 w-auto"
                  aria-label="Task category"
                  [value]="category()"
                  (change)="setCategory(asValue($event))"
                >
                  @for (c of categories; track c.id) {
                    <option [value]="c.id" [selected]="c.id === category()">{{ c.label }}</option>
                  }
                </select>
              </label>

              <label class="flex flex-col gap-1">
                <span class="opacity-75">Duration</span>
                <select
                  class="select select-bordered select-sm min-h-9 w-auto"
                  aria-label="Task duration"
                  [value]="'' + durationMin()"
                  (change)="durationMin.set(+asValue($event))"
                >
                  @for (m of durations; track m) {
                    <option [value]="m" [selected]="m === durationMin()">{{ formatDur(m) }}</option>
                  }
                </select>
              </label>

              <button
                type="button"
                class="btn btn-sm btn-outline chip-btn min-h-9"
                aria-label="Mark as High priority"
                [attr.aria-pressed]="'' + (priority() === 'high')"
                (click)="toggleHigh()"
              >
                ! High
              </button>

              <button
                type="button"
                class="btn btn-sm btn-outline chip-btn min-h-9"
                aria-label="Pin as Top 3"
                [attr.aria-pressed]="'' + top3()"
                (click)="top3.set(!top3())"
              >
                ★ Top 3
              </button>
            </div>

            <!-- Optional Notes -->
            <label class="flex flex-col gap-1">
              <span class="text-xs font-medium opacity-75">Notes (optional)</span>
              <textarea
                rows="2"
                class="textarea textarea-bordered textarea-sm w-full"
                placeholder="Context, links, or checklist thoughts…"
                aria-label="New task notes"
                [value]="notes()"
                (input)="notes.set(asValue($event))"
              ></textarea>
            </label>

            <!-- Footer Actions -->
            <div class="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-base-300">
              <button type="button" class="btn btn-ghost btn-sm min-h-9" (click)="closeModal()">
                Cancel
              </button>
              <button
                type="button"
                class="btn btn-outline btn-sm min-h-9"
                data-testid="add-another-btn"
                (click)="submit($event, false)"
              >
                Add another
              </button>
              <button type="submit" class="btn btn-primary btn-sm min-h-9 px-4">
                Add task
              </button>
            </div>
          </form>
        </div>

        <button
          type="button"
          class="modal-backdrop bg-black/40 border-0 cursor-default"
          aria-label="Dismiss add task dialog"
          (click)="closeModal()"
        ></button>
      </div>
    }
  `,
})
export class QuickAddComponent {
  readonly selectedDate = input.required<string>();
  readonly state = inject(PlannerStateService);
  readonly focusTimer = inject(FocusTimerService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly inputRef = viewChild<ElementRef<HTMLInputElement>>('titleInput');

  readonly categories = CATEGORIES;
  readonly durations = DURATION_PRESETS;

  readonly open = signal(false);
  readonly title = signal('');
  readonly taskDate = signal('');
  readonly startTime = signal('');
  readonly durationMin = signal(30);
  readonly category = signal<CategoryId>('work');
  readonly priority = signal<Priority>('normal');
  readonly top3 = signal(false);
  readonly notes = signal('');

  readonly destinationHint = computed(() => {
    const resolved = this.taskDate() || (this.startTime() ? this.selectedDate() : null);
    if (!resolved) return 'Leave Date blank to add to your Unfinished bucket.';
    if (resolved === this.state.today()) return 'Will be scheduled on Today’s plan.';
    return `Will be scheduled on ${shortDate(resolved)}.`;
  });

  constructor() {
    if (typeof document !== 'undefined') {
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && this.open()) {
          e.preventDefault();
          this.closeModal();
        }
      };
      document.addEventListener('keydown', onKey);
      this.destroyRef.onDestroy(() => document.removeEventListener('keydown', onKey));
    }
  }

  formatDur(min: number): string {
    return formatDuration(min);
  }

  openModal(): void {
    this.open.set(true);
    setTimeout(() => this.inputRef()?.nativeElement.focus(), 0);
  }

  closeModal(): void {
    this.open.set(false);
  }

  asValue(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
  }

  setCategory(val: string): void {
    this.category.set(val as CategoryId);
  }

  toggleTodayDate(): void {
    const sel = this.selectedDate();
    this.taskDate.update(cur => (cur === sel ? '' : sel));
  }

  onTimeInput(event: Event): void {
    const val = this.asValue(event);
    this.startTime.set(val);
    if (val && !this.taskDate()) {
      this.taskDate.set(this.selectedDate());
    }
  }

  toggleHigh(): void {
    this.priority.update(p => (p === 'high' ? 'normal' : 'high'));
  }

  async submit(event: Event, closeAfter: boolean): Promise<void> {
    event.preventDefault();
    const rawTime = this.startTime() || null;
    const explicitDate = this.taskDate() || null;
    // A timed task requires a date to appear on the schedule.
    const resolvedDate = explicitDate ?? (rawTime ? this.selectedDate() : null);

    const created = await this.state.addTask({
      title: this.title(),
      date: resolvedDate,
      startTime: rawTime,
      durationMin: this.durationMin(),
      priority: this.priority(),
      top3: this.top3(),
      category: this.category(),
      notes: this.notes(),
    });
    if (!created) return;

    this.title.set('');
    this.taskDate.set('');
    this.startTime.set('');
    this.priority.set('normal');
    this.top3.set(false);
    this.notes.set('');

    if (closeAfter) {
      this.closeModal();
    } else {
      setTimeout(() => this.inputRef()?.nativeElement.focus(), 0);
    }
  }
}
