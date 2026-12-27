# SchoolHub V5.1 — Student 4 Day 9 Execution Report

| Item | Value |
| --- | --- |
| Student | Sonu Singh (Student 4) |
| Frontend branch | `feature/s4-d09-parent-progress-leave` |
| Frontend baseline | `c81c504` |
| Backend baseline | `develop` at `c5c3d9d` |
| PR target | `develop` |

## 1. Objectives and approved scope

Complete the Parent Portal workflows for Leave Requests, Academic Progress, and Assignments using existing backend APIs. Preserve Day 7 academic navigation, Day 8 financial workflows, and the shared linked-child selection and authentication lifecycle. Implementation and regression changes were confined to `portals/src/features/parent/`. Teacher-side implementation and joint live acceptance are separate team responsibilities.

## 2. Parent Leave Management

The Leave Requests page shows the selected child's history for the signed-in guardian. The form validates both calendar dates, their order, and a trimmed reason of 1–180 characters. It retains input after recoverable failures and displays field errors, overlap conflicts, loading, submitting, success, empty, and retry states. History displays `pending`, `approved`, and `rejected` and shows the backend's optional teacher `note`. A successful submission clears the form and refreshes history for the same authorized child.

## 3. Academic Progress

The progress page renders monthly attendance percentages and published examination results from the selected child's academic context. The attendance calculation comes from the backend's daily attendance records (period 0), with present and late counted as attended. A reported 0% is displayed as zero. Exam rows distinguish an absent student from a student who earned zero marks. The page links to Attendance, Timetable, and Results.

## 4. Assignments

The page shows active published assignments for the enrolled section and the selected child's own active submission, where one exists. A null submission displays “Not submitted.” The UI shows late submissions, marks including earned zero, and teacher feedback when returned. Empty collections have their own state.

## 5. Day 7 reuse

My Children, Attendance, and Timetable retain their existing implementations. Results still uses its existing read flow and now shares `PublishedResultsTable` with Progress. Day 7 browser regressions covered selection persistence, attendance filtering and pagination, academic retries, obsolete response cancellation, and absence versus earned zero.

## 6. Verified API contracts and request flow

The table uses the backend's `/api/v1` prefix. The Day 9 frontend uses the current academic session by omitting the optional `sessionId` on academic reads. Listed reads are unpaginated. Successful responses use `{ success: true, message: "OK", data }`.

| Endpoint | Request | Success and access |
| --- | --- | --- |
| `GET /api/v1/parent/children` | No query fields | 200 with active ParentLink rows and populated student names. Archived links, archived or missing students, and non-student references are excluded. |
| `GET /api/v1/parent/children/:id/leaves` | Child ObjectId, no query fields | 200 with leave rows scoped to both the child and authenticated guardian, or `[]`. Requires an active link. |
| `POST /api/v1/parent/children/:id/leaves` | Child ObjectId and strict `{ fromDate, toDate, reason }` body. Dates are ISO calendar dates. No query fields. | 201 with the new pending row. Requires an active link and current enrollment. The write and class-teacher notification use the backend transaction. Invalid input returns 400, a denied link returns 403, unavailable enrollment can return 404, and pending date overlap returns 409. |
| `GET /api/v1/parent/children/:id/progress` | Child ObjectId and optional `sessionId` | 200 with `{ results, monthly }` for the linked child and enrolled academic context. Monthly rows contain `month` and `percentage`. |
| `GET /api/v1/parent/children/:id/assignments` | Child ObjectId and optional `sessionId` | 200 with published assignment rows, each with a child-specific `submission` or `null`. Requires the linked child's enrolled academic context. |
| `GET /api/v1/teacher/leaves` | No query fields | 200 with active pending requests visible to the teacher within their current class-teacher scope. |
| `PATCH /api/v1/teacher/leaves/:id` | Leave ObjectId and strict `{ status, note }` body. Status is `approved` or `rejected`. | 200 with the updated row for an in-scope pending request. The service records the decision, notifies the submitting guardian, and writes an audit entry. Repeating an in-scope decision returns 409. Out-of-scope records are unavailable through the scoped lookup. |

