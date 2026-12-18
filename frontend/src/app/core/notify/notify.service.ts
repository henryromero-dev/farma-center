import { Service, signal } from '@angular/core';

export interface Notice {
  id: number;
  tone: 'success' | 'error';
  message: string;
  duration: number;
}

@Service()
export class NotifyService {
  private sequence = 0;
  readonly notices = signal<Notice[]>([]);

  success(message: string) {
    this.push('success', message, 3500);
  }

  error(message: string) {
    this.push('error', message, 7000);
  }

  dismiss(id: number) {
    this.notices.update((list) => list.filter((n) => n.id !== id));
  }

  private push(tone: Notice['tone'], message: string, duration: number) {
    const id = ++this.sequence;
    this.notices.update((list) => [...list.slice(-2), { id, tone, message, duration }]);
    setTimeout(() => this.dismiss(id), duration);
  }
}
