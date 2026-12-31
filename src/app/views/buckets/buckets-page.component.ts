import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { BucketBoardComponent } from '../../components/bucket-board.component';
import { shortDate } from '../../kit/dates';
import {
  type BucketQuickFilter,
  type UpcomingBucketItem,
  bucketFilterCounts,
  bucketTasks,
  filterBucketItems,
  filterTasksByLens,
  staleBucketTasks,
  upcomingBucketTasks,
  weekPlanId,
} from '../../domain/logic';
import type { CategoryId } from '../../domain/models';
import { PlannerStateService } from '../../services/planner-state.service';

@Component({
  selector: 'dp-buckets-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BucketBoardComponent],
  template: `
    <div class="flex flex-col gap-3.5" data-testid="buckets-page">
      <!-- Page header -->
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-2 min-w-0">
          <h1 class="text-xl font-bold tracking-tight m-0">Buckets</h1>
          <span class="badge badge-sm badge-ghost flex-none">
            {{ totalBaseBucketCount() }} in buckets
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="btn btn-outline btn-sm"
            data-testid="buckets-open-kickoff-btn"
            (click)="openFullScreen()"
          >
            Plan full screen
          </button>
          <button
            type="button"
            class="btn btn-primary btn-sm"
            data-testid="buckets-add-task-btn"
            (click)="state.openTaskModal({ date: null })"
          >
            + Add task
          </button>
        </div>
      </div>

      <!-- Toolbar Card -->
      <section class="card bg-base-100 border border-base-300">
        <div class="card-body p-3 sm:p-4 gap-3">
          <!-- Row 1: Search + Lens + Group -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 flex-1 min-w-[200px] sm:max-w-sm">
              <input
                type="text"
                class="input input-bordered input-sm flex-1 min-w-0"
                placeholder="Search buckets, categories, goals…"
                aria-label="Search bucket tasks"
                data-testid="buckets-search-input"
                [value]="searchQuery()"
                (input)="searchQuery.set(asValue($event))"
              />
              @if (searchQuery()) {
                <button
                  type="button"
                  class="btn btn-ghost btn-xs flex-none"
                  aria-label="Clear search"
                  (click)="searchQuery.set('')"
                >
                  Clear
                </button>
              }
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <div
                class="inline-flex p-0.5 rounded-lg bg-base-200 border border-base-300 gap-0.5"
                role="group"
                aria-label="Bucket context filter"
              >
                <button
                  type="button"
                  class="btn btn-xs border-0"
                  [class.btn-neutral]="state.contextLens() === 'all'"
                  [class.btn-ghost]="state.contextLens() !== 'all'"
                  [attr.aria-pressed]="'' + (state.contextLens() === 'all')"
                  data-testid="buckets-lens-all"
                  (click)="state.setContextLens('all')"
                >
                  All
                </button>
                <button
                  type="button"
                  class="btn btn-xs border-0"
                  [class.btn-neutral]="state.contextLens() === 'work'"
                  [class.btn-ghost]="state.contextLens() !== 'work'"
                  [attr.aria-pressed]="'' + (state.contextLens() === 'work')"
                  data-testid="buckets-lens-work"
                  (click)="state.setContextLens('work')"
                >
                  Work
                </button>
                <button
                  type="button"
                  class="btn btn-xs border-0"
                  [class.btn-neutral]="state.contextLens() === 'personal'"
                  [class.btn-ghost]="state.contextLens() !== 'personal'"
                  [attr.aria-pressed]="'' + (state.contextLens() === 'personal')"
                  data-testid="buckets-lens-personal"
                  (click)="state.setContextLens('personal')"
                >
                  Personal
                </button>
              </div>

              <div
                class="inline-flex p-0.5 rounded-lg bg-base-200 border border-base-300 gap-0.5"
                role="group"
                aria-label="Group bucket tasks"
              >
                <button
                  type="button"
                  class="btn btn-xs border-0"
                  [class.btn-neutral]="groupBy() === 'category'"
                  [class.btn-ghost]="groupBy() !== 'category'"
                  [attr.aria-pressed]="'' + (groupBy() === 'category')"
                  data-testid="buckets-group-category"
                  (click)="groupBy.set('category')"
                >
                  By Category
                </button>
                <button
                  type="button"
                  class="btn btn-xs border-0"
                  [class.btn-neutral]="groupBy() === 'goal'"
                  [class.btn-ghost]="groupBy() !== 'goal'"
                  [attr.aria-pressed]="'' + (groupBy() === 'goal')"
                  data-testid="buckets-group-goal"
                  (click)="groupBy.set('goal')"
                >
                  By Goal
                </button>
              </div>
            </div>
          </div>

          <!-- Row 2: Quick Filter Chips -->
          <div class="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              class="btn btn-xs rounded-full"
              [class.btn-neutral]="quickFilter() === 'all'"
              [class.btn-outline]="quickFilter() !== 'all'"
              [attr.aria-pressed]="'' + (quickFilter() === 'all')"
              data-testid="buckets-filter-all"
              (click)="quickFilter.set('all')"
            >
              All ({{ filterCounts().all }})
            </button>
            <button
              type="button"
              class="btn btn-xs rounded-full"
              [class.btn-neutral]="quickFilter() === 'high'"
              [class.btn-outline]="quickFilter() !== 'high'"
              [attr.aria-pressed]="'' + (quickFilter() === 'high')"
              data-testid="buckets-filter-high"
              (click)="quickFilter.set('high')"
            >
              High ({{ filterCounts().high }})
            </button>
            <button
              type="button"
              class="btn btn-xs rounded-full"
              [class.btn-neutral]="quickFilter() === 'stale'"
              [class.btn-outline]="quickFilter() !== 'stale'"
              [attr.aria-pressed]="'' + (quickFilter() === 'stale')"
              data-testid="buckets-filter-stale"
              (click)="quickFilter.set('stale')"
            >
              Stale 14d+ ({{ filterCounts().stale }})
            </button>
            <button
              type="button"
              class="btn btn-xs rounded-full"
              [class.btn-neutral]="quickFilter() === 'recurring'"
              [class.btn-outline]="quickFilter() !== 'recurring'"
              [attr.aria-pressed]="'' + (quickFilter() === 'recurring')"
              data-testid="buckets-filter-recurring"
              (click)="quickFilter.set('recurring')"
            >
              Recurring ({{ filterCounts().recurring }})
            </button>
            <button
              type="button"
              class="btn btn-xs rounded-full"
              [class.btn-neutral]="quickFilter() === 'goal'"
              [class.btn-outline]="quickFilter() !== 'goal'"
              [attr.aria-pressed]="'' + (quickFilter() === 'goal')"
              data-testid="buckets-filter-goal"
              (click)="quickFilter.set('goal')"
            >
              Goal-linked ({{ filterCounts().goal }})
            </button>
            @if (upcomingCount() > 0) {
              <button
                type="button"
                class="btn btn-xs rounded-full"
                [class.btn-neutral]="showUpcoming()"
                [class.btn-ghost]="!showUpcoming()"
                [attr.aria-pressed]="'' + showUpcoming()"
                data-testid="buckets-toggle-upcoming"
                (click)="showUpcoming.set(!showUpcoming())"
              >
                {{ showUpcoming() ? '✓ ' : '+ ' }}Upcoming ({{ upcomingCount() }})
              </button>
            }
          </div>

          <!-- Row 3: Week Goals Filter -->
          @if (weeklyGoals().length > 0) {
            <div class="flex flex-wrap items-center gap-1.5 pt-2 border-t border-base-300" data-testid="buckets-weekly-goals">
              <span class="text-xs font-semibold muted mr-0.5">Week goals:</span>
              @for (g of weeklyGoals(); track g.id) {
                <button
                  type="button"
                  class="btn btn-xs rounded-full max-w-full min-w-0 font-normal"
                  [class.btn-neutral]="selectedGoalFilter() === g.id"
                  [class.btn-outline]="selectedGoalFilter() !== g.id"
                  [attr.aria-pressed]="'' + (selectedGoalFilter() === g.id)"
                  (click)="toggleGoalFilter(g.id)"
                >
                  <span class="truncate max-w-[190px]">
                    {{ g.done ? '✓' : '○' }} {{ g.title }}
                  </span>
                  @if (goalProgressText(g.id); as gp) {
                    <span class="muted text-xs flex-none">{{ gp }}</span>
                  }
                </button>
              }
              @if (selectedGoalFilter()) {
                <button
                  type="button"
                  class="btn btn-ghost btn-xs text-xs"
                  (click)="selectedGoalFilter.set(null)"
                >
                  Clear goal filter ×
                </button>
              }
            </div>
          }
        </div>
      </section>

      <!-- Multi-column Bucket Board -->
      <dp-bucket-board
        [tasks]="filteredBucketTasks()"
        [totalBaseCount]="totalBaseBucketCount()"
        [groupBy]="groupBy()"
        [targetDate]="anchorDate()"
        [targetDayLabel]="targetDayLabel()"
        [staleMap]="staleMap()"
        [upcomingInfoMap]="upcomingInfoMap()"
        [showSchedulePicker]="true"
        [showCategoryAdd]="true"
        testIdPrefix="buckets"
        (resetFilters)="resetFilters()"
        (editTask)="state.openEditTask($event)"
        (addInCategory)="addInCategory($event)"
      />
    </div>
  `,
})
export class BucketsPageComponent {
  readonly state = inject(PlannerStateService);

