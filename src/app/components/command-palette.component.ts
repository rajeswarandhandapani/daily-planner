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
import { FocusTrapDirective } from './focus-trap.directive';
import { Router } from '@angular/router';
import {
  type SearchHit,
  matchesContextLens,
  searchPlanner,
  sortTasksByPriority,
  tasksForDayView,
} from '../domain/logic';
import type { TaskItem } from '../domain/models';
import { FocusTimerService } from '../services/focus-timer.service';
import { PlannerStateService } from '../services/planner-state.service';

interface QuickActionDef {
  id: string;
  label: string;
  subtitle: string;
  keywords: string;
  badge?: string;
  run: () => void;
}

type PaletteRow =
  | {
      kind: 'action';
      id: string;
      title: string;
      subtitle: string;
      badge?: string;
      run: () => void;
    }
  | {
      kind: 'hit';
      id: string;
      hit: SearchHit;
      task?: TaskItem;
      run: () => void;
    }
  | {
      kind: 'add-bucket';
      id: string;
      title: string;
      subtitle: string;
      rawTitle: string;
      run: () => void;
    };

@Component({
  selector: 'dp-command-palette',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FocusTrapDirective],
  template: `
    @if (state.commandPaletteOpen()) {
      <div
        class="fixed inset-0 bg-black/45 flex items-start justify-center pt-10 sm:pt-20 px-3 command-palette-modal"
        dpFocusTrap
        role="dialog"
        aria-modal="true"
        aria-label="Search and commands"
        data-testid="command-palette"
        (click)="onBackdropClick($event)"
      >
        <div
          class="w-full max-w-xl bg-base-100 border border-base-300 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[78vh]"
          (click)="$event.stopPropagation()"
        >
          <div class="flex items-center gap-2 px-3 py-2.5 border-b border-base-300">
            <span class="text-base muted flex-none" aria-hidden="true">⌕</span>
            <input
              #searchInput
              type="text"
              class="input input-ghost input-sm flex-1 min-w-0 px-1 focus:outline-none text-sm"
              placeholder="Search tasks, Bucket, notes, focus log, or run a command…"
              aria-label="Search tasks, notes, and commands"
              data-testid="command-palette-input"
              [value]="query()"
              (input)="onQueryInput($event)"
            />
            <button
              type="button"
              class="btn btn-ghost btn-xs btn-circle text-base flex-none"
              aria-label="Close search"
              (click)="close()"
            >
              ×
            </button>
          </div>

          <div
            class="overflow-y-auto flex-1 divide-y divide-base-200"
            role="listbox"
            aria-label="Search results and commands"
            data-testid="command-palette-results"
          >
            @if (rows().length === 0) {
              <div class="px-4 py-6 text-center text-sm muted">
                No matching tasks, notes, or commands.
              </div>
            } @else {
              @for (row of rows(); track row.id; let i = $index) {
                @if (row.kind === 'action') {
                  <div
                    role="option"
                    [attr.aria-selected]="'' + (i === activeIndex())"
                    [class]="'flex items-center justify-between gap-2 px-3.5 py-2.5 cursor-pointer transition-colors ' + (i === activeIndex() ? 'bg-primary/10' : 'hover:bg-base-200')"
                    (mouseenter)="activeIndex.set(i)"
                    (click)="row.run()"
                  >
                    <div class="flex items-center gap-2.5 min-w-0 flex-1">
                      <span class="badge badge-ghost badge-xs flex-none">Action</span>
                      <div class="min-w-0 flex-1">
                        <div class="text-sm font-medium truncate">{{ row.title }}</div>
                        <div class="text-xs muted truncate">{{ row.subtitle }}</div>
                      </div>
                    </div>
                    @if (row.badge) {
                      <span class="badge badge-primary badge-xs flex-none">{{ row.badge }}</span>
                    }
                  </div>
                } @else if (row.kind === 'hit') {
                  <div
                    role="option"
                    [attr.aria-selected]="'' + (i === activeIndex())"
                    [class]="'flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 px-3.5 py-2.5 cursor-pointer transition-colors ' + (i === activeIndex() ? 'bg-primary/10' : 'hover:bg-base-200')"
                    [attr.data-testid]="'palette-hit-' + row.hit.kind"
                    (mouseenter)="activeIndex.set(i)"
                    (click)="row.run()"
                  >
                    <div class="flex items-center gap-2.5 min-w-0 flex-1">
                      @if (row.hit.colorVar) {
                        <i
                          class="cat-dot flex-none"
                          [style.background]="'var(' + row.hit.colorVar + ')'"
                        ></i>
                      } @else {
                        <span class="badge badge-ghost badge-xs flex-none">{{ kindLabel(row.hit.kind) }}</span>
                      }
                      <div class="min-w-0 flex-1">
                        <div
                          class="text-sm font-medium truncate"
                          [class.line-through]="row.hit.done"
                          [class.muted]="row.hit.done"
                        >
                          {{ row.hit.title }}
                        </div>
                        <div class="text-xs muted truncate">{{ row.hit.subtitle }}</div>
                      </div>
                    </div>
                    @if (row.task && !row.task.done) {
                      <div class="flex items-center gap-1 flex-none">
                        @if (row.hit.kind === 'bucket') {
                          <button
                            type="button"
                            class="btn btn-outline btn-xs"
                            (click)="pullBucketToToday(row.task.id, $event)"
                          >
                            → Today
                          </button>
                        }
                        <button
                          type="button"
                          class="btn btn-outline btn-primary btn-xs"
                          (click)="focusTask(row.task, $event)"
                        >
                          ▶ Focus
                        </button>
                      </div>
                    }
                  </div>
                } @else {
                  <div
                    role="option"
                    [attr.aria-selected]="'' + (i === activeIndex())"
                    [class]="'flex items-center justify-between gap-2 px-3.5 py-2.5 cursor-pointer transition-colors ' + (i === activeIndex() ? 'bg-primary/10' : 'hover:bg-base-200')"
                    data-testid="palette-add-bucket"
                    (mouseenter)="activeIndex.set(i)"
                    (click)="row.run()"
                  >
                    <div class="flex items-center gap-2.5 min-w-0 flex-1">
                      <span class="badge badge-primary badge-outline badge-xs flex-none">+ Bucket</span>
                      <div class="min-w-0 flex-1">
                        <div class="text-sm font-medium truncate">{{ row.title }}</div>
                        <div class="text-xs muted truncate">{{ row.subtitle }}</div>
                      </div>
                    </div>
                  </div>
                }
              }
            }
          </div>

          <div class="kbd-row-hint items-center justify-between px-3.5 py-2 border-t border-base-300 bg-base-200/50 text-xs muted">
            <span>↑↓ navigate · ↵ select · Esc close</span>
            <span>{{ rows().length }} {{ rows().length === 1 ? 'result' : 'results' }}</span>
          </div>
        </div>
      </div>
    }
  `,
})
export class CommandPaletteComponent {
  readonly state = inject(PlannerStateService);
  private readonly focus = inject(FocusTimerService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  private readonly searchInput = viewChild<ElementRef<HTMLInputElement>>('searchInput');

  readonly query = signal('');
  readonly activeIndex = signal(0);

  private readonly taskById = computed(() => {
    const map = new Map<string, TaskItem>();
    for (const t of this.state.tasks()) map.set(t.id, t);
    return map;
  });

  private readonly quickActions = computed<QuickActionDef[]>(() => {
    const lens = this.state.contextLens();
    return [
      {
        id: 'nav:today',
        label: 'Go to Today',
        subtitle: 'Open today’s plan',
        keywords: 'today daily home plan',
        run: () => {
          this.state.openDate(this.state.today());
          void this.router.navigateByUrl('/');
          this.close();
        },
      },
      {
        id: 'nav:week',
        label: 'Go to Week',
        subtitle: 'Plan → Weekly board & unfinished bucket',
        keywords: 'plan week weekly board',
        run: () => {
          void this.router.navigateByUrl('/plan/week');
          this.close();
        },
      },
      {
        id: 'nav:month',
        label: 'Go to Month',
        subtitle: 'Plan → Monthly calendar & compass',
        keywords: 'plan month calendar goals compass year quarter',
        run: () => {
          void this.router.navigateByUrl('/plan/month');
          this.close();
        },
      },
      {
        id: 'nav:buckets',
        label: 'Go to Buckets',
        subtitle: 'Plan → Full bucket board by category & goal',
        keywords: 'plan buckets backlog board category goal',
        run: () => {
          void this.router.navigateByUrl('/plan/buckets');
          this.close();
        },
      },
      {
        id: 'nav:goals',
        label: 'Go to Goals',
        subtitle: 'Plan → Goal Tree & subtree progress',
        keywords: 'plan goals tree theme outcome annual quarter month',
        run: () => {
          void this.router.navigateByUrl('/plan/goals');
          this.close();
        },
      },
      {
        id: 'nav:review',
        label: 'Go to Review',
        subtitle: 'Weekly review, peak hours & Year in Review',
        keywords: 'review stats chart peak year reflection',
        run: () => {
          void this.router.navigateByUrl('/review');
          this.close();
        },
      },
      {
        id: 'nav:data',
        label: 'Go to Settings & Data',
        subtitle: 'Backup, sync, habits, templates & theme',
        keywords: 'settings data backup theme sync export habits templates',
        run: () => {
          void this.router.navigateByUrl('/settings/data');
          this.close();
        },
      },
      {
        id: 'nav:guide',
        label: 'Go to Guide',
        subtitle: 'How to use Daily Planner effectively',
        keywords: 'settings guide help how to use workflow tips',
        run: () => {
          void this.router.navigateByUrl('/settings/guide');
          this.close();
        },
      },
      {
        id: 'action:add-goal',
        label: 'Add goal / breakdown',
        subtitle: 'Create Annual, Quarterly, Monthly goals & tasks',
        keywords: 'add new goal theme outcome breakdown tree annual quarter month',
        run: () => {
          this.close();
          this.state.openGoalBuilder();
        },
      },
      {
        id: 'action:kickoff',
        label: 'Morning Kickoff',
        subtitle: 'Plan today from your full-screen bucket board',
        keywords: 'morning kickoff ritual start day buckets',
        run: () => {
          this.close();
          this.state.openKickoff({ date: this.state.selectedDate() });
        },
      },
      {
        id: 'action:plan-week',
        label: 'Plan Week from Buckets',
        subtitle: 'Full-screen bucket board with 7-day capacity rail',
        keywords: 'plan week buckets schedule capacity',
        run: () => {
          this.close();
          this.state.openKickoff({
            date: this.state.selectedDate(),
            title: 'Plan Week',
            lens: this.state.contextLens(),
            initialPane: 'buckets',
          });
        },
      },
      {
        id: 'lens:all',
        label: 'Lens: All',
        subtitle: 'Show work and personal tasks',
        keywords: 'lens filter all reset show everything',
        badge: lens === 'all' ? 'Active' : undefined,
        run: () => {
          this.state.setContextLens('all');
          this.close();
        },
      },
      {
        id: 'lens:work',
        label: 'Lens: Work',
        subtitle: 'Focus on Work and Career tasks',
        keywords: 'lens filter work career job',
        badge: lens === 'work' ? 'Active' : undefined,
        run: () => {
          this.state.setContextLens('work');
          this.close();
        },
      },
      {
        id: 'lens:personal',
        label: 'Lens: Personal',
        subtitle: 'Focus on personal, household, family & health',
        keywords: 'lens filter personal home family health',
        badge: lens === 'personal' ? 'Active' : undefined,
        run: () => {
          this.state.setContextLens('personal');
          this.close();
        },
      },
    ];
  });

  readonly rows = computed<PaletteRow[]>(() => {
    const raw = this.query().trim();
    const q = raw.toLowerCase();
    const out: PaletteRow[] = [];

    if (!q) {
      const todayTasks = sortTasksByPriority(
        tasksForDayView(this.state.tasks(), this.state.today()).filter(t => !t.done),
      ).slice(0, 4);
      for (const t of todayTasks) {
        out.push({
          kind: 'action',
          id: `focus-today:${t.id}`,
          title: `▶ Focus: ${t.title}`,
          subtitle: 'Start a focus session on today’s task',
          run: () => {
            this.close();
            this.focus.requestFocus(t);
          },
        });
      }
      for (const a of this.quickActions()) {
        out.push({
          kind: 'action',
          id: a.id,
          title: a.label,
          subtitle: a.subtitle,
          badge: a.badge,
          run: a.run,
        });
      }
      return out;
    }

    const tokens = q.split(/\s+/).filter(Boolean);
    const matchingActions = this.quickActions().filter(a => {
      const hay = `${a.label} ${a.subtitle} ${a.keywords}`.toLowerCase();
      return tokens.every(tok => hay.includes(tok));
    });
    for (const a of matchingActions) {
      out.push({
        kind: 'action',
        id: a.id,
        title: a.label,
        subtitle: a.subtitle,
        badge: a.badge,
        run: a.run,
      });
    }

    const hits = searchPlanner(raw, this.state.tasks(), this.state.days(), this.state.plans(), 18);
    const byId = this.taskById();
    for (const hit of hits) {
      const task = hit.taskId ? byId.get(hit.taskId) : undefined;
      out.push({
        kind: 'hit',
        id: hit.id,
        hit,
        task,
        run: () => this.openHit(hit),
      });
    }

    out.push({
      kind: 'add-bucket',
      id: 'action:add-bucket',
      title: `Add “${raw}” to Bucket`,
      subtitle: 'Capture as an undated task in your Bucket',
      rawTitle: raw,
      run: () => {
        const category = this.state.contextLens() === 'work' ? 'work' : 'personal';
        void this.state.addTask({ title: raw, date: null, category });
        this.close();
      },
    });

    return out;
  });

  constructor() {
    effect(() => {
      if (this.state.commandPaletteOpen()) {
        this.query.set('');
        this.activeIndex.set(0);
        setTimeout(() => {
          this.searchInput()?.nativeElement.focus();
        }, 0);
      }
    });

    effect(() => {
      const count = this.rows().length;
      const idx = this.activeIndex();
      if (count === 0 && idx !== 0) this.activeIndex.set(0);
      else if (count > 0 && idx >= count) this.activeIndex.set(0);
    });

    if (typeof window !== 'undefined') {
      const onKeyDown = (e: KeyboardEvent) => {
        if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
          e.preventDefault();
          this.state.toggleCommandPalette();
          return;
        }
        if (!this.state.commandPaletteOpen() && e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const target = e.target as HTMLElement | null;
          const tag = target?.tagName;
          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
            return;
          }
          if (typeof document !== 'undefined' && document.querySelector('[role="dialog"], [role="alertdialog"]')) {
            return;
          }
          e.preventDefault();
          this.state.openCommandPalette();
          return;
        }
        if (!this.state.commandPaletteOpen()) return;

        if (e.key === 'Escape') {
          e.preventDefault();
          this.close();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          const len = this.rows().length;
          if (len > 0) this.activeIndex.update(i => (i + 1) % len);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          const len = this.rows().length;
          if (len > 0) this.activeIndex.update(i => (i - 1 + len) % len);
        } else if (e.key === 'Enter') {
          const target = e.target as HTMLElement | null;
          if (target?.tagName === 'BUTTON') return;
          const row = this.rows()[this.activeIndex()];
          if (row) {
            e.preventDefault();
            row.run();
          }
        }
      };
      window.addEventListener('keydown', onKeyDown);
      this.destroyRef.onDestroy(() => {
        window.removeEventListener('keydown', onKeyDown);
      });
    }
  }

  onQueryInput(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
    this.activeIndex.set(0);
  }

  onBackdropClick(event: Event): void {
    if (event.target === event.currentTarget) this.close();
  }

  close(): void {
    this.state.closeCommandPalette();
  }

  kindLabel(kind: SearchHit['kind']): string {
    switch (kind) {
      case 'bucket':
        return 'Bucket';
      case 'note':
        return 'Note';
      case 'focus':
        return 'Focus';
      case 'goal':
        return 'Goal';
      default:
        return 'Task';
    }
  }

  openHit(hit: SearchHit): void {
    if (hit.kind === 'task' || hit.kind === 'bucket') {
      if (hit.category && !matchesContextLens(hit.category, this.state.contextLens())) {
        this.state.setContextLens('all');
      }
      this.state.openDate(hit.kind === 'task' && hit.date ? hit.date : this.state.today());
      void this.router.navigateByUrl('/');
    } else if ((hit.kind === 'note' || hit.kind === 'focus') && hit.date) {
      this.state.openDate(hit.date);
      void this.router.navigateByUrl('/');
    } else if (hit.kind === 'goal') {
      void this.router.navigateByUrl(hit.planId?.startsWith('W:') ? '/plan/week' : '/plan/goals');
    }
    this.close();
  }

  pullBucketToToday(taskId: string, event: Event): void {
    event.stopPropagation();
    void this.state.pullToDate(taskId, this.state.today());
    this.close();
  }

  focusTask(task: TaskItem, event: Event): void {
    event.stopPropagation();
    this.close();
    this.focus.requestFocus(task);
  }
}
