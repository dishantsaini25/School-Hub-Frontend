# SchoolHub V5.1 · Student 4 Day 12–13 Execution Report

| Item | Verified reference |
| --- | --- |
| Student | Sonu Singh (Student 4) |
| Frontend branch | `feature/s4-d12-13-admissions-payments` |
| Frontend HEAD and local and remote develop | `506e8c28880a23cb259a7c053290222dbdcafe7f` |
| Backend develop and remote develop | `5ff4c492a91f8e1c50ad4feb2464d36b485bf44b` |
| PR target | `develop` |

## Scope and completed workflows

- **Admin Applications.** Server-side filters and pagination, exact-ID details, status and archive visibility, explicit approve and reject confirmation with a required note, backend-generated admission invoice display, and account-scoped readback when the decision outcome is uncertain.
- **Admin Enrollment.** Active approved application and verified paid active admission invoice, application-bound session/class, active section selection, advisory capacity, and backend-validated creation of the student, guardian, link, and enrollment. The form validates the roll number, student email, and the 12-character minimum and 72 UTF-8 byte maximum for both initial passwords.
- **Admin Finance UX.** Readable academic labels, paged searchable selectors, invoice preview, archive review with a required reason, server-driven filters and pagination, and clear readback and administrator resolution controls. Archive confirmation explains why amounts on previously issued invoices are retained.
- **Parent Checkout.** Child-scoped invoice selection and amount confirmation. The provider interface is `available()` and `launch(order, { signal })`. Mocked checkout uses an injected adapter. The production adapter reports unavailable and prevents order creation.
- **Parent Portal UX.** One Redux child selection across Dashboard, My Children, Attendance, Timetable, Results, Progress, Assignments, Fees, and Leave. Dashboard separates backend all-unpaid invoices from active outstanding dues. Payer-wide payment history and Receipts retain account scope. Existing leave validation, overlap handling, teacher remarks, and read-only reconciliation remain in use.
- **My Teachers and Examinations.** Teacher allocations group by teacher ID and deduplicate subjects by ID. The schedule includes all active authorized exams, including those with unpublished results, and preserves calendar dates. Schedules omit obtained marks, grades, and publisher metadata. Result publication does not establish the existence of the selected child's result. The existing Results route handles individual result discovery.

Shared controls include RoutePills, RowActions, SearchableSelect, DataTable, Pagination, dialogs, and loading, empty, and error feedback. The supported Parent routes retain keyboard navigation and child context without a second selection store.

## Verified API contracts

All paths below are relative to `/api/v1`. Successful responses use the shared success, message, and data envelope. Admin discovery includes pagination. Parent academic reads default to the current active session and accept an optional `sessionId`; this frontend uses the default.

| Contract | Request, response, and authority |
| --- | --- |
| `GET /admin/applications` | Admin discovery by supported filters and pagination. Details use exact `id` and `limit=1`, then validate the returned ID. |
| `PATCH /admin/applications/:id/status` | Admin sends `{ status, note }` for an active submitted application. Approval creates its Admission invoice transactionally. A successful decision response is checked against the application and intended decision. |
| `POST /admin/applications/:id/enroll` | Admin sends `{ sectionId, rollNo, studentEmail, studentPassword, parentPassword }`. Backend requires verified payment and checks active placement, conflicts, and capacity. The response is checked against the expected session, section, and roll number. |
| `GET /admin/fee-structures` and `GET /admin/fee-structures/:id` | Admin discovery and exact active fee lookup for invoice preflight. |
| `POST /admin/fee-structures`, `PATCH /admin/fee-structures/:id`, `DELETE /admin/fee-structures/:id` | Admin supplies the session, class, fee head, and integer paise amount on creation, edits allowed fields, or archives with `{ reason }`. |
| `GET /admin/invoices`, `POST /admin/invoices` | Admin browses server-paginated records and issues student invoices using only `{ studentId, feeId, dueDate }`. Backend validates enrollment and copies the authoritative head and price. Admission invoices use the application decision flow. |
| `GET /parent/children` and `GET /parent/children/:id/{dashboard,attendance,timetable,results,progress,assignments,teachers,exams}` | The linked-child list filters inactive links and students. Academic reads verify both the active link and enrollment. Dashboard returns school-calculated metrics. Results and Progress use published result data. Teachers and schedules are unpaginated. |
| `GET /parent/children/:id/invoices`, `GET /parent/payments` | Invoice access requires an active link to the child. Payment history is scoped to the signed-in payer. These collections use separate selectors and parsers. |
| `POST /payments/orders`, `POST /payments/verify`, `GET /payments/:id/receipt` | Checkout sends only `invoiceId` to request a test order. The response supplies `paymentId`, `orderId`, `keyId`, integer `amount`, and `currency`. Verification sends order-bound proof and checks the returned local payment ID and status. Receipt access is verified on the backend. |
| `GET /parent/children/:id/leaves`, `POST /parent/children/:id/leaves` | The parent reads their own leave history for the linked child and sends `{ fromDate, toDate, reason }` for leave creation. The write returns the saved pending request and uses the existing teacher notification workflow. |

