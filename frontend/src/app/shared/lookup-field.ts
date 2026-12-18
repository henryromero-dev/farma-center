import { Component, computed, DestroyRef, inject, input, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup } from '@angular/forms';
import { MatAutocomplete, MatAutocompleteTrigger, MatOption } from '@angular/material/autocomplete';
import { MatError, MatFormField, MatLabel } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { ApiService, type Row } from '../core/api/api.service';
import type { Field, Values } from './model';

/** Searchable reference picker: the control holds the id, the input shows the label. */
@Component({
  selector: 'app-lookup-field',
  imports: [MatFormField, MatLabel, MatError, MatInput, MatAutocomplete, MatAutocompleteTrigger, MatOption],
  template: `
    <mat-form-field class="full-width">
      <mat-label>{{ label() }}</mat-label>
      <input
        #box
        matInput
        [matAutocomplete]="list"
        [value]="text()"
        [readonly]="field().readonly"
        [attr.aria-required]="field().required"
        (input)="search(box.value)"
        (blur)="settle()"
      />
      <mat-autocomplete #list="matAutocomplete" (optionSelected)="pick($event.option.value)">
        @for (option of filtered(); track option.value) {
          <mat-option [value]="option.value">{{ option.label }}</mat-option>
        }
      </mat-autocomplete>
    </mat-form-field>
    @if (control().touched && control().invalid) {
      <mat-error>{{ error() }}</mat-error>
    }
  `,
})
export class LookupField implements OnInit {
  private readonly api = inject(ApiService);
  private readonly destroy = inject(DestroyRef);

  readonly field = input.required<Field>();
  readonly control = input.required<FormControl>();
  readonly root = input.required<FormGroup>();
  readonly label = input.required<string>();
  readonly error = input('');

  private readonly options = signal<{ value: string; label: string }[]>([]);
  private readonly term = signal<string | null>(null);
  private readonly selected = signal('');
  private query = '';

  protected readonly filtered = computed(() => {
    const term = this.term()?.toLowerCase() ?? '';
    return this.options().filter((o) => o.label.toLowerCase().includes(term)).slice(0, 50);
  });
  protected readonly text = computed(
    () => this.term() ?? this.options().find((o) => o.value === this.selected())?.label ?? '',
  );

  ngOnInit() {
    this.selected.set(this.control().value ?? '');
    this.root()
      .valueChanges.pipe(takeUntilDestroyed(this.destroy))
      .subscribe(() => void this.load());
    void this.load();
  }

  private async load() {
    const lookup = this.field().lookup!;
    const params = lookup.params ? lookup.params(this.root().getRawValue() as Values) : {};
    const query = JSON.stringify(params);
    if (query === this.query) return;
    this.query = query;
    const rows = params ? await this.api.all<Row>(lookup.path, params) : [];
    this.options.set(rows.filter(lookup.filter ?? (() => true)).map((row) => ({ value: lookup.value?.(row) ?? row.id, label: lookup.label(row) })));
  }

  protected search(term: string) {
    this.term.set(term);
    if (!term) this.pick('');
  }

  protected pick(value: string) {
    this.selected.set(value);
    this.term.set(null);
    this.control().setValue(value);
  }

  protected settle() {
    this.control().markAsTouched();
    // Discards text that was typed but never picked from the list.
    setTimeout(() => this.term.set(null), 200);
  }
}
