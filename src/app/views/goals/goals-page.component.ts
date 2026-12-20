import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { shortDate } from '../../kit/dates';
import {
  type GoalTreeNode,
  findGoalSubtree,
  flattenGoalNodes,
  formatDuration,
  yearOf,
} from '../../domain/logic';
import { PlannerStateService } from '../../services/planner-state.service';

@Component({
  selector: 'dp-goals-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet],
  template: `
    <div class="flex flex-col gap-3.5" data-testid="goals-tree-panel">
      <div class="text-center flex flex-col gap-0.5">
        <h1 class="text-xl font-bold tracking-tight m-0">Goal Tree</h1>
        <p class="text-xs opacity-70 m-0">
          Pick a theme or goal to see completed vs uncompleted subtrees and tasks.
        </p>
      </div>

      @if (flatGoals().length === 0) {
        <section class="card bg-base-100 border border-base-300 shadow-xs">
          <div class="card-body p-6 text-center gap-3 items-center">
            <p class="text-sm opacity-75 m-0">
              No goals or themes yet. Add Annual themes, Quarterly outcomes, or Monthly goals in one place.
            </p>
            <button
              type="button"
              class="btn btn-primary btn-sm"
              data-testid="open-goal-builder-btn"
              (click)="state.openGoalBuilder({ annualGoalId: '__new__', focusField: 'annual' })"
            >
              + Add goal
            </button>
          </div>
        </section>
      } @else {
        <div class="flex justify-end">
          <button
            type="button"
            class="btn btn-primary btn-sm"
            data-testid="open-goal-builder-btn"
            (click)="state.openGoalBuilder({ annualGoalId: '__new__', focusField: 'annual' })"
          >
            + Add goal
          </button>
        </div>

        <!-- Selector, Filter & Summary -->
        <section class="card bg-base-100 border border-base-300 shadow-xs">
          <div class="card-body p-3 sm:p-4 gap-3">
            <div class="flex flex-col sm:flex-row sm:flex-wrap sm:items-end sm:justify-between gap-2.5">
              <label class="flex flex-col gap-1 w-full sm:w-auto sm:flex-1 sm:min-w-[200px]">
                <span class="text-xs opacity-75 font-medium">Goal or theme</span>
                <select
                  class="select select-bordered select-sm w-full min-h-9"
                  aria-label="Choose a goal or theme"
                  data-testid="goal-tree-selector"
                  [value]="selectedGoalId()"
                  (change)="selectedGoalId.set(asValue($event))"
                >
                  <option value="">All goals &amp; themes</option>
                  @for (entry of flatGoals(); track entry.node.goal.id) {
                    <option [value]="entry.node.goal.id">
                      {{ indentPrefix(entry.depth) }}{{ entry.node.periodLabel }}: {{ entry.node.goal.title }}
                    </option>
                  }
                </select>
              </label>

              <div class="inline-flex self-start sm:self-auto p-0.5 rounded-lg bg-base-200 border border-base-300 gap-0.5 flex-none" role="group" aria-label="Filter subtree items">
                <button
                  type="button"
                  class="btn btn-xs border-0"
                  [class.btn-primary]="treeFilter() === 'all'"
                  [class.btn-ghost]="treeFilter() !== 'all'"
                  [attr.aria-pressed]="'' + (treeFilter() === 'all')"
                  data-testid="goal-tree-filter-all"
                  (click)="treeFilter.set('all')"
                >
                  All
                </button>
                <button
                  type="button"
                  class="btn btn-xs border-0"
                  [class.btn-primary]="treeFilter() === 'open'"
                  [class.btn-ghost]="treeFilter() !== 'open'"
                  [attr.aria-pressed]="'' + (treeFilter() === 'open')"
                  data-testid="goal-tree-filter-open"
                  (click)="treeFilter.set('open')"
                >
                  Uncompleted
                </button>
                <button
                  type="button"
                  class="btn btn-xs border-0"
                  [class.btn-primary]="treeFilter() === 'done'"
                  [class.btn-ghost]="treeFilter() !== 'done'"
                  [attr.aria-pressed]="'' + (treeFilter() === 'done')"
                  data-testid="goal-tree-filter-done"
                  (click)="treeFilter.set('done')"
                >
                  Completed
                </button>
              </div>
            </div>

            <!-- Roll-up summary -->
            <div class="flex flex-col gap-1.5 pt-2 border-t border-base-300" data-testid="goal-tree-summary">
              <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span class="font-semibold">{{ treeSummary().completionPct }}% complete</span>
                <span class="opacity-75">
                  {{ treeSummary().doneTasks }} done · {{ treeSummary().openTasks }} remaining tasks
                  · {{ treeSummary().doneGoals }}/{{ treeSummary().totalGoals }} goals
                  @if (treeSummary().focusMinutes > 0) {
                    · {{ formatDur(treeSummary().focusMinutes) }} focused
                  }
                </span>
              </div>
              <div class="w-full h-2 rounded bg-base-200 overflow-hidden">
                <div
                  class="h-full rounded transition-all bg-primary"
                  [style.width.%]="treeSummary().completionPct"
                ></div>
              </div>
            </div>
          </div>
        </section>

        <!-- Subtree View -->
        <section class="card bg-base-100 border border-base-300 shadow-xs" data-testid="goal-subtree-view">
          <div class="card-body p-3 sm:p-4 gap-3">
            @if (visibleRoots().length === 0) {
              <p class="text-sm opacity-70 m-0 text-center py-3">
                No {{ treeFilter() === 'done' ? 'completed' : 'uncompleted' }} items in this subtree.
              </p>
            } @else {
              <div class="flex flex-col gap-3">
                @for (root of visibleRoots(); track root.goal.id) {
                  <ng-container
                    [ngTemplateOutlet]="treeNodeTpl"
                    [ngTemplateOutletContext]="{ $implicit: root, depth: 0 }"
                  />
                }
              </div>
            }
          </div>
        </section>

        <ng-template #treeNodeTpl let-node let-depth="depth">
          <div [class]="depth === 0 ? 'p-2.5 sm:p-3 rounded-lg bg-base-200/35 border border-base-300/80 flex flex-col gap-2 sm:gap-1.5' : 'flex flex-col gap-1.5'">
            <div class="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-1 sm:gap-2 py-0.5" data-testid="goal-tree-node-row">
              <div class="flex items-start sm:items-center gap-1.5 sm:gap-2 flex-1 min-w-0 sm:min-w-[240px]">
                @if (hasExpandableChildren(node)) {
                  <button
                    type="button"
                    class="btn btn-ghost btn-xs w-4 h-5 min-h-0 px-0 flex-none"
                    [attr.aria-expanded]="'' + !isCollapsed(node.goal.id)"
                    [attr.aria-label]="(isCollapsed(node.goal.id) ? 'Expand ' : 'Collapse ') + node.goal.title"
                    (click)="toggleCollapse(node.goal.id)"
                  >
                    {{ isCollapsed(node.goal.id) ? '▸' : '▾' }}
                  </button>
                } @else {
                  <span class="w-4 flex-none"></span>
                }
                <input
                  type="checkbox"
                  class="checkbox checkbox-xs checkbox-primary flex-none mt-0.5 sm:mt-0"
                  [checked]="node.goal.done"
                  [attr.aria-label]="'Toggle goal ' + node.goal.title"
                  (change)="state.toggleGoal(node.planId, node.goal.id)"
                />
                <div class="flex-1 min-w-0 leading-snug" data-testid="goal-tree-node-heading">
                  <span
                    [class]="node.scope === 'year' ? 'badge badge-primary badge-outline badge-xs align-middle mr-1.5 whitespace-nowrap' : 'badge badge-ghost badge-xs align-middle mr-1.5 whitespace-nowrap'"
                  >
                    {{ node.periodLabel }}
                  </span>
                  <span
                    class="text-sm font-semibold align-middle break-words"
                    data-testid="goal-tree-node-title"
                    [class.line-through]="node.goal.done"
                    [class.opacity-60]="node.goal.done"
                  >
                    {{ node.goal.title }}
                  </span>
                </div>
              </div>
              <div class="flex flex-wrap items-center gap-1.5 pl-[22px] sm:pl-0 sm:ml-auto flex-none">
                <span class="text-[11px] opacity-70 whitespace-nowrap">
                  {{ node.doneTasks }}/{{ node.totalTasks }} tasks@if (node.focusMinutes > 0) { · {{ formatDur(node.focusMinutes) }}}
                </span>
                @if (node.scope === 'year' || node.scope === 'quarter') {
                  <button
                    type="button"
                    class="btn btn-outline btn-xs border-base-300 font-normal flex-none"
                    data-testid="tree-add-subgoal-btn"
                    [attr.aria-label]="'Add sub-goal under ' + node.goal.title"
                    (click)="openBuilderForNode(node, 'subgoal')"
                  >
                    + Sub-goal
                  </button>
                }
                <button
                  type="button"
                  class="btn btn-outline btn-xs border-base-300 font-normal flex-none"
                  data-testid="tree-add-task-btn"
                  [attr.aria-label]="'Add task under ' + node.goal.title"
                  (click)="openBuilderForNode(node, 'task')"
                >
                  + Task
                </button>
              </div>
            </div>

            @if (!isCollapsed(node.goal.id) && (filteredNodeTasks(node).length > 0 || filteredChildren(node).length > 0)) {
              <div class="border-l-2 border-base-300 ml-3.5 pl-2.5 sm:ml-6 sm:pl-3.5 flex flex-col gap-2 sm:gap-1.5">
                @for (t of filteredNodeTasks(node); track t.id) {
                  <div class="flex items-start sm:items-center gap-2 text-xs py-0.5 pl-1.5 sm:pl-0">
                    <input
                      type="checkbox"
                      class="checkbox checkbox-xs checkbox-primary flex-none mt-0.5 sm:mt-0"
                      [checked]="t.done"
                      [attr.aria-label]="'Toggle task ' + t.title"
                      (change)="state.toggleDone(t.id)"
                    />
                    <span
                      class="flex-1 min-w-0 break-words leading-snug"
                      [class.line-through]="t.done"
                      [class.opacity-60]="t.done"
                    >
                      {{ t.title }}
                    </span>
                    <span class="badge badge-ghost badge-xs flex-none">
                      {{ t.date ? formatShort(t.date) : 'Bucket' }}
                    </span>
                  </div>
                }

                @for (child of filteredChildren(node); track child.goal.id) {
                  <ng-container
                    [ngTemplateOutlet]="treeNodeTpl"
                    [ngTemplateOutletContext]="{ $implicit: child, depth: depth + 1 }"
                  />
                }
              </div>
            }
          </div>
        </ng-template>
      }
    </div>
  `,
})
export class GoalsPageComponent {
  readonly state = inject(PlannerStateService);