Primary backend references are `src/routers/family.router.js`, `src/validators/family.validator.js`, and the admission, payment, billing, ParentLink, parent, and academic view services.

## Source review and corrections

| Severity | Finding | Resolution |
| --- | --- | --- |
| Medium | The Admin invoice duplicate check used the price from the selected search result. A fee edit after selection could leave the duplicate comparison on the previous price. | Re-read the active fee by ID under the submission lock before duplicate discovery. When price, head, session, or class changes, refresh the preview and invalidate repeat approval before dispatch. A browser regression proves that a duplicate at the new price requires fresh confirmation. |
| Medium, defensive | The Parent result parser ignored an explicit unpublished flag. The verified backend already filters Results to published exams. | Results and Progress now reject explicitly unpublished or malformed publication flags, while accepting the normal backend payload where the flag is omitted. The schedule parser retains both allowed schedule states. |
| Test quality | The prior responsive test allowed one extra dashboard read under StrictMode without checking its outcome. | The test now requires exactly one completed 200 read and verifies that any replayed request was aborted. Existing UI locator, fixture activation, sign-in timing, and table-scroll assertions were reviewed against actual interactions. |

The source review found no remaining release-blocking defect on this baseline. Concurrent fee edits between the final frontend check and backend issuance remain possible because the API accepts a fee ID and has no expected-price or revision precondition. The UI presents the backend-confirmed issued amount.

## Security, authorization, and recovery

- **Finance.** Integer paise are used for calculation and comparisons. The invoice preflight checks every relevant history page, validates complete pagination and unique identities, and matches student, fee head, amount, and due date. Repeat issuance requires explicit approval and fresh evidence. Synchronous locks and minimal account-scoped versioned recovery records are written before dispatch. Same-tab reload restores the review; storage failures and malformed or legacy markers fail closed. Readback distinguishes matching, unchanged, conflicting, unavailable, and absent evidence where determinable. Resolution requires an administrator acknowledgement and reason. A matching record does not identify which request caused it.
- **Admissions and enrollment.** Exact-ID records and invoice evidence are rechecked before dispatch. The admission invoice comes from the approval transaction. Recovery retains minimal identifiers and intended decision or placement, with no credential data. Initial passwords are masked, held in form state for the authorized submission, cleared after a settled attempt, and discarded on unmount. Readback does not replay an uncertain write.
- **Payments.** Fresh authorized invoice and payer records, order validation, explicit payable amount confirmation, synchronous locks, and minimal recovery markers gate the mocked flow. The paid UI follows a verified backend result or a matching paid invoice and payer payment record. Receipts require current server authorization. Stored checkout evidence carries local identity, amount, payment ID and stage, with no provider proof or credentials. No real provider call was made.
- **Parent context.** Only verified linked children can be selected. Requests carry a session and selection revision. Switching child/account clears stale displayed data, cancels obsolete work, and ignores late replies. Revoked links use the existing refresh path. Pending mutations remain bound to their initiating child and account.

## Integration and limitations

