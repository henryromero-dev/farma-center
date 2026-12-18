import { FormArray, FormControl, FormGroup, Validators, type ValidatorFn } from '@angular/forms';
import type { Field, Values } from './model';
import { toControlValue } from './values';

function validators(field: Field): ValidatorFn[] {
  const rules: ValidatorFn[] = [];
  if (field.required) rules.push(Validators.required);
  if (field.type === 'email') rules.push(Validators.email);
  if (field.type === 'password') rules.push(Validators.minLength(10));
  if (field.type === 'decimal') rules.push(Validators.pattern(/^-?\d+(\.\d{1,4})?$/));
  if (field.type === 'integer') rules.push(Validators.pattern(/^\d+$/));
  return rules;
}

export function buildGroup(fields: Field[], value: Values = {}): FormGroup {
  const controls: Record<string, FormControl | FormArray> = {};
  for (const field of fields) {
    if (field.type === 'lines') {
      const rows = (value[field.key] as Values[] | undefined) ?? [{}];
      controls[field.key] = new FormArray(rows.map((row) => buildGroup(field.fields!, row)));
    } else {
      controls[field.key] = new FormControl(toControlValue(field, value[field.key]), validators(field));
    }
  }
  return new FormGroup(controls);
}
