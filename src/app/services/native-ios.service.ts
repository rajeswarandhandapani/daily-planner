import { DestroyRef, Injectable, effect, inject } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { LocalNotifications, type Weekday } from '@capacitor/local-notifications';
import { Share } from '@capacitor/share';
import { StatusBar, Style } from '@capacitor/status-bar';
import { TASK_REMINDER_SNOOZE_MIN, taskReminderNotificationId } from '../domain/task-reminders';
import type { ReminderConfig } from '../kit/ics';
import { downloadFile } from '../kit/storage-utils';
import { ThemeService } from '../kit/theme.service';

const DARK_THEMES = new Set(['dim', 'dark', 'sunset']);
const DAILY_REMINDER_BASE_ID = 1000;
const TEST_REMINDER_ID = 1099;
const FOCUS_TIMER_ID = 2001;
const TASK_REMINDER_ACTIONS = 'task-reminder';

type NativePermission = 'granted' | 'denied' | 'prompt';

@Injectable({ providedIn: 'root' })
export class NativeIosService {
  private readonly destroyRef = inject(DestroyRef);
  private readonly themeSvc = inject(ThemeService);

  private started = false;
  private mediaQuery: MediaQueryList | null = null;

  constructor() {
    effect(() => {
      this.themeSvc.theme();
      if (this.started) {
        this.applyStatusBar();
      }
    });
  }

  isNative(): boolean {
    return Capacitor.isNativePlatform();
  }

  start(): void {
    if (this.started || !this.isNative()) return;
    this.started = true;

    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      this.mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const onSchemeChange = () => this.applyStatusBar();
      this.mediaQuery.addEventListener?.('change', onSchemeChange);
      this.destroyRef.onDestroy(() => {
        this.mediaQuery?.removeEventListener?.('change', onSchemeChange);
      });
    }

