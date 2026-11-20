import {
  EmailAuthProvider,
  GoogleAuthProvider,
  multiFactor,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendEmailVerification,
  TotpMultiFactorGenerator,
  updatePassword,
  verifyBeforeUpdateEmail,
  type TotpSecret,
  type User,
} from "firebase/auth";
import { api } from "./api";
import { auth } from "./firebase";

function user(): User {
  const current = auth.currentUser;
  if (!current) throw new Error("Please sign in again.");
  return current;
}

export function hasPassword(u: User | null = auth.currentUser): boolean {
  return Boolean(u?.providerData.some((p) => p.providerId === "password"));
}

export function hasGoogle(u: User | null = auth.currentUser): boolean {
  return Boolean(u?.providerData.some((p) => p.providerId === "google.com"));
}

/** Changing email, password or two-step sign-in asks for the password (or Google) once more. */
export async function confirmItsYou(password?: string) {
  const u = user();
  if (hasPassword(u)) {
    if (!password) throw new Error("Please enter your current password.");
    await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email ?? "", password));
  } else {
    await reauthenticateWithPopup(u, new GoogleAuthProvider());
  }
}

/** Sends a link to the new address. The email changes once the student opens it. */
export async function changeEmail(newEmail: string, password?: string) {
  await confirmItsYou(password);
  await verifyBeforeUpdateEmail(user(), newEmail.trim());
}

export async function changePassword(current: string, next: string) {
  if (next.length < 8) throw new Error("Please use a password with at least 8 characters.");
  await confirmItsYou(current);
  await updatePassword(user(), next);
  await api("/me/password-changed", { method: "POST" });
}

/** Two-step sign-in needs a confirmed email address. */
export function emailConfirmed(u: User | null = auth.currentUser): boolean {
  return Boolean(u?.emailVerified);
}

export async function sendConfirmEmail() {
  await sendEmailVerification(user());
}

/** After the student opens the link: reads the account again so Boost sees the confirmed email. */
export async function checkEmailConfirmed(): Promise<boolean> {
  const u = user();
  await u.reload();
  if (u.emailVerified) await u.getIdToken(true);
  return u.emailVerified;
}

export function twoStepOn(u: User | null = auth.currentUser): boolean {
  return Boolean(u && multiFactor(u).enrolledFactors.length > 0);
}

/** Step 1 of turning on two-step sign-in: a secret the authenticator app scans. */
export async function startTwoStep(password?: string): Promise<{ secret: TotpSecret; link: string; key: string }> {
  await confirmItsYou(password);
  const u = user();
  const session = await multiFactor(u).getSession();
  const secret = await TotpMultiFactorGenerator.generateSecret(session);
  return { secret, link: secret.generateQrCodeUrl(u.email ?? "Boost", "Boost"), key: secret.secretKey };
}

/** Step 2: the first 6-digit code from the app proves it is set up. */
export async function finishTwoStep(secret: TotpSecret, code: string) {
  const assertion = TotpMultiFactorGenerator.assertionForEnrollment(secret, code.replace(/\s/g, ""));
  await multiFactor(user()).enroll(assertion, "Authenticator app");
}

export async function turnOffTwoStep(password?: string) {
  await confirmItsYou(password);
  const u = user();
  for (const factor of multiFactor(u).enrolledFactors) await multiFactor(u).unenroll(factor);
}
