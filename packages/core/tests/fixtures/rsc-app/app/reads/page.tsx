import { openTotals } from '../../reads'

// Reads openTotals on the server; the browser could ask it again here.
export default async function ReadsPage() {
  const { total } = await openTotals()

  return <p id="reads">{total} orders</p>
}
