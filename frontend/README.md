# FarmaCenter — portal

Angular 22 + Angular Material. Zoneless, signals, standalone components.

## Commands

```bash
npm start          # http://localhost:4200, proxies /api to http://localhost:3000
npm run build      # production build
npm test           # unit tests
npm run e2e        # browser tests with a mocked API (needs Google Chrome)
```

## Layout

```
src/app/
  core/       api client, session, permissions, theme, screen registry, tabs
  shared/     declarative model, generated list page, form and detail dialogs, table
  features/
    shell/       menu bar, tab strip, command palette (Ctrl+K)
    pos/         point of sale (facade + exact money arithmetic)
    resources/   screen definitions: columns, fields and actions
    dashboard/ settings/ auth/
src/styles/   variables, mixins, themes, base and BEM blocks
public/i18n/  every visible text
e2e/          browser tests and the API mock
```

## Patterns

- **Screen registry** (`core/workspace/screens.ts`): one list drives menus, permissions, tabs and lazy loading.
- **Facade**: components render; `ResourceFacade` and `PosFacade` hold state and talk to the API.
- **Declarative screens**: a `Resource` describes a list and its actions; one page renders all of them.

To add a screen: define a `Resource`, register it in `SCREENS`, add its texts to `public/i18n/en.json`.

## Themes

Colors are CSS custom properties defined per `html[data-theme]` in `styles/themes/_themes.scss`.
To add a theme, add an entry there and its name to `THEMES` in `core/theme.service.ts`.

## Keyboard

`Alt` + `S` / `I` / `P` / `C` / `A` opens a menu, `Ctrl+K` searches screens, `F9` charges the sale.

## Session

The access token stays in memory. The refresh token is an `httpOnly` cookie set by the API, so the portal
and the API must share an origin (the dev server proxies `/api`).
