/**
 * Amounts between how a person writes them, 12.34, and how they are kept,
 * 1234. Nothing of the server in it: a form's control reads money the same way.
 */

const decimals = new Map<string, number | null>()

/** How many digits a currency writes after the point - two for USD, none for JPY, three for KWD - or null for what is no currency. */
export function decimalsOf(currency: string): number | null {
  let digits = decimals.get(currency)

  if (digits === undefined) {
    try {
      digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
    } catch {
      digits = null
    }

    // What a visitor posted may be any text: remembered only when it is a currency.
    if (digits !== null) decimals.set(currency, digits)
  }

  return digits
}

/** A decimal moved so many places, through its text: 1.1 * 100 is 110.00000000000001. */
export function shifted(value: string | number, places: number): number {
  const [digits, exponent = '0'] = String(value).trim().split(/e/i)

  return Number(`${digits}e${Number(exponent) + places}`)
}
