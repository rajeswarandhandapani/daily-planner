import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { CommandPaletteComponent } from './components/command-palette.component';
import { DailyRitualModalComponent } from './components/daily-ritual-modal.component';
import { FocusBarComponent } from './components/focus-bar.component';
import { FocusCompleteModalComponent } from './components/focus-complete-modal.component';
import { FocusStartModalComponent } from './components/focus-start-modal.component';
import { GoalBuilderModalComponent } from './components/goal-builder-modal.component';
import { TaskReminderBannerComponent } from './components/task-reminder-banner.component';
import { AppShellComponent, type KitNavItem } from './kit/app-shell.component';
import { CloudSyncService } from './kit/cloud-sync.service';
import { PlannerStateService } from './services/planner-state.service';
import { QuickAddComponent } from './views/today/quick-add.component';

@Component({
  selector: 'app-root',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AppShellComponent,
    RouterOutlet,
    FocusBarComponent,
    FocusStartModalComponent,
    FocusCompleteModalComponent,
    CommandPaletteComponent,
    GoalBuilderModalComponent,
    TaskReminderBannerComponent,
    DailyRitualModalComponent,
    QuickAddComponent,
  ],
  template: `
    <kit-app-shell
      brand="Daily Planner"
      [navItems]="navItems"
      [requireAuth]="true"
      (click)="onShellClick($event)"
    >
      <button
        shellActions
        type="button"
        class="btn btn-ghost btn-sm px-2 gap-1.5 flex-none"
        data-testid="open-command-palette-btn"
        aria-label="Search and commands"
        title="Search and commands (/)"
        (click)="state.openCommandPalette()"
      >
        <svg class="w-5 h-5 stroke-current fill-none flex-none" viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" />
        </svg>
        <kbd class="kbd kbd-xs kbd-hint">/</kbd>
      </button>
      <router-outlet />
    </kit-app-shell>
    @if (sync.signedIn()) {
      <dp-task-reminder-banner />
      <dp-focus-bar />
      <dp-focus-start-modal />
      <dp-focus-complete-modal />
      <dp-command-palette />
      <dp-goal-builder-modal />
      <dp-daily-ritual-modal />
      <dp-quick-add />
    }
  `,
})
export class App {
  private readonly state = inject(PlannerStateService);
  readonly sync = inject(CloudSyncService);

  readonly navItems: KitNavItem[] = [
    { label: 'Today', path: '/', icon: 'today', exact: true },
    { label: 'Plan', path: '/plan', icon: 'plan' },
    { label: 'Review', path: '/review', icon: 'progress' },
    { label: 'Settings', path: '/settings', icon: 'settings' },
  ];

  onShellClick(event: Event): void {
    const btn = (event.target as HTMLElement | null)?.closest('header nav button');
    if (btn?.textContent?.trim() === 'Today') {
      this.state.openDate(this.state.today());
    }
  }
}
