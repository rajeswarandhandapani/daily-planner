import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { SwPush } from '@angular/service-worker';
import { CloudSyncService } from '../kit/cloud-sync.service';
import { ToastService } from '../kit/toast.service';
import type { TaskItem } from '../domain/models';
import {
  TASK_REMINDER_SNOOZE_MIN,
  cleanTaskReminderMemory,
  nativeTaskReminders,
  planTaskReminders,
  taskReminderKey,
  taskReminderText,
  type PlannedTaskReminder,
  type TaskReminderMemory,
} from '../domain/task-reminders';
import { FocusTimerService } from './focus-timer.service';
import { NativeIosService } from './native-ios.service';
import { PlannerStateService } from './planner-state.service';
import { PlannerStoreService } from './planner-store.service';

const MEMORY_KEY = 'taskReminders';
const CHECK_INTERVAL_MS = 15_000;

export type NotificationStatus = 'granted' | 'denied' | 'prompt';

/**
 * Reminds the user when a scheduled task is about to start. iOS gets notifications scheduled in
 * advance, so they arrive with the app closed. The web app has no server to push from, so it
 * checks while a tab is open.
 */
@Injectable({ providedIn: 'root' })
export class TaskReminderService {
  private readonly destroyRef = inject(DestroyRef);
  private readonly store = inject(PlannerStoreService);
  private readonly state = inject(PlannerStateService);
  private readonly cloudSync = inject(CloudSyncService);
  private readonly focusTimer = inject(FocusTimerService);
  private readonly nativeIos = inject(NativeIosService);
  private readonly toast = inject(ToastService);
  private readonly swPush = inject(SwPush);

  readonly notificationStatus = signal<NotificationStatus>('prompt');

  private readonly ready = signal(false);
  private readonly shown = signal<PlannedTaskReminder[]>([]);
  private readonly now = signal(Date.now());
  private memory: TaskReminderMemory = { fired: {}, snoozed: {} };
  private queue: Promise<void> = Promise.resolve();

  /** The reminder to show in the app, dropped once its task is done, deleted or rescheduled. */
  readonly current = computed(() => this.shown().find(r => this.openTask(r.key)) ?? null);
  readonly currentText = computed(() => {
    const reminder = this.current();
    return reminder ? taskReminderText(reminder, this.now()) : '';
  });

  constructor() {
    let lastRev = this.state.dataRevision();
    effect(() => {
      const rev = this.state.dataRevision();
      if (rev === lastRev) return;
      lastRev = rev;
      this.memory = { fired: {}, snoozed: {} };
      this.shown.set([]);
    });
    effect(() => {
      if (!this.ready()) return;
      this.state.tasks();
      this.state.settings();
      this.cloudSync.signedIn();
      untracked(() => void this.refresh());
    });
  }

  async start(): Promise<void> {
    if (this.ready() || typeof document === 'undefined') return;
    const raw = await this.store.getKv<unknown>(MEMORY_KEY).catch(() => undefined);
    this.memory = cleanTaskReminderMemory(raw, Date.now());

    const onVis = () => {
      if (document.visibilityState === 'visible') void this.refresh();
    };
    document.addEventListener('visibilitychange', onVis);
    const timer = setInterval(() => {
      this.now.set(Date.now());
      if (!this.nativeIos.isNative()) void this.refresh();
    }, CHECK_INTERVAL_MS);
    this.destroyRef.onDestroy(() => {
      document.removeEventListener('visibilitychange', onVis);
      clearInterval(timer);
    });

    if (this.nativeIos.isNative()) {
      void this.nativeIos.listenForTaskReminderActions((action, key) => this.onAction(action, key));
    } else {
      const clicks = this.swPush.notificationClicks.subscribe(({ action, notification }) => {
        const key: unknown = (notification as NotificationOptions).data?.taskReminderKey;
        if (typeof key === 'string') this.onAction(action, key);
      });
      this.destroyRef.onDestroy(() => clicks.unsubscribe());
    }
    this.ready.set(true);
  }

