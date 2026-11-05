'use client'

import './globals.css'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { UtensilsCrossed, Film, Upload, LayoutDashboard, RefreshCw } from 'lucide-react'

const navItems = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/restaurants', label: 'Restaurants', icon: UtensilsCrossed },
  { href: '/movies', label: 'Movies', icon: Film },
  { href: '/import', label: 'Import', icon: Upload },
  { href: '/fix-images', label: 'Fix Images', icon: RefreshCw },
]

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  return (
    <html lang="en" className="dark">
      <body className="flex h-screen bg-background text-foreground overflow-hidden">
        <aside className="w-56 flex flex-col bg-zinc-900 border-r border-zinc-800 shrink-0">
          <div className="px-4 py-5 border-b border-zinc-800">
            <span className="font-bold text-lg tracking-tight">LeftorRight Admin</span>
          </div>
          <nav className="flex-1 px-2 py-4 space-y-1">
            {navItems.map(({ href, label, icon: Icon }) => {
              const active = href === '/' ? pathname === '/' : pathname.startsWith(href)
              return (
                <Link
                  key={href}
                  href={href}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors ${
                    active
                      ? 'bg-zinc-700 text-white font-medium'
                      : 'text-zinc-400 hover:bg-zinc-800 hover:text-white'
                  }`}
                >
                  <Icon size={16} />
                  {label}
                </Link>
              )
            })}
          </nav>
        </aside>
        <main className="flex-1 overflow-auto p-6">{children}</main>
      </body>
    </html>
  )
}