  readonly selectedGoalId = signal('');
  readonly treeFilter = signal<'all' | 'open' | 'done'>('all');
  readonly collapsedGoalIds = signal<Set<string>>(new Set());

  readonly flatGoals = computed(() => flattenGoalNodes(this.state.goalTree()));
  readonly activeTreeRoots = computed<GoalTreeNode[]>(() => {
    const roots = this.state.goalTree();
    const sel = this.selectedGoalId();
    if (!sel) return roots;
    const found = findGoalSubtree(roots, sel);
    return found ? [found] : roots;
  });
  readonly visibleRoots = computed(() =>
    this.activeTreeRoots().filter(n => this.nodeMatchesFilter(n)),
  );
  readonly treeSummary = computed(() => {
    let totalGoals = 0;
    let doneGoals = 0;
    let totalTasks = 0;
    let doneTasks = 0;
    let focusMinutes = 0;
    for (const r of this.activeTreeRoots()) {
      totalGoals += r.totalGoals;
      doneGoals += r.doneGoals;
      totalTasks += r.totalTasks;
      doneTasks += r.doneTasks;
      focusMinutes += r.focusMinutes;
    }
    const openTasks = Math.max(0, totalTasks - doneTasks);
    const completionPct =
      totalTasks > 0
        ? Math.round((doneTasks / totalTasks) * 100)
        : totalGoals > 0
          ? Math.round((doneGoals / totalGoals) * 100)
          : 0;
    return { totalGoals, doneGoals, totalTasks, doneTasks, openTasks, focusMinutes, completionPct };
  });