  async requestPermission(): Promise<NotificationStatus> {
    if (this.nativeIos.isNative()) {
      await this.nativeIos.ensureNotificationPermission();
    } else if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      await Notification.requestPermission().catch(() => {});
    }
    await this.refresh();
    return this.notificationStatus();
  }

  startFocus(key: string): void {
    const task = this.openTask(key);
    this.dismiss(key);
    if (task) this.focusTimer.requestFocus(task);
  }

  async snooze(key: string): Promise<void> {
    this.dismiss(key);
    if (!this.openTask(key)) return;
    this.memory.snoozed[key] = Date.now() + TASK_REMINDER_SNOOZE_MIN * 60_000;
    await this.refresh();
    await this.saveMemory();
    this.toast.show(`Snoozed for ${TASK_REMINDER_SNOOZE_MIN} minutes.`);
  }

  dismiss(key: string): void {
    this.shown.update(list => list.filter(r => r.key !== key));
  }

  private onAction(action: string, key: string): void {
    if (action === 'focus') {
      this.startFocus(key);
    } else if (action === 'snooze') {
      void this.snooze(key);
    } else if (action !== 'dismiss') {
      // A plain tap: open the task's day and offer the same choices in the app.
      const task = this.openTask(key);
      if (!task?.date || !task.startTime) return;
      this.state.openDate(task.date);
      const startMs = new Date(`${task.date}T${task.startTime}:00`).getTime();
      this.show({
        key,
        taskId: task.id,
        title: task.title,
        startTime: task.startTime,
        startMs,
        fireAt: Date.now(),
      });
    }
  }

  private openTask(key: string): TaskItem | null {
    return this.state.tasks().find(t => !t.done && taskReminderKey(t) === key) ?? null;
  }

  private show(reminder: PlannedTaskReminder): void {
    this.now.set(Date.now());
    this.shown.update(list => [...list.filter(r => r.key !== reminder.key), reminder]);
  }

  private saveMemory(): Promise<void> {
    this.memory = cleanTaskReminderMemory(this.memory, Date.now());
    return this.store.setKv(MEMORY_KEY, this.memory).catch(() => {});
  }

  /** Runs one at a time, so overlapping edits can't deliver a reminder twice. */
  private refresh(): Promise<void> {
    this.queue = this.queue
      .then(() => (this.nativeIos.isNative() ? this.syncNative() : this.checkWeb()))
      .catch(() => {});
    return this.queue;
  }

  private plan(nowMs: number): PlannedTaskReminder[] {
    if (!this.cloudSync.signedIn()) return [];
    return planTaskReminders(
      this.state.tasks(),
      this.state.settings().taskReminderMin,
      nowMs,
      this.memory,
    );
  }

  private async syncNative(): Promise<void> {
    this.notificationStatus.set(await this.nativeIos.checkNotificationPermission());
    const nowMs = Date.now();
    const reminders = nativeTaskReminders(this.plan(nowMs), nowMs);
    const scheduled = await this.nativeIos.syncTaskReminders(
      reminders.map(r => ({
        key: r.key,
        title: r.title,
        body: taskReminderText(r, r.fireAt),
        at: r.fireAt,
      })),
    );
    if (!scheduled) return;
    const past = Object.entries(this.memory.fired).filter(([, at]) => at <= nowMs);
    const next = Object.fromEntries([
      ...past,
      ...reminders.map(r => [r.key, r.fireAt] as const),
    ]);
    if (JSON.stringify(next) === JSON.stringify(this.memory.fired)) return;
    this.memory.fired = next;
    await this.saveMemory();
  }

  private async checkWeb(): Promise<void> {
    const permission = typeof Notification === 'undefined' ? 'denied' : Notification.permission;
    this.notificationStatus.set(permission === 'default' ? 'prompt' : permission);
    const nowMs = Date.now();
    const due = this.plan(nowMs).filter(r => r.fireAt <= nowMs);
    if (due.length === 0) return;
    for (const r of due) {
      this.memory.fired[r.key] = nowMs;
      this.show(r);
    }
    await this.saveMemory();
    // The in-app banner is enough when the user is already looking at the planner.
    if (permission !== 'granted' || document.hasFocus()) return;
    for (const r of due) await this.notifyWeb(r, nowMs);
  }

  private async notifyWeb(reminder: PlannedTaskReminder, nowMs: number): Promise<void> {
    const openApp = { operation: 'focusLastFocusedOrOpen', url: './' };
    const options = {
      body: taskReminderText(reminder, nowMs),
      tag: `daily-planner-task-${reminder.key}`,
      icon: 'icons/icon-192.png',
      requireInteraction: true,
      data: {
        taskReminderKey: reminder.key,
        onActionClick: { default: openApp, focus: openApp },
      },
    };
    try {
      const reg = await navigator.serviceWorker?.getRegistration?.();
      if (reg?.active) {
        const actions = [
          { action: 'focus', title: 'Start focus' },
          { action: 'snooze', title: `Snooze ${TASK_REMINDER_SNOOZE_MIN} min` },
        ];
        await reg.showNotification(reminder.title, { ...options, actions } as NotificationOptions);
        return;
      }
      const n = new Notification(reminder.title, options);
      n.onclick = () => {
        window.focus();
        n.close();
      };
    } catch {}
  }
}
