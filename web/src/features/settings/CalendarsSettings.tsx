import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";
import { Button, Dialog, Notice, Tag, TextField, useToast } from "../../components/ui";
import { api, errorMessage } from "../../lib/api";
import { whenItHappened, todayString } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { SettingsCard } from "./SettingsLayout";

export interface Connection {
  provider: "google" | "outlook" | "icloud";
  name: string;
  status: "connected" | "off" | "error" | "not-set-up";
  mode: "two-way" | "import";
  account: string | null;
  lastSync: string | null;
  error: string | null;
  detail: string;
}

export const connectionsKey = ["connections"] as const;

export function useConnections() {
  return useQuery({ queryKey: connectionsKey, queryFn: () => api<Connection[]>("/connections") });
}

/** Opening a page asks the calendars again once the last update is this old. */
const FRESH_FOR = 60_000;
/** Coming back to Boost fires two browser events at once; they ask only once. */
const SAME_RETURN = 5_000;

/** Brings in what changed in Google, Outlook or Apple (an event moved or deleted there): straight away each
 * time the student comes back to Boost from another tab or window, and when the page opens if the last update
 * is more than a minute old. */
export function useCalendarUpdates() {
  const qc = useQueryClient();
  const { data } = useConnections();
  const sync = useMutation({
    mutationFn: () => api("/connections/sync", { method: "POST" }),
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: connectionsKey });
      await qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
  const on = (data ?? []).filter((c) => c.status === "connected" && ["google", "outlook", "icloud"].includes(c.provider));
  const oldest = useRef<string | undefined>(undefined);
  oldest.current = on.map((c) => c.lastSync ?? "").sort()[0];
  const busy = useRef(false);
  busy.current = sync.isPending;
  const asked = useRef(0);
  const connected = on.length > 0;
  const { mutate } = sync;

  useEffect(() => {
    if (!connected) return;
    const ask = () => {
      asked.current = Date.now();
      mutate();
    };
    const back = () => {
      if (busy.current || document.visibilityState !== "visible" || Date.now() - asked.current < SAME_RETURN) return;
      ask();
    };
    const last = oldest.current;
    if (!last || Date.now() - new Date(last).getTime() > FRESH_FOR) ask();
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
    };
  }, [connected, mutate]);

  return { data, on, sync };
}

