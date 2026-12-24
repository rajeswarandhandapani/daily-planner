import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { FocusTrapDirective } from '../../components/focus-trap.directive';
import { shortDate } from '../../kit/dates';
import {
  CATEGORIES,
  type CategoryId,
  type Priority,
  RECURRENCE_OPTIONS,
  type Recurrence,
  type TaskItem,
} from '../../domain/models';
import {
  applyMonthPrefix,
  durationChoices,
  effectiveBucketMonth,
  formatMonthKey,
  formatPlanPeriodLabel,
  isMonthKey,
  monthKey,
  monthPlanId,
  planStartIso,
  quarterPlanId,
  shiftMonth,
  weekPlanId,
  yearPlanId,
} from '../../domain/logic';
import { type QuickParse, describeQuickParse, parseQuickTask } from '../../domain/quick-parse';
import { PlannerStateService } from '../../services/planner-state.service';

@Component({
  selector: 'dp-quick-add',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FocusTrapDirective],
  template: `
    <!-- Add / Edit Task Popup Modal -->
    @if (open()) {
      <div
        class="modal modal-open add-task-modal"
        dpFocusTrap
        role="dialog"
        aria-modal="true"
        aria-labelledby="task-modal-heading"
        data-testid="quick-add-dialog"
      >
        <div class="modal-box max-w-lg border border-base-300 bg-base-100 text-base-content p-4 sm:p-5">
          <div class="flex items-center justify-between gap-2 pb-3 border-b border-base-300">
            <h2 id="task-modal-heading" class="text-base sm:text-lg font-bold m-0">
              {{ editingTask() ? 'Edit task' : 'Add task' }}
            </h2>
            <button
              type="button"
              class="btn btn-ghost btn-xs btn-circle text-base"
              aria-label="Close task dialog"
              (click)="closeModal()"
            >
              ×
            </button>
          </div>

          <form class="flex flex-col gap-3.5 pt-3.5" (submit)="submit($event, true)">
            @if (!editingTask() && state.templates().length > 0) {
              <div class="flex flex-col gap-1.5" data-testid="quick-add-templates">
                <span class="text-xs font-medium muted">Use template</span>
                <div class="flex flex-wrap gap-1.5">
                  @for (tpl of state.templates(); track tpl.id) {
                    <button
                      type="button"
                      class="btn btn-outline btn-xs"
                      data-testid="quick-add-template-btn"
                      (click)="applyTemplate(tpl.id)"
                    >
                      + {{ tpl.title }}@if (tpl.subtasks.length > 0) { ({{ tpl.subtasks.length }})}
                    </button>
                  }
                </div>
              </div>
            }

            <label class="flex flex-col gap-1">
              <span class="text-xs font-medium muted">Title</span>
              <input
                #titleInput
                type="text"
                class="input input-bordered w-full min-h-11"
                placeholder="What needs to get done?"
                [attr.aria-label]="editingTask() ? 'Edit task title' : 'New task title'"
                [value]="title()"
                (input)="onTitleInput($event)"
              />
            </label>
            @if (titleParse(); as p) {
              <p class="m-0 -mt-2 text-xs flex flex-wrap items-center gap-x-2" data-testid="dialog-parse-preview">
                <span>Adds “{{ p.title }}” with {{ describe(p) }}.</span>
                <button type="button" class="link" (click)="keepAsTyped.set(true)">Keep as typed</button>
              </p>
            } @else if (!editingTask() && !title()) {
              <p class="m-0 -mt-2 text-xs muted">Tip: end with “Fri 3pm 30m #health” to fill in the details.</p>
            }

            <!-- Schedule -->
            <div class="flex flex-col gap-1.5">
              <div class="flex flex-wrap items-end gap-2 text-xs">
                <label class="flex flex-col gap-1">
                  <span class="muted">Date</span>
                  <div class="flex items-center gap-1">
                    <input
                      type="date"
                      class="input input-bordered input-sm min-h-9 w-auto"
                      aria-label="Task date"
                      [value]="taskDate()"
                      (input)="taskDate.set(asValue($event))"
                    />
                    @if (taskDate()) {
                      <button
                        type="button"
                        class="btn btn-ghost btn-xs"
                        aria-label="Clear task date"
                        (click)="clearDate()"
                      >
                        Clear
                      </button>
                    }
                  </div>
                </label>

                <button
                  type="button"
                  class="btn btn-sm btn-outline chip-btn min-h-9"
                  aria-label="Set date to selected day"
                  [attr.aria-pressed]="'' + (taskDate() === selectedDate())"
                  (click)="toggleTodayDate()"
                >
                  {{ selectedDate() === state.today() ? 'Today' : 'This day' }}
                </button>

                <label class="flex flex-col gap-1">
                  <span class="muted">Start time</span>
                  <input
                    type="time"
                    class="input input-bordered input-sm min-h-9 w-auto"
                    aria-label="Task start time"
                    [value]="startTime()"
                    (input)="onTimeInput($event)"
                  />
                </label>

                <label class="flex flex-col gap-1">
                  <span class="muted">Takes</span>
                  <select
                    class="select select-bordered select-sm min-h-9 w-auto"
                    aria-label="Task duration"
                    data-testid="duration-select"
                    (change)="durationMin.set(+asValue($event))"
                  >
                    @for (d of durationOptions(); track d.min) {
                      <option [value]="d.min" [selected]="d.min === durationMin()">{{ d.label }}</option>
                    }
                  </select>
                </label>
              </div>
              <span class="text-xs muted">{{ destinationHint() }}</span>
            </div>

            <!-- Category, Priority & Recurrence -->
            <div class="flex flex-wrap items-end gap-2 text-xs">
              <label class="flex flex-col gap-1">
                <span class="muted">Category</span>
                <select
                  class="select select-bordered select-sm min-h-9 w-auto"
                  aria-label="Task category"
                  [value]="category()"
                  (change)="setCategory(asValue($event))"
                >
                  @for (c of categories; track c.id) {
                    <option [value]="c.id" [selected]="c.id === category()">{{ c.label }}</option>
                  }
                </select>
              </label>

              <button
                type="button"
                class="btn btn-sm btn-outline chip-btn min-h-9"
                aria-label="Mark as High priority"
                [attr.aria-pressed]="'' + (priority() === 'high')"
                (click)="toggleHigh()"
              >
                ! High
              </button>

              @if (!editingTask()?.sourceTaskId) {
                <label class="flex flex-col gap-1">
                  <span class="muted">Repeat</span>
                  <select
                    class="select select-bordered select-sm min-h-9 w-auto"
                    aria-label="Task recurrence"
                    data-testid="recurrence-select"
                    [value]="recurrence()"
                    (change)="setRecurrence(asValue($event))"
                  >
                    @for (opt of recurrenceOptions; track opt.id) {
                      <option [value]="opt.id" [selected]="opt.id === recurrence()">{{ opt.label }}</option>
                    }
                  </select>
                </label>
              }

              @if (availableGoals().length > 0) {
                <label class="flex flex-col gap-1 min-w-0">
                  <span class="muted">Goal</span>
                  <select
                    class="select select-bordered select-sm min-h-9 max-w-[200px]"
                    aria-label="Linked goal"
                    [value]="goalId()"
                    (change)="goalId.set(asValue($event))"
                  >
                    <option value="">None</option>
                    @for (g of availableGoals(); track g.id) {
                      <option [value]="g.id" [selected]="g.id === goalId()">{{ g.label }}</option>
                    }
                  </select>
                </label>
              }
            </div>

            @if (recurrence() === 'monthly') {
              <div class="flex flex-col gap-1.5">
                @if (!taskDate() && !startTime()) {
                  <div class="flex flex-wrap items-end gap-2 text-xs">
                    <label class="flex flex-col gap-1">
                      <span class="muted">Bucket month</span>
                      <input
                        type="month"
                        class="input input-bordered input-sm min-h-9 w-auto"
                        aria-label="Bucket month"
                        data-testid="bucket-month-input"
                        [value]="effectiveMonth()"
                        (input)="onBucketMonthInput($event)"
                      />
                    </label>

                    <button
                      type="button"
                      class="btn btn-sm btn-outline chip-btn min-h-9"
                      data-testid="this-month-btn"
                      [attr.aria-pressed]="'' + (effectiveMonth() === currentMonthKey())"
                      (click)="bucketMonth.set(currentMonthKey())"
                    >
                      This month
                    </button>

                    <button
                      type="button"
                      class="btn btn-sm btn-outline chip-btn min-h-9"
                      data-testid="next-month-btn"
                      [attr.aria-pressed]="'' + (effectiveMonth() === nextMonthKey())"
                      (click)="bucketMonth.set(nextMonthKey())"
                    >
                      Next month
                    </button>
                  </div>
                }
                <span class="text-xs muted" data-testid="monthly-preview">
                  {{ monthlyPreview() }}
                </span>
              </div>
            }

            <!-- Subtasks (when editing an existing task) -->
            @if (editingTask(); as t) {
              <div class="flex flex-col gap-1.5 pt-2 border-t border-base-300">
                <span class="text-xs font-medium muted">Subtasks</span>
                @for (sub of t.subtasks; track sub.id) {
                  <div class="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      class="checkbox checkbox-xs checkbox-primary"
                      [checked]="sub.done"
                      [attr.aria-label]="'Toggle subtask ' + sub.title"
                      (change)="state.toggleSubtask(t.id, sub.id)"
                    />
                    <span class="flex-1 break-words" [class.line-through]="sub.done" [class.muted]="sub.done">
                      {{ sub.title }}
                    </span>
                    <button
                      type="button"
                      class="btn btn-ghost btn-xs muted"
                      [attr.aria-label]="'Remove subtask ' + sub.title"
                      (click)="state.deleteSubtask(t.id, sub.id)"
                    >
                      ×
                    </button>
                  </div>
                }
                <div class="flex gap-1.5">
                  <input
                    type="text"
                    class="input input-bordered input-xs flex-1 min-h-8"
                    placeholder="Add a step…"
                    aria-label="New subtask"
                    [value]="newSubtask()"
                    (input)="newSubtask.set(asValue($event))"
                    (keydown.enter)="addSubtask($event)"
                  />
                  <button type="button" class="btn btn-outline btn-xs min-h-8" (click)="addSubtask()">
                    + Step
                  </button>
                </div>
              </div>
            }

            <!-- Notes -->
            <label class="flex flex-col gap-1">
              <span class="text-xs font-medium muted">Notes (optional)</span>
              <textarea
                rows="2"
                class="textarea textarea-bordered textarea-sm w-full"
                placeholder="Context, links, or checklist thoughts…"
                [attr.aria-label]="editingTask() ? 'Edit task notes' : 'New task notes'"
                [value]="notes()"
                (input)="notes.set(asValue($event))"
              ></textarea>
            </label>

            <!-- Footer Actions -->
            @if (editingTask(); as t) {
              <div class="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-base-300">
                <div class="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    class="btn btn-outline btn-success btn-sm min-h-9"
                    data-testid="modal-complete-btn"
                    (click)="completeEditing()"
                  >
                    Mark complete
                  </button>
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm text-error min-h-9"
                    data-testid="modal-delete-btn"
                    [attr.aria-label]="'Delete ' + t.title"
                    (click)="deleteEditing()"
                  >
                    Delete
                  </button>
                </div>
                <div class="flex items-center gap-1.5">
                  <button type="button" class="btn btn-ghost btn-sm min-h-9" (click)="closeModal()">
                    Cancel
                  </button>
                  <button
                    type="submit"
                    class="btn btn-primary btn-sm min-h-9 px-4"
                    data-testid="modal-save-btn"
                  >
                    Save
                  </button>
                </div>
              </div>
            } @else {
              <div class="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-base-300">
                <button type="button" class="btn btn-ghost btn-sm min-h-9" (click)="closeModal()">
                  Cancel
                </button>
                <button
                  type="button"
                  class="btn btn-outline btn-sm min-h-9"
                  data-testid="add-another-btn"
                  (click)="submit($event, false)"
                >
                  Add another
                </button>
                <button type="submit" class="btn btn-primary btn-sm min-h-9 px-4">
                  Add task
                </button>
              </div>
            }
          </form>
        </div>

        <button
          type="button"
          class="modal-backdrop bg-black/40 border-0 cursor-default"
          aria-label="Dismiss task dialog"
          (click)="closeModal()"
        ></button>
      </div>
    }
  `,
})
export class QuickAddComponent {
  readonly selectedDate = input.required<string>();
  readonly state = inject(PlannerStateService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly inputRef = viewChild<ElementRef<HTMLInputElement>>('titleInput');

  readonly categories = CATEGORIES;
  readonly recurrenceOptions = RECURRENCE_OPTIONS;

  readonly open = signal(false);
  readonly editingTaskId = signal<string | null>(null);
  readonly title = signal('');
  readonly taskDate = signal('');
  readonly startTime = signal('');
  readonly durationMin = signal(30);
  readonly durationOptions = computed(() => durationChoices(this.durationMin()));
  readonly category = signal<CategoryId>('work');
  readonly priority = signal<Priority>('normal');
  readonly recurrence = signal<Recurrence>('none');
  readonly bucketMonth = signal('');
  readonly goalId = signal('');
  readonly notes = signal('');
  readonly newSubtask = signal('');
  readonly keepAsTyped = signal(false);
  readonly titleParse = computed(() =>
    this.editingTaskId() || this.keepAsTyped() ? null : parseQuickTask(this.title(), this.state.today()),
  );

  readonly currentMonthKey = computed(() => monthKey(this.state.today()));
  readonly nextMonthKey = computed(() => shiftMonth(this.currentMonthKey(), 1));
  readonly effectiveMonth = computed(() =>
    isMonthKey(this.bucketMonth()) ? this.bucketMonth() : monthKey(this.selectedDate()),
  );

  readonly availableGoals = computed(() => {
    const anchor = this.taskDate() || this.selectedDate();
    const ym = monthKey(anchor);
    const scopes: Array<{ id: string; tag: string }> = [
      { id: weekPlanId(anchor), tag: 'Week' },
      { id: monthPlanId(ym), tag: 'Month' },
      { id: quarterPlanId(ym), tag: 'Quarter' },
      { id: yearPlanId(ym), tag: 'Year' },
    ];
    const plans = this.state.plans();
    const seen = new Set<string>();
    const out: Array<{ id: string; label: string }> = [];
    const currentId = this.goalId();
    for (const scope of scopes) {
      for (const g of plans[scope.id]?.goals ?? []) {
        if (seen.has(g.id)) continue;
        if (g.done && g.id !== currentId) continue;
        seen.add(g.id);
        out.push({ id: g.id, label: `${scope.tag}: ${g.title}` });
      }
    }
    if (currentId && !seen.has(currentId)) {
      const title = this.state.goalTitleById()[currentId];
      if (title) out.push({ id: currentId, label: title });
    }
    return out;
  });

  readonly editingTask = computed(() => {
    const id = this.editingTaskId();
    if (!id) return null;
    return this.state.tasks().find(t => t.id === id) ?? null;
  });

  readonly destinationHint = computed(() => {
    const resolved = this.taskDate() || (this.startTime() ? this.selectedDate() : null);
    if (!resolved) {
      if (this.recurrence() === 'monthly' && this.effectiveMonth() > monthKey(this.selectedDate())) {
        return `Will appear in your Bucket starting ${formatMonthKey(this.effectiveMonth())}.`;
      }
      const linkedGoalId = this.goalId();
      if (linkedGoalId) {
        const planId = this.state.goalPlanIdById()[linkedGoalId];
        const start = planId ? planStartIso(planId) : null;
        if (planId && start && start > this.selectedDate()) {
          return `Will appear in Upcoming (enters Bucket starting ${formatPlanPeriodLabel(planId)}).`;
        }
      }
      return this.editingTask()
        ? 'Leave Date blank to keep in your Bucket.'
        : 'Leave Date blank to add to your Bucket.';
    }
    if (resolved === this.state.today()) return 'Will be scheduled on Today’s plan.';
    return `Will be scheduled on ${shortDate(resolved)}.`;
  });

  readonly monthlyPreview = computed(() => {
    const resolved = this.taskDate() || (this.startTime() ? this.selectedDate() : null);
    const anchor = resolved ?? `${this.effectiveMonth()}-01`;
    const sample = applyMonthPrefix(this.title().trim() || 'Task title', anchor);
    if (!resolved && this.effectiveMonth() > monthKey(this.selectedDate())) {
      return `Saves as “${sample}” · appears in Bucket starting ${formatMonthKey(this.effectiveMonth())}.`;
    }
    return `Saves as “${sample}” · auto-creates next month when completed.`;
  });

  constructor() {
    if (typeof document !== 'undefined') {
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && this.open()) {
          e.preventDefault();
          this.closeModal();
        }
      };
      document.addEventListener('keydown', onKey);
      this.destroyRef.onDestroy(() => document.removeEventListener('keydown', onKey));
    }
  }

  openModal(): void {
    this.editingTaskId.set(null);
    this.resetFields();
    this.category.set(this.state.contextLens() === 'personal' ? 'personal' : 'work');
    this.open.set(true);
    setTimeout(() => this.inputRef()?.nativeElement.focus(), 0);
  }

  openEdit(task: TaskItem): void {
    this.editingTaskId.set(task.id);
    this.title.set(task.title);
    this.taskDate.set(task.date ?? '');
    this.startTime.set(task.startTime ?? '');
    this.durationMin.set(task.durationMin);
    this.category.set(task.category);
    this.priority.set(task.priority);
    this.recurrence.set(task.recurrence ?? 'none');
    this.bucketMonth.set(
      effectiveBucketMonth(task) ?? monthKey(task.date ?? this.selectedDate()),
    );
    this.goalId.set(task.goalId ?? '');
    this.notes.set(task.notes);
    this.newSubtask.set('');
    this.open.set(true);
    setTimeout(() => this.inputRef()?.nativeElement.focus(), 0);
  }

  closeModal(): void {
    this.open.set(false);
    this.editingTaskId.set(null);
  }

  describe(p: QuickParse): string {
    return describeQuickParse(p);
  }

  onTitleInput(event: Event): void {
    this.title.set(this.asValue(event));
    if (!this.title().trim()) this.keepAsTyped.set(false);
  }

  /** Moves typed shortcuts out of the title and into the form fields. */
  private applyTitleShortcuts(): void {
    const p = this.titleParse();
    if (!p) return;
    this.title.set(p.title);
    if (p.date) this.taskDate.set(p.date);
    if (p.startTime) this.startTime.set(p.startTime);
    if (p.durationMin) this.durationMin.set(p.durationMin);
    if (p.category) this.category.set(p.category);
    if (p.high) this.priority.set('high');
  }

  asValue(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
  }

  setCategory(val: string): void {
    this.category.set(val as CategoryId);
  }

  setRecurrence(val: string): void {
    const next = val as Recurrence;
    this.recurrence.set(next);
    if (next === 'monthly' && !isMonthKey(this.bucketMonth())) {
      this.bucketMonth.set(monthKey(this.taskDate() || this.selectedDate()));
    }
  }

  async applyTemplate(templateId: string): Promise<void> {
    const target = this.taskDate() || this.selectedDate();
    const created = await this.state.createTaskFromTemplate(templateId, target);
    if (created) this.closeModal();
  }

  clearDate(): void {
    const cur = this.taskDate();
    if (cur && this.recurrence() === 'monthly') {
      this.bucketMonth.set(monthKey(cur));
    }
    this.taskDate.set('');
    this.startTime.set('');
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

  onBucketMonthInput(event: Event): void {
    const val = this.asValue(event);
    this.bucketMonth.set(isMonthKey(val) ? val : monthKey(this.selectedDate()));
  }

  async addSubtask(event?: Event): Promise<void> {
    event?.preventDefault();
    const t = this.editingTask();
    const val = this.newSubtask().trim();
    if (!t || !val) return;
    await this.state.addSubtask(t.id, val);
    this.newSubtask.set('');
  }

  async completeEditing(): Promise<void> {
    const t = this.editingTask();
    if (!t) return;
    await this.state.toggleDone(t.id);
    this.closeModal();
  }

  async deleteEditing(): Promise<void> {
    const t = this.editingTask();
    if (!t) return;
    await this.state.deleteTask(t.id);
    this.closeModal();
  }

  async submit(event: Event, closeAfter: boolean): Promise<void> {
    event.preventDefault();
    this.applyTitleShortcuts();
    const rawTime = this.startTime() || null;
    const explicitDate = this.taskDate() || null;
    // A timed task requires a date to appear on the schedule.
    const resolvedDate = explicitDate ?? (rawTime ? this.selectedDate() : null);

    const editing = this.editingTask();
    if (editing) {
      const nextRec: Recurrence = editing.sourceTaskId ? 'none' : this.recurrence();
      const isMonthly = nextRec === 'monthly';
      const ok = await this.state.updateTask(editing.id, {
        title: this.title(),
        date: resolvedDate,
        startTime: resolvedDate ? rawTime : null,
        durationMin: this.durationMin(),
        priority: this.priority(),
        category: this.category(),
        notes: this.notes(),
        goalId: this.goalId() || null,
        recurrence: nextRec,
        bucketMonth: !resolvedDate && isMonthly ? this.effectiveMonth() : undefined,
      });
      if (ok) this.closeModal();
      return;
    }

    const nextRec = this.recurrence();
    const isMonthly = nextRec === 'monthly';
    const created = await this.state.addTask({
      title: this.title(),
      date: resolvedDate,
      startTime: rawTime,
      durationMin: this.durationMin(),
      priority: this.priority(),
      category: this.category(),
      notes: this.notes(),
      goalId: this.goalId() || null,
      recurrence: nextRec,
      bucketMonth: !resolvedDate && isMonthly ? this.effectiveMonth() : null,
    });
    if (!created) return;

    this.resetFields();

    if (closeAfter) {
      this.closeModal();
    } else {
      setTimeout(() => this.inputRef()?.nativeElement.focus(), 0);
    }
  }

  private resetFields(): void {
    this.title.set('');
    this.keepAsTyped.set(false);
    this.taskDate.set('');
    this.startTime.set('');
    this.durationMin.set(30);
    this.priority.set('normal');
    this.recurrence.set('none');
    this.bucketMonth.set(monthKey(this.selectedDate()));
    this.goalId.set('');
    this.notes.set('');
    this.newSubtask.set('');
  }
}
