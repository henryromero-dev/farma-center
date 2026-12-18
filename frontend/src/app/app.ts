import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Notices } from './core/notify/notices';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, Notices],
  template: '<router-outlet /><app-notices />',
})
export class App {}
