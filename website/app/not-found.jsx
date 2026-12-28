import { Action, PageHeader } from '../components/editorial.jsx'

export default function NotFound() {
  return <>
    <PageHeader title="Page unavailable" description="This page may have moved or is awaiting publication." />
    <div className="container section"><Action href="/">Return home</Action></div>
  </>
}
