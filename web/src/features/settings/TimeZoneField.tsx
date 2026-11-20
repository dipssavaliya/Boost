import { useQueryClient } from "@tanstack/react-query";
import { useId, useMemo, useState } from "react";
import { api, errorMessage } from "../../lib/api";
import { currentLocale, tr } from "../../lib/format";
import { useSession } from "../../lib/session";
import type { Profile } from "../../lib/types";

/** Canadian zones first, east to west; Toronto is the default for new accounts. */
const COMMON = ["America/St_Johns", "America/Halifax", "America/Toronto", "America/Winnipeg", "America/Regina", "America/Edmonton", "America/Vancouver"];

function allZones(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf(key: string): string[] }).supportedValuesOf("timeZone");
  } catch {
    return COMMON;
  }
}

/** "Toronto · Eastern Time" */
export function zoneLabel(zone: string): string {
  const city = zone.split("/").pop()?.replace(/_/g, " ") ?? zone;
  try {
    const name = new Intl.DateTimeFormat(currentLocale(), { timeZone: zone, timeZoneName: "longGeneric" })
      .formatToParts(new Date())
      .find((p) => p.type === "timeZoneName")?.value;
    return name && name !== zone ? `${city} · ${name}` : city;
  } catch {
    return city;
  }
}

export function TimeZoneField() {
  const { profile, setProfile } = useSession();
  const qc = useQueryClient();
  const id = useId();
  const [status, setStatus] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const others = useMemo(
    () =>
      allZones()
        .filter((z) => !COMMON.includes(z))
        .map((z) => ({ zone: z, label: `${z.split("/")[0].replace(/_/g, " ")} · ${zoneLabel(z)}` })),
    [],
  );
  const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const current = profile?.timeZone ?? "America/Toronto";

  async function save(timeZone: string) {
    setStatus(tr("Saving…"));
    setSaving(true);
    try {
      setProfile(await api<Profile>("/me", { method: "PATCH", body: { timeZone } }));
      // "Today", plans and reminders all depend on the time zone, so everything is loaded again.
      await qc.invalidateQueries();
      setStatus(tr("Saved. Times now follow {zone}.", { zone: zoneLabel(timeZone) }));
    } catch (err) {
      setStatus(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {tr("Time zone")}
      </label>
      <select id={id} className="input input--select" value={current} disabled={saving} onChange={(e) => save(e.target.value)} style={{ maxWidth: "28rem" }}>
        <optgroup label={tr("Canada")}>
          {COMMON.map((z) => (
            <option key={z} value={z}>
              {zoneLabel(z)}
            </option>
          ))}
        </optgroup>
        <optgroup label={tr("Everywhere else")}>
          {others.map((o) => (
            <option key={o.zone} value={o.zone}>
              {o.label}
            </option>
          ))}
        </optgroup>
      </select>
      {deviceZone !== current && (
        <p className="field__hint">
          {tr("This computer is set to {zone}.", { zone: zoneLabel(deviceZone) })}{" "}
          <button type="button" className="link-button" onClick={() => save(deviceZone)}>
            {tr("Use that")}
          </button>
        </p>
      )}
      <p className="small muted" role="status">
        {status}
      </p>
    </div>
  );
}
