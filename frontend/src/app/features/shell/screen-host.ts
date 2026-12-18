import { NgComponentOutlet } from '@angular/common';
import { Component, computed, input, OnInit, signal } from '@angular/core';
import { MatProgressBar } from '@angular/material/progress-bar';
import { screenById, type Loaded } from '../../core/workspace/screens';

@Component({
  selector: 'app-screen-host',
  imports: [NgComponentOutlet, MatProgressBar],
  template: `
    @if (loaded(); as screen) {
      <ng-container *ngComponentOutlet="screen.component; inputs: inputs()" />
    } @else {
      <mat-progress-bar mode="indeterminate" aria-label="Loading" />
    }
  `,
})
export class ScreenHost implements OnInit {
  readonly screenId = input.required<string>();
  readonly active = input(false);

  protected readonly loaded = signal<Loaded | null>(null);
  protected readonly inputs = computed(() => ({ ...this.loaded()?.inputs, active: this.active() }));

  async ngOnInit() {
    this.loaded.set(await screenById(this.screenId())!.load());
  }
}
