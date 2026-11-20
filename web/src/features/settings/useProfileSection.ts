import { useCallback, useRef, useState } from "react";
import { api, errorMessage } from "../../lib/api";
import { useSession } from "../../lib/session";
import type { Profile } from "../../lib/types";

/**
 * Saves one settings section as soon as something changes. The screen updates straight away;
 * saves happen one after another so the last choice always wins.
 */
export function useProfileSection<K extends keyof Profile>(field: K, path: string) {
  const { profile, setProfile } = useSession();
  const [error, setError] = useState<string | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const value = profile?.[field];

  const save = useCallback(
    (next: Profile[K]) => {
      if (!profile) return;
      setProfile({ ...profile, [field]: next });
      setError(null);
      queue.current = queue.current
        .then(() => api<Profile>(path, { method: "PUT", body: next as unknown as Record<string, unknown> }))
        .then((saved) => setProfile(saved as Profile))
        .catch((err) => setError(errorMessage(err)));
    },
    [field, path, profile, setProfile],
  );

  return { value, save, error };
}