The Parent Portal takes the child ID from the authorized Redux selection, calls the feature API wrapper through the shared authenticated client, validates the response, and renders only data that still matches the current selection and session. The server derives guardian identity from authentication. The parent ID passed to the frontend leave parser is used for response verification and is not sent in the mutation body. Malformed identifiers and invalid input follow shared validation, and unauthenticated requests require sign-in. Sources include backend `src/routers/family.router.js`, `src/contracts/family.contract.js`, `src/validators/family.validator.js`, `src/services/parent.service.js`, `src/services/academicView.service.js`, `src/routers/teacher.router.js`, and `src/services/teacherLeave.service.js`.

## 7. Child switching, ParentLink authorization, and stale responses

The existing linked-child lifecycle reuses the authenticated session, authorized child list, and selection revision. Switching children clears obsolete content and cancels in-flight reads. The UI applies a response only when the parent session, child, and request identity still match. A denied link hides the leave form and prior history and offers a linked-children refresh. Account changes invalidate old read and submission responses. Backend link checks remain authoritative on each relevant request.

## 8. Duplicate submission and uncertain writes

A synchronous in-flight guard blocks repeated clicks or native form submissions while the request is pending. The shared client does not automatically replay POST mutations. If delivery or persistence is uncertain, the UI preserves the form and requires a history read before allowing a deliberate retry. An aborted browser request does not establish that the server abandoned the transaction. Backend overlap checking includes date boundaries and pending requests for the same child across guardians.

## 9. Fees and Receipts regression

Invoices remain scoped to the linked child. The mocked finance suite confirmed that switching between children with different invoices updates the invoice view without reloading or changing payer-scoped payment history. Separate mocked receipt scenarios covered lookup by local Payment ID, backend denial, retry, cancellation, and account switching. On the backend, `GET /api/v1/parent/payments` is scoped to the authenticated payer. `GET /api/v1/payments/:id/receipt` validates invoice/payment access and captured-payment state for the receipt. Manual live verification covered invoice display and the Receipts empty state only.

## 10. Changed-file inventory

Paths are relative to `portals/src/features/parent/`.

| File | Responsibility |
| --- | --- |
| `academicData.js` | Shares the existing result parser with Progress. |
| `api.js` | Adds authenticated leave, progress, and assignments API wrappers. |
| `childLearningData.js` | Validates leave input and interprets child-scoped responses, including status, zero values, and ownership checks. |
| `components/PublishedResultsTable.jsx` | Shares published-result rendering and the absence-versus-zero presentation. |
| `pages/AssignmentsPage.jsx` | Renders published assignments, submission status, marks, and feedback. |
| `pages/LeaveRequestsPage.jsx` | Renders leave history and the guarded application form. |
| `pages/ProgressPage.jsx` | Shows monthly attendance and published results, with links to Day 7 screens. |
| `pages/ResultsPage.jsx` | Reuses the extracted results table while preserving its existing read flow. |
| `routes.jsx` | Connects Leave Requests, Academic Progress, and Assignments to existing parent routes. |
| `test/day9.test.js` | Covers input validation, ownership, parser behavior, and pre-request rejection. |
| `test/day9.spec.js` | Covers mocked leave and academic workflows, including uncertain writes, revoked links, and session changes. |
| `test/finance.spec.js` | Adds the regression for invoice switching with stable payer-scoped payment history. |
| `DAY-9-EXECUTION-REPORT.md` | Documents verification evidence and the pending joint acceptance plan. |

## 11. Automated verification

The following results are from the completed consolidated verification. The report step did not rerun the suites.

