import { notFound } from '@rsc-kit/core/not-found'

// A page that names what it watches from its url, then finds there is no such
// record. The name is the url's to choose; signed and handed out for a record
// that does not exist, it would let a visitor watch something they could not
// open.
export const refreshOn = ({ params }: { params: { id: string } }) => [`watched:${params.id}`]

export default async function Watched({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  if (id !== '1') notFound()

  return <p id="watched">watched {id}</p>
}
