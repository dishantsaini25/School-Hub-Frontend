# SchoolHub V5.1 — Student 4 Day 8 Execution Report

## 1. Objective and assigned responsibilities

Student 4 (Sonu Singh) delivered the Parent Portal Fees and Payments and Receipts pages. The work connects parents to authorized child invoices, account-owned payment history, and server-authorized test-mode receipt details. Day 8 is a read-only finance checkpoint.

## 2. Student 1 policies and scope

- Preserve financial history exposed by authorized APIs and distinguish archived records from active payable invoices.
- Deny child-specific reads after ParentLink revocation. Parent-owned history can remain visible where the backend permits it. Receipt availability is checked on demand by the backend.
- Derive total and paid invoice amounts from a complete, successfully validated child invoice collection. Keep all sums in integer paise and reject ambiguous or mixed-currency records.
- Reuse existing authentication, child selection, navigation, request lifecycle, and shared UI. Keep implementation and tests within `portals/src/features/parent/`.
- Partial payments, itemized invoices, receipt downloads, checkout, provider acceptance, and payment or invoice writes are outside scope.

## 3. Repository baselines

| Repository | Branch | Verified baseline |
| --- | --- | --- |
| School-Hub-Backend | `develop` | `c5c3d9d` |
| School-Hub-Frontend | `feature/s4-d08-parent-finance` | `80615ac` |

The frontend was reviewed with the eight Day 8 implementation and test files in its working tree. Git delivery is pending; no Day 8 commit or PR identifier is recorded here.

## 4. Completed financial workflows

- `/parent/fees` shows the selected child's invoice summary, invoice list, and invoice details. It displays payer-scoped payment history in a separate section.
- `/parent/receipts` shows paid payment-history rows as receipt candidates, then requests verified receipt details on demand. Archived payment rows are identified and show receipt unavailability.
- The pages handle loading, errors, retries, empty lists, child access denial, and unavailable receipts using the existing Parent Portal styling.

## 5. Verified backend API contracts

All endpoints below use HTTP GET, an empty request body, and the success envelope `{ success: true, message: 'OK', data }`. Requests from the Parent Portal use the existing authenticated parent bearer session. Path IDs use 24 lowercase hexadecimal characters. The three financial reads have strict empty queries, so the portal sends no server filtering, sorting, or pagination parameters.

| API path | Parameters and data | Authorization and behavior |
| --- | --- | --- |
| `/api/v1/parent/children/:id/dashboard` | Student ID and optional `sessionId`. Data contains `name`, `section`, `rollNo`, `attendancePercent`, `latestResult`, `assignments`, and `duePaise`. Attendance and result may be null. | Requires an active child link and academic context. The server's unpaid invoice sum spans sessions and can include archived invoices. The Day 6 dashboard retains this scope. |
| `/api/v1/parent/children/:id/invoices` | Student ID. Returns the complete matching `Invoice[]` with `_id`, `head`, `amountPaise`, `dueDate`, `paid`, child reference, and archive metadata. The model also permits optional application and timestamp metadata as applicable. | Requires an active child link and active student. Includes paid, unpaid and archived matching invoices. There is no standalone parent invoice detail endpoint. |
| `/api/v1/parent/payments` | No path parameters. Returns payer-owned `Payment[]` with local payment ID, invoice reference, status and archive metadata. Provider identifiers and the paid timestamp can be absent. | Scoped to the authenticated payer. History does not supply a verified amount or child name, and the listing does not require a current child link. |
| `/api/v1/payments/:id/receipt` | **Local payment ID.** Returns `{ receiptNo, amountPaise, paidAt, currency }` with a server-issued `TEST-` reference and INR. | For a student invoice, the backend checks the active payment and invoice, current child link, recorded payer, and captured payment state. The applicant status-token flow is outside the Parent Portal scope. |

Invalid inputs can return `400`, invalid or expired authentication `401`, and denied role, child or payer access `403`. The receipt endpoint returns `404` when the payment or invoice is missing or archived, and `409` when capture or reconciliation is pending. There is no receipt list or file-download endpoint.

Backend evidence at `c5c3d9d` includes `src/routers/family.router.js`, `src/controllers/family.controller.js`, `src/validators/family.validator.js`, `src/services/parent.service.js` (invoice and dashboard reads), `src/services/billing.service.js` (payer history), `src/services/payment.service.js` (receipt authorization and projection), and the Invoice and Payment models.

## 6. Frontend architecture and data flow

The parent route guard and layout host both pages. `LinkedChildren` and the existing selector produce the verified child ID for `useLinkedChildRead()`. The shared authenticated API client sends the GET, and `financeData.js` validates and projects the result before rendering. Payer history has its own session-bound read, independent of the child selector. Receipt dialogs fetch only when opened and render the backend response after validation.

## 7. Aggregation, currency and archives

`parseChildInvoices()` validates the complete authorized collection, including row identity, archive and paid status, due date and integer amount. It rejects paginated, malformed, duplicate, or mismatched-child inputs before any totals are presented. Total invoiced and paid invoice totals include matching archived history. Active outstanding sums only active unpaid invoices. Neither those totals nor the paid invoice label imply a sum personally paid by the signed-in parent.

Safe integer sums are checked for overflow. INR formatting preserves the paise remainder using integer arithmetic. Missing or malformed financial values produce an error instead of an invented zero. A valid empty invoice list yields zero totals.

## 8. Invoice details and local controls

The invoice table shows fee description, amount, due date, payment status and archive state. The details modal uses the current authorized list row. Payment-status and archive filters, due-date or amount sorting, and 10-row pagination run locally. Aggregate cards are calculated before any of these controls are applied. No backend write or standalone detail call is needed.

