import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import {
  habitStreak,
  habitTargetPerWeek,
  habitWeekDoneCount,
  habitWeeklyStreak,
} from '../../domain/logic';
import { HABIT_WEEKLY_TARGETS, type HabitDef } from '../../domain/models';
import { PlannerStateService } from '../../services/planner-state.service';

@Component({
  selector: 'dp-habit-strip',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card bg-base-100 border border-base-300 shadow-xs h-full" data-testid="habits-card">
      <div class="card-body p-4 gap-3">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-base font-bold m-0">Daily habits</h2>
          @if (state.activeHabits().length > 0 || adding()) {
            <button
              type="button"
              class="btn btn-ghost btn-xs min-h-8"
              (click)="adding.set(!adding())"
            >
              {{ adding() ? 'Done' : '+ Habit' }}
            </button>
          }
        </div>

        @if (state.activeHabits().length === 0 && !adding()) {
          <div class="flex items-center justify-between gap-2 text-sm opacity-75">
            <span>Track daily routines alongside your tasks.</span>
            <button type="button" class="btn btn-outline btn-xs min-h-8" (click)="adding.set(true)">
              Add a habit
            </button>
          </div>
        } @else if (state.activeHabits().length > 0) {
          <div class="flex flex-wrap gap-2">
            @for (h of state.activeHabits(); track h.id) {
              <button
                type="button"
                class="btn btn-sm btn-outline rounded-full chip-btn gap-1.5"
                [attr.aria-pressed]="'' + isChecked(h.id)"
                [attr.aria-label]="'Habit ' + h.name"
                (click)="state.toggleHabit(date(), h.id)"
              >
                <span>{{ isChecked(h.id) ? '✓' : '○' }}</span>
                <span>{{ h.name }}</span>
                @if (targetOf(h) < 7) {
                  <span class="text-xs opacity-80" [attr.data-week-progress]="h.id">
                    {{ weekDoneOf(h) }}/{{ targetOf(h) }} wk
                  </span>
                  @if (weeklyStreakOf(h) > 0) {
                    <span class="text-xs opacity-80" [attr.data-streak]="h.id">
                      🔥 {{ weeklyStreakOf(h) }}w
                    </span>
                  }
                } @else if (streakOf(h.id) > 0) {
                  <span class="text-xs opacity-80" [attr.data-streak]="h.id">
                    🔥 {{ streakOf(h.id) }}
                  </span>
                }
              </button>
            }
          </div>
        }

        @if (adding()) {
          <form class="flex flex-wrap gap-2" (submit)="createHabit($event)">
            <input
              type="text"
              class="input input-bordered input-sm flex-1 min-w-[140px] min-h-10"
              placeholder="e.g. Morning review, Gym"
              aria-label="New habit name"
              [value]="newName()"
              (input)="newName.set(asValue($event))"
            />
            <select
              class="select select-bordered select-sm min-h-10 w-auto"
              aria-label="Habit weekly target"
              data-testid="new-habit-target"
              [value]="'' + newTarget()"
              (change)="newTarget.set(asNumber($event))"
            >
              @for (t of targetOptions; track t) {
                <option [value]="t" [selected]="t === newTarget()">
                  {{ t === 7 ? 'Daily' : t + '×/wk' }}
                </option>
              }
            </select>
            <button type="submit" class="btn btn-primary btn-sm min-h-10">Add</button>
          </form>
        }
      </div>
    </section>
  `,
})
export class HabitStripComponent {
  readonly date = input.required<string>();
  readonly state = inject(PlannerStateService);

  readonly targetOptions = HABIT_WEEKLY_TARGETS;
  readonly adding = signal(false);
  readonly newName = signal('');
  readonly newTarget = signal(7);

  isChecked(habitId: string): boolean {
    return Boolean(this.state.days()[this.date()]?.habits?.[habitId]);
  }

  targetOf(habit: HabitDef): number {
    return habitTargetPerWeek(habit);
  }

  weekDoneOf(habit: HabitDef): number {
    return habitWeekDoneCount(this.state.days(), habit.id, this.date());
  }

  weeklyStreakOf(habit: HabitDef): number {
    return habitWeeklyStreak(this.state.days(), habit, this.state.today());
  }

  streakOf(habitId: string): number {
    return habitStreak(this.state.days(), habitId, this.state.today());
  }

  asValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  asNumber(event: Event): number {
    return Number((event.target as HTMLSelectElement).value);
  }

  async createHabit(event: Event): Promise<void> {
    event.preventDefault();
    const ok = await this.state.addHabit(this.newName(), this.newTarget());
    if (ok) {
      this.newName.set('');
      this.newTarget.set(7);
      this.adding.set(false);
    }
  }
}
