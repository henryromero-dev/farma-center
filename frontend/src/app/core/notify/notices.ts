import { afterRenderEffect, Component, ElementRef, inject, viewChild } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { TranslocoService } from '@jsverse/transloco';
import { NotifyService } from './notify.service';

@Component({
  selector: 'app-notices',
  imports: [MatIcon],
  template: `
    <div #stack class="notices" popover="manual" aria-live="polite">
      @for (notice of notify.notices(); track notice.id) {
        <div class="notice" [class]="'notice notice--' + notice.tone" [attr.role]="notice.tone === 'error' ? 'alert' : 'status'">
          <button type="button" class="notice__close" [attr.aria-label]="t('actions.close')" (click)="notify.dismiss(notice.id)">
            <mat-icon>close</mat-icon>
          </button>
          <span class="notice__seal"><mat-icon class="notice__icon">{{ notice.tone === 'success' ? 'check' : 'priority_high' }}</mat-icon></span>
          <p class="notice__title">{{ t('messages.' + notice.tone) }}</p>
          <p class="notice__message">{{ notice.message }}</p>
          <span class="notice__timer" [style.animation-duration.ms]="notice.duration"></span>
        </div>
      }
    </div>
  `,
})
export class Notices {
  protected readonly notify = inject(NotifyService);
  private readonly transloco = inject(TranslocoService);
  private readonly stack = viewChild.required<ElementRef<HTMLElement>>('stack');

  protected readonly t = (key: string) => this.transloco.translate(key);

  constructor() {
    // Dialogs live in the browser's top layer; showing again puts the notices above them.
    afterRenderEffect(() => {
      const element = this.stack().nativeElement;
      const count = this.notify.notices().length;
      if (!element.showPopover) return;
      if (element.matches(':popover-open')) element.hidePopover();
      if (count) element.showPopover();
    });
  }
}
