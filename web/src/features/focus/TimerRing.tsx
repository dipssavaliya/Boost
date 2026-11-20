/** The big countdown circle. The ring empties as time is used; it turns grey while paused. */
export function TimerRing({ fraction, paused, big, small, size = 256 }: { fraction: number; paused: boolean; big: string; small: string; size?: number }) {
  const stroke = 14;
  const r = (size - stroke) / 2;
  const length = 2 * Math.PI * r;
  const shown = Math.min(1, Math.max(0, fraction));
  return (
    <div className={`timer-ring${paused ? " is-paused" : ""}`} style={{ width: size, height: size }} role="timer" aria-live="off">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} className="timer-ring__track" strokeWidth={stroke} fill="none" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          className="timer-ring__fill"
          strokeWidth={stroke}
          fill="none"
          strokeDasharray={length}
          strokeDashoffset={length * (1 - shown)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div className="timer-ring__text">
        <span className="timer-ring__big">{big}</span>
        <span className="timer-ring__small">{small}</span>
      </div>
    </div>
  );
}
