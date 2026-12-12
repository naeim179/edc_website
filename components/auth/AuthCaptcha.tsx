"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";

export const captchaSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim();

type Turnstile = {
  render(element: HTMLElement, options: {
    sitekey: string;
    language: string;
    theme: "auto";
    size: "flexible";
    callback: (token: string) => void;
    "expired-callback": () => void;
    "error-callback": () => void;
  }): string;
  remove(widget: string): void;
};

export default function AuthCaptcha({ onToken }: { onToken: (token: string | undefined) => void }) {
  const { language, t } = useLanguage();
  const element = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const turnstile = (window as Window & { turnstile?: Turnstile }).turnstile;
    if (!ready || !captchaSiteKey || !turnstile || !element.current) return;
    const widget = turnstile.render(element.current, {
      sitekey: captchaSiteKey,
      language,
      theme: "auto",
      size: "flexible",
      callback(token) {
        setFailed(false);
        onToken(token);
      },
      "expired-callback": () => onToken(undefined),
      "error-callback": () => {
        setFailed(true);
        onToken(undefined);
      },
    });
    return () => {
      turnstile.remove(widget);
      onToken(undefined);
    };
  }, [language, onToken, ready]);

  if (!captchaSiteKey) return null;

  return (
    <>
      <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        onReady={() => setReady(true)} onError={() => setFailed(true)} />
      <div ref={element} />
      <p aria-live="polite" className="text-sm text-red-200">{failed ? t.auth.captchaUnavailable : ""}</p>
    </>
  );
}
