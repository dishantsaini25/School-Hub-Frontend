# Portal UI guide

Royal Scholar is the shared light-theme foundation for the four authenticated portals. Use the existing feature-first folders for pages, request handling, and feature state. Shared components accept props and callbacks and make no API requests.

## Theme and layout

| Tailwind color token | Value | Typical use |
|---|---|---|
| `royal-midnight` | `#192B46` | Headings and high-emphasis text |
| `scholar-teal` | `#176B68` | Primary actions and focus on light surfaces |
| `heritage-gold` | `#C5A059` | Decorative accents |
| `ivory-mist` / `porcelain` | `#F5F6FA` / `#FFFFFF` | Page canvas and surfaces |
| `ink-slate` | `#26374A` | Body text |
| `muted-slate` / `accessible-muted` | `#64748B` / `#556579` | Secondary text on white / on Ivory |
| `silver-linen` / `control-border` | `#DDE3EB` / `#768396` | Dividers / essential form boundaries |
| `success` / `warning` | `#15803D` / `#B45309` | Confirmations and warnings |
| `error` / `information` | `#B91C1C` / `#2563EB` | Failures and informational accents |

In `src/index.css`, Tailwind v4 defines the tokens with `@theme`. Use `font-sans` for Inter with a system fallback. The portal does not download a typeface. Use 24–30 px for page headings, 18–20 px for sections, 14–16 px for body text, 13–14 px for tables, and 12–14 px for supporting text. Favor spacing of 4, 8, 12, 16, 24, 32, or 48 px. Use `rounded-card` (12 px), `rounded-control` (8 px), and restrained `shadow-sm` on surfaces. Controls target 44 px on mobile. Allow wrapping in feature layouts, use `min-w-0` on flex or grid children containing tables, and use the shared portal sidebar at the `md` breakpoint (768 px). Use the theme focus outline and both text and color for semantic feedback.

## Imports and component contracts

The reusable control exports are in `src/shared/components/ui/index.js`. Import the common state components by name from their files in `src/shared/components/common/`. The toast hook lives at `src/shared/hooks/useToast.js`. Adjust the relative prefix to your feature file's depth.

| Component | Props and defaults |
|---|---|
| `Button` | `variant` supports `primary` (default), `secondary`, `outline`, `ghost`, and `destructive`. `size` supports `sm`, `md` (default), and `lg`. `type` defaults to `button`. Set `loading`, `disabled`, `leadingIcon`, or `trailingIcon` as needed. Native button props and `className` are forwarded. |
| `Input` | Supply `label`, `value`, and `onChange`. Optional `id` overrides the generated ID. `helperText` and `error` are associated with the control. Native props, such as `type`, `name`, `autoComplete`, `maxLength`, `required`, `disabled`, and `ref`, are forwarded. |
| `Select` | Supply `label`, `value`, `onChange`, and `options` containing `{ value, label, disabled? }`. Use an initial empty string with `placeholder`. The native control supports `required` and `disabled`. The same help and error props as Input apply. |
| `Modal` | Control with `open` and `onClose`. Supply `title`, optional `description`, body children, optional `footer`, and optional stable `initialFocusRef`. `dismissOnEscape` and `dismissOnBackdrop` default to `true`. The close button always requests closure. |
| `ToastProvider` + `useToast()` | Wrap the feature area once. The hook exposes `notify({ variant, message, duration })`, which returns an ID, and `dismiss(id)`. Variants are `info` (default), `success`, `warning`, and `error`. Duration is in milliseconds, defaults to 5000, and `null` persists until dismissed or evicted. At most four notifications are visible. |
| `DataTable` | Pass `caption`, `columns`, and `rows`. Columns take `{ key, header, render?, rowHeader? }`. The default `getRowId` is `row => row.id`. Optional `renderActions(row)`, `loading` (default false), `emptyTitle`, and `emptyDescription` customize output. |
| `Pagination` | Pass `pagination={{ page, limit, total, totalPages }}` from the backend plus `onPageChange`. Adding `onPageSizeChange` shows the page-size control. Its default sizes are 10, 20, and 50, plus the currently selected limit. Provide an optional navigation `label` when there are several paginators. Enable `showPageJump` for lists where direct entry helps. |
| `DashboardCard` | Supply `title` and `value`. Optional `icon`, `description`, and `loading` (default false). Loading displays a status in place of the value. |
| `LoadingState` | `label` defaults to “Loading…” and `page` defaults to false. Set `page` for centered page-level feedback. |
| `ErrorState` | Optional `title` (defaults to “Unable to load”), safe `message`, `onRetry`, and `retryLabel` (defaults to “Try again”). Supply feature-written copy. |
| `EmptyState` | Supply `title` and optional `description`, decorative `icon`, and `action` element. Use it for a successful load without matching records. |

