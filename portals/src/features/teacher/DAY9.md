# Teacher leave and REST communication contracts

Verified against backend `c5c3d9d6e7d2c0165141a380c166df52b3e8faf2`. Paths below are relative to `/api/v1`. Success envelopes contain `success`, `message`, and `data`. Paginated replies also contain `pagination: { page, limit, total, totalPages }` at the top level. Both paginated reads default to page 1 and limit 25, accept page 1–10000 and limit 1–100, and sort by creation time then ID, descending. The Teacher UI uses 25 per page. Path IDs are 24 lowercase hexadecimal characters. Fields omitted below are rejected by the strict request schemas.

| Method and route | Role and resource authorization | Request | Success | Relevant constraints |
| --- | --- | --- | --- | --- |
| GET `/teacher/leaves` | Teacher and current class-teacher section with an active student enrolled in that same section | Empty query | 200 `LeaveRequest[]` | Pending-only, no pagination or filters. Records contain student, parent and section IDs, dates, reason, status and optional note. Student names are not populated. |
| PATCH `/teacher/leaves/:id` | Teacher, same section and membership checks at write time | Empty query. `{ status: approved or rejected, note: string }`, trimmed note 1–180 | 200 updated `LeaveRequest` | Pending-only. 409 for a processed request, 404 when outside the eligible record scope, and authorization checks can deny changed section or membership. The backend notifies the submitting guardian. |
| GET `/notifications` | Any authenticated role. Recipient is the current actor | `page`, `limit` | 200 paginated `Notification[]` | Active records, with `_id`, `userId`, `text`, `read`, and timestamps. There is no title or global unread total. |
| PATCH `/notifications/:id/read` | Any authenticated role, active record belonging to current actor | Empty query and body | 200 updated `Notification` | Sets read to true, repeat is a no-op, 404 for an unavailable record. |
| GET `/chat/conversations` | Teacher, student or parent participant, active accounts, current student enrollment and teacher allocation, plus active parent link when applicable | Empty query | 200 `Conversation[]` | Unauthorized records are filtered individually. Teacher cannot create a conversation. Response contains `studentId`, `teacherId`, `otherId`, and timestamps, with no populated names or unread count. |
| GET `/chat/conversations/:id/messages` | Same live conversation checks | `page`, `limit` | 200 paginated `Message[]` | 403 for membership or access denial, 404 for unavailable records. Messages contain conversation and sender IDs, text, client message ID, read state and timestamps. |
| POST `/chat/conversations/:id/messages` | Same live conversation checks, with sender derived from the actor | Empty query. `{ text, clientMsgId }`, trimmed text 1–2000 and ID 1–180 | 201 `Message` | Rate limited at 60/minute. Same conversation, sender and client ID replay with identical text can return the existing active message. Different text on the same key produces 409. |
| PATCH `/chat/conversations/:id/read` | Same live conversation checks | Empty query and body | 200 `{ updated }` | Marks only unread incoming messages from the other participant, across pages. |

Sources include `src/routers/teacher.router.js`, `src/controllers/teacher.controller.js`, `src/validators/{teacher,common}.validator.js`, `src/contracts/teacher.contract.js`, `src/services/{teacherLeave,inbox,chat}.service.js`, `src/models/{leaveRequest,notification,message,conversation}.model.js` and `src/utils/{pagination,response,records}.util.js`. Invalid input produces 400, invalid auth 401, role/access denial 403, unavailable records 404, conflicts 409, and rate limits 429 where applicable. UI response parsers fail closed on malformed data and invalid identity.

## Parent integration

S4 owns the Parent Portal leave workflow. The Parent POST `/parent/children/:id/leaves` uses the linked student's ID as its path ID and returns the created `LeaveRequest._id`. The teacher PATCH uses that leave ID. Parent GET of the same child path returns existing leave rows with their updated status and note. The backend scopes both parent operations to an active link and checks enrollment when creating a request. Teacher eligibility additionally depends on current class-teacher authority and matching enrollment. The joint Parent UI → Teacher UI → Parent UI acceptance run requires S4 coordination and an approved synthetic environment. It was outside the mocked frontend run.

Joint acceptance procedure for Sonu and Aadi:

1. Use an approved synthetic current academic session, active class and section, active student enrollment, class teacher, linked guardian, and separate unrelated teacher and guardian. Choose two valid nonoverlapping date ranges.
2. As the linked parent, submit `{ fromDate, toDate, reason }` to `POST /parent/children/:id/leaves` using the student ID. Expect 201, pending status, and a new leave ID. The same parent's GET should include that ID. An unrelated guardian must lack access to the child.
3. As the class teacher, verify the same ID in `GET /teacher/leaves`, then approve via `PATCH /teacher/leaves/:id` with a nonempty note. Expect 200, approved status, and the note. The pending list must omit that ID. An unrelated teacher cannot decide the request.
4. Refresh the original parent's GET and verify the same ID, approved status, and note. Repeat using the second range and rejection. Repeating a completed decision against the same ID must return 409 while it remains in the teacher's authorized scope.

**PENDING — awaiting Nikhil's approved isolated environment and reviewed frontend implementations.** The proposed database name `schoolhub_int_d09_leave` was rejected by the existing guards and must not be used. Verify the approved isolation and guard prerequisites before any execution. No seed or database operation was performed here.

The seed source assigns `student2@school.test` to current Grade 6 section A under `teacher@school.test`, linked to `parent@school.test`. The second teacher `teacher2@school.test` leads section B. `parent2@school.test` is linked to `student3@school.test`, outside the target link. These are source-derived fixture relationships and must be checked against the approved environment before use.

