import { BookOpen, CalendarDays, Download, Plus, Search } from 'lucide-react'
import { useRef, useState } from 'react'
import { EmptyState } from '../components/common/EmptyState.jsx'
import { ErrorState } from '../components/common/ErrorState.jsx'
import { LoadingState } from '../components/common/LoadingState.jsx'
import { Button, DashboardCard, DataTable, Input, Modal, Pagination, SearchableSelect, Select, ToastProvider } from '../components/ui/index.js'
import { useToast } from '../hooks/useToast.js'
import './Showcase.css'

const swatches = [
  ['Royal Midnight', 'royal-midnight'],
  ['Scholar Teal', 'scholar-teal'],
  ['Heritage Gold', 'heritage-gold'],
  ['Ivory Mist', 'ivory-mist'],
  ['Porcelain', 'porcelain'],
  ['Control Border', 'control-border'],
  ['Accessible Muted', 'accessible-muted'],
  ['Success', 'success'],
  ['Warning', 'warning'],
  ['Error', 'error'],
  ['Information', 'information'],
]

const classes = [
  { id: 'demo-1', subject: 'Mathematics', level: 'Grade 6', teacher: 'Riley Example', term: 'Term 1', room: 'Room 12' },
  { id: 'demo-2', subject: 'Language Arts', level: 'Grade 7', teacher: 'Sam Example', term: 'Term 1', room: 'Room 14' },
  { id: 'demo-3', subject: 'Science', level: 'Grade 8', teacher: 'Jordan Example', term: 'Term 2', room: 'Room 16' },
  { id: 'demo-4', subject: 'History', level: 'Grade 9', teacher: 'Alex Example', term: 'Term 2', room: 'Room 18' },
]

const columns = [
  { key: 'subject', header: 'Subject', rowHeader: true, render: (row) => <span className="showcase-row-label">{row.subject}</span> },
  { key: 'level', header: 'Year group' },
  { key: 'teacher', header: 'Assigned teacher' },
  { key: 'term', header: 'Academic term' },
  { key: 'room', header: 'Classroom' },
]

const grades = [
  { value: '6', label: 'Grade 6' },
  { value: '7', label: 'Grade 7' },
]

const tableStates = [
  { value: 'ready', label: 'Ready' },
  { value: 'loading', label: 'Loading' },
  { value: 'empty', label: 'Empty' },
  { value: 'large', label: 'Large collection' },
]

