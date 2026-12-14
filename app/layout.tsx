import type { Metadata, Viewport } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'Outreach | Cat Development',
  description: 'Internal outreach dashboard.',
  robots: { index: false, follow: false },
}

export const viewport: Viewport = {
  themeColor: '#0f1e36',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB">
      <body>{children}</body>
    </html>
  )
}