| Command or check | Purpose | Recorded result |
| --- | --- | --- |
| `npm run test:node` | Complete frontend Node suite | 231 passed, 0 failed, 0 skipped |
| Playwright CLI command below | Consolidated mocked parent browser regression | 32 passed, 0 failed, 0 skipped |
| `npm run lint` | Repository ESLint | Passed |
| `npm run build` | Standard Vite production build | Passed |
| `git diff --check` and a direct PowerShell whitespace scan of untracked files | Check tracked and untracked whitespace | Passed |

```text
node node_modules/@playwright/test/cli.js test --config <temporary-isolated-config> --workers=1 e2e/parent-dashboard.spec.js src/features/parent/test/child-academics.spec.js src/features/parent/test/finance.spec.js src/features/parent/test/day9.spec.js
```

The mocked run covered **15 Dashboard**, **5 Day 7 Academics**, **6 Day 8 Finance**, and **6 Day 9 Leave and Progress** scenarios. It used synthetic API intercepts and a disposable Vite server on `127.0.0.1:15173`. Chromium's resolver blocked requests to the live API port. The temporary configuration and server were cleaned up after the run. These results provide browser behavior evidence under controlled responses.

## 12. Manual live observations

Student 4 reported successful parent login and dashboard loading, leave history and form rendering, and switching between two linked children. Previously displayed leave history was cleared on child switch, and an empty history was observed. The live observations also covered monthly attendance and published marks, assignment marks and teacher feedback, Fees and Payments invoice display, and the Receipts empty state.

The feature checks above were reads and UI observations. Login is a separate authentication action and may create or update authentication session records. Authentication writes were not independently audited. No live leave submission, teacher decision, authorization denial, ParentLink revocation, or paid receipt opening was verified.

## 13. Joint cross-role acceptance plan

S1 confirmed that `schoolhub_int_d09_leave` is disallowed by the existing seed and live-verification guards. Do not use that database or change those guards. S1 will finalize the isolated environment and coordinate with Aadi and Student 4 after the relevant frontend changes are reviewed and available together.

| Fixture | Confirmed synthetic identity |
| --- | --- |
| Authorized parent | `parent@school.test` |
| Target student | `student2@school.test` |
| Authorized teacher | `teacher@school.test` |
| Unrelated parent | `parent2@school.test` |
| Unauthorized teacher | `teacher2@school.test` |

Use separate browser contexts for parent and teacher accounts, with separate contexts for denial cases. Resolve current synthetic resource IDs through authenticated APIs during approved testing. Resolve the parent-facing child ID through the linked-child response and match the target fixture using approved synthetic identity and enrollment evidence. Resolve the leave ID through the successful POST response and the authorized teacher's queue. Use the approved fixture evidence for security-negative cases and do not hardcode MongoDB IDs.