function AppleDialog({ provider, onClose }: { provider: Connection | null; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const [appleId, setAppleId] = useState("");
  const [password, setPassword] = useState("");
  const connect = useMutation({
    mutationFn: () => api<Connection>(`/connections/${provider?.provider}/apple`, { method: "POST", body: { appleId, appPassword: password } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: connectionsKey });
      await qc.invalidateQueries({ queryKey: ["tasks"] });
      toast(t("{name} connected", { name: provider?.name ?? "" }));
      setPassword("");
      onClose();
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    connect.mutate();
  }

  return (
    <Dialog
      open={provider !== null}
      title={t("Connect {name}", { name: provider?.name ?? "" })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button variant="primary" type="submit" form="apple-form" busy={connect.isPending} busyLabel={t("Connecting…")}>
            {t("Connect")}
          </Button>
        </>
      }
    >
      <form id="apple-form" className="stack" onSubmit={submit}>
        <p>
          {t("Apple needs an app-specific password for this. Make one at")}{" "}
          <a href="https://appleid.apple.com/account/manage" target="_blank" rel="noreferrer">
            appleid.apple.com
          </a>{" "}
          {t("(Sign-In and Security → App-Specific Passwords), then paste it here. Boost only reads from iCloud.")}
        </p>
        <TextField label={t("Apple ID (email)")} type="email" autoComplete="username" value={appleId} onChange={(e) => setAppleId(e.target.value)} required />
        <TextField label={t("App-specific password")} autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="xxxx-xxxx-xxxx-xxxx" required />
        {connect.isError && <Notice tone="error">{errorMessage(connect.error)}</Notice>}
      </form>
    </Dialog>
  );
}

export function CalendarsSettings({ back = "settings" }: { back?: "settings" | "welcome" | "calendar" }) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const connections = useConnections();
  const [apple, setApple] = useState<Connection | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // Coming back from Google or Microsoft.
  useEffect(() => {
    const result = params.get("connection");
    if (!result) return;
    if (result === "done") toast(t("Calendar connected. Your events are in Boost now."));
    if (result === "failed") setProblem(t(params.get("message") || "Connecting didn't work. Please try again."));
    if (result === "cancelled") setProblem(t("Connecting was cancelled. Nothing was changed."));
    setParams({}, { replace: true });
    void qc.invalidateQueries({ queryKey: connectionsKey });
  }, [params, setParams, qc, toast, t]);

  const start = useMutation({
    mutationFn: (provider: string) => api<{ url: string }>(`/connections/${provider}/start?back=${back}`, { method: "POST" }),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (err) => setProblem(errorMessage(err)),
  });
  const disconnect = useMutation({
    mutationFn: (provider: string) => api(`/connections/${provider}`, { method: "DELETE" }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: connectionsKey });
      await qc.invalidateQueries({ queryKey: ["tasks"] });
      toast(t("Disconnected. Events from it were removed from Boost."));
    },
  });
  const sync = useMutation({
    mutationFn: (provider: string) => api(`/connections/${provider}/sync`, { method: "POST" }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: connectionsKey });
      await qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });

  function connect(c: Connection) {
    setProblem(null);
    if (c.provider === "icloud") setApple(c);
    else start.mutate(c.provider);
  }

  return (
    <SettingsCard title={t("Calendars and apps")} id="calendars">
      {problem && <Notice tone="attention">{problem}</Notice>}
      <ul className="setting-rows">
        {(connections.data ?? []).map((c) => (
          <li key={c.provider} className="setting-row">
            <div className="setting-row__text">
              <span className="strong">{t(c.name)}</span>
              {c.status === "connected" ? (
                <span className="small tone-done strong">
                  {t(c.mode === "two-way" ? "Connected · two-way" : "Connected · importing")}
                  {c.account ? <span className="muted" style={{ fontWeight: 400 }}> · {c.account}</span> : null}
                </span>
              ) : c.status === "error" ? (
                <span className="small tone-attention">{t(c.error ?? "")}</span>
              ) : c.status === "not-set-up" ? (
                <>
                  <span className="small muted">{t(c.detail)}</span>
                  <span className="small muted">{t("Needs a one-time setup by the person who runs Boost. You can skip this for now.")}</span>
                </>
              ) : (
                <span className="small muted">{t(c.detail)}</span>
              )}
              {c.lastSync && c.status === "connected" && (
                <span className="small muted">
                  {t("Last updated {when}", { when: whenItHappened(c.lastSync, todayString()) })}{" "}
                  <button type="button" className="link-button" disabled={sync.isPending} onClick={() => sync.mutate(c.provider)}>
                    {t("Update now")}
                  </button>
                </span>
              )}
            </div>
            {c.status === "not-set-up" ? (
              <Tag>{t("Not set up yet")}</Tag>
            ) : c.status === "connected" || c.status === "error" ? (
              <Button size="sm" busy={disconnect.isPending && disconnect.variables === c.provider} busyLabel={t("Disconnecting…")} onClick={() => disconnect.mutate(c.provider)}>
                {t("Disconnect")}
              </Button>
            ) : (
              <Button size="sm" className="btn--accent-outline" busy={start.isPending && start.variables === c.provider} busyLabel={t("Opening…")} onClick={() => connect(c)}>
                {t("Connect")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {connections.isError && <Notice tone="error">{errorMessage(connections.error)}</Notice>}
      <AppleDialog provider={apple} onClose={() => setApple(null)} />
    </SettingsCard>
  );
}
