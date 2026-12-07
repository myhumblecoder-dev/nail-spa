import Link from 'next/link'
import { Screen } from '@/components/Screen'

// Unmatched URLs and notFound() both land here, inside the root layout, so a
// 404 has the site's look and one h1 like every other page.
export default function NotFound() {
  return (
    <Screen title="We can't find that page">
      <p className="text-secondary">The link may be old, or the address may have a typo.</p>
      <p>
        <Link href="/">Go to the home page</Link>
      </p>
    </Screen>
  )
}
