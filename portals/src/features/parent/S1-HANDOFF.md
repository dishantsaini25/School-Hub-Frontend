# SchoolHub V5 — Student 4 Day 6 S1 Handoff

- Owner: Student 4 (Sonu Singh)
- Recipient: Student 1
- Repository: School-Hub-Frontend
- Branch: `feature/s4-d06-parent-foundation`
- Implementation commit: `7fbb9267c69298c7007bc67cf98d227a8624fd4b`
- Pull request: [#4](https://github.com/dishantsaini25/School-Hub-Frontend/pull/4), targeting `develop` (open regular PR per supplied team context)

Parent Dashboard implementation is complete for Day 6. Local source and Node verification passed. Student 1 owns shared navigation, browser mocks, test registration and consolidated verification. Browser and live HTTP acceptance remain pending. PR status and base were supplied by the team and were not independently queried.

## 1. Implementation inventory

Paths are relative to the frontend repository root.

| Path | Actual exports | Responsibility |
| --- | --- | --- |
| `portals/src/features/parent/api.js` | Named `getLinkedChildren(signal)`, `getChildDashboard(studentId, signal)` | Authenticated API calls, signal forwarding and basic response validation |
| `portals/src/features/parent/childSlice.js` | Named `childSelected`, `selectParentSession(state)`; default reducer | Selected child ID, selection revision and parent session identity |
| `portals/src/features/parent/components/ChildSelector.jsx` | Default `ChildSelector({ linked })` | Shared Select, automatic authorized selection, preservation of valid selection |
| `portals/src/features/parent/hooks/useLinkedChildren.js` | Named `parseLinkedChildren(records)`, `useLinkedChildren()` | Validate and project students; expose loading/error/empty/success and retry |
| `portals/src/features/parent/hooks/useChildDashboard.js` | Named `parseChildDashboard(data)`, `useChildDashboard(linked)` | Validate dashboard/result data and authorize selection before reads |
| `portals/src/features/parent/hooks/useParentRead.js` | Named `useParentRead({ session, enabled, load, studentId, authorization, revision })` | Cancellation, identity matching, normalized failure and retry |
| `portals/src/features/parent/pages/DashboardPage.jsx` | Default `DashboardPage()` | Welcome, selector, academic cards, result, fees and feedback |
| `portals/src/features/parent/routes.jsx` | Default `ParentRoutes()` | Existing parent route registration, guard, layout and catch-all |
| `portals/src/features/parent/test/parent.test.js` | No exports | 24 persistent parser and Redux regression tests |

Implementation commit 7fbb926 added or changed eight files (604 insertions, seven deletions). The existing routes.jsx was reused.

### Shared dependencies

- `portals/src/app/store.js` registers the parent child reducer and exports `apiClient`, `authService`, `store`, and `createPortalStore`.
- `portals/src/features/auth/authSlice.js` exports the `authChanged` action used by the parent reducer.
- `portals/src/features/auth/authService.js` publishes verified identity and reset status. `portals/src/shared/api/interceptors.js` combines caller and authentication cancellation signals, checks generation and limits eligible GET/HEAD replay to one attempt.
- `portals/src/shared/api/errors.js` exports `ApiError` and `normalizeError`.
- Existing shared Select, DashboardCard, LoadingState, ErrorState and EmptyState supply presentation and accessibility.

## 2. Route and navigation inventory

| Status | Route or item | Source |
| --- | --- | --- |
| Implemented | `/parent/*` lazy entry | `portals/src/app/router.jsx` |
| Implemented | `/parent/dashboard` (relative path `dashboard`) | `portals/src/features/parent/routes.jsx` |
| Implemented | Parent catch-all `*`, rendering NotFoundPage | `portals/src/features/parent/routes.jsx` |
| Implemented | Parent navigation Dashboard entry | `portals/src/shared/config/navigation.js` |
| Pending | Accepted centralized navigation additions | Student 1 |

The actual route declaration is:

```jsx
<Routes>
  <Route element={<RoleRoute role="parent"><ParentLayout /></RoleRoute>}>
    <Route path="dashboard" element={<DashboardPage />} />
  </Route>
  <Route path="*" element={<NotFoundPage />} />
</Routes>
```

ParentLayout wraps PortalLayout with role parent; PortalLayout renders shared Header, Sidebar and Outlet. The guard delegates to ProtectedRoute and redirects wrong-role users to /forbidden and signed-out users to /login. The current navigation export gives the parent entry label Parent and dashboard path /parent/dashboard, used by both desktop and mobile sidebar.

Student 1 accepted a proposed parent navigation structure per the handoff instruction. No exact additional approved labels, order or paths are present in the inspected source or supplied handoff. Attendance, timetable, exams/results, teachers, assignments, progress, leave workflows, fees/invoices, payments and policy assistance are future feature areas. Only Dashboard has a verified frontend route. Apply the agreed navigation specification centrally and confirm each enabled link resolves to an implemented route.

## 3. API contract inventory

Backend evidence was inspected in the sibling School-Hub-Backend checkout at `506582dbaca6d7ebbc7538dd39f8cc7cccca2f99`. Relevant files include `src/contracts/family.contract.js`, `src/routers/family.router.js`, `src/controllers/family.controller.js`, `src/services/parent.service.js`, `src/services/parentLink.service.js`, `src/services/academicView.service.js`, `src/services/academicScope.service.js`, `src/validators/family.validator.js`, `src/validators/common.validator.js`, `src/models/parentLink.model.js`, `src/models/exam.model.js`, `src/models/mark.model.js`, and `src/utils/response.util.js`.

Both operations are authenticated parent-only GET requests. The shared API base includes /api/v1. Parent identity comes from the verified actor.

### GET /api/v1/parent/children

- Frontend helper: `getLinkedChildren(signal)`.
- Empty request body and strict empty query.
- HTTP 200 envelope `{ success: true, message: 'OK', data: [...] }`.
- Server returns active ParentLinks owned by the authenticated parent, populates studentId with name and ID, and excludes missing, archived or non-student references.
- Empty authorized list: `data: []`.
- Parser requires populated `studentId._id` (24 lowercase hexadecimal characters), non-empty student name and relation text; duplicate student IDs are rejected.
- Frontend projects only `{ id, name, relation }`. The ParentLink record ID is never used as the student ID. The backend declares a partial unique active index on studentId and parentId.

Minimal synthetic response (the actual backend can include additional ParentLink fields):

```json
{
  "success": true,
  "message": "OK",
  "data": [
    {
      "_id": "300000000000000000000001",
      "parentId": "100000000000000000000001",
      "studentId": {
        "_id": "200000000000000000000001",
        "name": "Synthetic Child A"
      },
      "relation": "guardian",
      "archived": false
    }
  ]
}
```

### GET /api/v1/parent/children/:id/dashboard

- Frontend helper: `getChildDashboard(studentId, signal)`.
- Path ID uses the backend lowercase 24-character hexadecimal schema; the helper accepts either hex case and verified list IDs are lowercase. Empty body.
- Optional backend query sessionId. Day 6 sends no session query and uses the current academic session.
- Server verifies active parent-child relationship before reading academic or invoice data.
- HTTP 200 envelope `{ success: true, message: 'OK', data: {...} }`.

| Data field | Verified contract |
| --- | --- |
| name, section, rollNo | Required non-empty strings. Section is its name; roll number is text and preserves leading zeros. |
| attendancePercent | Finite percentage 0–100, or null when no daily attendance records exist |
| latestResult | Result object or null when no published result exists |
| assignments | Non-negative integer count of active published assignments in enrolled section |
| duePaise | Non-negative safe integer expected by frontend, including zero. Backend sums invoices for student with paid:false across sessions. |

Latest result object:

| Field | Contract |
| --- | --- |
| name | Required non-empty string |
| subject | Optional non-empty string; omitted if populated subject is missing |
| date | Required valid ISO calendar date, YYYY-MM-DD |
| marksObtained | Required finite non-negative number |
| maxMarks | Required positive integer, at most 100,000,000 |
| isAbsent | Required Boolean |
| percentage | Required finite number from 0 to 100 |
| grade | Required one of A+, A, B, C, F |

Absent students have zero marks and percentage, grade F. The parser accepts zero values and nullable attendance/latestResult. Outstanding fees are expressed in paise and rendered using INR currency formatting after division by 100. The assignment metric is labelled published assignments.

### Error behavior

Backend failure responses use a normalized envelope containing success:false, code, message and applicable field errors. The shared client returns the success envelope and converts failures to normalized ApiError values. Feature helpers/hooks reject malformed successful data as INVALID_RESPONSE.

| Failure | Expected behavior |
| --- | --- |
| 400 INVALID | Invalid path/query rejected; helper additionally rejects malformed student IDs before dispatch. |
| 401 UNAUTHORIZED | Shared GET interceptor attempts one eligible refresh/replay with existing session handling. |
| 403 FORBIDDEN | Unrelated child, archived link or unavailable student denied. Dashboard offers Refresh linked children. |
| 404 NOT_FOUND | Missing current session, enrollment or academic context. Dashboard shows Academic enrollment unavailable and retry. |
| Network / 429 / 500 | Safe normalized message and retry. |
| Malformed 200 response | INVALID_RESPONSE and safe error state. |

## 4. Existing fixture exports and internal constants

| Existing shared file | Exact exports |
| --- | --- |
| `portals/e2e/fixtures/mock-api.js` | `mockPassword`, `test` (extended Playwright test with mock fixture), `expect` |
| `portals/e2e/helpers/portal.js` | `portalOrigin`, `apiBase`, `roles`, `roleLabel`, `dashboardHeading`, `signInButton`, `fillLogin`, `logIn` |

The mock fixture exposes `calls`, `fail`, `count(endpoint)`, `pauseLogin()` and `pauseRefresh()` to tests. These are fixture properties. Its internal helpers include success, failure, issue and gate. The mock currently accepts only /auth/login, /auth/refresh, /auth/me and /auth/logout and their matching OPTIONS requests. Unexpected external requests are blocked, and their list is asserted empty during cleanup.

There are no parent-specific exported browser fixtures on this branch.

The existing parent Node test file declares the internal names `childA`, `childB`, `parent`, `otherParent`, `link`, `result`, `dashboard`, `invalidResponse`, `publishAuth(store, user, reset)` and `authenticatedStore()`. These are local synthetic data and helpers, with no exports.

### Proposed parent browser exports — pending S1 implementation

Suggested module: `portals/e2e/fixtures/parent-data.js`. These are proposed definitions for coordination only. No such module or runtime export was created.

```js
export const parentMockIds = {
  primary: '100000000000000000000001',
  other: '100000000000000000000002',
  empty: '100000000000000000000003',
  childA: '200000000000000000000001',
  childB: '200000000000000000000002',
  unrelatedChild: '200000000000000000000003',
  unenrolledChild: '200000000000000000000004',
}

export const parentMockAccounts = {
  'parent@school.test': {
    _id: parentMockIds.primary, name: 'Synthetic Parent A', role: 'parent',
  },
  'parent-other@school.test': {
    _id: parentMockIds.other, name: 'Synthetic Parent B', role: 'parent',
  },
  'parent-empty@school.test': {
    _id: parentMockIds.empty, name: 'Synthetic Empty Parent', role: 'parent',
  },
}

const makeLink = (_id, parentId, studentId, name) => ({
  _id, parentId, studentId: { _id: studentId, name },
  relation: 'guardian', archived: false,
})

export const parentMockLinksByParent = {
  [parentMockIds.primary]: [
    makeLink('300000000000000000000001', parentMockIds.primary,
      parentMockIds.childA, 'Synthetic Child A'),
    makeLink('300000000000000000000002', parentMockIds.primary,
      parentMockIds.childB, 'Synthetic Child B'),
  ],
  [parentMockIds.other]: [
    makeLink('300000000000000000000003', parentMockIds.other,
      parentMockIds.unrelatedChild, 'Synthetic Other Child'),
  ],
  [parentMockIds.empty]: [],
}

export const parentMockUnenrolledLink = makeLink(
  '300000000000000000000004', parentMockIds.primary,
  parentMockIds.unenrolledChild, 'Synthetic Unenrolled Child',
)

export const parentMockDashboardsByChild = {
  [parentMockIds.childA]: {
    name: 'Synthetic Child A', section: 'A', rollNo: '001',
    attendancePercent: 75,
    latestResult: {
      name: 'Synthetic Exam', subject: 'Science', date: '2028-02-29',
      marksObtained: 40, maxMarks: 50, isAbsent: false,
      percentage: 80, grade: 'A',
    },
    assignments: 2, duePaise: 500000,
  },
  [parentMockIds.childB]: {
    name: 'Synthetic Child B', section: 'B', rollNo: '002',
    attendancePercent: null, latestResult: null,
    assignments: 0, duePaise: 0,
  },
  [parentMockIds.unrelatedChild]: {
    name: 'Synthetic Other Child', section: 'C', rollNo: '003',
    attendancePercent: 0,
    latestResult: {
      name: 'Synthetic Absent Result', date: '2028-02-29',
      marksObtained: 0, maxMarks: 50, isAbsent: true,
      percentage: 0, grade: 'F',
    },
    assignments: 1, duePaise: 125000,
  },
}

export const parentMockMissingEnrollmentIds = [parentMockIds.unenrolledChild]
```

Reuse the existing mockPassword export for synthetic sign-in; retain the primary login email to preserve existing role tests. If S1 retains the legacy mock parent ID, ensure the resolved authenticated ID matches the link-map key. Refresh must preserve the same account identity instead of selecting an account by role alone. Clone fixtures per browser context or scenario.

For a single-child scenario, override the primary link list to A alone. For missing enrollment, return parentMockUnenrolledLink and a dashboard 404. For revocation, start with A authorized, remove A and return a dashboard 403. For missing subject, omit it as the unrelated-child fixture does. Delay and failure controls must be context-local and released in teardown.

## 5. Regression test inventory

File: `portals/src/features/parent/test/parent.test.js`.

From `portals/`:

```powershell
node --test src/features/parent/test/parent.test.js
```

All 24 tests passed in the handoff verification with zero failed, cancelled or skipped.

### Linked-child parser tests (6)

1. linked children use the populated student ID and project permitted fields
2. an empty linked-child list is valid
3. linked-child parser rejects invalid IDs and missing populated students
4. linked-child parser rejects duplicate student IDs
5. linked-child parser rejects missing relationships
6. linked-child parser rejects empty, whitespace-only and non-string relationships

### Dashboard parser tests (12)

7. a valid dashboard preserves the backend response values
8. null attendance and latest result are valid
9. zero attendance, assignments and fees are preserved
10. a valid absent-student result preserves zero marks and percentage
11. an empty latest result object is rejected
12. every required result field must be present
13. invalid result percentages are rejected
14. invalid maximum marks are rejected
15. subject may be omitted but must be non-empty text when present
16. invalid exam dates are rejected and valid leap-day dates are accepted
17. only backend grades A+, A, B, C and F are valid
18. invalid result names, marks and absence flags are rejected

### Redux state tests (6)

19. A to B to A selection uses distinct revisions
20. a verified normal refresh auth action preserves session and selection
21. a same-account reset replaces session identity and clears selection
22. an account switch clears child selection and replaces session identity
23. logout invalidates the session and clears selection
24. a non-parent session cannot retain parent selection or session identity

The session tests dispatch synthetic auth actions to the actual store. They verify reducer and selector behavior. React effect scheduling, component interaction, HTTP behavior and browser timing require additional tests. The existing shared Node suite covers authentication, session coordination, shared UI and guarded route rendering.

## 6. Browser and live scenario inventory

All proposed browser scenarios are pending execution. The Node evidence column identifies the existing parser or state coverage. Mock Playwright tests must drive the actual portal, while live HTTP tests must verify backend enforcement independently.

| Scenario | Setup and actions | Required assertions | Existing parent Node evidence |
| --- | --- | --- | --- |
| Authorized multiple linked children | Login primary; return A and B; select B | A initially selected; only A/B options; actual populated student IDs used; B replaces A | Tests 1–6, 19 |
| Single child | Return A alone | A automatically selected; one eligible option; dashboard renders | Parser valid-list coverage |
| Zero linked children | Login empty parent or return [] | No linked children; selector absent; no dashboard request | Test 2 |
| Rapid A → B → A | Gate first A, switch B then A, release in reverse order with distinguishable payloads | Latest A only; old A/B data hidden during switching; old responses ignored | Test 19, revision state only |
| Delayed response and obsolete errors | Gate A response, select B, then release A success/error | B remains visible; no obsolete error; no stale data | Test 19 and shared client cancellation |
| Linked-list retry / authorization change | Fail list, then succeed with list omitting selected A | Old dashboard hidden; select remaining child; no request for removed A | Parser and revision evidence |
| Unauthorized child / revoked link | Initially linked A, revoke then return 403; refresh links | Child access denied; list updates; direct live unrelated-child read returns 403 | Backend enforcement pending |
| Logout during active request | Delay list or dashboard, logout, release prior response | Login shown; no previous data restored | Test 23 and shared auth cancellation |
| Account switching | Login primary, select child, logout/login other account while prior response pending | Only other account's authorized child; late old data ignored | Test 22 |
| Same-account reset | Logout/login same account, or verified tab takeover, while old request is pending | Fresh session/list/selection; prior-session payload ignored | Test 21 |
| Normal refresh | Dashboard GET 401 once, refresh/me succeeds, replay completes | Same child remains selected; one eligible replay; current data shown | Test 20 and shared auth tests |
| Loading states | Gate list/dashboard separately | Correct loading labels; previous dashboard hidden while switching | Component timing pending |
| Failure and retry | Fail list/dashboard separately, then return success | Safe errors and correct retry; no stale data | Parser checks; shared request tests |
| Missing enrollment | Return linked unenrolled child, dashboard 404 | Academic enrollment unavailable and retry; no invented values | HTTP coverage pending |
| Null academic data | Select B with null attendance/result | Attendance Unavailable; No published results are available | Test 8 |
| Zero counts/fees/attendance | Select B or override numeric attendance to zero | Zero count, INR zero, and 0% when provided | Test 9 |
| Absent / missing subject | Absent result with zero marks/percentage, F; omit subject | Absent label; valid percentage/grade, no invented subject | Tests 10, 15 |
| Malformed success | Duplicate/missing relation or incomplete result | INVALID_RESPONSE shown safely; malformed records cannot be selected | Tests 3–6, 11–18 |
| Responsive UI | Test desktop/mobile, keyboard selector and menu | Accessible label, wrap, no horizontal overflow, status/alert semantics, focus and menu behavior | Existing shared UI/route Node coverage |

Allow development StrictMode initial effect replay/cancellation. Assert that no repeated request loop continues after stabilization, no unauthorized dashboard requests occur, and old results never overwrite the current view.

## 7. Shared integration requirements — Student 1

| Path | Required central change |
| --- | --- |
| `portals/package.json` | Register feature-local tests in default test:node discovery while preserving test/*.test.js. Proposed command: node --test test/*.test.js src/features/parent/test/parent.test.js. |
| `portals/e2e/fixtures/mock-api.js` | Add exact GET/OPTIONS support for both parent endpoints. Preserve auth behavior and external request blocking. Validate bearer and role, resolve authorized links using verified parent ID, reject unrelated IDs and use normalized envelopes. Allow per-context delay/failure overrides. |
| `portals/e2e/fixtures/parent-data.js` (proposed) | Centralize the synthetic definitions above and coordinate export names and account ID mapping. |
| `portals/e2e/helpers/portal.js` | Reuse existing helpers; extend only as necessary for distinct synthetic parent accounts. |
| `portals/e2e/parent-dashboard.spec.js` (proposed) | Implement dedicated browser scenario coverage using existing test, expect and mock fixture. |
| `portals/playwright.config.js` | Add parent-dashboard.spec.js to explicit mock testMatch; preserve all existing mock and live registrations. |
| `portals/e2e/navigation.spec.js`, `portals/e2e/responsive.spec.js` | Revalidate existing role flow; the auth-only mock currently flags child GETs as unexpected. |
| `portals/src/shared/config/navigation.js`, `portals/src/shared/components/common/Sidebar.jsx`, `portals/src/layouts/PortalLayout.jsx` | Apply accepted centralized navigation specification, preserving active Dashboard link, other-role behavior, mobile drawer and accessibility. |
| `portals/e2e/live/portal.spec.js`, existing live runner | Coordinate authorized synthetic live HTTP assertions after approval. |

Distinguish GET /parent/children from GET /parent/children/:id/dashboard exactly. Use existing CORS handling and bearer authentication. Handle OPTIONS before method rejection. Continue blocking unrelated origins and destinations. Ensure the current account identity survives refresh, dashboard calls are recorded by actual endpoint and all gates release during cleanup. Handle canceled requests without exposing authentication data.

Once S1 integrates the shared changes, run consolidated verification from portals/:

```powershell
npm run lint
npm run build
npm run test:node
npm run test:browser
```

The default Node suite should include the current 46 shared and 24 parent cases (70 at this baseline), plus any further authorized tests. Browser counts must be measured after registration. Use the existing dedicated mock runner. Live verification remains a separately approved checkpoint.

## 8. Synthetic live fixture requirements

These are fixture requirements only. No database, server or account provisioning was performed.

| Fixture | Required setup and expected outcome |
| --- | --- |
| Primary parent P1 | Active account with active ParentLinks to active children A and B; non-empty relationships. Both selectable. |
| Other parent P2 | Active account linked to active child C, no access to A/B. Unrelated child reads return 403. |
| Empty parent P3 | Active account without links; list returns []. |
| Optional second guardian P4 | Active guardian linked to A; both authorized guardians see A while unrelated P2 cannot. |
| Archived/missing references | Archived link, archived student, inconsistent historical missing/non-student references where supported safely by isolated fixture setup. Excluded from listing; direct unauthorized reads denied. |
| Academic setup | Active current session, valid classes and distinct sections, valid active enrollments for A/B/C with textual roll numbers, plus an actively linked student without current enrollment for 404. |
| Attendance | Daily period-zero records for A (three attended, four total for 75%); B none; C all absent for zero. Include unrelated and archived records. |
| Exams and marks | Published exam and valid Mark for A (40/50, 80%, A); no published result for B; optional absent result for C (zero marks and percentage, F); distinct unpublished/unrelated records. |
| Assignments | Two active published assignments for A's section, zero for B; draft/archived or unrelated records excluded. |
| Invoices | Unpaid invoices totaling 500,000 paise for A, paid invoice excluded; none unpaid for B; distinct C invoices. Use approved fee/invoice workflow. |

Use team-approved disposable isolated data and synthetic accounts only. Student 1 coordinates account, ParentLink and authentication fixtures; Student 2 coordinates academic setup; Student 3 coordinates relevant assignment fixtures; S4 supplies family/fee scenarios. The existing live runner requests credentials only at an approved live checkpoint. Do not store or print credential values in the repository, documentation, logs or test reports.

## 9. Handoff acceptance and hold

- Implementation and source validation complete.
- Handoff Node results: 24 parent and 46 shared cases passed.
- Browser and live HTTP acceptance remain open.
- Automatic server-side revocation detection while a dashboard is already displayed is deferred; the backend checks the next read and a dashboard 403 offers a link refresh.
- Further Student 4 development remains on hold until Student 1 confirms consolidated verification readiness. Shared integration is assigned to Student 1.
