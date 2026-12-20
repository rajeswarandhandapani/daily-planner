// App-specific Pomodoro focus timer service with Wake Lock, WebAudio chime,
// OS notifications, completion dialog state, single-path session logging, and immediate cloud sync.

import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { CloudSyncService } from '../kit/cloud-sync.service';
import { ToastService } from '../kit/toast.service';
import { MAX_TITLE_LEN, MIN_POMODORO_MINUTES, type TaskItem } from '../domain/models';
import { NativeIosService } from './native-ios.service';
import { PlannerStateService } from './planner-state.service';

export interface FocusCompletionAlert {
  taskId: string | null;
  taskTitle: string;
  focusGoal?: string;
  sessionId?: string;
  sessionDate?: string;
  subtaskId?: string;
  subtaskTitle?: string;
  pomodoroNumber: number;
  minutes: number;
  breakMinutes: number;
}

const makeSessionId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `fs-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `fs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
};

const formatStamp = (sec: number): string =>
  `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

@Injectable({ providedIn: 'root' })
export class FocusTimerService {
  private readonly destroyRef = inject(DestroyRef);
  private readonly state = inject(PlannerStateService);
  private readonly toast = inject(ToastService);
  private readonly cloudSync = inject(CloudSyncService);
  private readonly nativeIos = inject(NativeIosService);

  private readonly baseTitle =
    typeof document !== 'undefined' && document.title ? document.title : 'Daily Planner';

  readonly running = signal(false);
  readonly paused = signal(false);
  readonly kind = signal<'focus' | 'break'>('focus');
  readonly activeTaskId = signal<string | null>(null);
  readonly activeSubtaskId = signal<string | null>(null);
  readonly label = signal('Focus');
  readonly focusGoal = signal('');
  readonly parkedCount = signal(0);
  readonly pendingFocusTask = signal<TaskItem | null>(null);
  readonly remainingSec = signal(0);
  readonly progressPct = signal(100);
  readonly formattedTime = computed(() => formatStamp(this.remainingSec()));
  readonly remainingMinutes = computed(() =>
    this.running() ? Math.max(1, Math.ceil(this.remainingSec() / 60)) : null,
  );
  readonly completionAlert = signal<FocusCompletionAlert | null>(null);

  private sessionDate = '';
  private segmentStartedAt = 0;
  private accumulatedElapsedMs = 0;
  private pausedRemainingMs = 0;
  private end = 0;
  private plannedMs = 0;
  private adjusted = false;
  private extendingSession: {
    id: string;
    date: string;
    baseMinutes: number;
    pomodoroNumber: number;
  } | null = null;
  private completedFocusCount = 0;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private audio: AudioContext | null = null;
  private wake: WakeLockSentinel | null = null;

  constructor() {
    let lastRev = this.state.dataRevision();
    effect(() => {
      const rev = this.state.dataRevision();
      if (rev !== lastRev) {
        lastRev = rev;
        untracked(() => {
          this.pendingFocusTask.set(null);
          if (this.running()) {
            this.cancelSilently();
          }
        });
      }
    });

    effect(() => {
      if (typeof document === 'undefined') return;
      if (this.running()) {
        const prefix = this.kind() === 'break' ? 'Break' : (this.focusGoal() || this.label());
        const pausedTag = this.paused() ? 'Paused · ' : '';
        document.title = `${pausedTag}${this.formattedTime()} · ${prefix} — ${this.baseTitle}`;
      } else {
        document.title = this.baseTitle;
      }
    });

    effect(() => {
      this.state.activeTimerMinutes.set(this.remainingMinutes());
    });

    if (typeof document !== 'undefined') {
      const onVis = () => {
        if (!document.hidden && this.running() && !this.paused()) {
          this.tick();
          void this.keepAwake(true);
        }
      };
      document.addEventListener('visibilitychange', onVis);
      this.destroyRef.onDestroy(() => {
        document.removeEventListener('visibilitychange', onVis);
        document.title = this.baseTitle;
        this.state.activeTimerMinutes.set(null);
        this.clearTicker();
        void this.keepAwake(false);
      });
    } else {
      this.destroyRef.onDestroy(() => {
        this.state.activeTimerMinutes.set(null);
      });
    }
  }

  /** Prompts the user to name the one single thing they will focus on before starting the timer. */
  requestFocus(task: TaskItem): void {
    this.completionAlert.set(null);
    this.pendingFocusTask.set(task);
  }

  cancelFocusRequest(): void {
    this.pendingFocusTask.set(null);
  }

  confirmStartFocus(
    rawGoal: string,
    opts?: { minutes?: number; subtaskId?: string | null },
  ): boolean {
    const task = this.pendingFocusTask();
    const cleanGoal = rawGoal.trim().slice(0, MAX_TITLE_LEN);
    if (!task || !cleanGoal) return false;
    this.pendingFocusTask.set(null);
    this.startFocus(task, cleanGoal, opts);
    return true;
  }

  startFocus(
    task: TaskItem,
    focusGoal?: string,
    opts?: { minutes?: number; subtaskId?: string | null },
  ): void {
    this.pendingFocusTask.set(null);
    this.completionAlert.set(null);
    if (this.nativeIos.isNative()) {
      void this.nativeIos.ensureNotificationPermission();
    } else if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        void Notification.requestPermission().catch(() => {});
      } catch {}
    }
    if (this.running()) this.finish('stopped');
    const minutes =
      typeof opts?.minutes === 'number' && Number.isFinite(opts.minutes) && opts.minutes >= 1
        ? Math.min(180, Math.round(opts.minutes))
        : this.state.settings().focusMinutes;
    const cleanGoal = focusGoal?.trim().slice(0, MAX_TITLE_LEN) ?? '';
    const matchedSubtaskId =
      opts?.subtaskId ??
      (cleanGoal
        ? (task.subtasks.find(s => !s.done && s.title.trim() === cleanGoal)?.id ?? null)
        : null);
    this.startCountdown({
      kind: 'focus',
      minutes,
      taskId: task.id,
      subtaskId: matchedSubtaskId,
      date: this.state.today(),
      label: task.title,
      focusGoal: cleanGoal,
      extendingSession: null,
    });
  }

  startBreak(minutes: number): void {
    this.pendingFocusTask.set(null);
    this.completionAlert.set(null);
    if (this.running()) this.finish('stopped');
    this.startCountdown({
      kind: 'break',
      minutes,
      taskId: null,
      subtaskId: null,
      date: this.state.today(),
      label: `${minutes}-min break`,
      focusGoal: '',
      extendingSession: null,
    });
  }

  dismissCompletionAlert(): void {
    this.completionAlert.set(null);
  }

  startBreakFromAlert(minutes: number): void {
    this.completionAlert.set(null);
    this.startBreak(minutes);
  }

  startNextPomodoroFromAlert(): void {
    const alert = this.completionAlert();
    this.completionAlert.set(null);
    if (!alert?.taskId) return;
    const task = this.state.tasks().find(t => t.id === alert.taskId);
    if (task && !task.done) {
      this.requestFocus(task);
      try {
        window?.focus?.();
      } catch {}
    }
  }

  keepFlowingFromAlert(extraMinutes = 10): void {
    const alert = this.completionAlert();
    this.completionAlert.set(null);
    if (!alert) return;
    const mins = Math.max(1, Math.min(180, Math.round(extraMinutes)));
    this.startCountdown({
      kind: 'focus',
      minutes: mins,
      taskId: alert.taskId,
      subtaskId: alert.subtaskId ?? null,
      date: alert.sessionDate || this.state.today(),
      label: alert.taskTitle,
      focusGoal: alert.focusGoal ?? '',
      extendingSession:
        alert.sessionId && alert.sessionDate
          ? {
              id: alert.sessionId,
              date: alert.sessionDate,
              baseMinutes: alert.minutes,
              pomodoroNumber: alert.pomodoroNumber,
            }
          : null,
    });
  }

  async completeSubtaskFromAlert(): Promise<boolean> {
    const alert = this.completionAlert();
    if (!alert?.taskId || !alert?.subtaskId) return false;
    const task = this.state.tasks().find(t => t.id === alert.taskId);
    const sub = task?.subtasks.find(s => s.id === alert.subtaskId && !s.done);
    if (!task || !sub) return false;
    await this.state.toggleSubtask(task.id, sub.id);
    return true;
  }

  markTaskDoneFromAlert(): void {
    const alert = this.completionAlert();
    this.completionAlert.set(null);
    if (!alert?.taskId) return;
    const task = this.state.tasks().find(t => t.id === alert.taskId);
    if (task && !task.done) {
      void this.state.toggleDone(task.id);
    }
  }

  pause(): void {
    if (!this.running() || this.paused()) return;
    const now = Date.now();
    const rem = Math.max(1000, this.end - now);
    this.accumulatedElapsedMs += Math.max(0, now - this.segmentStartedAt);
    this.pausedRemainingMs = rem;
    this.clearTicker();
    void this.keepAwake(false);
    void this.nativeIos.cancelFocusTimerNotification();
    this.paused.set(true);
    this.remainingSec.set(Math.ceil(rem / 1000));
    this.progressPct.set(
      this.plannedMs > 0 ? Math.max(0, Math.min(100, (rem / this.plannedMs) * 100)) : 0,
    );
  }

  resume(): void {
    if (!this.running() || !this.paused()) return;
    this.segmentStartedAt = Date.now();
    this.end = this.segmentStartedAt + this.pausedRemainingMs;
    this.paused.set(false);
    this.clearTicker();
    this.ticker = setInterval(() => this.tick(), 250);
    void this.keepAwake(true);
    this.syncNativeTimerNotification();
    this.tick();
  }

  togglePause(): void {
    if (this.paused()) this.resume();
    else this.pause();
  }

  adjust(deltaMin: number): void {
    if (!this.running()) return;
    const deltaMs = deltaMin * 60_000;
    this.plannedMs = Math.max(60_000, this.plannedMs + deltaMs);
    this.adjusted = true;
    if (this.paused()) {
      this.pausedRemainingMs = Math.max(1000, this.pausedRemainingMs + deltaMs);
      this.remainingSec.set(Math.ceil(this.pausedRemainingMs / 1000));
      this.progressPct.set(
        this.plannedMs > 0
          ? Math.max(0, Math.min(100, (this.pausedRemainingMs / this.plannedMs) * 100))
          : 0,
      );
      return;
    }
    const now = Date.now();
    this.end = Math.max(now + 1000, this.end + deltaMs);
    this.syncNativeTimerNotification();
    this.tick();
  }

  async parkThought(rawTitle: string): Promise<TaskItem | null> {
    const created = await this.state.parkThought(rawTitle, 'parked');
    if (created) {
      this.parkedCount.update(n => n + 1);
    }
    return created;
  }

  stop(): void {
    if (!this.running()) return;
    this.finish('stopped');
  }

  private currentElapsedMs(): number {
    if (!this.running()) return 0;
    if (this.paused()) return this.accumulatedElapsedMs;
    return this.accumulatedElapsedMs + Math.max(0, Date.now() - this.segmentStartedAt);
  }

  private cancelSilently(): void {
    this.clearTicker();
    this.segmentStartedAt = 0;
    this.accumulatedElapsedMs = 0;
    this.pausedRemainingMs = 0;
    this.extendingSession = null;
    this.adjusted = false;
    this.running.set(false);
    this.paused.set(false);
    this.activeTaskId.set(null);
    this.activeSubtaskId.set(null);
    this.focusGoal.set('');
    this.parkedCount.set(0);
    this.pendingFocusTask.set(null);
    this.completionAlert.set(null);
    void this.keepAwake(false);
    void this.nativeIos.cancelFocusTimerNotification();
  }

  private startCountdown(opts: {
    kind: 'focus' | 'break';
    minutes: number;
    taskId: string | null;
    subtaskId: string | null;
    date: string;
    label: string;
    focusGoal: string;
    extendingSession: {
      id: string;
      date: string;
      baseMinutes: number;
      pomodoroNumber: number;
    } | null;
  }): void {
    if (this.state.settings().beep && typeof AudioContext !== 'undefined') {
      try {
        this.audio ??= new AudioContext();
        void this.audio.resume();
      } catch {
        this.audio = null;
      }
    }

    this.kind.set(opts.kind);
    this.activeTaskId.set(opts.taskId);
    this.activeSubtaskId.set(opts.subtaskId);
    this.label.set(opts.label);
    this.focusGoal.set(opts.focusGoal);
    this.parkedCount.set(0);
    this.paused.set(false);
    this.sessionDate = opts.date;
    this.plannedMs = opts.minutes * 60_000;
    this.accumulatedElapsedMs = 0;
    this.pausedRemainingMs = 0;
    this.segmentStartedAt = Date.now();
    this.end = this.segmentStartedAt + this.plannedMs;
    this.extendingSession = opts.extendingSession;
    this.adjusted = false;
    this.running.set(true);
    this.tick();

    this.clearTicker();
    this.ticker = setInterval(() => this.tick(), 250);
    void this.keepAwake(true);
    this.syncNativeTimerNotification();
  }

  private tick(): void {
    if (this.paused()) return;
    const rem = this.end - Date.now();
    const left = Math.ceil(rem / 1000);
    if (left <= 0) {
      this.finish('completed', rem);
      return;
    }
    this.remainingSec.set(left);
    this.progressPct.set(
      this.plannedMs > 0 ? Math.max(0, Math.min(100, (rem / this.plannedMs) * 100)) : 0,
    );
  }

  /** Single logging & immediate cloud sync path for both completion and manual Stop. */
  private finish(reason: 'completed' | 'stopped', _overshootMs = 0): void {
    const currentKind = this.kind();
    const taskId = this.activeTaskId();
    const subtaskId = this.activeSubtaskId();
    const currentLabel = this.label();
    const currentGoal = this.focusGoal();
    const displaySubject = currentGoal || currentLabel;
    const date = this.sessionDate || this.state.today();
    const elapsedMs = this.currentElapsedMs();
    const plannedMinutes = Math.max(1, Math.round(this.plannedMs / 60_000));
    const wasAdjusted = this.adjusted;
    const extending = this.extendingSession;

    this.clearTicker();
    this.segmentStartedAt = 0;
    this.accumulatedElapsedMs = 0;
    this.pausedRemainingMs = 0;
    this.extendingSession = null;
    this.adjusted = false;
    this.running.set(false);
    this.paused.set(false);
    this.activeTaskId.set(null);
    this.activeSubtaskId.set(null);
    this.focusGoal.set('');
    void this.keepAwake(false);
    void this.nativeIos.cancelFocusTimerNotification();

    const subtaskTitle =
      taskId && subtaskId
        ? this.state.tasks().find(t => t.id === taskId)?.subtasks.find(s => s.id === subtaskId)?.title
        : undefined;

    if (reason === 'completed') {
      this.playChime(currentKind);
      this.nativeIos.notifySuccess();
      try {
        navigator?.vibrate?.([200, 90, 200, 90, 250]);
      } catch {}

      const loggedMin = wasAdjusted
        ? Math.max(1, Math.round(elapsedMs / 60_000))
        : plannedMinutes;

      if (currentKind === 'focus' && extending) {
        const totalMinutes = extending.baseMinutes + loggedMin;
        const pomodoroNumber = extending.pomodoroNumber;
        const breakMin =
          this.completedFocusCount % 4 === 0 ? 15 : this.state.settings().breakMinutes;

        void this.extendAndSync(extending.date, extending.id, loggedMin);

        this.completionAlert.set({
          taskId,
          taskTitle: currentLabel,
          ...(currentGoal ? { focusGoal: currentGoal } : {}),
          sessionId: extending.id,
          sessionDate: extending.date,
          ...(subtaskId && subtaskTitle ? { subtaskId, subtaskTitle } : {}),
          pomodoroNumber,
          minutes: totalMinutes,
          breakMinutes: breakMin,
        });
        void this.sendNotification(
          `Pomodoro P${pomodoroNumber} complete!`,
          `${displaySubject} (${totalMinutes}m focused) — time for a ${breakMin}m break.`,
          'daily-planner-pomodoro',
        );
        this.toast.show(`Extended “${displaySubject}” (+${loggedMin}m · ${totalMinutes}m total).`, {
          label: `Start ${breakMin}m break`,
          run: () => this.startBreak(breakMin),
        });
        return;
      }

      const sessionId = makeSessionId();
      const pomodoroNumber =
        currentKind === 'focus' && taskId ? (this.state.pomodorosByTask()[taskId] ?? 0) + 1 : 1;

      void this.logAndSync(
        date,
        taskId,
        currentKind,
        loggedMin,
        true,
        currentKind === 'focus' ? currentGoal || undefined : undefined,
        sessionId,
      );

      if (currentKind === 'focus') {
        this.completedFocusCount += 1;
        const breakMin =
          this.completedFocusCount % 4 === 0 ? 15 : this.state.settings().breakMinutes;
        this.completionAlert.set({
          taskId,
          taskTitle: currentLabel,
          ...(currentGoal ? { focusGoal: currentGoal } : {}),
          sessionId,
          sessionDate: date,
          ...(subtaskId && subtaskTitle ? { subtaskId, subtaskTitle } : {}),
          pomodoroNumber,
          minutes: loggedMin,
          breakMinutes: breakMin,
        });
        void this.sendNotification(
          `Pomodoro P${pomodoroNumber} complete!`,
          `${displaySubject} (${loggedMin}m focused) — time for a ${breakMin}m break.`,
          'daily-planner-pomodoro',
        );
        this.toast.show(`${loggedMin}m focused on “${displaySubject}” (P${pomodoroNumber}).`, {
          label: `Start ${breakMin}m break`,
          run: () => this.startBreak(breakMin),
        });
      } else {
        void this.sendNotification(
          'Break complete!',
          'Ready for your next Pomodoro.',
          'daily-planner-break',
        );
        this.toast.show('Break finished. Ready for your next focus block.');
      }
      return;
    }

    // Manual Stop: log whole elapsed minutes if >= 1 minute has passed.
    const elapsedMin = Math.floor(elapsedMs / 60_000);
    if (currentKind === 'focus' && elapsedMin >= 1) {
      if (extending) {
        void this.extendAndSync(extending.date, extending.id, elapsedMin);
        this.toast.show(`Extended “${displaySubject}” by +${elapsedMin}m.`);
        return;
      }
      const earnedPomodoro = elapsedMin >= MIN_POMODORO_MINUTES;
      const pomodoroNumber =
        earnedPomodoro && taskId ? (this.state.pomodorosByTask()[taskId] ?? 0) + 1 : 0;
      void this.logAndSync(date, taskId, 'focus', elapsedMin, false, currentGoal || undefined);
      this.toast.show(
        earnedPomodoro
          ? `Logged ${elapsedMin}m on “${displaySubject}” (P${pomodoroNumber}).`
          : `Logged ${elapsedMin}m on “${displaySubject}”.`,
      );
    } else if (currentKind === 'break' && elapsedMin >= 1) {
      void this.logAndSync(date, null, 'break', elapsedMin, false);
      this.toast.show('Break ended.');
    } else {
      this.toast.show(currentKind === 'focus' ? 'Focus timer stopped.' : 'Break stopped.');
    }
  }

  private async logAndSync(
    date: string,
    taskId: string | null,
    kind: 'focus' | 'break',
    minutes: number,
    completed: boolean,
    focusGoal?: string,
    sessionId?: string,
  ): Promise<void> {
    await this.state.logSession(date, taskId, kind, minutes, completed, focusGoal, sessionId);
    this.cloudSync.flushIfDirty();
  }

  private async extendAndSync(date: string, sessionId: string, addMinutes: number): Promise<void> {
    const ok = await this.state.extendSession(date, sessionId, addMinutes);
    if (ok) {
      this.cloudSync.flushIfDirty();
    }
  }

  private syncNativeTimerNotification(): void {
    if (!this.nativeIos.isNative() || !this.running() || this.paused()) return;
    const isBreak = this.kind() === 'break';
    const subject = this.focusGoal() || this.label();
    const title = isBreak ? 'Break complete!' : 'Focus session complete!';
    const body = isBreak
      ? 'Ready for your next Pomodoro.'
      : `${subject} — time for a break.`;
    void this.nativeIos.scheduleFocusTimerNotification(this.end, title, body);
  }

  private async sendNotification(title: string, body: string, tag: string): Promise<void> {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    try {
      const reg = await navigator.serviceWorker?.getRegistration?.();
      if (reg?.showNotification) {
        await reg.showNotification(title, {
          body,
          tag,
          icon: 'icons/icon-192.png',
          requireInteraction: true,
        });
        return;
      }
      const n = new Notification(title, {
        body,
        tag,
        icon: 'icons/icon-192.png',
        requireInteraction: true,
      });
      n.onclick = () => {
        try {
          window.focus();
        } catch {}
        n.close();
      };
    } catch {}
  }

  private clearTicker(): void {
    if (this.ticker) {
      clearInterval(this.ticker);
      this.ticker = null;
    }
  }

  private playChime(kind: 'focus' | 'break'): void {
    if (!this.state.settings().beep || !this.audio) return;
    try {
      if (this.audio.state === 'suspended') {
        void this.audio.resume().catch(() => {});
      }
      const notes =
        kind === 'focus'
          ? [
              { freq: 523.25, at: 0, dur: 0.16 },
              { freq: 659.25, at: 0.18, dur: 0.16 },
              { freq: 783.99, at: 0.36, dur: 0.28 },
            ]
          : [
              { freq: 659.25, at: 0, dur: 0.18 },
              { freq: 523.25, at: 0.22, dur: 0.24 },
            ];
      for (const note of notes) {
        const osc = this.audio.createOscillator();
        const gain = this.audio.createGain();
        osc.frequency.value = note.freq;
        gain.gain.value = 0.22;
        osc.connect(gain).connect(this.audio.destination);
        osc.start(this.audio.currentTime + note.at);
        osc.stop(this.audio.currentTime + note.at + note.dur);
      }
    } catch {}
  }

  private async keepAwake(on: boolean): Promise<void> {
    try {
      if (on && !this.wake && navigator?.wakeLock) {
        this.wake = await navigator.wakeLock.request('screen');
        this.wake.addEventListener?.('release', () => {
          this.wake = null;
        });
      }
      if (!on && this.wake) {
        await this.wake.release();
        this.wake = null;
      }
    } catch {
      this.wake = null;
    }
  }
}
