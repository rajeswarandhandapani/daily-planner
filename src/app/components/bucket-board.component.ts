import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import {
  type UpcomingBucketItem,
  addDays,
  formatDuration,
  groupTasksByCategory,
  groupTasksByGoal,
  nextMonday,
  recurrenceShortLabel,
  tasksForDayView,
} from '../domain/logic';
import { CATEGORIES, type CategoryId, type Recurrence, type TaskItem } from '../domain/models';
import { PlannerStateService } from '../services/planner-state.service';

@Component({
  selector: 'dp-bucket-board',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet],
  template: `
    @if (tasks().length === 0) {
      <div class="card bg-base-100 border border-base-300 p-6 sm:p-8 text-center flex flex-col items-center gap-2 max-w-md mx-auto my-6">
        @if (totalBaseCount() === 0) {
          <p class="text-sm font-semibold m-0">Your buckets are clear!</p>
          <p class="text-xs muted m-0">{{ emptyHint() }}</p>
        } @else {
          <p class="text-sm font-semibold m-0">No matching bucket tasks</p>
          <p class="text-xs muted m-0">Try clearing your search, lens, or quick filter.</p>
          <button
            type="button"
            class="btn btn-outline btn-xs mt-1"
            (click)="resetFilters.emit()"
          >
            Reset filters
          </button>
        }
      </div>
    } @else if (groupBy() === 'category') {
      <div class="kickoff-bucket-grid">
        @for (group of categoryGroups(); track group.category.id) {
          <section
            class="kickoff-cat-card"
            [attr.data-cat]="group.category.id"
            [attr.data-testid]="testIdPrefix() + '-cat-card'"
          >
            <div class="kickoff-cat-head px-3 py-2 border-b border-base-300/70 flex items-center justify-between gap-2">
              <h3 class="text-xs font-bold flex items-center gap-1.5 m-0 min-w-0">
                <i class="cat-dot" [style.background]="'var(' + group.category.colorVar + ')'"></i>
                <span class="truncate">{{ group.category.label }}</span>
              </h3>
              <div class="flex items-center gap-1.5 flex-none">
                <span class="text-xs font-medium muted whitespace-nowrap">
                  @if (pulledCountIn(group.tasks) > 0) {
                    {{ pulledCountIn(group.tasks) }} pulled / {{ group.tasks.length }}
                  } @else {
                    {{ group.tasks.length }}
                  }
                </span>
                @if (showCategoryAdd()) {
                  <button
                    type="button"
                    class="btn btn-ghost btn-xs"
                    [attr.aria-label]="'Add task to ' + group.category.label"
                    [attr.data-testid]="testIdPrefix() + '-cat-add-btn'"
                    (click)="addInCategory.emit(group.category.id)"
                  >
                    +
                  </button>
                }
              </div>
            </div>
            <div class="p-2 flex flex-col gap-1.5">
              @for (t of group.tasks; track t.id) {
                <ng-container
                  [ngTemplateOutlet]="bucketItemTpl"
                  [ngTemplateOutletContext]="{ $implicit: t, showCategory: false }"
                />
              }
            </div>
          </section>
        }
      </div>
    } @else {
      <div class="kickoff-bucket-grid">
        @for (group of goalGroups(); track group.goalId ?? '__unlinked__') {
          <section
            class="kickoff-cat-card"
            [attr.data-testid]="testIdPrefix() + '-goal-card'"
          >
            <div class="px-3 py-2 border-b border-base-300 bg-base-200/50 flex items-start justify-between gap-2">
              <div class="flex flex-col gap-0.5 min-w-0">
                @if (group.periodLabel) {
                  <span class="badge badge-xs badge-primary badge-outline self-start">
                    {{ group.periodLabel }}
                  </span>
                }
                <h3 class="text-xs font-bold m-0 break-words leading-snug">
                  {{ group.title }}
                </h3>
              </div>
              <span class="text-xs font-medium muted whitespace-nowrap flex-none pt-0.5">
                @if (pulledCountIn(group.tasks) > 0) {
                  {{ pulledCountIn(group.tasks) }} pulled / {{ group.tasks.length }}
                } @else {
                  {{ group.tasks.length }}
                }
              </span>
            </div>
            <div class="p-2 flex flex-col gap-1.5">
              @for (t of group.tasks; track t.id) {
                <ng-container
                  [ngTemplateOutlet]="bucketItemTpl"
                  [ngTemplateOutletContext]="{ $implicit: t, showCategory: true }"
                />
              }
            </div>
          </section>
        }
      </div>
    }

    <ng-template #bucketItemTpl let-t let-showCategory="showCategory">
      <div
        class="p-2 rounded-lg bg-base-100 border border-base-300/80 flex flex-col gap-1.5 min-w-0"
        [class.border-success/50]="pulledCopyByBucketId().has(t.id)"
        [class.bg-success/5]="pulledCopyByBucketId().has(t.id)"
        [attr.data-testid]="testIdPrefix() + '-bucket-item'"
      >
        <div class="flex items-start justify-between gap-2 min-w-0">
          <button
            type="button"
            class="text-xs sm:text-[13px] font-medium break-words leading-snug text-left bg-transparent border-0 p-0 cursor-pointer hover:underline min-w-0 flex-1"
            (click)="editTask.emit(t)"
          >
            {{ t.title }}
          </button>
          <span class="text-xs font-mono muted flex-none pt-0.5">
            {{ formatDur(t.durationMin) }}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-1 text-xs">
          @if (t.priority === 'high') {
            <span class="badge badge-error badge-outline badge-xs">High</span>
          }
          @if (showCategory) {
            <span class="badge badge-ghost badge-xs gap-1">
              <i class="cat-dot w-2 h-2" [style.background]="'var(' + categoryColorVar(t.category) + ')'"></i>
              {{ categoryLabel(t.category) }}
            </span>
          }
          @if (recurrenceLabel(t.recurrence); as rec) {
            <span class="badge badge-info badge-outline badge-xs">↻ {{ rec }}</span>
          }
          @if (!showCategory && t.goalId && state.goalTitleById()[t.goalId]) {
            <span
              class="badge badge-secondary badge-outline badge-xs max-w-[190px] overflow-hidden justify-start"
              [attr.title]="state.goalTitleById()[t.goalId]"
            >
              <span class="truncate">↳ {{ state.goalTitleById()[t.goalId] }}</span>
            </span>
          }
          @if (upcomingInfoMap().get(t.id); as up) {
            <span class="badge badge-neutral badge-outline badge-xs">
              Upcoming · {{ up.periodLabel }}
            </span>
          }
          @if (t.subtasks.length > 0) {
            <span class="badge badge-ghost badge-xs">{{ doneSubCount(t) }}/{{ t.subtasks.length }} steps</span>
          }
          @if (daysWorkedOf(t.id) > 0) {
            <span class="badge badge-ghost badge-xs">{{ daysWorkedOf(t.id) }}d worked</span>
          }
          @if (focusedOf(t.id) > 0) {
            <span class="badge badge-primary badge-outline badge-xs">{{ formatDur(focusedOf(t.id)) }}</span>
          }
          @if (staleMap().get(t.id); as idleDays) {
            <span class="badge badge-warning badge-outline badge-xs">{{ idleDays }}d idle</span>
          }
        </div>

        <div class="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
          @if (pulledCopyByBucketId().has(t.id)) {
            <span
              class="badge badge-success badge-outline badge-xs"
              [attr.data-testid]="testIdPrefix() + '-in-plan-badge'"
            >
              ✓ In plan
            </span>
            <button
              type="button"
              class="btn btn-ghost btn-xs text-xs"
              [attr.aria-label]="'Remove ' + t.title + ' from ' + targetDayLabel()"
              [attr.data-testid]="testIdPrefix() + '-remove-pulled-btn'"
              (click)="removePulledCopy(t.id)"
            >
              Remove ×
            </button>
          } @else if (doneBucketOnTarget().has(t.id)) {
            <span class="badge badge-success badge-outline badge-xs">Done ✓</span>
          } @else {
            <div class="flex flex-wrap items-center gap-1">
              <button
                type="button"
                class="btn btn-primary btn-outline btn-xs whitespace-nowrap"
                [attr.aria-label]="'Pull ' + t.title + ' into ' + targetDayLabel()"
                [attr.data-testid]="testIdPrefix() + '-pull-btn'"
                (click)="state.pullToDate(t.id, targetDate())"
              >
                + {{ targetDayLabel() }}
              </button>
              @if (showSchedulePicker()) {
                <button
                  type="button"
                  class="btn btn-ghost btn-xs whitespace-nowrap"
                  [attr.data-testid]="testIdPrefix() + '-schedule-toggle-btn'"
                  [attr.aria-expanded]="'' + (schedulingId() === t.id)"
                  [attr.aria-label]="'Schedule ' + t.title + ' on another day'"
                  (click)="toggleScheduling(t.id)"
                >
                  Pick day
                </button>
              }
            </div>
            <div class="flex items-center gap-0.5 flex-none">
              <button
                type="button"
                class="btn btn-ghost btn-xs muted hover:text-success"
                [attr.aria-label]="'Mark ' + t.title + ' done'"
                title="Complete in bucket"
                (click)="state.toggleDone(t.id)"
              >
                ✓
              </button>
              <button
                type="button"
                class="btn btn-ghost btn-xs muted hover:text-error"
                [attr.aria-label]="'Drop ' + t.title"
                title="Delete from bucket"
                (click)="state.deleteTask(t.id)"
              >
                ×
              </button>
            </div>
          }
        </div>

        @if (showSchedulePicker() && schedulingId() === t.id && !pulledCopyByBucketId().has(t.id) && !doneBucketOnTarget().has(t.id)) {
          <div
            class="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-base-300/70"
            [attr.data-testid]="testIdPrefix() + '-schedule-picker'"
          >
            <button
              type="button"
              class="btn btn-outline btn-xs"
              (click)="scheduleOn(t, tomorrowIso())"
            >
              Tomorrow
            </button>
            <button
              type="button"
              class="btn btn-outline btn-xs"
              (click)="scheduleOn(t, nextMonIso())"
            >
              Next Mon
            </button>
            <input
              type="date"
              class="input input-bordered input-xs w-auto"
              [attr.aria-label]="'Pick a date for ' + t.title"
              (change)="scheduleOn(t, asValue($event))"
            />
            <button
              type="button"
              class="btn btn-ghost btn-xs"
              (click)="schedulingId.set(null)"
            >
              Cancel
            </button>
          </div>
        }
      </div>
    </ng-template>
  `,
})
export class BucketBoardComponent {
  readonly state = inject(PlannerStateService);

