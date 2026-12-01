import { z } from 'zod'
import { requireOwner } from '@/lib/authz'
import { deleteNote, NOTE_MAX, updateNote } from '@/lib/clients'

const Note = z.object({ body: z.string().trim().min(1).max(NOTE_MAX) })

const notFound = () => Response.json({ error: 'not_found', message: "We couldn't find that note." }, { status: 404 })

/** Edit a private note: `{body}` (1–2000 characters) → `200 {note}`. */
export async function PATCH(request: Request, ctx: RouteContext<'/api/v1/owner/notes/[id]'>) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const { id } = await ctx.params
  const parsed = Note.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return Response.json({ error: 'invalid_body', message: 'A note is 1 to 2000 characters.' }, { status: 400 })
  }
  const note = await updateNote(id, parsed.data.body)
  return note ? Response.json({ note }) : notFound()
}

/** Delete a private note → `204`. */
export async function DELETE(request: Request, ctx: RouteContext<'/api/v1/owner/notes/[id]'>) {
  const user = await requireOwner(request)
  if (user instanceof Response) return user

  const { id } = await ctx.params
  return (await deleteNote(id)) ? new Response(null, { status: 204 }) : notFound()
}
