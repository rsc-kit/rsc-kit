// How many times instrumentation.ts's register() has run in this process.
export async function GET(): Promise<Response> {
  return Response.json((globalThis as { __registrations?: number }).__registrations ?? 0)
}
