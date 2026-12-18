import { Component, computed, effect, inject, input, OnDestroy, untracked, viewChildren } from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatDivider } from '@angular/material/divider';
import { MatIcon } from '@angular/material/icon';
import { MatMenu, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { THEMES, ThemeService } from '../../core/theme.service';
import { MENUS, SCREENS, screenById, type Screen } from '../../core/workspace/screens';
import { TabsStore } from '../../core/workspace/tabs.store';
import { CommandPalette } from './command-palette';
import { ScreenHost } from './screen-host';

@Component({
  selector: 'app-shell',
  imports: [MatButton, MatIconButton, MatIcon, MatMenu, MatMenuItem, MatMenuTrigger, MatDivider, ScreenHost],
  templateUrl: './shell.html',
  styleUrl: './shell.scss',
  host: { '(document:keydown)': 'shortcut($event)' },
})
export class Shell implements OnDestroy {
  protected readonly auth = inject(AuthStore);
  protected readonly tabs = inject(TabsStore);
  protected readonly themes = inject(ThemeService);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly transloco = inject(TranslocoService);

  /** Route parameter. */
  readonly screen = input('home');

  private readonly triggers = viewChildren<MatMenuTrigger>('menuTrigger');
  protected readonly allThemes = THEMES;
  protected readonly t = (key: string) => this.transloco.translate(key);
  protected readonly icon = (id: string) => screenById(id)?.icon;

  private readonly visible = computed(() => {
    this.auth.profile();
    this.auth.branchId();
    return SCREENS.filter((s) => this.allowed(s));
  });
  protected readonly menus = computed(() =>
    MENUS.map((menu) => ({ ...menu, screens: this.visible().filter((s) => s.menu === menu.id) })).filter(
      (menu) => menu.screens.length,
    ),
  );
  protected readonly shortcuts = computed(() => this.visible().filter((s) => ['pos', 'order_requests', 'stock', 'receipts', 'shop', 'my_orders'].includes(s.id)));

  constructor() {
    effect(() => {
      const id = this.screen();
      untracked(() => this.show(id));
    });
  }

  ngOnDestroy() {
    this.tabs.reset();
  }

  private allowed(screen: Screen) {
    if (screen.id !== 'settings' && !!screen.customer !== this.auth.isCustomer()) return false;
    return !screen.permission || this.auth.can(screen.permission, screen.global);
  }

  private show(id: string) {
    const screen = screenById(id);
    if (id === 'home' && this.auth.isCustomer()) return this.go('shop');
    // Cashiers start selling; the dashboard is for whoever manages stock.
    if (id === 'home' && !this.auth.can('inventory:write') && this.auth.can('sales:write')) return this.go('pos');
    if (!screen || !this.allowed(screen)) return this.go('settings');
    this.tabs.open(id);
  }

  protected go(id: string) {
    void this.router.navigate(['/', id || 'home']);
  }

  protected close(id: string) {
    const wasActive = this.tabs.active() === id;
    const next = this.tabs.close(id);
    if (wasActive) this.go(next);
  }

  /** Like a desktop menu bar: hovering another title while one is open switches to it. */
  protected hover(trigger: MatMenuTrigger) {
    const open = this.triggers().find((t) => t.menuOpen);
    if (open && open !== trigger) {
      open.closeMenu();
      trigger.openMenu();
    }
  }

  protected shortcut(event: KeyboardEvent) {
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === 'k') {
      event.preventDefault();
      void this.palette();
    } else if (event.altKey && !event.ctrlKey) {
      const index = this.menus().findIndex((m) => m.key === key);
      if (index >= 0) {
        event.preventDefault();
        this.triggers()[index]?.openMenu();
      }
    }
  }

  protected async palette() {
    if (this.dialog.openDialogs.length) return;
    const ref = this.dialog.open(CommandPalette, { data: this.visible(), width: '480px', position: { top: '10vh' } });
    const id = await firstValueFrom(ref.afterClosed());
    if (id) this.go(id);
  }

  protected async logout() {
    await this.auth.logout();
    await this.router.navigateByUrl('/login');
  }
}
