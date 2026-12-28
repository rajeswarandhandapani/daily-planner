import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { shortDate } from '../kit/dates';
import { filterTasksByLens, sortTasksByPriority } from '../domain/logic';
import { MAX_TITLE_LEN, type GoalItem, type TaskItem } from '../domain/models';
import { PlannerStateService } from '../services/planner-state.service';

@Component({
  selector: 'dp-goal-link-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="rounded-lg border border-base-300 bg-base-200/50 p-2.5 flex flex-col gap-2 min-w-0"
      data-testid="goal-link-panel"
    >
      <div class="flex items-center justify-between gap-2 min-w-0">
        <span class="text-xs font-medium muted min-w-0 break-words">
          Tasks for “{{ goal().title }}”
        </span>
        <button
          type="button"
          class="btn btn-ghost btn-xs flex-none"
          (click)="closed.emit()"
        >
          Done
        </button>
      </div>

      <form class="flex gap-1.5 min-w-0" (submit)="addChildTask($event)">
        <input
          type="text"
          class="input input-bordered input-xs flex-1 min-w-0 min-h-8"
          [attr.maxlength]="maxLen"
          placeholder="Add a new child task to Bucket…"
          [attr.aria-label]="'Add child task for ' + goal().title"
          data-testid="goal-child-task-input"
          [value]="childDraft()"
          (input)="childDraft.set(asValue($event))"
        />
        <button
          type="submit"
          class="btn btn-outline btn-xs min-h-8 flex-none"
          data-testid="goal-child-task-submit"
          [disabled]="!childDraft().trim()"
        >
          + Add
        </button>
      </form>

      @if (linkableTasks().length === 0) {
        <p class="text-xs muted m-0">No existing open tasks to link yet.</p>
      } @else {
        <div class="max-h-52 overflow-y-auto flex flex-col gap-1 min-w-0">
          @for (item of linkableTasks(); track item.task.id) {
            <label class="flex items-center gap-2 text-xs py-1 px-1.5 rounded hover:bg-base-100 cursor-pointer min-w-0">
              <input
                type="checkbox"
                class="checkbox checkbox-xs checkbox-primary flex-none"
                [checked]="item.task.goalId === goal().id"
                (change)="toggleLink(item.task)"
              />
              <span class="flex-1 min-w-0 break-words">{{ item.task.title }}</span>
              <span class="badge badge-ghost badge-xs whitespace-nowrap flex-none">{{ item.scopeLabel }}</span>
            </label>
          }
        </div>
      }
    </div>
  `,
})
export class GoalLinkPanelComponent {
  readonly goal = input.required<GoalItem>();
  readonly scopeDates = input<readonly string[]>([]);
  readonly closed = output<void>();

  readonly state = inject(PlannerStateService);
  readonly maxLen = MAX_TITLE_LEN;
  readonly childDraft = signal('');

  readonly linkableTasks = computed(() => {
    const gid = this.goal().id;
    const lens = this.state.contextLens();
    const todayIso = this.state.today();
    const allTasks = this.state.tasks();
    const scopeSet = new Set(this.scopeDates());

    const bucketOpen = filterTasksByLens(
      sortTasksByPriority(allTasks.filter(t => t.date === null && !t.done)),
      lens,
    );
    const datedOpen = filterTasksByLens(
      allTasks.filter(
        t => !t.done && !t.sourceTaskId && t.date !== null && scopeSet.has(t.date),
      ),
      lens,
    ).sort((a, b) => {
      const dateCmp = (a.date ?? '').localeCompare(b.date ?? '');
      if (dateCmp !== 0) return dateCmp;
      return sortTasksByPriority([a, b])[0].id === a.id ? -1 : 1;
    });

    const items: Array<{ task: TaskItem; scopeLabel: string }> = [];
    const seen = new Set<string>();
    for (const t of bucketOpen) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      items.push({ task: t, scopeLabel: 'Bucket' });
    }
    for (const t of datedOpen) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      const d = t.date!;
      items.push({ task: t, scopeLabel: d === todayIso ? 'Today' : shortDate(d) });
    }

    const linked = items.filter(i => i.task.goalId === gid);
    const unlinked = items.filter(i => i.task.goalId !== gid);
    return [...linked, ...unlinked];
  });

  asValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  async addChildTask(event: Event): Promise<void> {
    event.preventDefault();
    const title = this.childDraft().trim();
    if (!title) return;
    const created = await this.state.addTask({
      title,
      date: null,
      goalId: this.goal().id,
      category: this.state.contextLens() === 'personal' ? 'personal' : 'work',
    });
    if (created) {
      this.childDraft.set('');
    }
  }

  toggleLink(task: TaskItem): void {
    const gid = this.goal().id;
    void this.state.updateTask(task.id, { goalId: task.goalId === gid ? null : gid });
  }
}