## 9. Payment history and receipts

Payment history shows invoice-associated payment references, pending or paid status, archive state, and available paid timestamps. It does not infer a child identity or transaction amount. The Receipts page lists paid candidates and requests the official test-mode JSON for an eligible payment. The dialog displays the verified receipt number, amount, INR currency and paid timestamp. A candidate is only a starting point for the server authorization check.

## 10. Child and session isolation

The read lifecycle matches the active parent session, selected child, authorization-list identity, selection revision, loader and retry attempt. Changing the child hides old data immediately. Cleanup aborts obsolete requests and ignores late responses, including A→B→A transitions. Child denial offers a linked-child refresh. Account changes and sign-out invalidate old history. Closing a receipt dialog aborts its pending read, and late replies cannot populate a closed or replacement dialog.

## 11. Changed-file inventory

All paths are relative to `portals/src/features/parent/`.

| File | Responsibility |
| --- | --- |
| `api.js` | Add invoice, payment-history and receipt GET helpers using the shared authenticated client. |
| `routes.jsx` | Bind the existing Fees and Payments and Receipts navigation routes to real pages. |
| `financeData.js` | Validate and project financial responses. Compute safe totals, format INR and provide local invoice filters, sort and pagination. |
| `components/PaymentHistory.jsx` | Load session-bound payer history and render the reusable payment table and feedback. |
| `pages/FeesPage.jsx` | Render the selected-child summary, authorized invoice list and dialog, and separate payer history. |
| `pages/ReceiptsPage.jsx` | Render candidates and fetch authorized receipt details in a cancelable dialog. |
| `test/finance.test.js` | Cover validation, money arithmetic, complete-collection totals, local controls and record isolation. |
| `test/finance.spec.js` | Cover finance workflows with synthetic Playwright responses. |

This documentation checkpoint adds only `DAY-8-EXECUTION-REPORT.md`.

## 12. Manual live verification

Student 4 previously verified live parent sign-in, the existing dashboard and the Fees and Payments page on the assigned private development setup. The selected child showed **INR 3,500.00 total invoiced**, **INR 0.00 paid**, and **INR 3,500.00 active outstanding**. The active, unpaid Tuition invoice had due date **2027-01-13**. The invoice details matched the list. Switching to the second child updated the selector and heading.

Both children displayed identical live financial amounts, so distinct financial data isolation was not established through manual screenshots. The parent payment history and receipt candidates had their expected empty states. **Actual paid receipt details, live unauthorized access, and live ParentLink revocation were not exercised.**

## 13. Final automated verification

These are the accepted final results. This documentation step did not rerun the checks.

| Check | Actual final result |
| --- | --- |
| `npm run test:node` | **201 passed, 0 failed, 0 skipped**, including 8 finance Node tests |
| Consolidated mocked Playwright | **25 passed, 0 failed, 0 skipped** in one run |
| Finance browser scenarios | **5 passed** |
| Child academics browser scenarios | **5 passed** |
| Parent dashboard browser scenarios | **15 passed** |
| `npm run lint` | Passed |
| Standard `npm run build` | Passed with the project configuration |
| Whitespace | `git diff --check` and direct checks of untracked implementation files passed |

Mocked scenarios covered complete totals, paid/unpaid and archived records, filtering and pagination, empty history, receipt responses and denial, revocation, rapid switching, cancellation, refresh and account isolation, loading, errors, and retry. The earlier Playwright run had 23 passes and two failures: a dashboard sign-in timeout and a receipt fixture that advanced twice during StrictMode mount replay. Both passed targeted reruns, and neither recurred in the final clean consolidated run.

## 14. Playwright isolation

The live portal occupied port 5173. Final verification used an isolated Vite frontend on loopback port 15173 with a temporary Playwright configuration outside tracked files. The configuration retained the project setup and pointed the test browser's portal origin at that isolated frontend. Shared synthetic fixtures handled authentication and the existing parent routes, while feature-local intercepts supplied financial responses. Direct browser access to the backend API was blocked. The temporary configuration and test frontend were cleaned up after the run. The live portal and private database were outside the mocked run.

## 15. Security and ownership audit

All eight implementation files are in the assigned parent feature. The backend remains the authority for child and receipt access. Parent history remains account-scoped, and the frontend independently checks response ownership and request identity before displaying data. No backend, other-role, shared infrastructure, dependency, or environment files were changed by Day 8. The final scan found no credential patterns or whitespace errors in the eight implementation files.

## 16. Database operations and credential exposure

Final automated verification used synthetic responses without live database operations, live authentication requests, or payment transactions. Manual live observations were reported separately. This documentation step performed no database operations, resets, reseeding, credential inspection, or provider calls. No passwords, tokens, API keys, private environment values, or connection strings are recorded here.

## 17. Limitations and deferred functionality

- Parent invoice details are limited to the authorized invoice-list fields. Payer history lacks verified per-row amounts and child identities. Receipt listing uses paid payment records as candidates, with server approval required on each open.
- Partial payments, itemized invoices, receipt downloads, checkout, and live provider acceptance are outside scope.
- Live paid receipts, denied access and link revocation remain unverified. Their controlled frontend behavior was exercised through mocks.
- Local DNS remains an environment limitation. The backend was reported to have started successfully using a temporary DNS override. A permanent DNS fix was not verified.

## 18. Delivery readiness

**Ready for manual Git delivery after Student 4 approval.** The final Node, mocked browser, lint, standard build and whitespace checks passed. This report records the limits of live verification. No staging, commit, push, merge, or PR creation was performed in this documentation step.