| ID | Preconditions | Actor | Steps | Expected result | Execution status |
| --- | --- | --- | --- | --- | --- |
| D09-01 | Active link, current enrollment, unused date range | Authorized parent | Select target child, enter valid dates and a synthetic reason, submit once | 201, one pending row in the correct child's history | PENDING — awaiting S1-approved isolated environment |
| D09-02 | D09-01 pending | Authorized teacher | Locate the pending request in a separate session and approve with a synthetic note | 200, status approved with the supplied note | PENDING — awaiting S1-approved isolated environment |
| D09-03 | D09-02 approved | Authorized parent | Refresh target child's leave history | Same request displays Approved and the teacher's note | PENDING — awaiting S1-approved isolated environment |
| D09-04 | Separate unused dates | Authorized parent and authorized teacher | Submit a second request, then reject it from the teacher session with a different synthetic note | New request becomes rejected. The approval case remains unchanged. | PENDING — awaiting S1-approved isolated environment |
| D09-05 | D09-04 rejected | Authorized parent | Refresh history in the parent session | Second request displays Rejected and the corresponding note | PENDING — awaiting S1-approved isolated environment |
| D09-06 | Parent has no active link to target | Unrelated parent | Confirm selector excludes target. Issue the direct history request using the resolved target ID. | 403, no target leave rows or notes | PENDING — awaiting S1-approved isolated environment |
| D09-07 | Teacher outside class-teacher scope, known pending request | Unauthorized teacher | Open the teacher queue and attempt to decide the out-of-scope request. | Queue excludes the row. Scoped update denies access and leaves the request unchanged. | PENDING — awaiting S1-approved isolated environment |
| D09-08 | A request is already decided and still in scope | Authorized teacher | Repeat the decision with a different synthetic note. | 409. Original status and note remain unchanged. | PENDING — awaiting S1-approved isolated environment |
| D09-09 | Valid active link and enrollment | Authorized parent | Enter an end date before the start date. If approved, verify the same invalid payload through the authenticated API. | UI prevents submission. API rejects the invalid range with 400 and history does not gain a row. | PENDING — awaiting S1-approved isolated environment |
| D09-10 | Unused range for the initial submission | Authorized parent | Trigger rapid repeated clicks on one submission, then issue a separate overlapping request while it is pending. | One initial request is saved. Backend returns 409 for the overlap, including an equal boundary. | PENDING — awaiting S1-approved isolated environment |
| D09-11 | Two linked children with distinguishable histories | Authorized parent | Switch children, navigate away and back, then reload the page. | In-app selection is retained while valid. On reload, initial selection resolves only from current links, and displayed history matches the selected child. | PENDING — awaiting S1-approved isolated environment |
| D09-12 | Controlled response delay and separately authorized link-revocation setup | Authorized parent and S1-designated fixture operator | Switch while a response is pending and verify the late result is ignored. In the approved revocation case, recheck access and refresh links. | No obsolete history appears. The denied child form and history are hidden, and refreshed links exclude the revoked child. | PENDING — awaiting S1-approved isolated environment |

Keep a sanitized operation log of resolved synthetic parent, student, teacher, link, and leave IDs as applicable, environment label, scenario ID, actor role, timestamp, method and path, expected and actual outcome, and persisted state where verified. Record any associated synthetic notifications, audit entries, and fixture link mutations if their IDs are available. Track cleanup by resource, approval, action, and verified result. Mark unperformed or unverified cleanup explicitly. Cleanup needs separate approval and has not been performed during this report step.

## 14. Backend contract limitations

Progress exposes published results and monthly percentages. It does not supply rankings, an aggregate performance grade, or month-by-month raw attendance counts in this response. Assignments provide a subject reference, not a populated subject name, and do not supply a letter grade. The leave overlap check is child-wide, while leave history is guardian-scoped. A guardian may receive a conflict without being able to see the other guardian's request. The client reports uncertainty rather than treating a timeout or browser cancellation as proof that no write occurred.

## 15. Pending acceptance

Live leave creation, teacher queue and decisions, parent readback of live teacher remarks, direct live authorization denial, live revocation, and opening a live paid receipt remain pending. Joint execution requires S1's chosen isolated environment and coordination with Aadi. No live results are inferred from the mocked tests.

## 16. Security and ownership verification

All 12 implementation and test files are Parent-feature files. The parent role gate, authenticated client, server-side ParentLink checks, session-aware response guards, and payer-scoped finance boundaries remain in place. The joint plan lists only confirmed synthetic fixture identities and no authentication secrets, private environment values, connection strings, or hardcoded MongoDB IDs. Preparing this report performed no live authentication, database operations, provider calls, or cleanup.

## 17. Git status and delivery readiness

The frontend is on `feature/s4-d09-parent-progress-leave` at `c81c504`. Git shows five modified and eight untracked files, all within the Parent feature, with an empty staging area. The only file added during this report step is this document. The backend remained clean on `develop` at `c5c3d9d`.

**Ready for source review and manual Git delivery to a PR targeting `develop`. Joint live acceptance remains pending.**
