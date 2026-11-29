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
import {
  CATEGORIES,
  type CategoryId,
  DURATION_PRESETS,
  type Priority,
} from '../../domain/models';
import { formatDuration } from '../../domain/logic';
import { PlannerStateService } from '../../services/planner-state.service';

@Component({
  selector: 'dp-quick-add',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="card bg-base-100 border border-base-300 shadow-xs" (submit)="submit($event)">
      <div class="card-body p-3 gap-2.5">
        <div class="flex gap-1.5 sm:gap-2 min-w-0">
          <input
            #titleInput
            type="text"
            class="input input-bordered w-0 flex-1 min-w-0 min-h-10"
            placeholder="Add a task…"
            aria-label="New task title"
            [value]="title()"
            (input)="title.set(asValue($event))"
          />
          <button
            type="button"
            class="btn btn-outline min-h-10 px-2 sm:px-3 flex-none text-xs"
            [class.btn-active]="showOptions()"
            aria-label="Task options"
            [attr.aria-expanded]="'' + showOptions()"
            (click)="showOptions.set(!showOptions())"
          >
            {{ showOptions() ? 'Hide' : 'Options' }}
            @if (!showOptions() && activeOptionCount() > 0) {
              <span class="badge badge-primary badge-xs">{{ activeOptionCount() }}</span>
            }
          </button>
          <button type="submit" class="btn btn-primary min-h-10 px-3 sm:px-4 flex-none">Add</button>
        </div>

        @if (showOptions()) {
          <div class="flex flex-wrap items-center gap-2 text-xs pt-0.5" data-testid="quick-add-options">
            <label class="flex items-center gap-1">
              <span class="opacity-70">Date</span>
              <input
                type="date"
                class="input input-bordered input-xs min-h-8 w-auto"
                aria-label="Task date"
                [value]="taskDate()"
                (input)="taskDate.set(asValue($event))"
              />
            </label>

            <button
              type="button"
              class="btn btn-xs btn-outline chip-btn min-h-8"
              aria-label="Set date to selected day"
              [attr.aria-pressed]="'' + (taskDate() === selectedDate())"
              (click)="toggleTodayDate()"
            >
              {{ selectedDate() === state.today() ? 'Today' : 'This day' }}
            </button>

            <label class="flex items-center gap-1">
              <span class="opacity-70">Time</span>
              <input
                type="time"
                class="input input-bordered input-xs min-h-8 w-auto"
                aria-label="Task start time"
                [value]="startTime()"
                (input)="onTimeInput($event)"
              />
            </label>

            <select
              class="select select-bordered select-xs min-h-8 w-auto"
              aria-label="Task duration"
              [value]="'' + durationMin()"
              (change)="durationMin.set(+asValue($event))"
            >
              @for (m of durations; track m) {
                <option [value]="m" [selected]="m === durationMin()">{{ formatDur(m) }}</option>
              }
            </select>

            <select
              class="select select-bordered select-xs min-h-8 w-auto"
              aria-label="Task category"
              [value]="category()"
              (change)="setCategory(asValue($event))"
            >
              @for (c of categories; track c.id) {
                <option [value]="c.id" [selected]="c.id === category()">{{ c.label }}</option>
              }
            </select>

            <button
              type="button"
              class="btn btn-xs btn-outline chip-btn min-h-8"
              aria-label="Mark as High priority"
              [attr.aria-pressed]="'' + (priority() === 'high')"
              (click)="toggleHigh()"
            >
              ! High
            </button>

            <button
              type="button"
              class="btn btn-xs btn-outline chip-btn min-h-8"
              aria-label="Pin as Top 3"
              [attr.aria-pressed]="'' + top3()"
              (click)="top3.set(!top3())"
            >
              ★ Top 3
            </button>
          </div>
        }
      </div>
    </form>
  `,
})
export class QuickAddComponent {
  readonly selectedDate = input.required<string>();
  readonly state = inject(PlannerStateService);
  private readonly inputRef = viewChild<ElementRef<HTMLInputElement>>('titleInput');

  readonly categories = CATEGORIES;
  readonly durations = DURATION_PRESETS;

  readonly showOptions = signal(false);
  readonly title = signal('');
  readonly taskDate = signal('');
  readonly startTime = signal('');
  readonly durationMin = signal(30);
  readonly category = signal<CategoryId>('work');
  readonly priority = signal<Priority>('normal');
  readonly top3 = signal(false);

  readonly activeOptionCount = computed(() => {
    let n = 0;
    if (this.taskDate()) n += 1;
    if (this.startTime()) n += 1;
    if (this.durationMin() !== 30) n += 1;
    if (this.category() !== 'work') n += 1;
    if (this.priority() === 'high') n += 1;
    if (this.top3()) n += 1;
    return n;
  });

  formatDur(min: number): string {
    return formatDuration(min);
  }

  focusInput(): void {
    this.inputRef()?.nativeElement.focus();
  }

  asValue(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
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

  async submit(event: Event): Promise<void> {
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
    });
    if (!created) return;
    this.title.set('');
    this.taskDate.set('');
    this.startTime.set('');
    this.priority.set('normal');
    this.top3.set(false);
    this.focusInput();
  }
}
