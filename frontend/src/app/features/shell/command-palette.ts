import { Component, computed, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogContent, MatDialogRef } from '@angular/material/dialog';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { MatListItemIcon, MatListItem, MatListItemTitle, MatNavList } from '@angular/material/list';
import { TranslocoService } from '@jsverse/transloco';
import type { Screen } from '../../core/workspace/screens';

@Component({
  imports: [MatDialogContent, MatFormField, MatLabel, MatInput, MatNavList, MatListItem, MatListItemIcon, MatListItemTitle, MatIcon],
  template: `
    <mat-dialog-content>
      <mat-form-field class="full-width" subscriptSizing="dynamic">
        <mat-label>{{ t('actions.go_to') }}</mat-label>
        <input #box matInput cdkFocusInitial (input)="term.set(box.value)" (keydown.enter)="choose(results()[0])" />
      </mat-form-field>
      <mat-nav-list>
        @for (screen of results(); track screen.id) {
          <button mat-list-item type="button" (click)="choose(screen)">
            <mat-icon matListItemIcon>{{ screen.icon }}</mat-icon>
            <span matListItemTitle>{{ t('screens.' + screen.id) }}</span>
          </button>
        }
      </mat-nav-list>
    </mat-dialog-content>
  `,
})
export class CommandPalette {
  private readonly transloco = inject(TranslocoService);
  private readonly ref = inject(MatDialogRef);
  private readonly screens = inject<Screen[]>(MAT_DIALOG_DATA);

  protected readonly term = signal('');
  protected readonly t = (key: string) => this.transloco.translate(key);
  protected readonly results = computed(() => {
    const term = this.term().toLowerCase();
    return this.screens.filter((s) => this.t(`screens.${s.id}`).toLowerCase().includes(term));
  });

  protected choose(screen?: Screen) {
    if (screen) this.ref.close(screen.id);
  }
}
