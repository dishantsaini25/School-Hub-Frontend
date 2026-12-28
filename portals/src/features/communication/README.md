# Day 11 REST communication

The current backend uses the common success envelope (`success`, `message`, `data`, and `pagination` for history). The communication screens use current academic context and do not request an optional historical `sessionId` from teacher discovery.

| Operation | Access | Request and result |
| --- | --- | --- |
| `GET /student/teachers` | Student, own enrollment | Current-section allocations with populated `teacherId` and `subjectId` references containing `_id` and `name`. |
| `GET /parent/children/:id/teachers` | Parent, active link to the child | Same allocation projection for the linked child. |
| `GET /chat/conversations` | Student, Parent, Teacher | No query. Active conversations with `_id`, `studentId`, `teacherId`, `otherId` and timestamps. `otherId` is the Student or Parent participant. |
| `POST /chat/conversations` | Student or Parent | `{ studentId, teacherId }`. HTTP 201 returns the active conversation for the exact `(studentId, teacherId, otherId)` tuple, including an existing conversation. The server derives `otherId` from the actor. |
| `GET /chat/conversations/:id/messages` | Authorized participant | `page` 1–10,000, `limit` 1–100. The portal requests 25; the server sorts newest first by creation time and ID. Message records include `_id`, `conversationId`, `senderId`, `text`, `clientMsgId`, `read` and timestamps. |
| `POST /chat/conversations/:id/messages` | Authorized participant | `{ text, clientMsgId }`. Trimmed text 1–2,000 characters and trimmed ID 1–180. HTTP 201 returns the message. Reusing an active `(conversationId, senderId, clientMsgId)` with identical text returns the existing record; different text conflicts. Rate limit is 60/minute. |
| `PATCH /chat/conversations/:id/read` | Authorized participant | Empty body, HTTP 200 `{ updated }`. Marks incoming messages read across the conversation. |

Paths are relative to `/api/v1`. The backend checks the actor, current enrollment, valid teacher allocation and, for a Parent conversation, the active child link on each operation. The directory projection does not expose enough information to verify every live chat eligibility condition, so the server may decline a choice even when it was listed. The UI refreshes the directory and conversations after a denied initiation. Validation, identity/access, unavailable resources, conflicts and rate limiting use the existing 400/401/403/404/409/429 responses where applicable.

## Recovery and integration

- Conversation initiation uses a tab-scoped marker with `actorId`, `studentId`, `teacherId` and a random `attemptId`. The selected child and actor determine the key. After a lost reply or conflict, fresh authorized reads can find the exact conversation without another POST. A missing match leaves the outcome unresolved. When both reads succeed and the original teacher is still listed, an explicit retry can submit the original tuple, including after reload. The server reauthorizes the request and returns the existing active conversation for that tuple if present. The marker is verified before dispatch and retained if the retry fails or is uncertain. Refresh never replays a POST.
- Message recovery preserves the Day 9 tab-scoped key and marker format across all three roles. It stores only the actor ID, conversation ID and opaque client message ID with its schema version. History must match the sender, conversation and client ID. Explicit same-ID retry requires the original text in memory. With no direct client-ID lookup, authorized history can remain inconclusive; after reload, the original text cannot be reconstructed. Verified cleanup can be retried while its evidence survives in memory. The browser stores no message text or previews.
- Parent uses the existing linked-child selector. Switching children disposes the previous workspace and leaves any persisted recovery marker scoped to the original child or conversation.
- Atal's PR #32 adds My Teachers and touches Student routes and shared navigation. Keep both routes and both sidebar entries during integration. Sonu's Parent and Admin Finance workflows retain their existing ownership. Centralized live cross-role chat acceptance remains pending.
