import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

@Component({
  selector: 'dp-plan-shell',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  template: `
    <div class="flex justify-center">
      <div
        class="inline-flex max-w-full p-0.5 rounded-lg bg-base-200 border border-base-300 gap-0.5"
        role="tablist"
        aria-label="Planning views"
      >
        <a
          routerLink="week"
          routerLinkActive
          #weekRla="routerLinkActive"
          role="tab"
          class="btn btn-sm border-0 px-2.5 sm:px-3"
          [class.btn-primary]="weekRla.isActive"
          [class.btn-ghost]="!weekRla.isActive"
          [attr.aria-selected]="'' + weekRla.isActive"
          data-testid="plan-tab-week"
        >
          Week
        </a>
        <a
          routerLink="month"
          routerLinkActive
          #monthRla="routerLinkActive"
          role="tab"
          class="btn btn-sm border-0 px-2.5 sm:px-3"
          [class.btn-primary]="monthRla.isActive"
          [class.btn-ghost]="!monthRla.isActive"
          [attr.aria-selected]="'' + monthRla.isActive"
          data-testid="plan-tab-month"
        >
          Month
        </a>
        <a
          routerLink="buckets"
          routerLinkActive
          #bucketsRla="routerLinkActive"
          role="tab"
          class="btn btn-sm border-0 px-2.5 sm:px-3"
          [class.btn-primary]="bucketsRla.isActive"
          [class.btn-ghost]="!bucketsRla.isActive"
          [attr.aria-selected]="'' + bucketsRla.isActive"
          data-testid="plan-tab-buckets"
        >
          Buckets
        </a>
        <a
          routerLink="goals"
          routerLinkActive
          #goalsRla="routerLinkActive"
          role="tab"
          class="btn btn-sm border-0 px-2.5 sm:px-3"
          [class.btn-primary]="goalsRla.isActive"
          [class.btn-ghost]="!goalsRla.isActive"
          [attr.aria-selected]="'' + goalsRla.isActive"
          data-testid="plan-tab-goals"
        >
          Goals
        </a>
      </div>
    </div>
    <router-outlet />
  `,
})
export class PlanShellComponent {}
