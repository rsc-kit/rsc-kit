import { DOCS } from '@/components/chrome'

/**
 * The picture at the top: an apartment block with its lights off. A window is
 * a component, and lighting one is writing "use client" in it. The switches
 * are checkboxes and the sign on the roof reads them with :has(), so the
 * picture that explains the claim ships no JavaScript either.
 */

/** What is behind the glass. Drawn on a 40 x 54 window. */
const ROOMS = {
  empty: null,
  blind: <path d="M0 0h40v5H0zM0 7h40v3H0zM0 12h40v3H0zM0 17h40v3H0zM0 22h40v3H0z" />,
  shade: <path d="M0 0h40v24H0zM19 24h2v5h-2z" />,
  curtains: <path d="M0 0h13c0 20-2 36-8 54H0zM40 0H27c0 20 2 36 8 54h5z" />,
  plant: (
    <path d="M14 42h12l-2 12h-8zM19 42c0-9-3-13-9-15 1 8 4 12 9 15zM20 42c0-13 1-19 7-25 3 10 0 19-7 25zM21 42c2-6 5-9 11-9-1 6-5 9-11 9z" />
  ),
  lamp: <path d="M20 0h1v17h-1zM12 27c0-6 4-10 8.500-10s8.500 4 8.500 10z" />,
  reader: <path d="M18 20a6 6 0 1 0 0-.1zM11 54c0-14 4-23 12-23s11 8 11 14v9zM4 39l10-2 1 9-10 2z" />,
  cat: <path d="M12 54c-1-9 2-14 7-16l-1-8 4 3h4l4-3-1 9c1 6 0 11-3 15zM26 54c6 0 9-3 8-8l3-1c1 7-3 11-11 11z" />,
  shelf: (
    <path d="M0 20h40v2H0zM0 40h40v2H0zM4 8h4v12H4zM9 5h3v15H9zM13 9h5v11h-5zM27 12a5 5 0 1 0 .1 0zM22 28h4v12h-4zM27 26h3v14h-3zM31 30h5v10h-5zM6 31h9v9H6z" />
  ),
} as const

type Room = keyof typeof ROOMS

// Eight across, five down; a phone shows the first six. The ones with a name
// are reached by keyboard and read out, the rest only by whoever clicks them.
const FLOORS: (Room | [Room, string])[][] = [
  ['blind', 'empty', 'curtains', ['lamp', 'Search'], 'empty', 'shade', 'empty', 'plant'],
  ['empty', ['plant', 'Theme switch'], 'shade', 'empty', 'blind', 'curtains', 'lamp', 'empty'],
  ['curtains', 'empty', 'shelf', 'empty', ['reader', 'Cart'], 'empty', 'blind', 'shade'],
  [['reader', 'Comments'], 'blind', 'empty', 'shade', 'lamp', ['plant', 'Filters'], 'empty', 'curtains'],
  ['empty', 'curtains', ['cat', 'Chat'], 'empty', 'blind', 'empty', 'shelf', 'shade'],
]

/** Lit as the page arrives, and switched off one after another. */
const LEAVING = new Set(['0-3', '0-7', '1-1', '1-6', '2-2', '2-4', '2-7', '3-0', '3-5', '4-2', '4-6'])

function Window({ room, name, leaving }: { room: Room; name?: string; leaving?: boolean }) {
  return (
    <label className={leaving ? 'window leaving' : 'window'} aria-hidden={name ? undefined : true}>
      <input type="checkbox" autoComplete="off" aria-label={name} tabIndex={name ? undefined : -1} />
      <span className="glass">
        {room !== 'empty' && (
          <svg viewBox="0 0 40 54" aria-hidden="true">
            <use href={`#room-${room}`} />
          </svg>
        )}
      </span>
    </label>
  )
}

export function Building() {
  return (
    <div className="block">
      <svg width="0" height="0" aria-hidden="true" className="defs">
        {Object.entries(ROOMS).map(
          ([name, shape]) =>
            shape && (
              <symbol key={name} id={`room-${name}`} viewBox="0 0 40 54">
                {shape}
              </symbol>
            ),
        )}
      </svg>

      <div className="sign" role="status">
        <p>
          <span className="was" aria-hidden="true">
            86 kB
          </span>
          <span className="off">0 kB</span>
          <span className="on">86 kB</span>
        </p>
        <small>of JavaScript</small>
      </div>
      <div className="scaffold" aria-hidden="true" />

      <div className="facade">
        <p className="cornice" aria-hidden="true">
          Turn on a window
        </p>
        <div
          className="windows"
          role="group"
          aria-label="Components on this page. Switch one on to make it a client component."
        >
          {FLOORS.flatMap((floor, y) =>
            floor.map((entry, x) => {
              const [room, name] = typeof entry === 'string' ? [entry, undefined] : entry
              const at = `${y}-${x}`

              return <Window key={at} room={room} name={name} leaving={LEAVING.has(at)} />
            }),
          )}
        </div>
        <div className="ground">
          <Window room="shelf" />
          <Window room="cat" />
          <a className="door" href={`${DOCS}/quick-start`}>
            <span>Quick start</span>
            <i />
            <i />
          </a>
          <Window room="plant" />
          <Window room="reader" />
        </div>
      </div>
    </div>
  )
}