- Live remote refs matched both approved develop baselines. PR #38 head `255890c062468e1f45aacb30211813339c198ef9` matched the locally inspectable Student 3 ref.
- Parent `routes.jsx` is the shared integration point. Keep Student 3's lazy Notifications import and navigation-driven registration, the existing Communication mapping, and both explicit S4 academic routes under the same Parent role guard. Keep Student 3's Notifications sidebar entry. The existing Parent sidebar test expects 13 links on this baseline; after integrating #38, explicitly verify the added Notifications link and adjust that assertion to the joined sidebar. Run the Parent routing/selection and Student 3 route regressions on the integrated tree. This source comparison is separate from merged-tree runtime verification.
- Enrollment consumes existing Student 2 academic APIs and reflects server capacity and conflict behavior. Admin Academics, Student Portal, shared navigation, Communication, Notifications, and Public Applicant Checkout contain no S4 changes in this delivery.
- The production payment adapter is intentionally unavailable. Live payment-provider acceptance remains pending. Same-tab recovery does not provide cross-tab or external-client idempotency.
- An unresolved backend `creating` payment reservation can survive a lost or ambiguous provider-order response. Payment and invoice reads support review, but the current backend exposes no release or repair endpoint. The portal blocks automatic order replay.
- Mocked browser traffic exercised frontend behavior only. Live mutation, provider, and database acceptance were outside this run. Profile and Policy Assistance remain outside this delivery.

## Verification

Executed from `portals/` with Node `v24.15.0` and npm `11.12.1`.

| Gate | Result |
| --- | --- |
| `npm run test:node` | 282 passed, 0 failed, 0 cancelled, 0 skipped. Reported duration 8.38 seconds. Exit 0. |
| Consolidated mocked browser regression | 160 passed, 0 failed, 0 skipped across 16 specs. Reported duration 3.2 minutes. Exit 0. One consolidated run, with no retries or reruns. |
| `npm run lint` | Full ESLint passed. Exit 0. |
| `npm run build` | Standard Vite production build passed in 3.19 seconds, with no reported build warnings. Exit 0. Test adapter markers were absent from the built assets in the spot check, and checkout retained its unavailable state. |
| `git diff --check` and direct tracked/untracked whitespace scan | Passed for the delivery scope, including the untracked report. |

Exact browser command (PowerShell):

```powershell
$mockSpecs = @(
  'src/features/admin/workflows/admission.spec.js'
  'src/features/admin/workflows/enrollment.spec.js'
  'src/features/admin/workflows/finance.spec.js'
  'src/features/parent/test/checkout.spec.js'
  'src/features/parent/test/child-academics.spec.js'
  'src/features/parent/test/day9.spec.js'
  'src/features/parent/test/finance.spec.js'
  'src/features/parent/test/optional-academics.spec.js'
  'src/features/parent/test/parent-ux.spec.js'
  'e2e/parent-dashboard.spec.js'
  'e2e/admin-operational-records.spec.js'
  'e2e/navigation.spec.js'
  'e2e/responsive.spec.js'
  'e2e/session.spec.js'
  'e2e/shared-ui.spec.js'
  'src/features/communication/tests/cross-role.spec.js'
)
npm run test:browser -- @mockSpecs --workers=2
```

Responsive tests passed for both optional academic pages and the Admin finance and enrollment flows at 320, 375, 768, and 1440 px. Parent UX coverage also checks the Dashboard, My Children, Attendance, Timetable, Results, Progress, Assignments, Fees, Leave, and Receipts. Browser runs use a loopback frontend and synthetic API intercepts. The only browser runner warning concerned the precedence of its color-output options.

## Exact delivery inventory and proposed manual commands

Review the patch against `develop` before delivery. The explicit allowlist below includes the execution report and excludes generated build and browser artifacts. Run these from the frontend repository root after review.

Final frontend status contains 25 modified tracked files and 22 untracked files, with an empty staging area. The backend working tree is clean. Source and fixture inspection found no private credentials or environment values, persisted payment proofs, debug logs, generated output in the delivery inventory, dependency changes, or author trailers.