  formatDur(min: number): string {
    return formatDuration(min);
  }

  formatShort(iso: string): string {
    return shortDate(iso);
  }

  asValue(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }

  openBuilderForNode(node: GoalTreeNode, action: 'subgoal' | 'task'): void {
    const metaById = new Map<string, { planId: string; parentGoalId?: string | null }>();
    for (const plan of Object.values(this.state.plans())) {
      for (const g of plan.goals ?? []) {
        metaById.set(g.id, { planId: plan.id, parentGoalId: g.parentGoalId });
      }
    }

    let year = yearOf(this.state.today());
    let quarter: 1 | 2 | 3 | 4 = 1;
    let month = Number(this.state.today().slice(5, 7));
    let annualGoalId = '';
    let quarterGoalId = '';
    let monthGoalId = '';

    let cursor: string | null | undefined = node.goal.id;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const info = metaById.get(cursor);
      if (!info) break;
      const pid = info.planId;
      if (pid.startsWith('Y:')) {
        year = Number(pid.slice(2));
        annualGoalId = cursor;
      } else if (pid.startsWith('Q:')) {
        year = Number(pid.slice(2, 6));
        quarter = Number(pid.slice(8, 9)) as 1 | 2 | 3 | 4;
        month = (quarter - 1) * 3 + 1;
        quarterGoalId = cursor;
      } else if (pid.startsWith('M:')) {
        year = Number(pid.slice(2, 6));
        month = Number(pid.slice(7, 9));
        quarter = (Math.floor((month - 1) / 3) + 1) as 1 | 2 | 3 | 4;
        monthGoalId = cursor;
      }
      cursor = info.parentGoalId;
    }

