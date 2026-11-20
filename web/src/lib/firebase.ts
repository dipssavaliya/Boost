import { initializeApp } from "firebase/app";
import { browserLocalPersistence, connectAuthEmulator, getAuth, setPersistence } from "firebase/auth";

/** Set by /api/web-config.js when the server knows the Firebase project (hosted). */
interface ServerConfig {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  appId?: string;
  useEmulators?: boolean;
  /** Minutes without activity before Boost signs out (0 = never). */
  idleMinutes?: number;
}

declare global {
  interface Window {
    BOOST_CONFIG?: ServerConfig;
  }
}

const env = import.meta.env;
const server: ServerConfig = (typeof window !== "undefined" && window.BOOST_CONFIG) || {};

export const usingEmulators = server.useEmulators ?? env.VITE_USE_EMULATORS !== "false";

const app = initializeApp({
  apiKey: server.apiKey || env.VITE_FIREBASE_API_KEY || "demo-key",
  authDomain: server.authDomain || env.VITE_FIREBASE_AUTH_DOMAIN || "demo-boost.firebaseapp.com",
  projectId: server.projectId || env.VITE_FIREBASE_PROJECT_ID || "demo-boost",
  ...(server.appId ? { appId: server.appId } : {}),
});

export const auth = getAuth(app);

// Sign-ins are kept in this browser (localStorage). Chosen here once, so that pressing
// "Continue with Google" opens the Google window straight away: browsers block a window that
// opens after the page has waited for something else.
if (typeof window !== "undefined") void setPersistence(auth, browserLocalPersistence);

export const authEmulatorHost: string = env.VITE_AUTH_EMULATOR_HOST || "localhost:9099";

if (usingEmulators) {
  connectAuthEmulator(auth, `http://${authEmulatorHost}`, { disableWarnings: true });
}

/** Local test mode only: the newest password reset link the test sign-in server made for this email
 * (it prints links instead of sending emails). */
export async function latestTestResetCode(email: string): Promise<string | null> {
  const project = auth.app.options.projectId ?? "demo-boost";
  const res = await fetch(`http://${authEmulatorHost}/emulator/v1/projects/${project}/oobCodes`);
  if (!res.ok) return null;
  const body = (await res.json()) as { oobCodes?: { email: string; oobCode: string; requestType: string }[] };
  const mine = (body.oobCodes ?? []).filter((c) => c.requestType === "PASSWORD_RESET" && c.email.toLowerCase() === email.trim().toLowerCase());
  return mine.length ? mine[mine.length - 1].oobCode : null;
}