function ShowcaseContent() {
  const { notify } = useToast()
  const [name, setName] = useState('')
  const [picked, setPicked] = useState(null)
  const [search, setSearch] = useState('')
  const [grade, setGrade] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [modal, setModal] = useState(null)
  const [page, setPage] = useState(1)
  const [limit, setLimit] = useState(2)
  const [tableState, setTableState] = useState('ready')
  const draftField = useRef(null)

  const total = tableState === 'empty' ? 0 : tableState === 'large' ? 20_004 : classes.length
  const rows = total ? classes.slice((page - 1) * limit, page * limit) : []
  const pagination = { page, limit, total, totalPages: Math.ceil(total / limit) }

  function submitExample(event) {
    event.preventDefault()
    setSubmitted(true)
    if (name.trim() && grade) notify({ variant: 'success', message: 'Example form validated.' })
  }

  return (
    <main className="showcase-page">
      <header className="showcase-intro">
        <h1 className="showcase-title">Shared UI showcase</h1>
        <p className="showcase-text">Development examples use synthetic data.</p>
      </header>

      <section className="showcase-section" aria-labelledby="showcase-tokens">
        <h2 id="showcase-tokens" className="showcase-section-title">Royal Scholar tokens</h2>
        <ul className="showcase-swatches">
          {swatches.map(([label, token]) => (
            <li key={token} className="showcase-swatch">
              <span aria-hidden="true" className="showcase-swatch-color" style={{ backgroundColor: `var(--color-${token})` }} />
              {label}
            </li>
          ))}
        </ul>
      </section>

      <section className="showcase-section" aria-labelledby="showcase-buttons">
        <h2 id="showcase-buttons" className="showcase-section-title">Buttons</h2>
        <div className="showcase-controls">
          <Button leadingIcon={<Plus size={16} />}>Primary</Button>
          <Button variant="secondary" trailingIcon={<Download size={16} />}>Secondary</Button>
          <Button variant="outline" size="sm">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Destructive</Button>
          <Button variant="secondary" disabled>Unavailable button</Button>
          <Button loading>Saving example</Button>
          <Button variant="outline" aria-label="Search examples" leadingIcon={<Search size={18} />} />
        </div>
      </section>

      <section className="showcase-section" aria-labelledby="showcase-form">
        <h2 id="showcase-form" className="showcase-section-title">Controlled form</h2>
        <form className="showcase-grid" noValidate onSubmit={submitExample}>
          <Input label="Class name" value={name} required maxLength={60}
            helperText="Use a short name for the class."
            error={submitted && !name.trim() ? 'Enter a class name.' : undefined}
            onChange={(event) => setName(event.target.value)}
          />
          <Select label="Year group" value={grade} required placeholder="Select a year group"
            options={grades}
            error={submitted && !grade ? 'Select a year group.' : undefined}
            onChange={(event) => setGrade(event.target.value)}
          />
          <div><Button type="submit">Validate example</Button></div>
        </form>
      </section>

      <section className="showcase-section" aria-labelledby="showcase-search">
        <h2 id="showcase-search" className="showcase-section-title">Searchable selector</h2>
        <SearchableSelect label="Search year groups" value={picked?.value} selectedOption={picked}
          search={search} onSearchChange={setSearch} onChange={(_, option) => setPicked(option)}
          loading={search === 'loading'} error={search === 'error' ? 'Example search failed.' : undefined}
          options={grades.filter((option) => option.label.toLowerCase().includes(search.toLowerCase()))} />
      </section>

      <section className="showcase-section" aria-labelledby="showcase-feedback">
        <h2 id="showcase-feedback" className="showcase-section-title">Dialogs and notifications</h2>
        <div className="showcase-controls">
          <Button onClick={() => setModal('draft')}>Open draft dialog</Button>
          <Button variant="outline" onClick={() => setModal('confirm')}>Open confirmation</Button>
          <Button variant="secondary" onClick={() => notify({ variant: 'success', message: 'Draft saved in this example.' })}>
            Show success
          </Button>
          <Button variant="secondary" onClick={() => notify({ variant: 'error', message: 'The example action could not finish.' })}>
            Show error
          </Button>
          <Button variant="secondary" onClick={() => notify({ variant: 'warning', message: 'Review this example before continuing.', duration: null })}>
            Show persistent warning
          </Button>
          <Button variant="secondary" onClick={() => notify({ message: 'This is an example update.' })}>Show information</Button>
        </div>
        <Modal open={modal !== null} title={modal === 'confirm' ? 'Confirm example action' : 'Edit example draft'}
          description="This example does not save changes."
          initialFocusRef={modal === 'draft' ? draftField : undefined}
          dismissOnBackdrop={modal !== 'confirm'} dismissOnEscape={modal !== 'confirm'}
          onClose={() => setModal(null)}
          footer={<Button variant="outline" onClick={() => setModal(null)}>Cancel</Button>}
        >
          {modal === 'draft' && <Input ref={draftField} label="Draft title" defaultValue="Sample lesson" />}
          {modal === 'confirm' && <p>Use the explicit close controls to leave this dialog.</p>}
        </Modal>
      </section>

      <section className="showcase-section" aria-labelledby="showcase-table">
        <h2 id="showcase-table" className="showcase-section-title">Table and pagination</h2>
        <div className="showcase-table-controls">
          <Select label="Table state" value={tableState} options={tableStates}
            onChange={(event) => setTableState(event.target.value)}
          />
        </div>
        <DataTable caption="Example class list" rows={rows} columns={columns} loading={tableState === 'loading'}
          emptyTitle="No classes in this example"
          renderActions={(row) => (
            <Button variant="ghost" size="sm" aria-label={`Preview ${row.subject}`}
              onClick={() => notify({ message: `Previewed ${row.subject}.` })}
            >Preview</Button>
          )}
        />
        <Pagination showPageJump pagination={pagination} pageSizes={[2, 4]} onPageChange={setPage}
          onPageSizeChange={(nextLimit) => {
            setLimit(nextLimit)
            setPage(1)
          }}
        />
      </section>

      <section className="showcase-section" aria-labelledby="showcase-states">
        <h2 id="showcase-states" className="showcase-section-title">Cards and content states</h2>
        <div className="showcase-grid">
          <DashboardCard title="Example classes" value={classes.length} icon={<BookOpen size={20} />} description="Records in this showcase." />
          <DashboardCard title="Example timetable" value={null} icon={<CalendarDays size={20} />} loading />
          <LoadingState label="Loading the example roster…" page />
          <ErrorState title="Example roster unavailable" message="The example roster could not be loaded."
            onRetry={() => notify({ message: 'Example retry requested.' })}
          />
          <EmptyState title="No example lessons" description="Lessons appear here when a teacher adds them." icon={<BookOpen size={20} />} />
        </div>
      </section>
    </main>
  )
}

export default function Showcase() {
  return <ToastProvider><ShowcaseContent /></ToastProvider>
}