    if (action === 'subgoal') {
      if (node.scope === 'year') {
        this.state.openGoalBuilder({
          year,
          quarter,
          month,
          annualGoalId,
          quarterGoalId: '__new__',
          focusField: 'quarter',
        });
      } else {
        this.state.openGoalBuilder({
          year,
          quarter,
          month,
          annualGoalId,
          quarterGoalId,
          monthGoalId: '__new__',
          focusField: 'month',
        });
      }
    } else {
      this.state.openGoalBuilder({
        year,
        quarter,
        month,
        annualGoalId,
        quarterGoalId,
        monthGoalId,
        focusField: 'tasks',
      });
    }
  }

  indentPrefix(depth: number): string {
    return depth > 0 ? `${'— '.repeat(depth)}` : '';
  }

  hasExpandableChildren(node: GoalTreeNode): boolean {
    return node.children.length > 0 || node.tasks.length > 0;
  }

  isCollapsed(goalId: string): boolean {
    return this.collapsedGoalIds().has(goalId);
  }

  toggleCollapse(goalId: string): void {
    this.collapsedGoalIds.update(prev => {
      const next = new Set(prev);
      if (next.has(goalId)) next.delete(goalId);
      else next.add(goalId);
      return next;
    });
  }

  filteredNodeTasks(node: GoalTreeNode) {
    const f = this.treeFilter();
    if (f === 'done') return node.completedTasks;
    if (f === 'open') return node.openTasks;
    return [...node.openTasks, ...node.completedTasks];
  }

  filteredChildren(node: GoalTreeNode): GoalTreeNode[] {
    return node.children.filter(c => this.nodeMatchesFilter(c));
  }

  private nodeMatchesFilter(node: GoalTreeNode): boolean {
    const f = this.treeFilter();
    if (f === 'all') return true;
    const goalMatch = f === 'done' ? node.goal.done : !node.goal.done;
    const taskMatch = f === 'done' ? node.completedTasks.length > 0 : node.openTasks.length > 0;
    return goalMatch || taskMatch || node.children.some(c => this.nodeMatchesFilter(c));
  }
}
