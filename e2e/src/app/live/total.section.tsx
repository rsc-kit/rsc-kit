import { section } from '@rsc-kit/core/section'
import { connection } from '@rsc-kit/core/request'

async function Total() {
  await connection()

  return <p id="total">{(globalThis as { __total?: { n: number } }).__total?.n ?? 0}</p>
}

export default section('total', Total, { refreshOn: ['total'] })
