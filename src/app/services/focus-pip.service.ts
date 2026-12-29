import { DestroyRef, Injectable, effect, inject, signal } from '@angular/core';
import { MAX_TITLE_LEN } from '../domain/models';
import { FocusTimerService } from './focus-timer.service';
import { PlannerStateService } from './planner-state.service';

interface DocumentPictureInPictureApi {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
}

interface PipDomRefs {
  win: Window;
  runningView: HTMLElement;
  kindBadge: HTMLElement;
  runningTitle: HTMLElement;
  countdown: HTMLElement;
  progressFill: HTMLElement;
  pauseBtn: HTMLButtonElement;
  parkInput: HTMLInputElement;
  completeView: HTMLElement;
  completeBadge: HTMLElement;
  completeMinutes: HTMLElement;
  completeHeading: HTMLElement;
  completeTask: HTMLElement;
  breakBtn: HTMLButtonElement;
  nextBtn: HTMLButtonElement;
  flowBtn: HTMLButtonElement;
  stepDoneBtn: HTMLButtonElement;
  doneBtn: HTMLButtonElement;
}

const PIP_CSS = `
  *, *::before, *::after { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; }
  body {
    font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    background: var(--pip-bg, #1f242d);
    color: var(--pip-fg, #f3f4f6);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    user-select: none;
  }
  .pip-shell {
    position: relative;
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 10px 12px 12px;
    gap: 6px;
    min-height: 0;
  }
  .pip-view[hidden] { display: none !important; }
  .pip-view {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    flex: 1;
    gap: 6px;
    min-height: 0;
  }
  .pip-top {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .pip-pill {
    flex: none;
    font-size: 11px;
    font-weight: 700;
    line-height: 1;
    padding: 3px 7px;
    border-radius: 999px;
    background: var(--pip-accent, #4f46e5);
    color: var(--pip-on-accent, #fff);
  }
  .pip-pill-muted {
    background: color-mix(in srgb, var(--pip-fg, #f3f4f6) 14%, transparent);
    color: var(--pip-fg, #f3f4f6);
  }
  .pip-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
    font-weight: 600;
    opacity: 0.92;
  }
  .pip-close {
    flex: none;
    margin-left: auto;
    width: 22px;
    height: 22px;
    border-radius: 6px;
    border: 1px solid color-mix(in srgb, var(--pip-fg, #f3f4f6) 24%, transparent);
    background: transparent;
    color: inherit;
    font-size: 14px;
    line-height: 1;
    cursor: pointer;
    display: grid;
    place-items: center;
  }
  .pip-close:hover {
    background: color-mix(in srgb, var(--pip-fg, #f3f4f6) 14%, transparent);
  }
  .pip-main {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .pip-time {
    font-size: 28px;
    font-weight: 800;
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
    line-height: 1.05;
  }
  .pip-controls {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  .pip-btn {
    border: 1px solid color-mix(in srgb, var(--pip-fg, #f3f4f6) 28%, transparent);
    background: transparent;
    color: inherit;
    border-radius: 6px;
    padding: 4px 8px;
    font-size: 11px;
    font-weight: 600;
    line-height: 1.2;
    cursor: pointer;
    white-space: nowrap;
  }
  .pip-btn:hover {
    background: color-mix(in srgb, var(--pip-fg, #f3f4f6) 12%, transparent);
  }
  .pip-btn-primary {
    background: var(--pip-accent, #4f46e5);
    border-color: var(--pip-accent, #4f46e5);
    color: var(--pip-on-accent, #fff);
  }
  .pip-btn-primary:hover { filter: brightness(1.08); }
  .pip-btn-danger {
    color: #fca5a5;
    border-color: color-mix(in srgb, #f87171 50%, transparent);
  }
  .pip-heading {
    margin: 0;
    font-size: 13px;
    font-weight: 700;
    line-height: 1.2;
  }
  .pip-park {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
  }
  .pip-park-input {
    flex: 1;
    min-width: 0;
    height: 24px;
    padding: 0 8px;
    border-radius: 6px;
    font-size: 11px;
    background: color-mix(in srgb, var(--pip-fg, #f3f4f6) 10%, transparent);
    color: inherit;
    border: 1px solid color-mix(in srgb, var(--pip-fg, #f3f4f6) 24%, transparent);
    outline: none;
  }
  .pip-park-input::placeholder {
    color: color-mix(in srgb, var(--pip-fg, #f3f4f6) 55%, transparent);
  }
  .pip-park-input:focus {
    border-color: var(--pip-accent, #4f46e5);
  }
  .pip-track {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 4px;
    background: color-mix(in srgb, var(--pip-fg, #f3f4f6) 18%, transparent);
  }
  .pip-fill {
    display: block;
    height: 100%;
    background: var(--pip-success, #36d399);
    transition: width 0.25s linear;
  }
`;

