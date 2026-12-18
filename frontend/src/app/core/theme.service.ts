import { DOCUMENT, inject, Service, signal } from '@angular/core';

export const THEMES = ['light', 'dark', 'graphite', 'plum'] as const;
export type Theme = (typeof THEMES)[number];

@Service()
export class ThemeService {
  private readonly root = inject(DOCUMENT).documentElement;
  readonly theme = signal<Theme>('light');

  constructor() {
    const stored = localStorage.getItem('theme') as Theme | null;
    this.use(stored && THEMES.includes(stored) ? stored : 'light');
  }

  use(theme: Theme) {
    this.theme.set(theme);
    this.root.dataset['theme'] = theme;
    localStorage.setItem('theme', theme);
  }
}
