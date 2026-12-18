import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { NotifyService } from '../notify/notify.service';
import { AuthStore } from './auth.store';

export const authInterceptor: HttpInterceptorFn = (request, next) => {
  const auth = inject(AuthStore);
  const router = inject(Router);
  const notify = inject(NotifyService);
  const transloco = inject(TranslocoService);
  if (!request.url.startsWith('/api/')) return next(request);

  const send = () =>
    next(auth.token ? request.clone({ setHeaders: { Authorization: `Bearer ${auth.token}` } }) : request);
  const fail = (error: HttpErrorResponse) => {
    const message = error.error?.message;
    notify.error(Array.isArray(message) ? message.join(', ') : (message ?? transloco.translate('messages.network_error')));
    return throwError(() => error);
  };

  return send().pipe(
    catchError((error: HttpErrorResponse) => {
      if (request.url.endsWith('/auth/refresh')) return throwError(() => error);
      if (error.status !== 401 || /\/auth\/(login|register|change-password)$/.test(request.url)) return fail(error);
      return from(auth.refresh()).pipe(
        switchMap((ok) => {
          if (ok) return send().pipe(catchError(fail));
          auth.clear();
          void router.navigateByUrl('/login');
          return throwError(() => error);
        }),
      );
    }),
  );
};

export const signedIn: CanActivateFn = () => !!inject(AuthStore).profile() || inject(Router).parseUrl('/login');
export const signedOut: CanActivateFn = () => !inject(AuthStore).profile() || inject(Router).parseUrl('/');