Keep form values and validation in the consuming component. For a teacher's roster filter, the selection can stay local while request state belongs to the feature:

```jsx
const [section, setSection] = useState('')
const [error, setError] = useState(undefined)

<form onSubmit={(event) => {
  event.preventDefault()
  if (!section) {
    setError('Select a section.')
    return
  }
  loadRoster(section)
}}>
  <Select label="Section" name="section" value={section} required
    placeholder="Choose a section" options={sectionOptions}
    error={error}
    onChange={(event) => {
      setSection(event.target.value)
      setError(undefined)
    }}
  />
  <Button type="submit" loading={loading}>Load roster</Button>
</form>
```

For an administrator's academic table, map the backend envelope in the owning feature. Pass a stable database ID and reset the page to 1 when the page size or filters change. If a delete leaves the current page beyond the end, fetch a valid page from the feature.

```jsx
<DataTable
  caption="Academic classes"
  rows={result.data}
  columns={[
    { key: 'name', header: 'Class', rowHeader: true },
    { key: 'section', header: 'Section' },
  ]}
  getRowId={(row) => row._id}
  loading={loading}
  renderActions={(row) => (
    <Button aria-label={`Edit ${row.name}`} variant="ghost" onClick={() => editClass(row)}>
      Edit
    </Button>
  )}
/>
<Pagination pagination={result.pagination}
  onPageChange={(page) => loadClasses({ page, limit: result.pagination.limit })}
  onPageSizeChange={(limit) => loadClasses({ page: 1, limit })}
/>
```

Use `ToastProvider` around a feature or layout boundary that owns the notices. Children call `useToast()` and report a safe outcome, for example `notify({ variant: 'success', message: 'Draft saved.' })` after a confirmed save. A parent portal can use `<LoadingState page label="Loading the timetable…" />`, `<ErrorState message="Could not load the timetable." onRetry={reloadTimetable} />`, or `<EmptyState title="No timetable yet" description="Published lessons will appear here." />` for the corresponding feature state. Keep raw errors, response bodies, personal details, and credentials out of UI feedback.

## Accessibility and ownership

- Provide `aria-label` for icon-only buttons. Icons passed to controls are decorative, and keyboard users need the same action names as pointer users.
- Use visible field labels. Pass plain-language errors to Input and Select. Their help and error IDs are included in `aria-describedby`.
- Keep dialog titles specific. Focus a stable field or a safe initial action. Native dialogs make the background inert and restore focus after closure. For sensitive confirmations, disable automatic Escape and backdrop dismissal and retain an explicit cancel or close path. Use ordinary buttons or submit handlers to update the controlled state.
- Use meaningful table captions, row headers where appropriate, and row-specific action labels. The table region can scroll horizontally without widening the document. Loading spinners run only when the browser permits motion.
- Keep role-owned requests, state, and business rules inside the admin, student, teacher, or parent feature. Import shared UI from the feature and coordinate shared API changes with S1.

## Development showcase

