# SchoolHub Frontend

Frontend applications for the SchoolHub project.

## Applications

- `portals/`: Shared application for admin, teacher, student and parent.
- Public school website (planned).

## Portal setup

Use Node.js 24.x and run the following from the repository root.

```sh
cd portals
npm ci
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). Use `localhost` consistently
for the portal and local API so the portal origin matches the backend settings.
For live authentication and API integration, copy `.env.example` to `.env.local` and set
`VITE_API_BASE_URL` to the public API URL including `/api/v1`. Keep credentials
out of Vite environment variables.

Run `npm run lint` and `npm run build` from `portals/`.

## Shared portal UI

See the [portal UI guide](docs/PORTAL_UI_GUIDE.md) for component imports,
props, and integration examples. With `npm run dev` running from
`portals/`, open the [development showcase](http://localhost:5173/__dev/ui).
It uses synthetic data and runs without a backend.

## Portal tests

Run these commands from `portals/` after `npm ci`.

| Command | What it runs |
|---|---|
| `npm run test:node` | Database-free auth, coordination, and routing tests using Node. |
| `npm run test:browser:install` | Installs the pinned Playwright Chromium headless shell under ignored `node_modules/`. |
| `npm run test:browser` | Starts Vite on `http://localhost:5173` and runs Chromium with mocked API responses. |
| `npm run test:live` | Explicitly opts into local backend integration and prompts for credentials. Run only at an approved live checkpoint. |

Keep port 5173 free for the mocked suite. Playwright starts and stops its own
Vite instance. The fixture in `e2e/fixtures/mock-api.js` intercepts requests
before navigation, supplies synthetic auth responses and cookies, and aborts
unexpected destinations. The suite needs no backend server, database, or
real credentials. Add feature tests to the mocked suite's explicit file list
in `playwright.config.js` and extend the fixture only for documented API
operations. Each test starts in a fresh context. Open extra pages in that
context when testing shared tab ownership.

For a separately approved live run, start the portal and backend on localhost
ports 5173 and 5000. Verify the backend's effective database is
`schoolhub_dev_s1` before confirming it at the prompt. Use an interactive
local terminal and enter the four existing synthetic passwords at the masked
prompts. Credentials are passed only to the child runner for that invocation.
Avoid command-line passwords and do not save them in a file. The live runner
uses one worker, stops after the first failure, and omits raw diagnostic
output. Screenshots, video, traces, and storage-state exports are disabled.
Stop the manually started servers when the run ends.

The live suite checks the app's bearer-protected `GET /auth/me`, cookie
attributes, reload, logout, navigation, and tab takeover. The dashboard
placeholders have no supported protected feature read through the shared API
client. Coverage for actual token expiry and live automatic read retry depends
on a feature exposing such a read. Those scenarios remain separate from
reload-triggered refresh and the existing mocked retry tests.

## Portal structure

```text
portals/
  src/
    app/                  Store, provider, and BrowserRouter
    layouts/              Shared shell and four role layouts
    shared/               API, routing components, configuration, and UI state
    features/
      auth/               Login, auth state, and session integration
      admin/              Admin routes and dashboard
      student/            S2 routes and dashboard
      teacher/            S3 routes and dashboard
      parent/             S4 routes, dashboard, and selected-child state
  test/                   Database-free auth, coordination, and routing tests
```

## Authentication and state

The provider calls `authService.initialize()`. The login page calls
`authService.login({ email, password })` and redirects using the verified
role from `state.auth.user`. Role guards only render protected content for
that role. The shared shell calls `authService.logout()`. Auth owns the
safe user, status, and sanitized error in `state.auth`. The shell owns
`state.ui.sidebarOpen`, and the parent feature owns `state.child.selectedId`.
The store clears identity-bound state when the session changes. Access
tokens stay in the auth service's private session memory.

When a tab is displaced, it can request ownership through
`authService.takeover()`. If an earlier cookie-changing operation has an
unconfirmed outcome, the affected context shows `recovery-required`.
Sign in from an isolated browser profile or storage context with its own
cookie jar. That sign-in leaves the old context and server session unresolved.

## Extending a role

The central router lazy-loads each role's `routes.jsx`. S2 adds student
routes in `src/features/student/routes.jsx` and academic administration
under `src/features/admin/academics/` with routes registered in the admin
module in coordination with S1. S3 works in `src/features/teacher/`.
S4 works in `src/features/parent/`. Keep page components and feature API
functions in the owning feature. Register new screens under that role's
existing guarded layout. For example, the student module registers:

```jsx
<Route element={<RoleRoute role="student"><StudentLayout /></RoleRoute>}>
  <Route path="dashboard" element={<DashboardPage />} />
</Route>
```

Each role layout uses `PortalLayout`, which supplies the header, sidebar,
and outlet. Coordinate any sidebar additions with S1 in the shared navigation
config once the route exists. Feature pages can be added without changing the
shared shell or authentication infrastructure.

In a feature API module at `src/features/<role>/api.js`, import
`apiClient` from `../../app/store.js`. Pass API-relative paths without
`/api/v1` and forward cancellation when available. Read the verified user
from `state.auth.user`. Use the shared client for protected feature requests.

```js
import { apiClient } from '../../app/store.js'

export async function readFeatureData(path, signal) {
  const { data } = await apiClient.get(path, { signal })
  return data
}
```

Keep `path` tied to a documented endpoint owned by the feature. The client
supplies the bearer and handles eligible read retries centrally.

## Production deep links

Serve `portals/dist/` and configure the host to return `index.html` for
portal navigation paths such as `/student/dashboard`. Serve static assets
and forward API paths normally. This fallback allows BrowserRouter to
resolve a page when a user opens or reloads a deep link.

## Branches

- main: Stable, mentor-approved code.
- develop: Shared development branch.
- feature/*: Individual feature development.
- fix/*: Bug fixes.

## Development Rules

- Do not push directly to main after initialization.
- Create feature branches from develop.
- Test changes before creating a pull request.
- Obtain a code review before merging.
- Never commit credentials or environment secrets.
