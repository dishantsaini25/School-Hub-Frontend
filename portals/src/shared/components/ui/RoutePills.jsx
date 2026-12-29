import { NavLink } from 'react-router-dom'

export function RoutePills({ label, links }) {
  return (
    <nav aria-label={label} className="flex min-w-0 flex-wrap gap-2">
      {links.map(({ to, label: text, end = true }) => (
        <NavLink key={to} to={to} end={end}
          className={({ isActive }) => `inline-flex min-h-11 items-center rounded-full border px-3 py-2 text-sm font-semibold ${
            isActive ? 'border-scholar-teal bg-scholar-teal text-porcelain' : 'border-silver-linen bg-porcelain text-royal-midnight hover:bg-ivory-mist'
          }`}>
          {text}
        </NavLink>
      ))}
    </nav>
  )
}
