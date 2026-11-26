import {
  createUserWithEmailAndPassword,
  getAdditionalUserInfo,
  getMultiFactorResolver,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  TotpMultiFactorGenerator,
  updateProfile,
  type MultiFactorError,
  type MultiFactorResolver,
  type User,
} from "firebase/auth";
import { FirebaseError } from "firebase/app";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, deviceId, setDeviceId } from "./api";
import { auth } from "./firebase";
import { usePreferences } from "./preferences";
import { freshStart, startPresence } from "./presence";
import { localStore } from "./storage";
import type { Device, Profile } from "./types";
import { setFormatZone, tr } from "./format";

type Status = "loading" | "signedOut" | "signedIn";

interface SessionValue {
  status: Status;
  profile: Profile | null;
  /** Why the student was signed out, shown once on the sign-in page. */
  signOutReason: string | null;
  /** Set while a two-step sign-in waits for the 6-digit code. */
  secondStep: MultiFactorResolver | null;
  setProfile: (p: Profile) => void;
  refreshProfile: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  finishSecondStep: (code: string) => Promise<void>;
  cancelSecondStep: () => void;
  /** mentorCode is given (even empty) when the new account is for a mentor or manager. */
  signUp: (name: string, email: string, password: string, mentorCode?: string) => Promise<void>;
  signInWithGoogle: (mentorCode?: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  /** Signs out. A reason, if given, is shown once on the sign-in page. */
  signOut: (reason?: string) => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

/** Makes a brand-new account a mentor. If the code doesn't work, the new sign-in is removed again, so the
 * person can fix the code and try once more instead of ending up with an intern account. */
async function startAsMentor(user: User, code: string) {
  try {
    await api<Profile>("/me/mentor", { method: "POST", body: { code: code.trim() || null } });
  } catch (err) {
    await user.delete().catch(() => firebaseSignOut(auth));
    throw err;
  }
}

/** Firebase error codes in plain words. */
export function signInMessage(err: unknown): string {
  const code = err instanceof FirebaseError ? err.code : "";
  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return tr("That email and password don't match. Check them, or reset your password.");
    case "auth/invalid-email":
      return tr("That doesn't look like an email address. Check for typos.");
    case "auth/email-already-in-use":
      return tr("There's already an account with this email. Try signing in instead.");
    case "auth/weak-password":
      return tr("Please use a password with at least 8 characters.");
    case "auth/too-many-requests":
      return tr("Too many tries in a row. Please wait a few minutes, or reset your password.");
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return tr("The Google window was closed before signing in finished.");
    case "auth/network-request-failed":
      return tr("We can't reach Boost right now. Check your internet connection and try again.");
    case "auth/invalid-verification-code":
      return tr("That code didn't work. Codes change every 30 seconds, so try the newest one.");
    case "auth/requires-recent-login":
      return tr("For your safety, please enter your password again first.");
    case "auth/operation-not-allowed":
    case "auth/unsupported-first-factor":
    case "auth/configuration-not-found":
      return tr("This sign-in option isn't turned on for this Boost server yet.");
    case "auth/popup-blocked":
      return tr("Your browser blocked the Google window. Allow pop-ups for Boost, then press Continue with Google again.");
    case "auth/unauthorized-domain":
      return tr("Google sign-in isn't allowed from this web address yet. The person who runs Boost can add it in Firebase (Authentication, Settings, Authorized domains).");
    case "auth/account-exists-with-different-credential":
      return tr("There's already a Boost account with this email. Please sign in with your email and password.");
    case "auth/unverified-email":
      return tr("Please confirm your email address first. Two-step sign-in needs it.");
    default:
      return err instanceof Error && !code ? err.message : "Signing in didn't work. Please try again.";
  }
}

/** "Chrome on Windows", "Safari on iPhone" — so the student recognises their devices. */
export function deviceLabel(agent = navigator.userAgent): string {
  const browser = /Edg\//.test(agent)
    ? "Edge"
    : /Firefox\//.test(agent)
      ? "Firefox"
      : /Chrome\//.test(agent)
        ? "Chrome"
        : /Safari\//.test(agent)
          ? "Safari"
          : "Browser";
  const system = /iPhone/.test(agent)
    ? "iPhone"
    : /iPad/.test(agent)
      ? "iPad"
      : /Android/.test(agent)
        ? "Android"
        : /Windows/.test(agent)
          ? "Windows"
          : /Mac OS X/.test(agent)
            ? "Mac"
            : /Linux/.test(agent)
              ? "Linux"
              : "this device";
  return `${browser} on ${system}`;
}

const SIGNED_OUT_KEY = "boost.signedOutReason";

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [secondStep, setSecondStep] = useState<MultiFactorResolver | null>(null);
  const [signOutReason, setSignOutReason] = useState<string | null>(() => localStore.get<string>(SIGNED_OUT_KEY));
  const { adopt, setSyncEnabled } = usePreferences();
  const queryClient = useQueryClient();
  // The first sign-in state after the page opens may come from an earlier visit. On a fresh start
  // (browser opened again, a closed tab brought back) that one is not used: the password is asked again.
  const firstState = useRef(true);
  // While a new account is being made, the sign-up finishes the sign-in itself (a mentor's is set up first).
  const creating = useRef(false);

  useEffect(() => startPresence(), []);

  const loadProfile = useCallback(async () => {
    const p = await api<Profile>("/me");
    setProfile(p);
    adopt(p.preferences);
    setSyncEnabled(true);
    setStatus("signedIn");
  }, [adopt, setSyncEnabled]);

