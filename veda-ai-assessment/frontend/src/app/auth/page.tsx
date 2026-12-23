"use client";

import { Suspense, useState } from "react";
import type { FormEvent } from "react";
import { signIn } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { accountDestination } from "@/lib/accountDestination";
import { captureEvent } from "@/lib/analytics";
import { Wordmark } from "@/components/foolscap/WritingDesk";
import styles from "@/components/foolscap/foolscap.module.css";

function AuthContent() {
  const params = useSearchParams();
  const register = params.get("mode") === "register";
  const destination = accountDestination(params.get("callbackUrl"));
  const target = register ? "/" : destination;
  const destinationQuery = `callbackUrl=${encodeURIComponent(destination)}`;
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const authError = params.has("error") ? "Sign-in couldn’t be completed. Try again." : "";

  function resetMode() {
    setError("");
    setShowPassword(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const inputs = new FormData(event.currentTarget);
    const email = String(inputs.get("email")).trim();
    const password = String(inputs.get("password"));
    setBusy(true);
    setError("");
    try {
      if (register) {
        const response = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: String(inputs.get("name")).trim(),
            schoolName: String(inputs.get("schoolName")).trim(),
            email,
            password,
          }),
        });
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(data.message || "We couldn’t create your account.");
        }
      }
      const result = await signIn("credentials", { email, password, callbackUrl: target, redirect: false });
      if (!result?.ok || result.error) {
        throw new Error(register ? "Your account was created. Use the Sign in tab to continue." : "Check your email and password and try again.");
      }
      captureEvent(register ? "user_signed_up" : "user_signed_in", { method: "credentials" });
      window.location.assign(target);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Something went wrong. Try again.");
      setBusy(false);
    }
  }

  async function oauth(provider: "google" | "github") {
    setBusy(true);
    setError("");
    try {
      captureEvent("oauth_started", { provider, mode: register ? "register" : "login" });
      await signIn(provider, { callbackUrl: target });
    } catch {
      setError("Couldn’t connect to the sign-in provider. Try again.");
      setBusy(false);
    }
  }

  return (
    <div>
      <nav className={styles.authTabs} aria-label="Account access">
        <Link aria-current={register ? undefined : "page"} href={`/auth?${destinationQuery}`} onClick={resetMode}>Sign in</Link>
        <Link aria-current={register ? "page" : undefined} href={`/auth?mode=register&${destinationQuery}`} onClick={resetMode}>Sign up</Link>
      </nav>
      <div className={styles.stack}>
        <article key={String(register)} className={`${styles.sheet} ${styles.authSheet}`} aria-labelledby="account-heading">
          <div className={styles.holes} aria-hidden="true" />
          <div className={styles.sheetHeader}>GRAPHITE / PERSONAL COPY</div>
          <header>
            <h2 id="account-heading">{register ? "Create your account." : "Pick up your pencil."}</h2>
            <p>{register ? "A fresh page, with your name on it." : "Sign in to your Writing Desk."}</p>
          </header>
          <div className={styles.providers}>
            <button className={styles.secondary} type="button" disabled={busy} onClick={() => void oauth("google")} aria-label="Continue with Google">
              <svg aria-hidden="true" viewBox="0 0 24 24">
                <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
                <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
                <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
                <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
                <path d="M1 1h22v22H1z" fill="none" /></svg>
              Google
            </button>
            <button className={styles.secondary} type="button" disabled={busy} onClick={() => void oauth("github")} aria-label="Continue with GitHub">
              <svg aria-hidden="true" fill="currentColor" viewBox="0 0 24 24">
                <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" /></svg>
              GitHub
            </button>
          </div>
          <div className={styles.orRule}>or use your email</div>
          <form onSubmit={submit} aria-busy={busy}>
            <div className={styles.fields}>
              {register && <div className={styles.field}>
                <label htmlFor="account-name">Full name</label>
                <input id="account-name" name="name" autoComplete="name" required />
              </div>}
              <div className={styles.field}>
                <label htmlFor="account-email">Email address</label>
                <input id="account-email" name="email" type="email" autoComplete="email" required />
              </div>
              <div className={`${styles.field} ${styles.password}`}>
                <label htmlFor="account-password">Password</label>
                <input id="account-password" name="password" type={showPassword ? "text" : "password"} autoComplete={register ? "new-password" : "current-password"} required />
                <button type="button" aria-controls="account-password" aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>{showPassword ? "Hide" : "Show"}</button>
              </div>
              {register && <div className={styles.field}>
                <label htmlFor="account-school">School or institution</label>
                <input id="account-school" name="schoolName" autoComplete="organization" required />
              </div>}
            </div>
            {(error || authError) && <p role="alert" className={styles.authError}>{error || authError}</p>}
            <button type="submit" disabled={busy} className={`${styles.primary} ${styles.submit}`}>{busy ? "Please wait…" : register ? "Create my account" : "Sign in"}</button>
          </form>
        </article>
        <span className={`${styles.clip} ${styles.authClip}`} aria-hidden="true" />
      </div>
    </div>
  );
}

export default function AuthPage() {
  return (
    <div className={`${styles.desk} ${styles.authDesk}`}>
      <header className={styles.header}>
        <div className={styles.topline}>
          <div className={styles.brand}><Wordmark /><span>A place for good questions.</span></div>
          <Link className={styles.browse} href="/">Back to Writing Desk</Link>
        </div>
      </header>
      <main className={styles.authLayout}>
        <section className={styles.authStory}>
          <h1>Good things start on a fresh page<span>.</span></h1>
          <p>Keep your classroom assessments, drafts, and good questions in one place.</p>
        </section>
        <Suspense fallback={<p role="status">Opening the Writing Desk…</p>}><AuthContent /></Suspense>
      </main>
    </div>
  );
}
