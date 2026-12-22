import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TASK_REMINDER_SNOOZE_MIN } from '../domain/task-reminders';
import { TaskReminderService } from '../services/task-reminder.service';

@Component({
  selector: 'dp-task-reminder-banner',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div role="status" aria-live="polite">
      @if (reminders.current(); as r) {
        <div class="task-reminder" data-testid="task-reminder">
          <div class="min-w-0">
            <div class="font-semibold text-sm truncate">{{ r.title }}</div>
            <div class="text-xs opacity-75">{{ reminders.currentText() }}</div>
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" class="btn btn-primary btn-sm" (click)="reminders.startFocus(r.key)">
              Start focus
            </button>
            <button type="button" class="btn btn-outline btn-sm" (click)="reminders.snooze(r.key)">
              Snooze {{ snoozeMin }} min
            </button>
            <button type="button" class="btn btn-ghost btn-sm" (click)="reminders.dismiss(r.key)">
              Dismiss
            </button>
          </div>
        </div>
      }
    </div>
  `,
})
export class TaskReminderBannerComponent {
  readonly reminders = inject(TaskReminderService);
  readonly snoozeMin = TASK_REMINDER_SNOOZE_MIN;
}
