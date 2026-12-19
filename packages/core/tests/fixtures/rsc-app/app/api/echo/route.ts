// Reads its own json, with no schema: a body that does not parse is the
// client's mistake, and a route that does catch it answers its own way.
export const name = 'api.echo'

export async function POST(request: Request) {
  if (request.headers.get('X-Catch') === '1') {
    try {
      return Response.json(await request.json())
    } catch (error) {
      return Response.json({ caught: error instanceof SyntaxError }, { status: 400 })
    }
  }

  return Response.json(await request.json())
}
