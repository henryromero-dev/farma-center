import { Service, signal } from '@angular/core';

/** Open screens. Their components stay alive, so a half-made sale survives navigation. */
@Service()
export class TabsStore {
  readonly tabs = signal<string[]>([]);
  readonly active = signal('');

  open(id: string) {
    if (!this.tabs().includes(id)) this.tabs.update((tabs) => [...tabs, id]);
    this.active.set(id);
  }

  /** Returns the tab that should be shown after closing. */
  close(id: string): string {
    const tabs = this.tabs();
    const index = tabs.indexOf(id);
    const rest = tabs.filter((t) => t !== id);
    this.tabs.set(rest);
    if (this.active() === id) this.active.set(rest[Math.min(index, rest.length - 1)] ?? '');
    return this.active();
  }

  reset() {
    this.tabs.set([]);
    this.active.set('');
  }
}
