import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FocusPipService } from '../services/focus-pip.service';
import { FocusTimerService } from '../services/focus-timer.service';

@Component({
  selector: 'dp-focus-bar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      id="focus"
      class="focus-bar"
      role="timer"
      aria-label="Focus timer"
      [hidden]="!timer.running()"
    >
      <div class="focus-bar-text">
        <span
          id="focus-label"
          [attr.title]="timer.kind() === 'break' ? timer.label() : (timer.focusGoal() ? timer.focusGoal() + ' — ' + timer.label() : timer.label())"
        >
          {{ timer.kind() === 'break' ? 'Break · ' + timer.label() : 'Focus · ' + (timer.focusGoal() || timer.label()) }}
        </span>
        @if (timer.kind() === 'focus' && timer.focusGoal() && timer.focusGoal() !== timer.label()) {
          <span class="focus-bar-sub" data-testid="focus-bar-task">{{ timer.label() }}</span>
        }
      </div>
      <b id="focus-time">{{ timer.formattedTime() }}</b>
      <button
        type="button"
        class="btn btn-xs btn-outline"
        aria-label="5 minutes less"
        (click)="timer.adjust(-5)"
      >
        −5
      </button>
      <button
        type="button"
        class="btn btn-xs btn-outline"
        aria-label="5 minutes more"
        (click)="timer.adjust(5)"
      >
        +5
      </button>
      <button
        type="button"
        class="btn btn-xs btn-outline"
        (click)="timer.stop()"
      >
        Stop
      </button>
      @if (pip.supported) {
        <button
          type="button"
          class="btn btn-xs btn-outline px-1.5"
          [class.btn-primary]="pip.isOpen()"
          data-testid="focus-pip-btn"
          [attr.aria-label]="pip.isOpen() ? 'Close mini timer' : 'Pop out mini timer'"
          [attr.title]="pip.isOpen() ? 'Close always-on-top mini timer' : 'Pop out always-on-top mini timer'"
          (click)="pip.toggle()"
        >
          <svg
            class="w-3.5 h-3.5 fill-none stroke-current"
            viewBox="0 0 16 16"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
            <rect x="8" y="7.5" width="5" height="4" rx="0.8" fill="currentColor" stroke="none" />
          </svg>
        </button>
      }
      <div class="focus-track" aria-hidden="true">
        <i id="focus-fill" [style.width.%]="timer.progressPct()"></i>
      </div>
    </div>
  `,
})
export class FocusBarComponent {
  readonly timer = inject(FocusTimerService);
  readonly pip = inject(FocusPipService);
}
