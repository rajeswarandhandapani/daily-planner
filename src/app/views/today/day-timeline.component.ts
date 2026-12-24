import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { formatDuration } from '../../domain/logic';
import { MAX_DURATION_MIN, type TaskItem } from '../../domain/models';
import {
  TIMELINE_STEP_MIN,
  type TimelineBlock,
  layoutTimeline,
  nextFreeSlot,
  snapMinutes,
  timelineRange,
  toTime,
} from '../../domain/timeline';
import { ToastService } from '../../kit/toast.service';
import { PlannerStateService } from '../../services/planner-state.service';

const PX_PER_MIN = 1.1;

interface DragState {
  id: string;
  mode: 'move' | 'resize';
  originY: number;
  start: number;
  duration: number;
  nextStart: number;
  nextDuration: number;
}

@Component({
  selector: 'dp-day-timeline',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (untimed().length > 0) {
      <section class="flex flex-col gap-1.5" data-testid="timeline-untimed">
        <h3 class="text-xs font-bold m-0">Not scheduled yet</h3>
        <div class="flex flex-col gap-1.5">
          @for (t of untimed(); track t.id) {
            <div
              class="timeline-tray-item"
              [attr.data-cat]="t.category"
              draggable="true"
              (dragstart)="onTrayDragStart($event, t)"
            >
              <button type="button" class="timeline-tray-title" (click)="edit.emit(t)">
                {{ t.title }} <span class="muted font-normal">{{ dur(t.durationMin) }}</span>
              </button>
              @if (freeSlotFor(t); as slot) {
                <button
                  type="button"
                  class="btn btn-outline btn-xs flex-none"
                  data-testid="timeline-schedule-btn"
                  [attr.aria-label]="'Schedule ' + t.title + ' at ' + slot"
                  (click)="setTimes(t, slot, t.durationMin)"
                >
                  Add at {{ slot }}
                </button>
              }
            </div>
          }
        </div>
      </section>
    }

    <div
      #grid
      class="timeline-grid"
      role="group"
      aria-label="Day timeline"
      data-testid="day-timeline"
      [style.height.px]="heightPx()"
      (dragover)="$event.preventDefault()"
      (drop)="onDrop($event)"
    >
      @for (h of hours(); track h.min) {
        <div class="timeline-hour" [style.top.px]="yOf(h.min)">
          <span>{{ h.label }}</span>
        </div>
      }

      @for (b of blocks(); track b.task.id) {
        <div
          class="timeline-block"
          [class.is-done]="b.task.done"
          [class.is-now]="isNow(b)"
          [class.is-short]="b.end - b.start < 45"
          [class.is-shared]="b.lanes > 1"
          [class.is-dragging]="drag()?.id === b.task.id"
          [attr.data-cat]="b.task.category"
          [attr.data-timeline-task]="b.task.id"
          [style.top.px]="yOf(b.start)"
          [style.height.px]="blockHeight(b)"
          [style.left]="'calc(52px + (100% - 52px) * ' + b.lane / b.lanes + ')'"
          [style.width]="'calc((100% - 52px) / ' + b.lanes + ' - 4px)'"
        >
          <span
            class="timeline-grip"
            aria-hidden="true"
            title="Drag to move"
            (pointerdown)="startDrag($event, b, 'move')"
            (pointermove)="onDrag($event)"
            (pointerup)="endDrag()"
            (pointercancel)="drag.set(null)"
          ></span>
          <button
            type="button"
            class="timeline-block-main"
            [attr.aria-label]="
              b.task.title + ', ' + time(b.start) + ' to ' + time(b.end) + (b.task.done ? ', done' : '') +
              '. Press Enter to edit, arrow keys to move, Shift and arrow keys to change length.'
            "
            (click)="edit.emit(b.task)"
            (keydown)="onKey($event, b)"
          >
            <span class="timeline-block-title">{{ b.task.title }}</span>
            <span class="timeline-block-time">{{ time(b.start) }}–{{ time(b.end) }}</span>
          </button>
          <span
            class="timeline-resize"
            aria-hidden="true"
            title="Drag to change length"
            (pointerdown)="startDrag($event, b, 'resize')"
            (pointermove)="onDrag($event)"
            (pointerup)="endDrag()"
            (pointercancel)="drag.set(null)"
          ></span>
        </div>
      }

      @if (nowVisible()) {
        <div class="timeline-now" data-testid="timeline-now" [style.top.px]="yOf(nowMin()!)">
          <span>{{ clock(nowMin()!) }}</span>
        </div>
      }
    </div>
  `,
})
export class DayTimelineComponent {
  readonly tasks = input.required<readonly TaskItem[]>();
  /** Minutes since midnight, or null when the shown day is not today. */
  readonly nowMin = input<number | null>(null);
  readonly edit = output<TaskItem>();

  private readonly state = inject(PlannerStateService);
  private readonly toast = inject(ToastService);
  private readonly gridRef = viewChild.required<ElementRef<HTMLElement>>('grid');

  readonly drag = signal<DragState | null>(null);
  readonly time = toTime;

  readonly untimed = computed(() => this.tasks().filter(t => !t.done && t.startTime === null));
  private readonly savedBlocks = computed(() => layoutTimeline(this.tasks()));
  readonly range = computed(() => timelineRange(this.savedBlocks()));
  readonly heightPx = computed(() => (this.range().to - this.range().from) * PX_PER_MIN);
  readonly hours = computed(() => {
    const { from, to } = this.range();
    const out: { min: number; label: string }[] = [];
    for (let m = from; m < to; m += 60) out.push({ min: m, label: toTime(m) });
    return out;
  });
  readonly nowVisible = computed(() => {
    const now = this.nowMin();
    return now !== null && now >= this.range().from && now <= this.range().to;
  });

  /** Blocks as drawn: the one being dragged follows the pointer until it is dropped. */
  readonly blocks = computed(() => {
    const d = this.drag();
    if (!d) return this.savedBlocks();
    return this.savedBlocks().map(b =>
      b.task.id === d.id ? { ...b, start: d.nextStart, end: d.nextStart + d.nextDuration } : b,
    );
  });

  dur(min: number): string {
    return formatDuration(min);
  }

  clock(min: number): string {
    return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
  }

  yOf(min: number): number {
    return (min - this.range().from) * PX_PER_MIN;
  }

  blockHeight(b: TimelineBlock): number {
    return Math.max(24, (b.end - b.start) * PX_PER_MIN - 2);
  }

  isNow(b: TimelineBlock): boolean {
    const now = this.nowMin();
    return !b.task.done && now !== null && now >= b.start && now < b.end;
  }

  freeSlotFor(task: TaskItem): string | null {
    const earliest = Math.max(this.nowMin() ?? 0, this.range().from);
    const slot = nextFreeSlot(this.savedBlocks(), earliest, task.durationMin);
    return slot === null ? null : toTime(slot);
  }

  setTimes(task: TaskItem, startTime: string, durationMin: number): void {
    if (task.startTime === startTime && task.durationMin === durationMin) return;
    const before = { startTime: task.startTime, durationMin: task.durationMin };
    void this.state.updateTask(task.id, { startTime, durationMin });
    this.toast.show(`“${task.title}” is now ${startTime}, ${formatDuration(durationMin)}.`, {
      label: 'Undo',
      run: () => void this.state.updateTask(task.id, before),
    });
  }

  startDrag(event: PointerEvent, b: TimelineBlock, mode: DragState['mode']): void {
    if (event.button !== 0) return;
    event.preventDefault();
    (event.target as HTMLElement).setPointerCapture(event.pointerId);
    const duration = b.end - b.start;
    this.drag.set({
      id: b.task.id,
      mode,
      originY: event.clientY,
      start: b.start,
      duration,
      nextStart: b.start,
      nextDuration: duration,
    });
  }

  onDrag(event: PointerEvent): void {
    const d = this.drag();
    if (!d) return;
    const delta = (event.clientY - d.originY) / PX_PER_MIN;
    if (d.mode === 'move') {
      const max = 24 * 60 - d.duration;
      this.drag.set({ ...d, nextStart: Math.max(0, Math.min(max, snapMinutes(d.start + delta))) });
    } else {
      const max = Math.min(MAX_DURATION_MIN, 24 * 60 - d.start);
      const next = Math.max(TIMELINE_STEP_MIN, Math.min(max, snapMinutes(d.duration + delta)));
      this.drag.set({ ...d, nextDuration: next });
    }
  }

  endDrag(): void {
    const d = this.drag();
    this.drag.set(null);
    if (!d || (d.nextStart === d.start && d.nextDuration === d.duration)) return;
    const task = this.tasks().find(t => t.id === d.id);
    if (!task) return;
    this.setTimes(task, toTime(d.nextStart), d.mode === 'move' ? task.durationMin : d.nextDuration);
  }

  onKey(event: KeyboardEvent, b: TimelineBlock): void {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const step = event.key === 'ArrowDown' ? TIMELINE_STEP_MIN : -TIMELINE_STEP_MIN;
    if (event.shiftKey) {
      const next = Math.max(TIMELINE_STEP_MIN, Math.min(MAX_DURATION_MIN, b.task.durationMin + step));
      this.setTimes(b.task, toTime(b.start), next);
    } else if (b.start + step >= 0 && b.end + step <= 24 * 60) {
      this.setTimes(b.task, toTime(b.start + step), b.task.durationMin);
    }
  }

  onTrayDragStart(event: DragEvent, task: TaskItem): void {
    event.dataTransfer?.setData('text/plain', task.id);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    const id = event.dataTransfer?.getData('text/plain');
    const task = this.untimed().find(t => t.id === id);
    if (!task) return;
    const y = event.clientY - this.gridRef().nativeElement.getBoundingClientRect().top;
    this.setTimes(task, toTime(snapMinutes(this.range().from + y / PX_PER_MIN)), task.durationMin);
  }
}
