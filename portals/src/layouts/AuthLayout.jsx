import { GraduationCap } from 'lucide-react'
import { Outlet } from 'react-router-dom'

export default function AuthLayout() {
  return (
    <main className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-md rounded-xl border border-silver-linen bg-porcelain p-6 sm:p-8">
        <div className="mb-8 flex items-center gap-3 font-semibold">
          <GraduationCap aria-hidden="true" className="size-6 text-scholar-teal" />
          SchoolHub
        </div>
        <Outlet />
      </div>
    </main>
  )
}