  /** Each browser registers itself once, so it shows under "Signed in on". */
  const registerDevice = useCallback(async (user: User) => {
    if (deviceId()) return;
    try {
      const device = await api<Device>("/me/devices", { method: "POST", body: { label: deviceLabel() } });
      setDeviceId(user.uid, device.id);
    } catch {
      /* not important enough to stop signing in */
    }
  }, []);

  const signedInAs = useCallback(
    async (user: User) => {
      try {
        await loadProfile();
        localStore.remove(SIGNED_OUT_KEY);
        setSignOutReason(null);
        void registerDevice(user);
      } catch {
        // The API isn't reachable yet; show the app with what we know and let pages retry.
        setStatus("signedIn");
      }
    },
    [loadProfile, registerDevice],
  );

  useEffect(() => {
    return onAuthStateChanged(auth, async (user: User | null) => {
      if (firstState.current) {
        firstState.current = false;
        if (user && freshStart) {
          await firebaseSignOut(auth);
          return;
        }
      }
      if (!user) {
        setSyncEnabled(false);
        setProfile(null);
        setStatus("signedOut");
        queryClient.clear();
        return;
      }
      if (creating.current) return;
      await signedInAs(user);
    });
  }, [queryClient, setSyncEnabled, signedInAs]);

  // "Sign out others" from another device lands here on this one.
  useEffect(() => {
    const onSignedOut = () => {
      const reason = "You were signed out on this device from another device.";
      localStore.set(SIGNED_OUT_KEY, reason);
      setSignOutReason(reason);
      const uid = auth.currentUser?.uid;
      if (uid) localStore.remove(`boost.device.${uid}`);
      void firebaseSignOut(auth);
    };
    window.addEventListener("boost:signed-out", onSignedOut);
    return () => window.removeEventListener("boost:signed-out", onSignedOut);
  }, []);

  const refreshProfile = useCallback(async () => {
    const p = await api<Profile>("/me");
    setProfile(p);
  }, []);

  const handleSecondStep = useCallback((err: unknown) => {
    if (err instanceof FirebaseError && err.code === "auth/multi-factor-auth-required") {
      setSecondStep(getMultiFactorResolver(auth, err as MultiFactorError));
      return true;
    }
    return false;
  }, []);

  const signIn = useCallback(
    async (email: string, password: string) => {
      try {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      } catch (err) {
        if (!handleSecondStep(err)) throw err;
      }
    },
    [handleSecondStep],
  );

  const finishSecondStep = useCallback(
    async (code: string) => {
      if (!secondStep) return;
      const hint = secondStep.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID) ?? secondStep.hints[0];
      const assertion = TotpMultiFactorGenerator.assertionForSignIn(hint.uid, code.replace(/\s/g, ""));
      await secondStep.resolveSignIn(assertion);
      setSecondStep(null);
    },
    [secondStep],
  );

  const signUp = useCallback(
    async (name: string, email: string, password: string, mentorCode?: string) => {
      creating.current = true;
      let user: User | null = null;
      try {
        user = (await createUserWithEmailAndPassword(auth, email.trim(), password)).user;
        await updateProfile(user, { displayName: name.trim() });
        await user.getIdToken(true);
        if (mentorCode !== undefined) {
          try {
            await startAsMentor(user, mentorCode);
          } catch (err) {
            user = null; // the new sign-in was removed again
            throw err;
          }
        }
        // The profile may already exist, so save the name explicitly.
        await api<Profile>("/me", { method: "PATCH", body: { name: name.trim() } });
      } finally {
        creating.current = false;
        if (user) await signedInAs(user);
      }
    },
    [signedInAs],
  );

  const signInWithGoogle = useCallback(
    async (mentorCode?: string) => {
      // No waiting before the popup: the browser only allows a window opened right after the click.
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      const asMentor = mentorCode !== undefined;
      creating.current = asMentor;
      let user: User | null = null;
      try {
        const result = await signInWithPopup(auth, provider);
        // Only a brand-new Google account becomes a mentor here. An existing one just signs in.
        if (asMentor && getAdditionalUserInfo(result)?.isNewUser) await startAsMentor(result.user, mentorCode);
        user = result.user;
      } catch (err) {
        if (!handleSecondStep(err)) throw err;
      } finally {
        creating.current = false;
        if (asMentor && user) await signedInAs(user);
      }
    },
    [handleSecondStep, signedInAs],
  );

  const resetPassword = useCallback(async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  }, []);

  const signOut = useCallback(async (reason?: string) => {
    if (reason) {
      localStore.set(SIGNED_OUT_KEY, reason);
      setSignOutReason(reason);
    }
    const uid = auth.currentUser?.uid;
    const device = deviceId();
    if (uid && device) {
      try {
        await api(`/me/devices/${device}`, { method: "DELETE" });
      } catch {
        /* signing out still works offline */
      }
      localStore.remove(`boost.device.${uid}`);
    }
    await firebaseSignOut(auth);
  }, []);

  // Times and "today" on screen follow the time zone in Settings, not this computer's clock.
  setFormatZone(profile?.timeZone);

  const value = useMemo(
    () => ({
      status,
      profile,
      signOutReason,
      secondStep,
      setProfile,
      refreshProfile,
      signIn,
      finishSecondStep,
      cancelSecondStep: () => setSecondStep(null),
      signUp,
      signInWithGoogle,
      resetPassword,
      signOut,
    }),
    [status, profile, signOutReason, secondStep, refreshProfile, signIn, finishSecondStep, signUp, signInWithGoogle, resetPassword, signOut],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside SessionProvider");
  return ctx;
}
