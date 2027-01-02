import { createPortal } from 'react-dom'
import { EmptyState } from '../../shared/components/common/EmptyState.jsx'
import { Button } from '../../shared/components/ui/index.js'

function Report({ data, studentName, session }) {
  return (
    <section className="space-y-4">
      <header>
        <h2 className="text-xl font-semibold">{studentName}</h2>
        <p>{session.name ?? 'Current academic session'}</p>
        {session.startDate && <p>{session.startDate} to {session.endDate}</p>}
      </header>
      <div className="overflow-x-auto print:overflow-visible">
        <table className="w-full text-left text-sm">
          <caption className="pb-2 text-left font-semibold">Published examination results</caption>
          <thead>
            <tr className="border-b border-silver-linen">
              {['Examination', 'Subject', 'Date', 'Marks', 'Percentage', 'Grade'].map((heading) =>
                <th key={heading} scope="col" className="p-2">{heading}</th>)}
            </tr>
          </thead>
          <tbody>
            {data.map(({ name, subject, date, marksObtained, maxMarks, percentage, grade, isAbsent }, index) => (
              <tr key={index} className="border-b border-silver-linen align-top print:break-inside-avoid">
                <th scope="row" className="p-2 font-medium">{name}</th>
                <td className="p-2">{subject ?? 'Unavailable'}</td>
                <td className="p-2"><time dateTime={date}>{date}</time></td>
                <td className="p-2">{isAbsent ? `Absent (max ${maxMarks})` : `${marksObtained}/${maxMarks}`}</td>
                <td className="p-2">{isAbsent ? '—' : `${percentage}%`}</td>
                <td className="p-2">{isAbsent ? '—' : grade}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm">Papers without a published result are omitted.</p>
    </section>
  )
}

export default function ReportCard({ data, studentName, session }) {
  if (!data.length) return <EmptyState title="No published results for this report card"
    description="A report card becomes available once results are published for this session." />

  return (
    <div className="space-y-4">
      <Button onClick={() => globalThis.print()}>Print or save as PDF</Button>
      <div className="rounded-card border border-silver-linen bg-porcelain p-4">
        <Report data={data} studentName={studentName} session={session} />
      </div>
      {createPortal(
        <div id="student-report-print" className="hidden print:block print:p-6 print:text-black">
          <style>{`@media print { body:has(> #student-report-print) > :not(#student-report-print) { display: none !important; } }`}</style>
          <h1 className="mb-4 text-2xl font-bold">SchoolHub student report card</h1>
          <Report data={data} studentName={studentName} session={session} />
        </div>,
        document.body,
      )}
    </div>
  )
}
