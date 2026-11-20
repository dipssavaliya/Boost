import type { AppIcon } from "./types";

/** The app icon styles: background tile and the colour of the sunrise mark. */
export const APP_ICONS: Record<AppIcon, { tile: string; mark: string; label: string }> = {
  navy: { tile: "#0e2754", mark: "#8ccfd6", label: "Navy" },
  ocean: { tile: "#3e7490", mark: "#8ccfd6", label: "Ocean" },
  oceanSoft: { tile: "#3e7490", mark: "#569aae", label: "Ocean, soft sun" },
  night: { tile: "#141b1e", mark: "#5fb3bc", label: "Night" },
  paper: { tile: "#f5f3ee", mark: "#0e2754", label: "Paper" },
  sunrise: { tile: "#f2d58a", mark: "#0e2754", label: "Sunrise" },
};

/** Same drawing as the "logo" icon: a horizon and a rising sun. */
export function appIconSvg(icon: AppIcon): string {
  const { tile, mark } = APP_ICONS[icon];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${tile}"/><g transform="translate(14 14) scale(1.5)" fill="none" stroke="${mark}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17h16"/><path d="M7 17a5 5 0 0 1 10 0"/><path d="M12 6v3M5.6 9.6l1.8 1.4M18.4 9.6l-1.8 1.4"/></g></svg>`;
}
