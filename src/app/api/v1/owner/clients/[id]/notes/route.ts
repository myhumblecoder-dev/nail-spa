import { z } from 'zod'
import { requireOwner } from '@/lib/authz'
import { addNote, NOTE_MAX } from '@/lib/clients'

const Note = z.object({ body: z.string().trim().min(1).max(NOTE_MAX) })

/** A private note on a client: `{body}` (1–2000 characters) → `201 {note}`. Never to the model (ADR 0010). */
export async function POST(request: Request, ctx: RouteContext<'/api/v1/owner/clients/[id]/notes'>) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const { id } = await ctx.params
  const parsed = Note.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return Response.json({ error: 'invalid_body', message: 'A note is 1 to 2000 characters.' }, { status: 400 })
  }
  const note = await addNote(id, parsed.data.body)
  if (!note) return Response.json({ error: 'not_found', message: "We couldn't find that client." }, { status: 404 })
  return Response.json({ note }, { status: 201 })
}