  readonly tasks = input.required<readonly TaskItem[]>();
  readonly totalBaseCount = input.required<number>();
  readonly groupBy = input<'category' | 'goal'>('category');
  readonly targetDate = input.required<string>();
  readonly targetDayLabel = input.required<string>();
  readonly staleMap = input<ReadonlyMap<string, number>>(new Map());
  readonly upcomingInfoMap = input<ReadonlyMap<string, UpcomingBucketItem>>(new Map());
  readonly showSchedulePicker = input(false);
  readonly showCategoryAdd = input(false);
  readonly testIdPrefix = input<'kickoff' | 'buckets'>('buckets');
  readonly emptyHint = input('Click + Add task to capture something for your Bucket.');

  readonly resetFilters = output<void>();
  readonly editTask = output<TaskItem>();
  readonly addInCategory = output<CategoryId>();

  readonly schedulingId = signal<string | null>(null);

  private readonly categoryMap = new Map(CATEGORIES.map(c => [c.id, c]));

  readonly categoryGroups = computed(() => groupTasksByCategory(this.tasks()));
  readonly goalGroups = computed(() => groupTasksByGoal(this.tasks(), this.state.plans()));

  readonly targetDayTasks = computed(() =>
    tasksForDayView(this.state.tasks(), this.targetDate()),
  );