From `portals/`, run `npm run dev` and open [the shared UI showcase](http://localhost:5173/__dev/ui). The route uses synthetic display data and has no authentication startup or API requests. Vite removes its route, JavaScript, and showcase stylesheet from the production build.

## Day 12 shared navigation

The desktop sidebar reserves 248 px when pinned open and 68 px when pinned
closed. The boundary arrow changes the persisted preference. Mouse hover or
focus on a navigation link previews the full grouped sidebar over the main
content. Escape, route selection, or leaving the preview returns it to the
collapsed width. Below 768 px the navigation uses a modal drawer. Dismiss it
with Escape, its close button, the backdrop, or a route link. The header
account disclosure exposes Change password and Sign out and displays the
signed-in name and role. Keep each role's existing destinations in
`src/shared/config/navigation.js`. The shell owns navigation and authentication
interactions.

## Adoption for S2, S3 and S4

Import these components from `src/shared/components/ui/index.js` using the
relative path from your feature. Admin Accounts demonstrates route pills,
compact row actions, and direct page navigation.

| Component | Props |
|---|---|
| `RoutePills` | `label` names the navigation landmark. `links` is an array of `{ to, label, end? }`. `end` defaults to true. |
| `RowActions` | `subject` identifies the row. Supply two or three frequent `primary` actions and optional `secondary` actions. Each is `{ label, ariaLabel?, icon, onAction, disabled?, pending?, destructive? }`. `onAction(trigger)` receives the visible button that should regain focus after a feature-owned dialog. Set `destructive` for actions such as Archive and retain the confirmation. `ariaLabel` defaults to “label for subject”. |
| `SearchableSelect` | Supply `label, value, onChange(value, option), search, onSearchChange(search), options`. Options are `{ value, label, disabled? }` with unique values. Optional `selectedOption` holds the full selected option when it leaves the results. Other optional props are `loading`, `error` (failed option lookup), `validationError` (field error associated with the input), `emptyMessage` and `disabled`. Clearing the search calls `onSearchChange('')` and retains the selected option. |
| `Pagination` | Existing props and callback stay in place. `showPageJump` defaults to false. The controls include first, previous, a window of up to three numbered pages, next, and last. |

```jsx
<RoutePills label="Account management" links={[
  { to: '/admin/users', label: 'Accounts' },
  { to: '/admin/parent-links', label: 'Parent links' },
]} />

<DataTable caption="Students" columns={columns} rows={rows}
  getRowId={(row) => row._id}
  renderActions={(row) => <RowActions subject={row.name}
    primary={[
      { label: 'View details', icon: Eye, onAction: (trigger) => openDetails(row, trigger) },
      { label: 'Edit', icon: Pencil, onAction: (trigger) => openEditor(row, trigger) },
    ]}
    secondary={[
      { label: 'Archive', icon: Archive, destructive: true, onAction: (trigger) => confirmArchive(row, trigger) },
    ]} />}
/>

<Pagination pagination={result.pagination} onPageChange={setPage} showPageJump />

<SearchableSelect label="Student" value={student?.value} selectedOption={student}
  search={query} onSearchChange={setQuery} options={results}
  loading={pending} error={errorMessage} validationError={studentError}
  onChange={(_, option) => setStudent(option)} />
```

Migrate flex rows of action buttons through `DataTable.renderActions`. Keep
stable row IDs, semantic headers, and the table's labeled, focusable scroll
region. The action buttons have row-specific accessible names. The overflow
uses a native popover so it can escape the table's scroll container. Enter or
Space opens it, arrow keys move among enabled actions, and Escape restores
focus. Preserve confirmation dialogs and use the trigger passed to
`onAction` for dialog focus restoration or provide a fallback if the row
was removed.

Use route pills for destinations. They wrap at narrow widths and expose the
active link as the current page. Keep native `Select` for short static lists.
The searchable selector uses an editable combobox with Arrow Up/Down,
Enter, Escape, pointer selection, and a persistent selected label. Features
own remote lookups, debouncing, cancellation, stale-response protection,
cached selection labels, validation, and mutation confirmation.

Allow the paginator to wrap and keep API values, callback behavior, and
filter resets in the owning feature. Invalid jump input stays local and
never calls the consumer. Leave motion opt-in with `motion-safe:`, retain
visible focus styles, and check the shell at 320, 375, 768, and 1440 px.

Pagination retains the server's total and limits navigation to the backend's
first 10,000 pages. A notice prompts users to refine the query when more
results exist. Empty results show a record count without page controls.
Row-action tooltips remain visible when the pointer moves from
the action onto its label. Escape dismisses the label and keeps focus on the
action.

## S1 integration notes

- Enquiries exposes page and limit. Server-side search by visitor reference or sender and visibility filtering need a backend contract.
- Audit Logs uses exact actor ID and action, an inclusive UTC date range, sort, and pagination. Actor name, target or resource, and free-text filtering are Day 14 candidates. The existing projection supplies actor, action, target, and timestamp.
- The active media selector uses the authorized active-media list on demand. The paginated catalog accepts an exact media ID and visibility. A server-side filename or label search would support bounded media lookups across large libraries.
- S4 can reuse the provider adapter shape in [the applicant checkout handoff](D12-13_APPLICANT_CHECKOUT.md). Parent checkout keeps its own authorization and recovery state. The frontend requires backend confirmation before displaying Paid or making a receipt available.
