import { Card } from '@/components/Card'
import { Screen } from '@/components/Screen'

// Holding page until S5.2 puts sign-in and stage routing here. The studio
// name in the tab title comes from Settings via the root layout.
export default function Home() {
  return (
    <Screen title="Nail Spa">
      <p className="text-secondary">Book with Yoyo — by invitation.</p>
      <Card>
        <p>Sign-in is coming soon. If you have the iPhone app, you can book there.</p>
      </Card>
    </Screen>
  )
}