  readonly groupBy = signal<'category' | 'goal'>('category');
  readonly quickFilter = signal<BucketQuickFilter>('all');
  readonly selectedGoalFilter = signal<string | null>(null);
  readonly showUpcoming = signal(false);
  readonly searchQuery = signal('');

  readonly anchorDate = computed(() => this.state.selectedDate());
  readonly targetDayLabel = computed(() =>
    this.anchorDate() === this.state.today() ? 'Today' : shortDate(this.anchorDate()),
  );

  readonly staleMap = computed(() => {
    const map = new Map<string, number>();
    for (const item of staleBucketTasks(
      this.state.tasks(),
      this.state.days(),
      this.state.today(),
      14,
      this.state.plans(),
    )) {
      map.set(item.task.id, item.daysIdle);
    }
    return map;
  });

  readonly upcomingList = computed(() =>
    upcomingBucketTasks(this.state.tasks(), this.anchorDate(), this.state.plans()),
  );
  readonly upcomingCount = computed(() => this.upcomingList().length);
  readonly upcomingInfoMap = computed(() => {
    const map = new Map<string, UpcomingBucketItem>();
    for (const item of this.upcomingList()) {
      map.set(item.task.id, item);
    }
    return map;
  });

  readonly weeklyGoals = computed(
    () => this.state.plans()[weekPlanId(this.anchorDate())]?.goals ?? [],
  );

