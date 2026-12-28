import Link from 'next/link'

export function Brand() {
  return <Link className="wordmark" href="/">
    <span aria-hidden="true" className="wordmark-mark">S</span>
    <span>SchoolHub</span>
  </Link>
}
