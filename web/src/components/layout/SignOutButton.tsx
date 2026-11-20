import { useState } from "react";
import { useT } from "../../lib/i18n";
import { useSession } from "../../lib/session";
import { Button } from "../ui";

/** "Sign out", at the top right of every signed-in screen. The sign-in page then says "You're signed out." */
export function SignOutButton({ look = "button", className }: { look?: "button" | "link"; className?: string }) {
  const t = useT();
  const { signOut } = useSession();
  const [busy, setBusy] = useState(false);
  const leave = () => {
    setBusy(true);
    void signOut("You're signed out.").finally(() => setBusy(false));
  };
  if (look === "link")
    return (
      <button type="button" className={["link-button strong", className].filter(Boolean).join(" ")} disabled={busy} onClick={leave}>
        {busy ? t("Signing out…") : t("Sign out")}
      </button>
    );
  return (
    <Button size="sm" icon="signout" className={className} busy={busy} busyLabel={t("Signing out…")} onClick={leave}>
      {t("Sign out")}
    </Button>
  );
}
