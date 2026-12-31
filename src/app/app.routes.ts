import type { Routes } from '@angular/router';
import { TodayPageComponent } from './views/today/today-page.component';

export const routes: Routes = [
  { path: '', component: TodayPageComponent, pathMatch: 'full' },
  {
    path: 'plan',
    loadComponent: () => import('./views/plan/plan-shell.component').then(m => m.PlanShellComponent),
    children: [
      { path: '', redirectTo: 'week', pathMatch: 'full' },
      {
        path: 'week',
        loadComponent: () => import('./views/week/week-page.component').then(m => m.WeekPageComponent),
      },
      {
        path: 'month',
        loadComponent: () => import('./views/month/month-page.component').then(m => m.MonthPageComponent),
      },
      {
        path: 'buckets',
        loadComponent: () => import('./views/buckets/buckets-page.component').then(m => m.BucketsPageComponent),
      },
      {
        path: 'goals',
        loadComponent: () => import('./views/goals/goals-page.component').then(m => m.GoalsPageComponent),
      },
    ],
  },
  {
    path: 'review',
    loadComponent: () => import('./views/review/review-page.component').then(m => m.ReviewPageComponent),
  },
  {
    path: 'settings',
    loadComponent: () =>
      import('./views/settings/settings-shell.component').then(m => m.SettingsShellComponent),
    children: [
      { path: '', redirectTo: 'data', pathMatch: 'full' },
      {
        path: 'data',
        loadComponent: () => import('./views/data/data-page.component').then(m => m.DataPageComponent),
      },
      {
        path: 'guide',
        loadComponent: () => import('./views/guide/guide-page.component').then(m => m.GuidePageComponent),
      },
    ],
  },
  // Legacy redirects
  { path: 'week', redirectTo: 'plan/week', pathMatch: 'full' },
  { path: 'month', redirectTo: 'plan/month', pathMatch: 'full' },
  { path: 'buckets', redirectTo: 'plan/buckets', pathMatch: 'full' },
  { path: 'goals', redirectTo: 'plan/goals', pathMatch: 'full' },
  { path: 'data', redirectTo: 'settings/data', pathMatch: 'full' },
  { path: 'guide', redirectTo: 'settings/guide', pathMatch: 'full' },
  { path: '**', redirectTo: '' },
];
