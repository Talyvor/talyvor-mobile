import Svg, { Circle, Path, Rect } from 'react-native-svg'

import { useTheme } from '../theme'

// B57.64 — Pocket's line icons, path for path from the web's (talyvor-suite B57.6, packages/ui/src/pocket/Icon.tsx):
// a 24-unit grid, 1.9 stroke, round caps and joins, in the colour given.
const ICONS = {
  home: (
    <>
      <Path d="M4 11.5 12 5l8 6.5" />
      <Path d="M6.5 10v9h11v-9" />
      <Path d="M10 19v-5h4v5" />
    </>
  ),
  approvals: (
    <>
      <Circle cx="12" cy="12" r="8" />
      <Path d="m8.5 12.3 2.4 2.4 4.6-5" />
    </>
  ),
  agents: (
    <>
      <Rect x="5" y="7" width="14" height="11" rx="5" />
      <Circle cx="9.7" cy="12" r="1" fill="currentColor" />
      <Circle cx="14.3" cy="12" r="1" fill="currentColor" />
      <Path d="M12 4v3" />
    </>
  ),
  payments: (
    <>
      <Path d="M5 9h12l-3-3" />
      <Path d="M19 15H7l3 3" />
    </>
  ),
  statements: (
    <>
      <Path d="M7 3.5h7l4 4V20.5H7z" />
      <Path d="M14 3.5V8h4" />
      <Path d="M9.5 12h6M9.5 15.5h6" />
    </>
  ),
  spending: (
    <>
      <Circle cx="12" cy="12" r="8" />
      <Path d="M12 4v8l5.7 5.7" />
      <Path d="M12 12h8" />
    </>
  ),
  marketplace: (
    <>
      <Path d="M4.5 9.5 6 5h12l1.5 4.5" />
      <Path d="M4.5 9.5c0 1.6 1.2 2.6 2.6 2.6S9.8 11 9.8 9.5c0 1.6 1.1 2.6 2.2 2.6s2.2-1 2.2-2.6c0 1.6 1.2 2.6 2.6 2.6s2.6-1 2.6-2.6" />
      <Path d="M6 12v7.5h12V12" />
    </>
  ),
  rooms: (
    <>
      <Circle cx="9" cy="9" r="3" />
      <Circle cx="16.5" cy="10" r="2.4" />
      <Path d="M3.8 19c.5-3 2.6-4.6 5.2-4.6s4.7 1.6 5.2 4.6" />
      <Path d="M14.6 15.3c2.6-.4 4.9.9 5.6 3.7" />
    </>
  ),
  chat: <Path d="M5 6.5h14v9.5H11l-4 3.5v-3.5H5z" />,
  // B68.14 — the four tabs' icons, path for path from design/talyvor-chat (src/chat.js) and Pocket Live (user).
  chats: <Path d="M4.5 6.5A2.5 2.5 0 0 1 7 4h10a2.5 2.5 0 0 1 2.5 2.5v8A2.5 2.5 0 0 1 17 17h-5l-4.5 3.5V17H7a2.5 2.5 0 0 1-2.5-2.5z" />,
  wallet: (
    <>
      <Path d="M4 8.5V7.5A2.5 2.5 0 0 1 6.5 5H16a2 2 0 0 1 2 2v1.5" />
      <Rect x="4" y="8.5" width="16.5" height="11" rx="2.5" />
      <Path d="M16 14h.6" />
    </>
  ),
  user: (
    <>
      <Circle cx="12" cy="8" r="4" />
      <Path d="M4.5 20c1-3.6 4-5.5 7.5-5.5s6.5 1.9 7.5 5.5" />
    </>
  ),
  help: (
    <>
      <Path d="M4.5 6.5A2.5 2.5 0 0 1 7 4h10a2.5 2.5 0 0 1 2.5 2.5v8A2.5 2.5 0 0 1 17 17h-5l-4.5 3.5V17H7a2.5 2.5 0 0 1-2.5-2.5z" />
      <Path d="M9 9.5h6M9 12.5h3.5" />
    </>
  ),
  // B57.265 — the chat reference's scan mark: four corners round a code's two squares (Scan a code, My code).
  scan: (
    <>
      <Path d="M4 8.5v-2A2.5 2.5 0 0 1 6.5 4h2M15.5 4h2A2.5 2.5 0 0 1 20 6.5v2M20 15.5v2a2.5 2.5 0 0 1-2.5 2.5h-2M8.5 20h-2A2.5 2.5 0 0 1 4 17.5v-2" />
      <Rect x="8.5" y="8.5" width="3" height="3" rx="0.6" />
      <Rect x="12.8" y="12.8" width="2.7" height="2.7" rx="0.6" />
      <Path d="M14 8.8h1.5M8.8 13.5v1.7" />
    </>
  ),
  work: (
    <>
      <Path d="M10 7h9M10 12h9M10 17h9" />
      <Path d="m4.5 7 1 1 2-2M4.5 12l1 1 2-2M4.5 17l1 1 2-2" />
    </>
  ),
  code: <Path d="m9 8-4 4 4 4M15 8l4 4-4 4" />,
  billing: (
    <>
      <Rect x="3" y="6.5" width="18" height="11" rx="2" />
      <Circle cx="12" cy="12" r="2.6" />
      <Path d="M6.5 10v4M17.5 10v4" />
    </>
  ),
  settings: (
    <>
      <Circle cx="12" cy="12" r="3" />
      <Path d="M12 3.5v2.3M12 18.2v2.3M3.5 12h2.3M18.2 12h2.3M6 6l1.6 1.6M16.4 16.4 18 18M6 18l1.6-1.6M16.4 7.6 18 6" />
    </>
  ),
  pause: <Path d="M9 6.5v11M15 6.5v11" />,
  play: <Path d="M8.5 5.8v12.4L18 12z" />,
  search: (
    <>
      <Circle cx="11" cy="11" r="6" />
      <Path d="m20 20-4.5-4.5" />
    </>
  ),
  bell: (
    <>
      <Path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5z" />
      <Path d="M10 20.5h4" />
    </>
  ),
  plus: <Path d="M12 5v14M5 12h14" />,
  // B57.284 — one fewer, beside plus on a stepper.
  minus: <Path d="M5 12h14" />,
  chev: <Path d="M10 7l5 5-5 5" />,
  back: <Path d="M15 5 8 12l7 7" />,
  sliders: (
    <>
      <Path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <Circle cx="15" cy="7" r="2" />
      <Circle cx="9" cy="17" r="2" />
    </>
  ),
  faceid: (
    <>
      <Path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
      <Path d="M9 9.5v1.2M15 9.5v1.2M12 9.5v3.5h-1" />
      <Path d="M9.3 15.3c1.6 1.3 3.8 1.3 5.4 0" />
    </>
  ),
  mic: (
    <>
      <Rect x="9" y="3.5" width="6" height="11" rx="3" />
      <Path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5" />
    </>
  ),
  lock: (
    <>
      <Rect x="5" y="11" width="14" height="9" rx="2.5" />
      <Path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
    </>
  ),
  key: (
    <>
      <Circle cx="8" cy="15" r="3.5" />
      <Path d="m10.5 12.5 7.5-7.5M15.5 7.5l2.5 2.5M13.5 9.5l2 2" />
    </>
  ),
  check: <Path d="M6 12.5l4 4 8-9" />,
  // B57.290 — the reference's calendar (talyvor-chat chat4.js `cal`), on "Add to calendar".
  cal: <Path d="M5 6.5h14a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1zM4 10.5h16M8 4v4M16 4v4" />,
  ticks: <Path d="m2.5 12.8 3.5 3.5 7-8.3M11 15.3l1 1 7-8.3" />,
  x: <Path d="m7 7 10 10M17 7 7 17" />,
  clock: (
    <>
      <Circle cx="12" cy="12" r="8" />
      <Path d="M12 7.5V12l3 2" />
    </>
  ),
  card: (
    <>
      <Rect x="3.5" y="6" width="17" height="12" rx="3" />
      <Path d="M3.5 10h17" />
    </>
  ),
  arrow: <Path d="M5 12h14M13 6l6 6-6 6" />,
  arrowUp: <Path d="M12 19V5M6 11l6-6 6 6" />,
  arrowDown: <Path d="M12 5v14M6 13l6 6 6-6" />,
  // B68.31 — the chat reference's eye ("Never hidden from Talyvor") and swap (Split).
  eye: (
    <>
      <Path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <Circle cx="12" cy="12" r="2.8" />
    </>
  ),
  swap: <Path d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5" />,
  copy: (
    <>
      <Rect x="8" y="8" width="11" height="11" rx="2.5" />
      <Path d="M16 8V6.5A1.5 1.5 0 0 0 14.5 5h-8A1.5 1.5 0 0 0 5 6.5v8A1.5 1.5 0 0 0 6.5 16H8" />
    </>
  ),
  shield: (
    <>
      <Path d="M12 3.5 19 6v5.5c0 4.3-3 7.4-7 9-4-1.6-7-4.7-7-9V6z" />
      <Path d="m9 12 2.2 2.2 4-4.4" />
    </>
  ),
  phone: (
    <>
      <Rect x="7" y="3" width="10" height="18" rx="3" />
      <Path d="M11 18h2" />
    </>
  ),
  // B68.52 — a call's marks, from the Talyvor Chat prototype (chat2.js IC.video, IC.speaker; ui.js IC.repeat).
  video: (
    <>
      <Rect x="3" y="6.5" width="12.5" height="11" rx="2.5" />
      <Path d="m15.5 10.5 5-3v9l-5-3z" />
    </>
  ),
  speaker: <Path d="M4 10v4h3.5l4.5 4V6l-4.5 4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />,
  repeat: <Path d="M4.5 11V9.5a3 3 0 0 1 3-3h10L15 4M19.5 13v1.5a3 3 0 0 1-3 3h-10L9 20" />,
  // B68.53 — Share screen in a call: a phone's screen with an arrow up out of it.
  screen: (
    <>
      <Rect x="6.5" y="3" width="11" height="18" rx="2.5" />
      <Path d="M12 15V8.5M9.5 11 12 8.5l2.5 2.5" />
    </>
  ),
  send: (
    <>
      <Path d="M5 12 19 5l-4 14-3.5-5.5z" />
      <Path d="m11.5 13.5 3.5-3.5" />
    </>
  ),
  download: (
    <>
      <Path d="M12 4.5v10M7.5 10.5 12 15l4.5-4.5" />
      <Path d="M5 19.5h14" />
    </>
  ),
  // B57.263 — the chat reference's share (an arrow out of a tray) and picture (Codes' Share and Save).
  share: <Path d="M12 15V4M8 7.5l4-4 4 4M5 12v6.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V12" />,
  image: (
    <>
      <Rect x="4" y="4.5" width="16" height="15" rx="3" />
      <Circle cx="9" cy="9.5" r="1.5" />
      <Path d="m5 17 4.5-4.5 3 3 2.5-2.5 4.5 4.5" />
    </>
  ),
  // B57.265 — the chat reference's handset and note, for Who can read what's call and payment.
  call: <Path d="M6.5 4h3L11 8 9 9.5a11 11 0 0 0 5.5 5.5l1.5-2 4 1.5v3a2 2 0 0 1-2.2 2A16 16 0 0 1 4.5 6.2 2 2 0 0 1 6.5 4z" />,
  money: (
    <>
      <Rect x="3" y="6.5" width="18" height="11" rx="2.8" />
      <Circle cx="12" cy="12" r="2.5" />
      <Path d="M6.5 10.5v3M17.5 10.5v3" />
    </>
  ),
  // B61.135 — the statement's downloads (pocket-live DESIGN.md 16.2): an arrow into a tray, the PDF, the sheet, the rows.
  dl: <Path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14" />,
  doc: <Path d="M7 3.5h7l4 4V19a1.5 1.5 0 0 1-1.5 1.5h-9.5A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5zM14 3.5v4h4M9 12.5h6M9 16h4" />,
  sheet: <Path d="M6.5 4.5h11A2.5 2.5 0 0 1 20 7v10a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17V7a2.5 2.5 0 0 1 2.5-2.5zM4 9.5h16M4 14.5h16M10 9.5v10" />,
  rows: <Path d="M5 7h14M5 12h14M5 17h14" />,
  invoices: (
    <>
      <Path d="M7 3.5h10v17l-2.5-1.6-2.5 1.6-2.5-1.6L7 20.5z" />
      <Path d="M9.5 8h5M9.5 11.5h5M9.5 15h3" />
    </>
  ),
  coin: (
    <>
      <Circle cx="12" cy="12" r="7.5" />
      <Circle cx="12" cy="12" r="3.5" />
    </>
  ),
  model: (
    <>
      <Rect x="6" y="6" width="12" height="12" rx="3" />
      <Path d="M10 3.5v2.5M14 3.5v2.5M10 18v2.5M14 18v2.5M3.5 10h2.5M3.5 14h2.5M18 10h2.5M18 14h2.5" />
    </>
  ),
  trash: <Path d="M5 7h14M10 7V4.5h4V7M7 7l.8 12.5h8.4L17 7" />,
  del: <Path d="M9.5 6h10A1.5 1.5 0 0 1 21 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-10L3 12zM12 9.5l5 5M17 9.5l-5 5" />,
  // B57.266 — Services and Plans' marks, path for path from the chat reference (talyvor-chat src/chat2.js, chat3.js,
  // chat4.js and ui.js): a link, a flight, a stay, an event, a table, Shortlist's heart, Prices' tag and Who is going.
  link: <Path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  plane: <Path d="M10.5 4 13 10.8l5.3-1.5a1.9 1.9 0 0 1 1 3.6L7 17.5 3.5 14.5l2-.6 2 1.3 3-.9L6.8 7z" />,
  bed: (
    <>
      <Path d="M3.5 18.5v-11M3.5 14.5h17v4M20.5 14.5v-2a3 3 0 0 0-3-3H10v5" />
      <Circle cx="6.8" cy="11.3" r="1.6" />
    </>
  ),
  ticket: <Path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h13A1.5 1.5 0 0 1 20 8.5v1.7a1.9 1.9 0 0 0 0 3.6v1.7a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 15.5v-1.7a1.9 1.9 0 0 0 0-3.6zM14 7.5v9" />,
  fork: <Path d="M7 3.5v7a2 2 0 0 0 2 2v8M5 3.5v4M9 3.5v4M11 3.5v4M16.5 20.5v-17c-2 1.5-3 4-3 7h3" />,
  heart: <Path d="M12 19.5s-7-4.3-7-9.3A3.7 3.7 0 0 1 12 8a3.7 3.7 0 0 1 7 2.2c0 5-7 9.3-7 9.3z" />,
  tag: <Path d="M4 12.5V5a1 1 0 0 1 1-1h7.5L20 11.5 12.5 19zM8.5 8.5h.01" />,
  users: (
    <>
      <Circle cx="9" cy="8.5" r="3.5" />
      <Path d="M2.5 19.5c.8-3 3.3-4.7 6.5-4.7s5.7 1.7 6.5 4.7M16 5.2a3.5 3.5 0 0 1 0 6.6M18.2 15.2c1.7.7 2.8 2.2 3.3 4.3" />
    </>
  ),
  globe: (
    <>
      <Circle cx="12" cy="12" r="8.5" />
      <Path d="M3.5 12h17M12 3.5c2.5 2.3 3.5 5.3 3.5 8.5s-1 6.2-3.5 8.5c-2.5-2.3-3.5-5.3-3.5-8.5s1-6.2 3.5-8.5z" />
    </>
  ),
  keyboard: (
    <>
      <Rect x="3.5" y="6.5" width="17" height="11" rx="2.5" />
      <Path d="M7.5 10h1M11.5 10h1M15.5 10h1M8 14h8" />
    </>
  ),
  // B61.127 — Pocket Live's sun, for Look and sound.
  sun: (
    <>
      <Circle cx="12" cy="12" r="4" />
      <Path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" />
    </>
  ),
  // B57.280 — the group's pot, path for path from design/talyvor-chat (ic('pot')).
  pot: <Path d="M5 10h14l-1.2 8.5a2 2 0 0 1-2 1.5H8.2a2 2 0 0 1-2-1.5zM8 10a4 4 0 0 1 8 0M3.5 10h17" />,
  // B68.46 — a gift drop: a box with its lid and ribbon, in the pot's line.
  gift: <Path d="M4.5 8.5h15v3h-15zM6 11.5h12V20H6zM12 8.5V20M12 8.5C10.5 5 7.5 5 7.5 6.8S10 8.5 12 8.5zM12 8.5c1.5-3.5 4.5-3.5 4.5-1.7S14 8.5 12 8.5z" />,
} as const

export type IconName = keyof typeof ICONS
export const iconNames = Object.keys(ICONS) as IconName[]

/** One of Pocket's line icons. Decorative: the label beside it names the thing. */
export function Icon({ name, size = 20, color }: { name: IconName; /** 20 in a row or a button, 16 beside small text. */ size?: number; color?: string }) {
  const { c } = useTheme()
  const ink = color ?? c.ink
  return (
    <Svg
      testID={`icon-${name}`}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      color={ink}
      fill="none"
      stroke={ink}
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants">
      {ICONS[name]}
    </Svg>
  )
}