function getPipApi(): DocumentPictureInPictureApi | null {
  if (typeof window === 'undefined') return null;
  const api = (window as unknown as { documentPictureInPicture?: DocumentPictureInPictureApi })
    .documentPictureInPicture;
  return api && typeof api.requestWindow === 'function' ? api : null;
}

@Injectable({ providedIn: 'root' })
export class FocusPipService {
  private readonly destroyRef = inject(DestroyRef);
  private readonly timer = inject(FocusTimerService);
  private readonly state = inject(PlannerStateService);

  readonly supported = getPipApi() !== null;
  readonly isOpen = signal(false);

  private pipWindow: Window | null = null;
  private dom: PipDomRefs | null = null;

  constructor() {
    effect(() => {
      const running = this.timer.running();
      const paused = this.timer.paused();
      const kind = this.timer.kind();
      const label = this.timer.label();
      const focusGoal = this.timer.focusGoal();
      const displayTarget = kind === 'break' ? label : (focusGoal || label);
      const formattedTime = this.timer.formattedTime();
      const progressPct = this.timer.progressPct();
      const alert = this.timer.completionAlert();
      const tasks = this.state.tasks();

      const win = this.pipWindow;
      const dom = this.dom;
      if (!win || !dom || win.closed) {
        if (this.isOpen()) this.clearRefs();
        return;
      }

      if (running) {
        dom.runningView.hidden = false;
        dom.completeView.hidden = true;
        dom.kindBadge.textContent = paused ? 'Paused' : (kind === 'break' ? 'Break' : 'Focus');
        dom.pauseBtn.textContent = paused ? 'Resume' : 'Pause';
        dom.runningTitle.textContent = displayTarget;
        dom.runningTitle.title =
          kind === 'focus' && focusGoal && focusGoal !== label ? `${focusGoal} — ${label}` : displayTarget;
        dom.countdown.textContent = formattedTime;
        dom.progressFill.style.width = `${progressPct}%`;
        win.document.title = `${formattedTime} · ${kind === 'break' ? 'Break' : displayTarget}`;
        return;
      }

      if (alert) {
        dom.runningView.hidden = true;
        dom.completeView.hidden = false;
        dom.completeBadge.textContent = `P${alert.pomodoroNumber}`;
        dom.completeMinutes.textContent = `${alert.minutes}m`;
        dom.completeHeading.textContent = `Pomodoro P${alert.pomodoroNumber} complete!`;
        const completeSubject = alert.focusGoal || alert.taskTitle;
        dom.completeTask.textContent = completeSubject;
        dom.completeTask.title =
          alert.focusGoal && alert.focusGoal !== alert.taskTitle
            ? `${alert.focusGoal} — ${alert.taskTitle}`
            : alert.taskTitle;
        dom.breakBtn.textContent = `Start ${alert.breakMinutes}m break`;
        dom.nextBtn.textContent = `Start P${alert.pomodoroNumber + 1}`;
        const task = alert.taskId ? tasks.find(t => t.id === alert.taskId) : undefined;
        const canContinue = Boolean(task && !task.done);
        const hasOpenStep = Boolean(
          alert.subtaskId && task?.subtasks.some(s => s.id === alert.subtaskId && !s.done),
        );
        dom.nextBtn.hidden = !canContinue;
        dom.flowBtn.hidden = !canContinue;
        dom.doneBtn.hidden = !canContinue;
        dom.stepDoneBtn.hidden = !hasOpenStep;
        win.document.title = `Pomodoro P${alert.pomodoroNumber} complete!`;
        return;
      }

      this.close();
    });

    this.destroyRef.onDestroy(() => {
      this.close();
    });
  }

