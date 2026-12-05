import { notFound } from 'next/navigation'
import { connection } from 'next/server'
import { devToolsEnabled } from '@/lib/devTools'
import { list } from '@/lib/outbox'
import { Refresher } from './Refresher'

/** Dev only: every fake push and Apple revoke, newest first (architecture §14.5). */
export default async function OutboxPage() {
  // Render per request: the outbox lives in this process's memory, and the
  // guard must read the environment the server runs with, not the build's.
  await connection()
  if (!devToolsEnabled()) notFound()

  const entries = list()

  return (
    <main style={{ fontFamily: 'ui-monospace, monospace', fontSize: 13, padding: 16 }}>
      <Refresher ms={2000} />
      <h1>Dev outbox</h1>
      <p>
        {entries.length} entries, newest first. Refreshes every 2 s. JSON: <code>/api/dev/outbox?to=</code>
      </p>
      <table cellPadding={4} style={{ borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ textAlign: 'left' }}>
            <th>at</th>
            <th>kind</th>
            <th>to</th>
            <th>body</th>
            <th>route</th>
            <th>key</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e, i) => (
            <tr key={`${e.at}-${i}`} style={{ borderTop: '1px solid #ccc', verticalAlign: 'top' }}>
              <td>{e.at}</td>
              <td>{e.kind}</td>
              <td>{e.to}</td>
              <td style={{ whiteSpace: 'pre-wrap' }}>{e.body}</td>
              <td>{e.route ?? ''}</td>
              <td>{e.key ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  )
}
