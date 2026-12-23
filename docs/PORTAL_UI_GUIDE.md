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

In `src/index.css`, Tailwind v4 defines the tokens with `@theme`. Use `font-sans` for Inter with a system fallback. The portal does not download a typeface. Use 28–32 px for page headings, 18–20 px for sections, 14–16 px for body text, and 12–14 px for supporting text. Favor spacing of 4, 8, 12, 16, 24, 32, or 48 px. Use `rounded-card` (12 px), `rounded-control` (8 px), and restrained `shadow-sm` on surfaces. Controls target 44 px on mobile. Allow wrapping in feature layouts, use `min-w-0` on flex or grid children containing tables, and retain the existing portal sidebar behavior at the `md` breakpoint (768 px). Use the theme focus outline and both text and color for semantic feedback.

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
| `Pagination` | Pass `pagination={{ page, limit, total, totalPages }}` from the backend plus `onPageChange`. Adding `onPageSizeChange` shows the page-size control. Its default sizes are 10, 20, and 50, plus the currently selected limit. Provide an optional navigation `label` when there are several paginators. |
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
