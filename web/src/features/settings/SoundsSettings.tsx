import { useId } from "react";
import { IconButton, Notice } from "../../components/ui";
import { useT } from "../../lib/i18n";
import { playSound, SOUND_LABELS, volumeWord } from "../../lib/sounds";
import type { SoundName, Sounds } from "../../lib/types";
import { SettingsCard } from "./SettingsLayout";
import { useProfileSection } from "./useProfileSection";

const PICKERS: { key: "notification" | "taskDone" | "timerEnd"; label: string }[] = [
  { key: "notification", label: "Notifications" },
  { key: "taskDone", label: "Task finished" },
  { key: "timerEnd", label: "Timer ending" },
];

function SoundPicker({ label, value, volume, onChange }: { label: string; value: SoundName; volume: number; onChange: (v: SoundName) => void }) {
  const t = useT();
  const id = useId();
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {t(label)}
      </label>
      <div className="row" style={{ flexWrap: "nowrap", gap: "var(--space-2)" }}>
        <select id={id} className="input input--select" value={value} onChange={(e) => onChange(e.target.value as SoundName)}>
          {(Object.keys(SOUND_LABELS) as SoundName[]).map((s) => (
            <option key={s} value={s}>
              {t(SOUND_LABELS[s])}
            </option>
          ))}
        </select>
        <IconButton icon="play" label={t("Play {sound}", { sound: t(SOUND_LABELS[value]) })} disabled={value === "none"} onClick={() => playSound(value, Math.max(volume, 10))} />
      </div>
    </div>
  );
}

export function SoundsSettings() {
  const t = useT();
  const { value, save, error } = useProfileSection("sounds", "/me/sounds");
  const volumeId = useId();
  if (!value) return null;
  const sounds = value as Sounds;
  return (
    <SettingsCard title={t("Sounds")} id="sounds">
      <div className="sound-grid">
        {PICKERS.map((p) => (
          <SoundPicker key={p.key} label={p.label} value={sounds[p.key]} volume={sounds.volume} onChange={(v) => save({ ...sounds, [p.key]: v })} />
        ))}
      </div>
      <div className="field" style={{ maxWidth: "25rem" }}>
        <label className="field__label" htmlFor={volumeId}>
          {t("Volume: {word}", { word: t(volumeWord(sounds.volume)) })}
        </label>
        <input
          id={volumeId}
          type="range"
          min={0}
          max={100}
          step={5}
          value={sounds.volume}
          onChange={(e) => save({ ...sounds, volume: Number(e.target.value) })}
          onPointerUp={() => playSound(sounds.notification === "none" ? "soft-chime" : sounds.notification, sounds.volume)}
          aria-valuetext={t(volumeWord(sounds.volume))}
        />
      </div>
      {error && <Notice tone="error">{error}</Notice>}
    </SettingsCard>
  );
}