  async toggle(): Promise<void> {
    if (this.isOpen()) {
      this.close();
    } else {
      await this.open();
    }
  }

  async open(): Promise<void> {
    const api = getPipApi();
    if (!api) return;

    if (this.pipWindow && !this.pipWindow.closed) {
      try {
        this.pipWindow.focus();
      } catch {}
      return;
    }

    let win: Window;
    try {
      win = await api.requestWindow({ width: 320, height: 178 });
    } catch {
      return;
    }

    this.pipWindow = win;
    this.dom = this.buildDom(win);
    win.addEventListener(
      'pagehide',
      () => {
        if (this.pipWindow === win) {
          this.clearRefs();
        }
      },
      { once: true },
    );
    this.isOpen.set(true);
    this.syncNow();
  }

  close(): void {
    const win = this.pipWindow;
    this.clearRefs();
    if (win && !win.closed) {
      try {
        win.close();
      } catch {}
    }
  }

  private clearRefs(): void {
    this.pipWindow = null;
    this.dom = null;
    this.isOpen.set(false);
  }

  private syncNow(): void {
    const dom = this.dom;
    const win = this.pipWindow;
    if (!dom || !win || win.closed) return;

    if (this.timer.running()) {
      const paused = this.timer.paused();
      const kind = this.timer.kind();
      const label = this.timer.label();
      const focusGoal = this.timer.focusGoal();
      const displayTarget = kind === 'break' ? label : (focusGoal || label);
      const formatted = this.timer.formattedTime();
      dom.runningView.hidden = false;
      dom.completeView.hidden = true;
      dom.kindBadge.textContent = paused ? 'Paused' : (kind === 'break' ? 'Break' : 'Focus');
      dom.pauseBtn.textContent = paused ? 'Resume' : 'Pause';
      dom.runningTitle.textContent = displayTarget;
      dom.runningTitle.title =
        kind === 'focus' && focusGoal && focusGoal !== label ? `${focusGoal} — ${label}` : displayTarget;
      dom.countdown.textContent = formatted;
      dom.progressFill.style.width = `${this.timer.progressPct()}%`;
      win.document.title = `${formatted} · ${kind === 'break' ? 'Break' : displayTarget}`;
      return;
    }

    const alert = this.timer.completionAlert();
    if (alert) {
      dom.runningView.hidden = true;
      dom.completeView.hidden = false;
      dom.completeBadge.textContent = `P${alert.pomodoroNumber}`;
      dom.completeMinutes.textContent = `${alert.minutes}m`;
      dom.completeHeading.textContent = `Pomodoro P${alert.pomodoroNumber} complete!`;
      const completeSubject = alert.focusGoal || alert.taskTitle;
      dom.completeTask.textContent = completeSubject;
      dom.completeTask.title =
        alert.focusGoal && alert.focusGoal !== alert.taskTitle
          ? `${alert.focusGoal} — ${alert.taskTitle}`
          : alert.taskTitle;
      dom.breakBtn.textContent = `Start ${alert.breakMinutes}m break`;
      dom.nextBtn.textContent = `Start P${alert.pomodoroNumber + 1}`;
      const task = alert.taskId ? this.state.tasks().find(t => t.id === alert.taskId) : undefined;
      const canContinue = Boolean(task && !task.done);
      const hasOpenStep = Boolean(
        alert.subtaskId && task?.subtasks.some(s => s.id === alert.subtaskId && !s.done),
      );
      dom.nextBtn.hidden = !canContinue;
      dom.flowBtn.hidden = !canContinue;
      dom.doneBtn.hidden = !canContinue;
      dom.stepDoneBtn.hidden = !hasOpenStep;
      win.document.title = `Pomodoro P${alert.pomodoroNumber} complete!`;
    }
  }