- Sonu uses a separate Parent browser context and Aadi a separate Teacher context. Identify the child through authenticated `GET /parent/children`, confirm the current section through Teacher class-teacher sections and daily roster, and capture the new leave ID from the Parent POST. Use separate contexts for the negative-control parent and teacher.
- Before the approval and rejection flows above, pick date ranges with no existing pending overlap. Test invalid calendar dates and reversed ranges (400, validation message and no new row). While one valid request is pending, submit an overlapping request again (409, original remains pending, no duplicate appears). Check that the unrelated parent receives 403 for the target child and the unrelated teacher cannot list or decide the target leave (404 for the out-of-scope ID).
- Switch between the primary parent's two linked children and refresh. Only the selected child's own requests should appear, including the correct decision note. Check that the authorized Teacher view displays matching roster name and code or the ID fallback. For evidence capture role, step, HTTP status, synthetic correlation labels and visible outcome, omitting credentials, tokens, raw IDs, notes and private payloads.
- Aadi verifies Teacher display and decisions. Sonu verifies Parent submission and the same-row updates. Nikhil approves the isolated environment and frontend revisions and records acceptance.

### Student details

The leave projection contains IDs only. `GET /teacher/class-teacher-sections` responds with unpaginated `{ _id, name, classId: { _id, name }, sessionId }` rows for active current sections led by the teacher and with active classes. The daily roster `GET /teacher/classes/:id/students?sectionId=<id>&mode=daily` validates class membership and class-teacher authority. It returns unpaginated active enrollment rows for that current section and session with populated `studentId: { _id, name, code }`. This overlaps the leave service's current class-teacher and matching active enrollment scope. The Teacher view loads section discovery once per successful list lifecycle and one roster per needed authorized section/class. It verifies section, session and exact student ID and retains the original ID when enrichment cannot be verified.

## Recovery boundaries

An uncertain leave disappearing from a pending-only list cannot establish its final outcome. Before sending a message, the Teacher view writes and verifies tab-scoped session storage at `schoolhub.teacher.message-recovery.v1:<actorId>:<conversationId>`. Its exact fields are `{ version: 1, actorId, conversationId, clientMsgId }`. The client ID is an opaque UUID v4 accepted by the backend's trimmed 1–180 character validator.

The marker survives same-tab reload and route remount, and it can remain for the original actor after logout until resolved or that tab session ends. The Teacher view loads the marker for the current actor and conversation. This scope is enforced by the application. Same-origin scripts can access session storage. The original body and drafts stay in memory. A deliberate same-ID retry requires the exact in-memory body, current authorization and the matching persisted marker. A definitive refusal of a retry cannot establish the outcome of the original request.

A validated POST reply or acknowledgment of an exact authorized history match provides in-memory delivery evidence. A definitive first refusal or a verified pre-dispatch stop can also authorize cleanup for that attempt. If removal throws or its result cannot be verified, the composer stays paused and shows a cleanup action once history access is authorized. Cleanup compares the marker, preserves any newer attempt, and retires the matching in-memory guard after verifying the slot or seeing a newer marker. It can finish without rediscovering an already verified message or sending another POST. An empty slot alone does not settle an uncertain in-memory send.

After reload, in-memory evidence is gone. History can verify the exact conversation, sender and client ID. The original text is unavailable for comparison. The active message key is unique and there is no direct client-ID lookup. A missing match, unavailable history or archived message leaves recovery unresolved. Malformed or unavailable storage blocks sending until recovery can be verified. Recovery storage contains no message text, hashes or credentials, and cleanup never replays a POST.

The inbox and message history preserve the server's item and page totals. When a result spans more than 10,000 pages, the Teacher pager limits navigation to the supported range and offers a shortcut to the last available page. A failed or out-of-range later page offers a return to page one through a fresh authorized read.

## Isolated baseline evidence retained

Clean frontend baseline `c81c504dbc6116e6c749bcdbcbf5c585aa95c9f6`. Admin pagination (`e2e/academic-masters.spec.js`, grep `exact record ID validates`) timed out waiting for “26 items · Page 2 of 2”: baseline 0 pass/1 fail, initial modified comparison 1 pass, previous final full run passed this case, final isolated 0 pass/1 fail. Parent finance (`src/features/parent/test/finance.spec.js`, grep `closing a pending receipt`) timed out filling “Email address” during the second sign-in: baseline initially 1 pass then repeated 0 pass/3 fail; initial modified comparison 1 pass, previous final full run failed this case, final isolated 0 pass/1 fail. Previous full mocked browser result remains 333 passed, 1 failed, 0 skipped. Root causes were not established. These unrelated tests are deferred to Nikhil.

## Final correction verification

Before the correction, both new mocked-browser cleanup regressions failed. One found an enabled send button after removal verification failed. The other found no cleanup action after a validated POST left its recovery marker behind.

- `npm.cmd run test:browser -- src/features/teacher/tests/communication.spec.js --workers=2` — 29 passed, 0 failed, 0 skipped. The suite verifies cleanup and subsequent legitimate sends, exact POST counts, unchanged guards when history cannot settle an outcome, revoked access, and both pagers at page 10,000.
- `node --test "src/features/teacher/**/*.test.js"` — 41 passed, 0 failed, 0 skipped. New helper cases verify temporary read failure, repeated removal failure and marker isolation.
- `npm.cmd run lint`, `npm.cmd run build`, tracked and untracked whitespace checks — passed.

These browser tests use mocked APIs. The earlier full Teacher browser and full frontend Node results remain historical. Joint live acceptance and centralized integration remain pending.
