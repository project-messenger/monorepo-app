"use client";

import { useEffect, useState, type FormEvent } from "react";

const RESEND_DELAY_SECONDS = 60;

export function useForgotPassword() {
  const [email, setEmail] = useState("");
  const [requestAccepted, setRequestAccepted] = useState(false);
  const [secondsRemaining, setSecondsRemaining] = useState(0);

  useEffect(() => {
    if (!requestAccepted || secondsRemaining === 0) return;

    const timeoutId = window.setTimeout(() => {
      setSecondsRemaining((seconds) => Math.max(0, seconds - 1));
    }, 1000);

    return () => window.clearTimeout(timeoutId);
  }, [requestAccepted, secondsRemaining]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setRequestAccepted(true);
    setSecondsRemaining(RESEND_DELAY_SECONDS);
  }

  function handleEmailChange(value: string) {
    setEmail(value);
    setRequestAccepted(false);
    setSecondsRemaining(0);
  }

  const canRequest = !requestAccepted || secondsRemaining === 0;
  const timeLabel = `${String(Math.floor(secondsRemaining / 60)).padStart(2, "0")}:${String(secondsRemaining % 60).padStart(2, "0")}`;

  return {
    email,
    requestAccepted,
    canRequest,
    timeLabel,
    handleSubmit,
    handleEmailChange,
  };
}