  private applyHostColors(doc: Document): void {
    if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return;
    try {
      const rootStyle = getComputedStyle(document.documentElement);
      const bodyStyle = getComputedStyle(document.body);
      const accent = rootStyle.getPropertyValue('--color-primary').trim();
      const onAccent = rootStyle.getPropertyValue('--color-primary-content').trim();
      const success = rootStyle.getPropertyValue('--color-success').trim();
      const bg = bodyStyle.backgroundColor;
      const fg = bodyStyle.color;
      if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
        doc.documentElement.style.setProperty('--pip-bg', bg);
      }
      if (fg) doc.documentElement.style.setProperty('--pip-fg', fg);
      if (accent) doc.documentElement.style.setProperty('--pip-accent', accent);
      if (onAccent) doc.documentElement.style.setProperty('--pip-on-accent', onAccent);
      if (success) doc.documentElement.style.setProperty('--pip-success', success);
    } catch {}
  }

  private buildDom(win: Window): PipDomRefs {
    const doc = win.document;
    doc.head.textContent = '';
    doc.body.textContent = '';

    const style = doc.createElement('style');
    style.textContent = PIP_CSS;
    doc.head.appendChild(style);
    this.applyHostColors(doc);

    const makeBtn = (
      text: string,
      className: string,
      onClick: () => void,
      attrs: Record<string, string> = {},
    ): HTMLButtonElement => {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = className;
      btn.textContent = text;
      for (const [k, v] of Object.entries(attrs)) {
        btn.setAttribute(k, v);
      }
      btn.addEventListener('click', onClick);
      return btn;
    };

    const shell = doc.createElement('div');
    shell.className = 'pip-shell';

    // Running view
    const runningView = doc.createElement('div');
    runningView.className = 'pip-view';
    runningView.setAttribute('data-pip-running', '');

    const runTop = doc.createElement('div');
    runTop.className = 'pip-top';
    const kindBadge = doc.createElement('span');
    kindBadge.className = 'pip-pill';
    const runningTitle = doc.createElement('span');
    runningTitle.className = 'pip-title';
    const closeRunBtn = makeBtn('×', 'pip-close', () => this.close(), {
      'aria-label': 'Close mini timer',
      'data-pip-close': '',
      title: 'Close mini timer',
    });
    runTop.append(kindBadge, runningTitle, closeRunBtn);

    const runMain = doc.createElement('div');
    runMain.className = 'pip-main';
    const countdown = doc.createElement('b');
    countdown.className = 'pip-time';
    countdown.setAttribute('data-pip-time', '');

    const runControls = doc.createElement('div');
    runControls.className = 'pip-controls';
    const pauseBtn = makeBtn('Pause', 'pip-btn', () => this.timer.togglePause(), {
      'data-pip-pause': '',
    });
    runControls.append(
      makeBtn('−5', 'pip-btn', () => this.timer.adjust(-5), { 'aria-label': '5 minutes less' }),
      makeBtn('+5', 'pip-btn', () => this.timer.adjust(5), { 'aria-label': '5 minutes more' }),
      pauseBtn,
      makeBtn('Stop', 'pip-btn pip-btn-danger', () => this.timer.stop()),
    );
    runMain.append(countdown, runControls);

    const track = doc.createElement('div');
    track.className = 'pip-track';
    track.setAttribute('aria-hidden', 'true');
    const progressFill = doc.createElement('i');
    progressFill.className = 'pip-fill';
    track.appendChild(progressFill);

    const parkForm = doc.createElement('form');
    parkForm.className = 'pip-park';
    parkForm.setAttribute('data-pip-park-form', '');
    const parkInput = doc.createElement('input');
    parkInput.type = 'text';
    parkInput.className = 'pip-park-input';
    parkInput.maxLength = MAX_TITLE_LEN;
    parkInput.placeholder = 'Park thought → Bucket…';
    parkInput.setAttribute('aria-label', 'Park a distracting thought');
    parkInput.setAttribute('data-pip-park-input', '');

    let parkFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
    let parkBtn!: HTMLButtonElement;
    const submitPark = async (): Promise<void> => {
      const created = await this.timer.parkThought(parkInput.value);
      if (!created) return;
      parkInput.value = '';
      parkBtn.textContent = 'Parked ✓';
      if (parkFeedbackTimer) clearTimeout(parkFeedbackTimer);
      parkFeedbackTimer = setTimeout(() => {
        parkFeedbackTimer = null;
        parkBtn.textContent = 'Park';
      }, 1500);
    };
    parkBtn = makeBtn('Park', 'pip-btn', () => void submitPark(), {
      'data-pip-park-submit': '',
    });
    parkForm.addEventListener('submit', e => {
      e.preventDefault();
      void submitPark();
    });
    parkForm.append(parkInput, parkBtn);

    runningView.append(runTop, runMain, parkForm, track);

    // Completion view
    const completeView = doc.createElement('div');
    completeView.className = 'pip-view';
    completeView.hidden = true;
    completeView.setAttribute('data-pip-complete', '');

    const compTop = doc.createElement('div');
    compTop.className = 'pip-top';
    const completeBadge = doc.createElement('span');
    completeBadge.className = 'pip-pill';
    const completeMinutes = doc.createElement('span');
    completeMinutes.className = 'pip-pill pip-pill-muted';
    const completeTask = doc.createElement('span');
    completeTask.className = 'pip-title';
    const closeCompBtn = makeBtn('×', 'pip-close', () => this.close(), {
      'aria-label': 'Close mini timer',
      'data-pip-close-complete': '',
      title: 'Close mini timer',
    });
    compTop.append(completeBadge, completeMinutes, completeTask, closeCompBtn);

    const completeHeading = doc.createElement('p');
    completeHeading.className = 'pip-heading';

    const compControls = doc.createElement('div');
    compControls.className = 'pip-controls';
    const breakBtn = makeBtn('Start break', 'pip-btn pip-btn-primary', () => {
      const alert = this.timer.completionAlert();
      if (alert) this.timer.startBreakFromAlert(alert.breakMinutes);
    });
    const nextBtn = makeBtn('Start next', 'pip-btn', () => this.timer.startNextPomodoroFromAlert());
    const flowBtn = makeBtn('+10m Flow', 'pip-btn', () => this.timer.keepFlowingFromAlert(10), {
      'data-pip-flow': '',
    });
    const stepDoneBtn = makeBtn('✓ Step', 'pip-btn', () => void this.timer.completeSubtaskFromAlert(), {
      'data-pip-step-done': '',
    });
    const doneBtn = makeBtn('Mark done', 'pip-btn', () => this.timer.markTaskDoneFromAlert());
    const compDismissBtn = makeBtn('Close', 'pip-btn', () => this.close());
    compControls.append(compDismissBtn, stepDoneBtn, doneBtn, flowBtn, nextBtn, breakBtn);

    completeView.append(compTop, completeHeading, compControls);

    shell.append(runningView, completeView);
    doc.body.appendChild(shell);

    return {
      win,
      runningView,
      kindBadge,
      runningTitle,
      countdown,
      progressFill,
      pauseBtn,
      parkInput,
      completeView,
      completeBadge,
      completeMinutes,
      completeHeading,
      completeTask,
      breakBtn,
      nextBtn,
      flowBtn,
      stepDoneBtn,
      doneBtn,
    };
  }
}
