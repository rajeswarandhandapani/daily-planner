import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { MAX_TITLE_LEN } from '../domain/models';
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
      <div class="focus-bar-row">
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
        <b id="focus-time" [class.opacity-60]="timer.paused()">{{ timer.formattedTime() }}</b>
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
          [class.btn-warning]="timer.paused()"
          data-testid="focus-pause-btn"
          [attr.aria-label]="timer.paused() ? 'Resume timer' : 'Pause timer'"
          (click)="timer.togglePause()"
        >
          {{ timer.paused() ? 'Resume' : 'Pause' }}
        </button>
        <button
          type="button"
          class="btn btn-xs btn-outline"
          (click)="timer.stop()"
        >
          Stop
        </button>
        <button
          type="button"
          class="btn btn-xs btn-outline px-2 gap-1"
          [class.btn-primary]="parkOpen()"
          data-testid="focus-park-toggle"
          aria-label="Park a distracting thought"
          title="Park a distracting thought in Bucket (P)"
          [attr.aria-expanded]="'' + parkOpen()"
          (click)="togglePark()"
        >
          <span>+ Park</span>
          @if (timer.parkedCount() > 0) {
            <span class="font-mono text-[10px] opacity-85" data-testid="focus-park-count">
              ({{ timer.parkedCount() }})
            </span>
          }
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
      </div>

      @if (parkOpen()) {
        <form class="focus-park-form" data-testid="focus-park-form" (submit)="submitPark($event)">
          <input
            #parkInput
            type="text"
            class="focus-park-input"
            [attr.maxlength]="maxLen"
            placeholder="Park a distracting thought → Bucket…"
            aria-label="Park a distracting thought"
            data-testid="focus-park-input"
            [value]="thought()"
            (input)="thought.set(asValue($event))"
            (keydown.escape)="closePark($event)"
          />
          <button
            type="submit"
            class="btn btn-xs btn-primary"
            data-testid="focus-park-submit"
            [disabled]="!trimmedThought()"
          >
            Park
          </button>
        </form>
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
  private readonly destroyRef = inject(DestroyRef);
  private readonly parkInputRef = viewChild<ElementRef<HTMLInputElement>>('parkInput');

  readonly maxLen = MAX_TITLE_LEN;
  readonly parkOpen = signal(false);
  readonly thought = signal('');
  readonly trimmedThought = computed(() => this.thought().trim());

  constructor() {
    effect(() => {
      if (!this.timer.running()) {
        this.parkOpen.set(false);
        this.thought.set('');
      }
    });

    if (typeof document !== 'undefined') {
      const onKey = (e: KeyboardEvent) => {
        if (!this.timer.running()) return;
        if ((e.key !== 'p' && e.key !== 'P') || e.ctrlKey || e.metaKey || e.altKey) return;
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
          return;
        }
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
        e.preventDefault();
        this.openPark();
      };
      document.addEventListener('keydown', onKey);
      this.destroyRef.onDestroy(() => document.removeEventListener('keydown', onKey));
    }
  }

  asValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  openPark(): void {
    this.parkOpen.set(true);
    setTimeout(() => this.parkInputRef()?.nativeElement.focus(), 0);
  }

  togglePark(): void {
    if (this.parkOpen()) {
      this.closePark();
    } else {
      this.openPark();
    }
  }

  closePark(event?: Event): void {
    event?.preventDefault();
    this.parkOpen.set(false);
    this.thought.set('');
  }

  async submitPark(event: Event): Promise<void> {
    event.preventDefault();
    const created = await this.timer.parkThought(this.thought());
    if (created) {
      this.thought.set('');
      this.parkOpen.set(false);
    }
  }
}
