import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

@Component({
  selector: 'dp-settings-shell',
  host: { class: 'page-reading' },
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  template: `
    <div class="flex justify-center">
      <div
        class="inline-flex p-0.5 rounded-lg bg-base-200 border border-base-300 gap-0.5"
        role="tablist"
        aria-label="Settings sections"
      >
        <a
          routerLink="data"
          routerLinkActive
          #dataRla="routerLinkActive"
          role="tab"
          class="btn btn-sm border-0"
          [class.btn-primary]="dataRla.isActive"
          [class.btn-ghost]="!dataRla.isActive"
          [attr.aria-selected]="'' + dataRla.isActive"
          data-testid="settings-tab-data"
        >
          Data &amp; Settings
        </a>
        <a
          routerLink="guide"
          routerLinkActive
          #guideRla="routerLinkActive"
          role="tab"
          class="btn btn-sm border-0"
          [class.btn-primary]="guideRla.isActive"
          [class.btn-ghost]="!guideRla.isActive"
          [attr.aria-selected]="'' + guideRla.isActive"
          data-testid="settings-tab-guide"
        >
          Guide
        </a>
      </div>
    </div>
    <router-outlet />
  `,
})
export class SettingsShellComponent {}
