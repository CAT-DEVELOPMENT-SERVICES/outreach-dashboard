import LoginForm from '@/components/LoginForm'
import { allowedDomains } from '@/lib/auth'

export const metadata = { title: 'Sign in | Outreach' }

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams
  return (
    <main className="login-wrap">
      <LoginForm next={typeof next === 'string' ? next : '/'} domains={allowedDomains()} />
    </main>
  )
}