```powershell
$deliveryFiles = @(
  'portals/e2e/parent-dashboard.spec.js'
  'portals/src/features/admin/workflows/AdmissionActions.jsx'
  'portals/src/features/admin/workflows/AdmissionEnrollmentDialog.jsx'
  'portals/src/features/admin/workflows/FinanceForms.jsx'
  'portals/src/features/admin/workflows/OperationalRecordsPage.jsx'
  'portals/src/features/admin/workflows/WorkflowPresentation.jsx'
  'portals/src/features/admin/workflows/admission.spec.js'
  'portals/src/features/admin/workflows/admission.test.js'
  'portals/src/features/admin/workflows/admissionApi.js'
  'portals/src/features/admin/workflows/enrollment.spec.js'
  'portals/src/features/admin/workflows/enrollment.test.js'
  'portals/src/features/admin/workflows/enrollmentApi.js'
  'portals/src/features/admin/workflows/finance.spec.js'
  'portals/src/features/admin/workflows/financeApi.js'
  'portals/src/features/parent/DAY-12-13-EXECUTION-REPORT.md'
  'portals/src/features/parent/academicData.js'
  'portals/src/features/parent/api.js'
  'portals/src/features/parent/checkoutData.js'
  'portals/src/features/parent/components/ChildAcademicPage.jsx'
  'portals/src/features/parent/components/ChildContext.jsx'
  'portals/src/features/parent/components/ChildSelector.jsx'
  'portals/src/features/parent/components/InvoiceCheckout.jsx'
  'portals/src/features/parent/components/PaymentHistory.jsx'
  'portals/src/features/parent/components/PublishedResultsTable.jsx'
  'portals/src/features/parent/components/StatusLabel.jsx'
  'portals/src/features/parent/financeData.js'
  'portals/src/features/parent/pages/AssignmentsPage.jsx'
  'portals/src/features/parent/pages/AttendancePage.jsx'
  'portals/src/features/parent/pages/ChildrenPage.jsx'
  'portals/src/features/parent/pages/DashboardPage.jsx'
  'portals/src/features/parent/pages/ExaminationsPage.jsx'
  'portals/src/features/parent/pages/FeesPage.jsx'
  'portals/src/features/parent/pages/LeaveRequestsPage.jsx'
  'portals/src/features/parent/pages/MyTeachersPage.jsx'
  'portals/src/features/parent/pages/ProgressPage.jsx'
  'portals/src/features/parent/pages/ReceiptsPage.jsx'
  'portals/src/features/parent/pages/TimetablePage.jsx'
  'portals/src/features/parent/routes.jsx'
  'portals/src/features/parent/test/checkout-mount.js'
  'portals/src/features/parent/test/checkout.spec.js'
  'portals/src/features/parent/test/checkout.test.js'
  'portals/src/features/parent/test/child-academics.spec.js'
  'portals/src/features/parent/test/day9.spec.js'
  'portals/src/features/parent/test/day9.test.js'
  'portals/src/features/parent/test/optional-academics.spec.js'
  'portals/src/features/parent/test/optional-academics.test.js'
  'portals/src/features/parent/test/parent-ux.spec.js'
)
git status --short --branch --untracked-files=all
git ls-remote origin refs/heads/develop
git add -- @deliveryFiles
git diff --cached --name-status
git diff --cached --stat
git diff --cached --check
git diff --cached
git status --short --branch
git commit -m "feat(family): complete admissions and parent payment workflows"
git push -u origin feature/s4-d12-13-admissions-payments
```

Stop before committing if the upstream baseline or staged scope differs from the reviewed state.

**Proposed PR title**

feat(family): complete admissions, parent checkout, and portal workflows

**Proposed PR description**

> Completes Admin application review, paid enrollment, fee and invoice usability, Parent checkout with an injectable mock and unavailable production adapter, child-context UX, My Teachers, and Examinations. Preserves scoped reads, exact paise amounts, duplicate safeguards, and explicit recovery. The Day 12–13 execution report records the consolidated Node and mocked browser results, full lint and production build, test-mode limitations, and PR #38 integration note. Live payment acceptance remains pending.
