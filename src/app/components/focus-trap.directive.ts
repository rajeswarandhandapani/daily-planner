import { DestroyRef, Directive, ElementRef, inject } from '@angular/core';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keeps Tab focus inside an open dialog and returns focus to the control that opened it.
 * Used instead of native <dialog> so toasts (and their Undo button) stay above the dialog.
 */
@Directive({
  selector: '[dpFocusTrap]',
  standalone: true,
  host: { tabindex: '-1', '(keydown.tab)': 'onTab($event)', '(keydown.shift.tab)': 'onTab($event)' },
})
export class FocusTrapDirective {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly opener =
    typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null);

  constructor() {
    // Dialogs with a preferred field focus it themselves; otherwise start on the dialog.
    const timer = setTimeout(() => {
      if (!this.host.contains(document.activeElement)) this.host.focus({ preventScroll: true });
    }, 30);

    inject(DestroyRef).onDestroy(() => {
      clearTimeout(timer);
      const opener = this.opener;
      setTimeout(() => {
        const active = document.activeElement;
        if (active && active !== document.body) return;
        if (opener?.isConnected) opener.focus({ preventScroll: true });
      }, 0);
    });
  }

  onTab(event: Event): void {
    const items = [...this.host.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      el => !el.classList.contains('modal-backdrop') && el.getClientRects().length > 0,
    );
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if ((event as KeyboardEvent).shiftKey) {
      if (active === first || active === this.host) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
