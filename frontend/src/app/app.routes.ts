import { Routes } from '@angular/router';
import { signedIn, signedOut } from './core/auth/auth.interceptor';

export const routes: Routes = [
  { path: 'login', canActivate: [signedOut], loadComponent: () => import('./features/auth/login.page').then((m) => m.LoginPage) },
  { path: '', pathMatch: 'full', redirectTo: 'home' },
  {
    path: ':screen',
    canActivate: [signedIn],
    loadComponent: () => import('./features/shell/shell').then((m) => m.Shell),
  },
  { path: '**', redirectTo: '' },
];
