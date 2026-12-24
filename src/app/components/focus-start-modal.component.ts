import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FocusTrapDirective } from './focus-trap.directive';
import { FOCUS_PRESETS, MAX_TITLE_LEN } from '../domain/models';
import { FocusTimerService } from '../services/focus-timer.service';
import { PlannerStateService } from '../services/planner-state.service';

@Component({
  selector: 'dp-focus-start-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FocusTrapDirective],
  host: {
    '(document:keydown.escape)': 'cancel()',
  },
  template: `
    @if (focusTimer.pendingFocusTask(); as task) {
      <div
        class="pomodoro-modal fixed inset-0 bg-black/50 flex items-center justify-center p-4"
        (click)="onBackdropClick($event)"
      >
        <section
          class="card bg-base-100 border border-base-300 shadow-2xl w-full max-w-md"
          dpFocusTrap
          role="dialog"
          aria-modal="true"
          aria-labelledby="focus-start-title"
          data-testid="focus-start-dialog"
        >
          <div class="card-body p-5 gap-3">
            <div class="flex items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="badge badge-primary font-mono font-bold">
                  P{{ nextPomodoro() }}
                </span>
                <div class="flex items-center gap-1" role="group" aria-label="Focus session length">
                  @for (m of focusPresets; track m) {
                    <button
                      type="button"
                      class="btn btn-xs font-mono px-2"
                      [class.btn-primary]="selectedMinutes() === m"
                      [class.btn-outline]="selectedMinutes() !== m"
                      data-testid="focus-len-pill"
                      [attr.data-minutes]="m"
                      [attr.aria-pressed]="'' + (selectedMinutes() === m)"
                      (click)="selectedMinutes.set(m)"
                    >
                      {{ m }}m
                    </button>
                  }
                </div>
              </div>
              <button
                type="button"
                class="btn btn-ghost btn-xs btn-square"
                aria-label="Close focus prompt"
                (click)="cancel()"
              >
                ✕
              </button>
            </div>

            <div class="flex flex-col gap-1">
              <h2 id="focus-start-title" class="text-lg font-bold m-0">
                What are you focusing on?
              </h2>
              <p class="text-xs muted m-0">
                Pick one single thing for this session.
              </p>
              <p class="text-xs muted m-0 pt-0.5 break-words">
                Task: <span class="font-semibold opacity-100">{{ task.title }}</span>
              </p>
            </div>

            <form class="flex flex-col gap-3" (submit)="submit($event)">
              <input
                #goalInput
                type="text"
                class="input input-bordered w-full min-h-11"
                [attr.maxlength]="maxLen"
                placeholder="One specific outcome or step…"
                aria-label="What are you focusing on?"
                [value]="goal()"
                (input)="onGoalInput($event)"
              />

              <div class="flex flex-col gap-1.5">
                @if (openSubtasks().length > 0) {
                  <span class="text-[11px] muted">Or pick one step:</span>
                  <div class="flex flex-wrap gap-1.5">
                    @for (sub of openSubtasks(); track sub.id) {
                      <button
                        type="button"
                        class="btn btn-xs max-w-full h-auto py-1 text-left"
                        [class.btn-primary]="selectedSubtaskId() === sub.id"
                        [class.btn-outline]="selectedSubtaskId() !== sub.id"
                        data-testid="focus-step-chip"
                        (click)="pickSubtask(sub.id, sub.title)"
                      >
                        <span class="truncate">{{ sub.title }}</span>
                      </button>
                    }
                  </div>
                }
                <div class="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    class="link text-xs muted hover:opacity-100"
                    data-testid="focus-use-task-btn"
                    (click)="pickSuggestion(task.title)"
                  >
                    Use task title
                  </button>
                </div>
              </div>

              <div class="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  (click)="cancel()"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  class="btn btn-primary btn-sm"
                  data-testid="start-focus-submit"
                  [disabled]="!trimmedGoal()"
                >
                  Start focus
                </button>
              </div>
            </form>
          </div>
        </section>
      </div>
    }
  `,
})
export class FocusStartModalComponent {
  readonly focusTimer = inject(FocusTimerService);
  private readonly state = inject(PlannerStateService);
  private readonly goalInputRef = viewChild<ElementRef<HTMLInputElement>>('goalInput');

  readonly maxLen = MAX_TITLE_LEN;
  readonly focusPresets = FOCUS_PRESETS;
  readonly goal = signal('');
  readonly selectedMinutes = signal(25);
  readonly selectedSubtaskId = signal<string | null>(null);
  readonly trimmedGoal = computed(() => this.goal().trim());
  readonly nextPomodoro = computed(() => {
    const task = this.focusTimer.pendingFocusTask();
    if (!task) return 1;
    return (this.state.pomodorosByTask()[task.id] ?? 0) + 1;
  });
  readonly openSubtasks = computed(() => {
    const task = this.focusTimer.pendingFocusTask();
    if (!task) return [];
    return task.subtasks.filter(s => !s.done);
  });

  constructor() {
    effect(() => {
      const task = this.focusTimer.pendingFocusTask();
      if (task) {
        this.goal.set('');
        this.selectedSubtaskId.set(null);
        this.selectedMinutes.set(this.state.settings().focusMinutes);
        setTimeout(() => this.goalInputRef()?.nativeElement.focus(), 0);
      }
    });
  }

  asValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  onGoalInput(event: Event): void {
    const val = this.asValue(event);
    this.goal.set(val);
    const subId = this.selectedSubtaskId();
    if (subId) {
      const matched = this.openSubtasks().find(s => s.id === subId);
      if (!matched || matched.title !== val.trim()) {
        this.selectedSubtaskId.set(null);
      }
    }
  }

  pickSubtask(subtaskId: string, text: string): void {
    this.selectedSubtaskId.set(subtaskId);
    this.goal.set(text.slice(0, MAX_TITLE_LEN));
    setTimeout(() => this.goalInputRef()?.nativeElement.focus(), 0);
  }

  pickSuggestion(text: string): void {
    this.selectedSubtaskId.set(null);
    this.goal.set(text.slice(0, MAX_TITLE_LEN));
    setTimeout(() => this.goalInputRef()?.nativeElement.focus(), 0);
  }

  submit(event: Event): void {
    event.preventDefault();
    if (!this.trimmedGoal()) {
      this.goalInputRef()?.nativeElement.focus();
      return;
    }
    this.focusTimer.confirmStartFocus(this.goal(), {
      minutes: this.selectedMinutes(),
      subtaskId: this.selectedSubtaskId(),
    });
  }

  cancel(): void {
    if (this.focusTimer.pendingFocusTask()) {
      this.focusTimer.cancelFocusRequest();
    }
  }

  onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.cancel();
    }
  }
}