  readonly rawBucketPool = computed(() => {
    const current = bucketTasks(this.state.tasks(), this.anchorDate(), this.state.plans());
    if (!this.showUpcoming()) return current;
    const seen = new Set(current.map(t => t.id));
    const extras = this.upcomingList()
      .map(item => item.task)
      .filter(t => !seen.has(t.id));
    return [...current, ...extras];
  });
  readonly totalBaseBucketCount = computed(() => this.rawBucketPool().length);

  readonly baseBucketTasks = computed(() =>
    filterTasksByLens(this.rawBucketPool(), this.state.contextLens()),
  );

  readonly filterCounts = computed(() =>
    bucketFilterCounts(this.baseBucketTasks(), this.staleMap()),
  );

  readonly filteredBucketTasks = computed(() =>
    filterBucketItems(this.baseBucketTasks(), {
      quickFilter: this.quickFilter(),
      staleIds: this.staleMap(),
      goalId: this.selectedGoalFilter(),
      query: this.searchQuery(),
      goalTitles: this.state.goalTitleById(),
    }),
  );

  asValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  toggleGoalFilter(goalId: string): void {
    this.selectedGoalFilter.update(cur => (cur === goalId ? null : goalId));
  }

  goalProgressText(goalId: string): string {
    const stats = this.state.goalStats()[goalId];
    if (!stats || stats.totalTasks === 0) return '';
    return `${stats.doneTasks}/${stats.totalTasks}`;
  }

  resetFilters(): void {
    this.state.setContextLens('all');
    this.quickFilter.set('all');
    this.selectedGoalFilter.set(null);
    this.searchQuery.set('');
  }

  addInCategory(cat: CategoryId): void {
    this.state.openTaskModal({ date: null, category: cat });
  }

  openFullScreen(): void {
    this.state.openKickoff({
      date: this.anchorDate(),
      title: 'Buckets',
      lens: this.state.contextLens(),
      groupBy: this.groupBy(),
      quickFilter: this.quickFilter(),
      showUpcoming: this.showUpcoming(),
      initialPane: 'buckets',
    });
  }
}