  readonly pulledCopyByBucketId = computed(() => {
    const map = new Map<string, TaskItem>();
    for (const t of this.targetDayTasks()) {
      if (!t.done && t.sourceTaskId) {
        map.set(t.sourceTaskId, t);
      }
    }
    return map;
  });

  readonly doneBucketOnTarget = computed(() => {
    const set = new Set<string>();
    for (const t of this.targetDayTasks()) {
      if (t.done && t.sourceTaskId) {
        set.add(t.sourceTaskId);
      }
    }
    return set;
  });

  readonly tomorrowIso = computed(() => addDays(this.state.today(), 1));
  readonly nextMonIso = computed(() => nextMonday(addDays(this.state.today(), 1)));

  pulledCountIn(tasks: readonly TaskItem[]): number {
    const pulled = this.pulledCopyByBucketId();
    let count = 0;
    for (const t of tasks) {
      if (pulled.has(t.id)) count += 1;
    }
    return count;
  }

  async removePulledCopy(bucketId: string): Promise<void> {
    const copy = this.pulledCopyByBucketId().get(bucketId);
    if (!copy) return;
    await this.state.deleteTask(copy.id);
  }

  toggleScheduling(taskId: string): void {
    this.schedulingId.update(cur => (cur === taskId ? null : taskId));
  }

  scheduleOn(task: TaskItem, iso: string): void {
    if (!iso) return;
    this.schedulingId.set(null);
    void this.state.pullToDate(task.id, iso);
  }

  formatDur(min: number): string {
    return formatDuration(min);
  }

  categoryLabel(cat: CategoryId): string {
    return this.categoryMap.get(cat)?.label ?? cat;
  }

  categoryColorVar(cat: CategoryId): string {
    return this.categoryMap.get(cat)?.colorVar ?? '--dp-cat-work';
  }

  recurrenceLabel(rec: Recurrence | undefined): string {
    return recurrenceShortLabel(rec);
  }

  doneSubCount(t: TaskItem): number {
    return t.subtasks.filter(s => s.done).length;
  }

  daysWorkedOf(taskId: string): number {
    return this.state.bucketStats()[taskId]?.daysWorked ?? 0;
  }

  focusedOf(taskId: string): number {
    return this.state.bucketStats()[taskId]?.focusMinutes ?? 0;
  }

  asValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }
}
