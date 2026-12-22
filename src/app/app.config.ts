import {
  type ApplicationConfig,
  inject,
  isDevMode,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideRouter, withHashLocation, withInMemoryScrolling } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { provideServiceWorker } from '@angular/service-worker';
import { routes } from './app.routes';
import { ThemeService } from './kit/theme.service';
import { NativeIosService } from './services/native-ios.service';
import { PlannerStateService } from './services/planner-state.service';
import { PlannerSyncService } from './services/planner-sync.service';
import { ReminderService } from './services/reminder.service';
import { TaskReminderService } from './services/task-reminder.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(
      routes,
      withHashLocation(),
      withInMemoryScrolling({ scrollPositionRestoration: 'top' }),
    ),
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode() && !Capacitor.isNativePlatform(),
      registrationStrategy: 'registerImmediately',
    }),
    provideAppInitializer(async () => {
      inject(ThemeService);
      const nativeIos = inject(NativeIosService);
      const state = inject(PlannerStateService);
      const sync = inject(PlannerSyncService);
      const reminder = inject(ReminderService);
      const taskReminder = inject(TaskReminderService);
      nativeIos.start();
      await sync.start();
      await state.init();
      reminder.start();
      await taskReminder.start();
    }),
  ],
};