    this.applyStatusBar();
  }

  private applyStatusBar(): void {
    if (!this.isNative()) return;
    const theme = this.themeSvc.theme();
    const isDark =
      DARK_THEMES.has(theme) ||
      (theme === 'system' && Boolean(this.mediaQuery?.matches));
    void StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light }).catch(() => {});
  }

  // --- Haptics ---

  impactLight(): void {
    if (!this.isNative()) return;
    void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
  }

  impactMedium(): void {
    if (!this.isNative()) return;
    void Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
  }

  notifySuccess(): void {
    if (!this.isNative()) return;
    void Haptics.notification({ type: NotificationType.Success }).catch(() => {});
  }

  // --- Local Notifications ---

  async checkNotificationPermission(): Promise<NativePermission> {
    if (!this.isNative()) return 'denied';
    try {
      const status = await LocalNotifications.checkPermissions();
      return this.normalizePermission(status.display);
    } catch {
      return 'denied';
    }
  }

  async ensureNotificationPermission(): Promise<NativePermission> {
    if (!this.isNative()) return 'denied';
    try {
      const current = await LocalNotifications.checkPermissions();
      if (current.display === 'granted' || current.display === 'denied') {
        return current.display;
      }
      const next = await LocalNotifications.requestPermissions();
      return this.normalizePermission(next.display);
    } catch {
      return 'denied';
    }
  }

  async syncDailyReminder(
    reminder: ReminderConfig,
    title: string,
    body: string,
    opts?: { requestPermission?: boolean },
  ): Promise<NativePermission | 'disabled'> {
    if (!this.isNative()) return 'disabled';
    try {
      const ids = Array.from({ length: 7 }, (_, i) => ({ id: DAILY_REMINDER_BASE_ID + i }));
      await LocalNotifications.cancel({ notifications: ids }).catch(() => {});

      const uniqueDays = Array.from(
        new Set(reminder.days.filter(d => Number.isInteger(d) && d >= 0 && d <= 6)),
      );
      if (!reminder.enabled || uniqueDays.length === 0) {
        return 'disabled';
      }

      const perm = opts?.requestPermission
        ? await this.ensureNotificationPermission()
        : await this.checkNotificationPermission();
      if (perm !== 'granted') {
        return perm;
      }

      const match = /^(\d{1,2}):(\d{2})$/.exec(reminder.time.trim());
      const hour = match ? Math.min(23, Math.max(0, Number(match[1]))) : 8;
      const minute = match ? Math.min(59, Math.max(0, Number(match[2]))) : 0;

      await LocalNotifications.schedule({
        notifications: uniqueDays.map(dayIndex => ({
          id: DAILY_REMINDER_BASE_ID + dayIndex,
          title,
          body,
          schedule: {
            on: {
              weekday: (dayIndex + 1) as Weekday,
              hour,
              minute,
            },
            repeats: true,
            allowWhileIdle: true,
          },
        })),
      });
      return 'granted';
    } catch {
      return 'denied';
    }
  }

  async sendTestNotification(title: string, body: string): Promise<boolean> {
    if (!this.isNative()) return false;
    try {
      const perm = await this.ensureNotificationPermission();
      if (perm !== 'granted') return false;
      await LocalNotifications.cancel({ notifications: [{ id: TEST_REMINDER_ID }] }).catch(() => {});
      await LocalNotifications.schedule({
        notifications: [
          {
            id: TEST_REMINDER_ID,
            title,
            body,
            schedule: { at: new Date(Date.now() + 1000) },
          },
        ],
      });
      return true;
    } catch {
      return false;
    }
  }

  async scheduleFocusTimerNotification(endMs: number, title: string, body: string): Promise<void> {
    if (!this.isNative()) return;
    try {
      await LocalNotifications.cancel({ notifications: [{ id: FOCUS_TIMER_ID }] }).catch(() => {});
      if (endMs <= Date.now() + 1000) return;
      const perm = await this.checkNotificationPermission();
      if (perm !== 'granted') return;
      await LocalNotifications.schedule({
        notifications: [
          {
            id: FOCUS_TIMER_ID,
            title,
            body,
            schedule: { at: new Date(endMs), allowWhileIdle: true },
          },
        ],
      });
    } catch {}
  }

  async cancelFocusTimerNotification(): Promise<void> {
    if (!this.isNative()) return;
    try {
      await LocalNotifications.cancel({ notifications: [{ id: FOCUS_TIMER_ID }] });
    } catch {}
  }

  /** Makes the pending task reminders match `reminders`. Returns false if nothing was scheduled. */
  async syncTaskReminders(
    reminders: ReadonlyArray<{ key: string; title: string; body: string; at: number }>,
  ): Promise<boolean> {
    if (!this.isNative()) return false;
    try {
      if ((await this.checkNotificationPermission()) !== 'granted') return false;
      const notifications = reminders.map(r => ({
        id: taskReminderNotificationId(r.key),
        title: r.title,
        body: r.body,
        actionTypeId: TASK_REMINDER_ACTIONS,
        extra: { taskReminderKey: r.key },
        schedule: { at: new Date(r.at), allowWhileIdle: true },
      }));
      // Schedule first (same IDs are replaced) so being suspended midway never loses reminders.
      if (notifications.length > 0) await LocalNotifications.schedule({ notifications });
      const keep = new Set(notifications.map(n => n.id));
      const pending = await LocalNotifications.getPending();
      const stale = pending.notifications.filter(
        n => typeof n.extra?.taskReminderKey === 'string' && !keep.has(n.id),
      );
      if (stale.length > 0) {
        await LocalNotifications.cancel({ notifications: stale.map(n => ({ id: n.id })) });
      }
      return true;
    } catch {
      return false;
    }
  }

  async listenForTaskReminderActions(
    handler: (action: string, key: string) => void,
  ): Promise<void> {
    if (!this.isNative()) return;
    try {
      // Both actions open the app: iOS may suspend it before a background snooze is saved.
      await LocalNotifications.registerActionTypes({
        types: [
          {
            id: TASK_REMINDER_ACTIONS,
            actions: [
              { id: 'focus', title: 'Start focus', foreground: true },
              { id: 'snooze', title: `Snooze ${TASK_REMINDER_SNOOZE_MIN} min`, foreground: true },
            ],
          },
        ],
      });
      await LocalNotifications.addListener('localNotificationActionPerformed', event => {
        const key: unknown = event.notification.extra?.taskReminderKey;
        if (typeof key === 'string') handler(event.actionId, key);
      });
    } catch {}
  }

  // --- Native Share Sheet ---

  async exportTextFile(
    filename: string,
    text: string,
    mimeType: string,
    shareTitle: string,
  ): Promise<'shared' | 'downloaded'> {
    if (!this.isNative()) {
      downloadFile(filename, text, mimeType);
      return 'downloaded';
    }
    try {
      const written = await Filesystem.writeFile({
        path: filename,
        data: text,
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
      });
      await Share.share({
        title: shareTitle,
        url: written.uri,
      });
      return 'shared';
    } catch {
      // User dismissing the iOS share sheet rejects the promise; treat cleanly.
      return 'shared';
    }
  }

  private normalizePermission(raw: string | undefined): NativePermission {
    if (raw === 'granted') return 'granted';
    if (raw === 'denied') return 'denied';
    return 'prompt';
  }
}
