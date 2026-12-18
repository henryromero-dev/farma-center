import { Component, inject, input } from '@angular/core';
import { FormArray, FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatError, MatFormField, MatLabel } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { MatOption, MatSelect } from '@angular/material/select';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { TranslocoService } from '@jsverse/transloco';
import { buildGroup } from './form-group';
import { LookupField } from './lookup-field';
import type { Field } from './model';

@Component({
  selector: 'app-form-fields',
  imports: [
    ReactiveFormsModule, MatFormField, MatLabel, MatError, MatInput, MatSelect, MatOption,
    MatSlideToggle, MatButton, MatIconButton, MatIcon, LookupField,
  ],
  template: `
    <div class="form-grid" [formGroup]="group()">
      @for (field of fields(); track field.key) {
        @switch (field.type) {
          @case ('hidden') {}
          @case ('lines') {
            <fieldset class="form-lines">
              <legend class="form-lines__legend">{{ label(field) }}</legend>
              @for (line of lines(field).controls; track line; let index = $index) {
                <div class="form-lines__item">
                  <app-form-fields [fields]="field.fields!" [group]="asGroup(line)" [root]="root()" />
                  <button
                    matIconButton
                    type="button"
                    class="tone--danger"
                    [attr.aria-label]="t('actions.remove_line')"
                    [disabled]="lines(field).length === 1"
                    (click)="lines(field).removeAt(index)"
                  >
                    <mat-icon>close</mat-icon>
                  </button>
                </div>
              }
              <button matButton="outlined" type="button" (click)="add(field)">{{ t('actions.add_line') }}</button>
            </fieldset>
          }
          @case ('lookup') {
            <app-lookup-field
              [field]="field"
              [control]="control(field)"
              [root]="root()"
              [label]="label(field)"
              [error]="t('messages.required')"
            />
          }
          @case ('boolean') {
            <mat-slide-toggle [formControlName]="field.key">{{ label(field) }}</mat-slide-toggle>
          }
          @default {
            <mat-form-field [class.form-grid__wide]="field.type === 'textarea' || field.type === 'multiselect'">
              <mat-label>{{ label(field) }}</mat-label>
              @if (field.type === 'select' || field.type === 'multiselect') {
                <mat-select [formControlName]="field.key" [multiple]="field.type === 'multiselect'">
                  @for (option of field.options; track option) {
                    <mat-option [value]="option">{{ t('enums.' + option) }}</mat-option>
                  }
                </mat-select>
              } @else if (field.type === 'textarea') {
                <textarea matInput rows="3" [formControlName]="field.key"></textarea>
              } @else {
                <input
                  matInput
                  [type]="inputType(field)"
                  [readonly]="field.readonly"
                  [attr.inputmode]="field.type === 'decimal' ? 'decimal' : null"
                  [formControlName]="field.key"
                />
              }
              <mat-error>{{ errorFor(field) }}</mat-error>
            </mat-form-field>
          }
        }
      }
    </div>
  `,
})
export class FormFields {
  private readonly transloco = inject(TranslocoService);

  readonly fields = input.required<Field[]>();
  readonly group = input.required<FormGroup>();
  readonly root = input.required<FormGroup>();

  protected readonly t = (key: string) => this.transloco.translate(key);
  protected readonly label = (field: Field) => this.t(`fields.${field.label ?? field.key}`);
  protected readonly lines = (field: Field) => this.group().get(field.key) as FormArray;
  protected readonly control = (field: Field) => this.group().get(field.key) as FormControl;
  protected readonly asGroup = (control: unknown) => control as FormGroup;
  protected readonly inputType = (field: Field) =>
    ({ email: 'email', password: 'password', date: 'date' })[field.type as string] ?? 'text';

  protected add(field: Field) {
    this.lines(field).push(buildGroup(field.fields!));
  }

  protected errorFor(field: Field) {
    const errors = this.control(field).errors;
    if (errors?.['required']) return this.t('messages.required');
    if (errors?.['minlength']) return this.t('messages.short_password');
    return this.t('messages.invalid');
  }
}
