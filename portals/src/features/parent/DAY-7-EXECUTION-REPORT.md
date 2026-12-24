# SchoolHub V5 — Student 4 Day 7 Execution Report

- Student: Sonu Singh (S4), Parent Portal
- PR: [School-Hub-Frontend #10](https://github.com/dishantsaini25/School-Hub-Frontend/pull/10)
- Branch: `feature/s4-d07-child-academics`
- Implementation commit: `f6953fe604dc91a000c8705a6a2e1e7cbe0d4e2b` (`feat(parent): implement Day 7 child academics workflows`)
- Target: `develop` (supplied PR details)
- Reviewed baselines: frontend `bd47fed`, backend `eb718b2`
- Readiness: **Ready for source review. Consolidated merge verification is pending three shared browser regression updates.**

The local branch and implementation commit were verified. The cached upstream points to the same commit. PR state and GitHub checks were outside this local evidence review.

## Completed workflows and API integrations

| Portal route | API operation | Delivered behavior |
| --- | --- | --- |
| `/parent/children` | `GET /api/v1/parent/children` | Lists authorized child names and relationships using the populated student ID. Supports selection and retains a valid child when navigating between parent pages. |
| `/parent/attendance` | `GET /api/v1/parent/children/:id/attendance` | Displays the server's daily summary separately from records. Supports inclusive date and status filters, invalid-range feedback, and local 10-row pagination. Filters reset on child change. A null daily percentage is valid even when period records exist. |
| `/parent/timetable` | `GET /api/v1/parent/children/:id/timetable` | Displays responsive day and period groups with subject, teacher and room. Handles null populated references and empty schedules. Renders room text as supplied, fixing the observed duplicate label such as `Room Room 61`. |
| `/parent/results` | `GET /api/v1/parent/children/:id/results` | Shows published exam, date, optional subject, marks and maximum, percentage and grade. The `isAbsent` flag determines the absence label. An earned zero remains a numeric score. |

The existing authenticated API client supplies the request session. The feature checks that the selected child is in the current parent's verified link list before dispatch. The backend remains the authorization boundary. Request cleanup aborts obsolete reads. Results are shown only when the session, child, authorization list, selection revision, retry attempt and loader match. A child-access `403` hides the data and offers link refresh. A missing academic context `404` receives its own error state, while a successful empty result receives an empty state. The academic requests use the default current session.

## Implementation inventory and scope

All 16 paths in the implementation commit are under `portals/src/features/parent/`. Paths in this table are relative to that directory.

| Files | Responsibility |
| --- | --- |
| `routes.jsx` | Bind the four routes to real pages within the existing parent guard and layout. |
| `pages/ChildrenPage.jsx`, `pages/AttendancePage.jsx`, `pages/TimetablePage.jsx`, `pages/ResultsPage.jsx` | Render the four assigned workflows. |
| `api.js`, `academicData.js`, `attendanceView.js` | Integrate the three academic reads, validate API payloads and filter/page attendance locally. |
| `components/LinkedChildren.jsx`, `components/ChildAcademicPage.jsx` | Share the authorized child selector and loading, empty, error and retry states. |
| `hooks/useLinkedChildRead.js`, `hooks/useParentRead.js`, `hooks/useChildDashboard.js`, `hooks/useLinkedChildren.js` | Reuse session-bound selection and cancellation, and share validation with the Day 6 dashboard. |
| `test/parent.test.js`, `test/child-academics.spec.js` | Cover parser and request identity behavior in Node and parent workflows in mocked Playwright. |

The implementation kept shared navigation, shared infrastructure, dependencies, backend files and other role features outside its change scope. The shared `e2e/parent-dashboard.spec.js` remains unchanged. Academic progress, assignments, leaves, fees, payments, receipts, communication and policy assistance were outside Day 7. This reporting checkpoint adds only this document.

## Verification evidence

These results are from the completed verification checkpoint before the implementation commit. No tests or builds were rerun for this report.

| Check | Actual result |
| --- | --- |
| `npm run test:node` | **105/105 passed**, including **38 parent tests**. Zero failed, skipped or cancelled. |
| Mocked Day 7 Playwright, `src/features/parent/test/child-academics.spec.js` | **5/5 passed**. |
| Mocked shared parent dashboard Playwright, `e2e/parent-dashboard.spec.js` | **12 passed, 3 failed**. |
| Combined targeted mocked Playwright | **17 passed, 3 failed** across 20 cases. Exit code 1. The complete browser regression did not pass. |
| `npm run lint` | Passed, exit code 0. |
| `npm run build` | Passed, exit code 0. Vite transformed 2,387 modules. |
| Whitespace | `git diff --check` passed. The two untracked files edited in final verification also passed a direct whitespace check. |

The successful mock execution used an isolated loopback Vite instance and an intercepted API because port 5173 was occupied by the live portal and sandboxed Chromium could not reach that instance. The final mock results above exclude those runner setup attempts. No mock credentials or requests were sent to the live backend.

### Day 7 mocked browser scenarios

1. My Children selection persists across academic pages, and absence is distinct from an earned zero.
2. Attendance filters and pagination stay local, an invalid date range produces feedback, and a revoked link triggers denial and refresh.
3. Rapid A-to-B-to-A switching cancels obsolete requests and ignores delayed success and error replies.
4. Academic read failure retries independently, with distinct missing-enrollment and successful-empty states.
5. Signing out during an academic read prevents prior results from appearing in a different parent session.

### Live browser evidence

Live checks used the existing signed-in synthetic parent portal against the user-reported `schoolhub_dev_s4` seed. Login, dashboard loading and switching, My Children, and initial Attendance loading and switching had already passed in the user's manual verification.

| Workflow | Observed live evidence |
| --- | --- |
| Child selection | The second linked child stayed selected from My Children to Attendance and then Timetable. The reported in-app reset did not reproduce. This is evidence for in-app navigation in the same session. |
| Attendance | For the observed child, the portal displayed 30 daily records and 90% overall attendance, with 36 available attendance rows over four pages at the unfiltered view. The Leave filter displayed three matching rows. A December 1 start date displayed 27 rows. The December 1–5 bound displayed five rows, and adding Leave produced the no-match state. A December 10 start with a December 5 end showed invalid-range feedback. The overall 90% remained unchanged. |
| Timetable | The portal showed day and period groups for both selected children. The schedules displayed the same seeded slots, so separate slot contents were not established live. The corrected room label was confirmed as `Room 61`. |
| Results | Published results rendered on switching between the two linked children. The second child's visible sample was Mathematics, 33/50, 66%, grade B. The absence-versus-earned-zero cases were verified with mocked data. |

Revoked-link denial, forced errors and retries, cancellation races, and account-session changes were verified through mocks. Those scenarios were not forced on the live database or session.

### Shared responsive failures

The three existing `parent dashboard and navigation fit … without page overflow` cases at **375 px, 820 px and 1440 px** share the same failure in `portals/e2e/parent-dashboard.spec.js:275`. Each passed its earlier navigation steps, reached the My Children heading and timed out waiting for `Coming Soon`. Day 7 intentionally replaced that placeholder with the authorized child list. The next legacy assertion also expects the link-read count to stay unchanged across navigation, whereas the real page mounts an authorized linked-child read.

The correction belongs in the shared browser suite. Student 1 should assert the authorized list and the page's link read, account for development StrictMode cancellation, and retain the viewport, role guard and dashboard request checks. The failing assertions were preserved in the S4 branch.

## Synthetic seed records and cleanup

The user reported that `schoolhub_dev_s4` was seeded before live verification. The following exact counts describe the **canonical seed fixture** documented in backend `docs/SEED_DATASET.md` and asserted in `test/seedDataset.test.js` at `eb718b2`. They are not a live database inventory or a recovered execution receipt. The live observations above are scoped to the selected parent and child.

| Domain | Canonical seed counts |
| --- | --- |
| Identity | 224 users (2 admins, 12 teachers, 120 students and 90 parents), 119 ParentLinks |
| Academics | 2 academic sessions, 6 classes, 14 sections, 48 subjects, 140 enrollments, 24 allocations |
| Attendance and timetable | 4,320 attendance records, 144 timetable entries, 12 leave requests |
| Schoolwork | 24 assignments, 72 submissions, 12 resources, 12 exams, 96 marks |
| Office | 12 fee structures, 27 unpaid invoices, 9 applications, 15 enquiries, 1 audit record |
| CMS | 2 pages, 1 setting, 10 notices, 6 events, 12 FAQs |
| Communication | 24 conversations, 72 messages, 324 notifications |

The canonical fixture starts with zero seeded Login, Payment, WebhookEvent, Media and Knowledge records. Live authentication can create login records, so the baseline zero is not a post-verification count.

No seed-run output, database snapshot or post-run cleanup receipt is available in the retained evidence. **Live seed cleanup is unverified.** No reseed, reset or cleanup was performed during this reporting task, and no live database state was changed to validate cleanup. The isolated mocked frontend was closed after its run. That teardown does not establish any live database cleanup.

## Limitations and consolidated integration

- Timetable days use neutral Day 1–6 labels because a numeric-to-weekday mapping was not established in the reviewed source.
- Day 7 uses the default current academic session. Historical-session selection, server-side attendance filters/pagination and stable backend exam IDs were deferred. Attendance filtering and pagination are local.
- Live acceptance remains limited to the observed synthetic records and same-session navigation. Adversarial or induced failure scenarios retain mocked evidence.
- Student 1 should update the three shared responsive tests and rerun the integrated Node, mocked browser, lint and build checks. The feature-local tests already fall under the configured Node and Playwright discovery patterns. The Day 7 browser spec currently provides its own three academic endpoint responses. Centralize those mocks only if needed by the shared suite.
- PR #10 is ready for source review. Consolidated merge verification remains pending a successful shared browser run after the stale assertions are updated.

No staging, commit, push, merge, implementation edit, backend edit or database operation was performed for this report.
