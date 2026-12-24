import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { FocusTrapDirective } from './focus-trap.directive';
import { FocusTimerService } from '../services/focus-timer.service';
import { PlannerStateService } from '../services/planner-state.service';

@Component({
  selector: 'dp-focus-complete-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FocusTrapDirective],
  host: {
    '(document:keydown.escape)': 'dismiss()',
  },
  template: `
    @if (focusTimer.completionAlert(); as alert) {
      <div
        class="pomodoro-modal fixed inset-0 bg-black/50 flex items-center justify-center p-4"
        (click)="onBackdropClick($event)"
      >
        <section
          class="card bg-base-100 border border-base-300 shadow-2xl w-full max-w-md"
          dpFocusTrap
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="pomodoro-complete-title"
          data-testid="pomodoro-complete-dialog"
        >
          <div class="card-body p-5 gap-3">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <span class="badge badge-primary font-mono font-bold">
                  P{{ alert.pomodoroNumber }}
                </span>
                <span class="badge badge-ghost badge-sm">{{ alert.minutes }}m</span>
              </div>
              <button
                type="button"
                class="btn btn-ghost btn-xs btn-square"
                aria-label="Close Pomodoro dialog"
                (click)="dismiss()"
              >
                ✕
              </button>
            </div>

            <div class="flex flex-col gap-1">
              <h2 id="pomodoro-complete-title" class="text-lg font-bold m-0">
                Pomodoro P{{ alert.pomodoroNumber }} complete!
              </h2>
              @if (alert.focusGoal && alert.focusGoal !== alert.taskTitle) {
                <div class="flex flex-wrap items-center gap-2">
                  <p class="text-sm font-medium m-0 break-words" data-testid="complete-focus-goal">
                    {{ alert.focusGoal }}
                  </p>
                  @if (focusedSubtask()?.done) {
                    <span class="badge badge-success badge-outline badge-sm" data-testid="subtask-completed-badge">
                      Step done ✓
                    </span>
                  }
                </div>
                <p class="text-xs muted m-0 break-words">
                  Task: {{ alert.taskTitle }}
                </p>
              } @else {
                <div class="flex flex-wrap items-center gap-2">
                  <p class="text-sm muted m-0 break-words">
                    {{ alert.taskTitle }}
                  </p>
                  @if (focusedSubtask()?.done) {
                    <span class="badge badge-success badge-outline badge-sm" data-testid="subtask-completed-badge">
                      Step done ✓
                    </span>
                  }
                </div>
              }
            </div>

            <div class="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                (click)="dismiss()"
              >
                Dismiss
              </button>
              @if (focusedSubtask(); as sub) {
                @if (!sub.done) {
                  <button
                    type="button"
                    class="btn btn-success btn-outline btn-sm"
                    data-testid="complete-subtask-btn"
                    (click)="focusTimer.completeSubtaskFromAlert()"
                  >
                    ✓ Step done
                  </button>
                }
              }
              @if (taskAvailable()) {
                <button
                  type="button"
                  class="btn btn-success btn-outline btn-sm"
                  (click)="focusTimer.markTaskDoneFromAlert()"
                >
                  Mark done
                </button>
                <button
                  type="button"
                  class="btn btn-outline btn-sm"
                  data-testid="keep-flowing-btn"
                  (click)="focusTimer.keepFlowingFromAlert(10)"
                >
                  +10m Keep flowing
                </button>
                <button
                  type="button"
                  class="btn btn-outline btn-sm"
                  (click)="focusTimer.startNextPomodoroFromAlert()"
                >
                  Start P{{ alert.pomodoroNumber + 1 }}
                </button>
              }
              <button
                type="button"
                class="btn btn-primary btn-sm"
                (click)="focusTimer.startBreakFromAlert(alert.breakMinutes)"
              >
                Start {{ alert.breakMinutes }}m break
              </button>
            </div>
          </div>
        </section>
      </div>
    }
  `,
})
export class FocusCompleteModalComponent {
  readonly focusTimer = inject(FocusTimerService);
  private readonly state = inject(PlannerStateService);

  readonly taskAvailable = computed(() => {
    const alert = this.focusTimer.completionAlert();
    if (!alert?.taskId) return false;
    const task = this.state.tasks().find(t => t.id === alert.taskId);
    return Boolean(task && !task.done);
  });

  readonly focusedSubtask = computed(() => {
    const alert = this.focusTimer.completionAlert();
    if (!alert?.taskId || !alert?.subtaskId) return null;
    const task = this.state.tasks().find(t => t.id === alert.taskId);
    return task?.subtasks.find(s => s.id === alert.subtaskId) ?? null;
  });

  dismiss(): void {
    if (this.focusTimer.completionAlert()) {
      this.focusTimer.dismissCompletionAlert();
    }
  }

  onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.dismiss();
    }
  }
}
