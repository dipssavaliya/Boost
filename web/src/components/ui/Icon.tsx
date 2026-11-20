import type { SVGProps } from "react";

/**
 * Icons from the Boost design (24px grid, rounded strokes). They are decorative: every icon sits
 * next to a visible word, so screen readers skip them.
 */
type Shape = ["path", { d: string }] | ["circle", { cx: number; cy: number; r: number }] | ["rect", { x: number; y: number; width: number; height: number; rx?: number }];

const p = (d: string): Shape => ["path", { d }];
const c = (cx: number, cy: number, r: number): Shape => ["circle", { cx, cy, r }];
const r = (x: number, y: number, width: number, height: number, rx?: number): Shape => ["rect", { x, y, width, height, rx }];

const ICONS = {
  logo: [p("M4 17h16"), p("M7 17a5 5 0 0 1 10 0"), p("M12 6v3M5.6 9.6l1.8 1.4M18.4 9.6l-1.8 1.4")],
  today: [c(12, 12, 4), p("M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4")],
  tasks: [r(3, 3, 18, 18, 3), p("M8 12l3 3 5-6")],
  calendar: [r(3, 5, 18, 16, 2), p("M3 10h18M8 3v4M16 3v4")],
  meetings: [r(9, 3, 6, 11, 3), p("M5 11a7 7 0 0 0 14 0M12 18v3")],
  wellbeing: [p("M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z")],
  support: [c(12, 12, 9), c(12, 12, 4), p("M5.6 5.6l3.6 3.6M14.8 14.8l3.6 3.6M18.4 5.6l-3.6 3.6M9.2 14.8l-3.6 3.6")],
  progress: [p("M4 20V4M4 20h16"), p("M8 15l4-4 3 3 5-6")],
  capture: [c(12, 5, 2), p("M12 7v14"), p("M5 13a7 7 0 0 0 14 0"), p("M9 11h6")],
  write: [p("M4 5h16v11H9l-5 4z"), p("M8 9h8M8 12h5")],
  bell: [p("M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"), p("M10 20a2 2 0 0 0 4 0")],
  help: [c(12, 12, 9), p("M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01")],
  settings: [p("M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"), c(16, 6, 2), c(10, 12, 2), c(18, 18, 2)],
  more: [c(5, 12, 1), c(12, 12, 1), c(19, 12, 1)],
  plus: [p("M12 5v14M5 12h14")],
  check: [p("M5 12.5l4.5 4.5L19 7.5")],
  close: [p("M6 6l12 12M18 6L6 18")],
  back: [p("M15 5l-7 7 7 7")],
  forward: [p("M9 5l7 7-7 7")],
  up: [p("M12 19V5M6 11l6-6 6 6")],
  down: [p("M12 5v14M6 13l6 6 6-6")],
  drag: [c(9, 6, 1), c(15, 6, 1), c(9, 12, 1), c(15, 12, 1), c(9, 18, 1), c(15, 18, 1)],
  clock: [c(12, 12, 9), p("M12 7v5l3 2")],
  timer: [c(12, 13, 8), p("M12 9v4l2 2M9 2h6")],
  play: [p("M7 5l12 7-12 7z")],
  pause: [p("M8 5v14M16 5v14")],
  sparkle: [p("M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"), p("M19 17l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z")],
  upload: [p("M12 16V4M7 9l5-5 5 5M5 20h14")],
  mic: [r(9, 3, 6, 11, 3), p("M5 11a7 7 0 0 0 14 0M12 18v3")],
  search: [c(11, 11, 7), p("M20 20l-4-4")],
  lock: [r(5, 11, 14, 10, 2), p("M8 11V8a4 4 0 0 1 8 0v3")],
  info: [c(12, 12, 9), p("M12 11v6M12 7.5v.5")],
  water: [p("M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z")],
  coffee: [p("M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3v3M12 3v3")],
  list: [p("M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01")],
  board: [r(3, 4, 5, 16, 1.5), r(9.5, 4, 5, 11, 1.5), r(16, 4, 5, 7, 1.5)],
  repeat: [p("M17 2l3 3-3 3"), p("M4 11V9a4 4 0 0 1 4-4h12"), p("M7 22l-3-3 3-3"), p("M20 13v2a4 4 0 0 1-4 4H4")],
  flag: [p("M5 21V4h11l-2 4 2 4H5")],
  tag: [p("M3 12V4h8l10 10-8 8z"), c(7.5, 8, 1)],
  trash: [p("M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3")],
  edit: [p("M4 20h4L19 9l-4-4L4 16z"), p("M14 6l4 4")],
  inbox: [p("M3 13l3-8h12l3 8v6H3z"), p("M3 13h5l1 2h6l1-2h5")],
  sun: [c(12, 12, 4), p("M12 2v2M12 20v2M2 12h2M20 12h2")],
  moon: [p("M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z")],
  leaf: [p("M5 19c8 0 14-6 14-14C11 5 5 11 5 19z"), p("M5 19l7-7")],
  download: [p("M12 4v12M7 11l5 5 5-5M5 20h14")],
  eye: [p("M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"), c(12, 12, 3)],
  user: [c(12, 8, 4), p("M4 21a8 8 0 0 1 16 0")],
  envelope: [r(3, 5, 18, 14, 2), p("M3 7l9 6 9-6")],
  document: [p("M6 3h9l4 4v14H6z"), p("M14 3v5h5M9 13h7M9 17h5")],
  phone: [r(7, 2, 10, 20, 2), p("M11 18h2")],
  code: [p("M8 8l-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14")],
  book: [p("M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"), p("M4 19V5")],
  people: [c(9, 8, 3), p("M3 20a6 6 0 0 1 12 0"), c(17, 9, 2.5), p("M16 14a5 5 0 0 1 5 6")],
  textSize: [p("M3 19l5-13 5 13M5 14h6"), p("M17 8v6M14 11h6")],
  briefcase: [r(3, 7, 18, 13, 2), p("M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12h18")],
  school: [p("M2 9l10-5 10 5-10 5z"), p("M6 11v5c0 1.5 2.7 3 6 3s6-1.5 6-3v-5M22 9v6")],
  home: [p("M3 11l9-7 9 7"), p("M5 10v10h14V10M10 20v-6h4v6")],
  note: [r(4, 4, 16, 16, 3), p("M8 9h8M8 12h8M8 15h5")],
  image: [r(3, 5, 18, 14, 2), c(8.5, 10, 1.5), p("M21 16l-5-5-9 8")],
  video: [r(3, 6, 13, 12, 2), p("M16 10l5-3v10l-5-3")],
  link: [p("M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"), p("M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1")],
  external: [p("M14 4h6v6"), p("M20 4l-9 9"), p("M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5")],
  star: [p("M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z")],
  place: [p("M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"), c(12, 10, 2.3)],
  camera: [p("M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"), c(12, 13, 3.5)],
  filter: [p("M4 6h16M7 12h10M10 18h4")],
  sort: [p("M7 4v16M4 17l3 3 3-3M17 20V4M14 7l3-3 3 3")],
  smile: [c(12, 12, 9), p("M8.5 14a4 4 0 0 0 7 0M9 9.5h.01M15 9.5h.01")],
  minus: [p("M6 12h12")],
  send: [p("M4 12l16-8-6 16-2.5-6.5z"), p("M11.5 13.5L20 4")],
  copy: [r(8, 8, 12, 12, 2), p("M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3")],
  stop: [r(6, 6, 12, 12, 2)],
  refresh: [p("M20 11a8 8 0 0 0-14.6-4.4L4 8"), p("M4 4v4h4"), p("M4 13a8 8 0 0 0 14.6 4.4L20 16"), p("M20 20v-4h-4")],
  signout: [p("M9 20H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h3"), p("M16 17l5-5-5-5"), p("M21 12H9")],
  google: [p("M20 12.2c0-.6-.1-1.2-.2-1.7H12v3.3h4.5a3.9 3.9 0 0 1-1.7 2.5v2h2.7c1.6-1.5 2.5-3.6 2.5-6.1z"), p("M12 20.5c2.3 0 4.2-.8 5.5-2.1l-2.7-2a5 5 0 0 1-7.5-2.6H4.5v2.1A8.5 8.5 0 0 0 12 20.5z"), p("M7.3 13.8a5 5 0 0 1 0-3.6V8.1H4.5a8.5 8.5 0 0 0 0 7.8z"), p("M12 6.9c1.3 0 2.4.4 3.3 1.3l2.4-2.4A8.5 8.5 0 0 0 4.5 8.1l2.8 2.1A5 5 0 0 1 12 6.9z")],
} satisfies Record<string, Shape[]>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 22, strokeWidth = 1.8, ...rest }: { name: IconName; size?: number; strokeWidth?: number } & Omit<SVGProps<SVGSVGElement>, "name">) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="icon"
      {...rest}
    >
      {(ICONS[name] as Shape[]).map(([tag, attrs], i) => {
        if (tag === "path") return <path key={i} {...attrs} />;
        if (tag === "circle") return <circle key={i} {...attrs} />;
        return <rect key={i} {...attrs} />;
      })}
    </svg>
  );
}
