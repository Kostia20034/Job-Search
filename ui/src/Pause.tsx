import { useCallback, useEffect, useState } from "react";
import { api } from "./api";

// Pause: stops everything the app does by itself (preparing, the
// morning run, sending, the extension's filling). One state for the
// whole page: every button and banner hears the change.

const EVENT = "jh-paused";

export function usePaused(): [boolean | null, (on: boolean) => Promise<void>] {
  const [paused, setPaused] = useState<boolean | null>(null);
  useEffect(() => {
    api<{ paused: boolean }>("/pause").then(r => setPaused(r.paused)).catch(() => {});
    const heard = (e: Event) => setPaused((e as CustomEvent<boolean>).detail);
    window.addEventListener(EVENT, heard);
    return () => window.removeEventListener(EVENT, heard);
  }, []);
  const change = useCallback(async (on: boolean) => {
    const r = await api<{ paused: boolean }>("/pause", { method: "POST", body: JSON.stringify({ on }) });
    window.dispatchEvent(new CustomEvent(EVENT, { detail: r.paused }));
  }, []);
  return [paused, change];
}

export function PauseButton({ className = "pause-button" }: { className?: string }) {
  const [paused, change] = usePaused();
  if (paused === null) return null;
  return (
    <button className={paused ? `${className} paused` : className} onClick={() => change(!paused)}
      title={paused ? "Start filling and sending again" : "Stop all filling and sending until you press Resume"}>
      <span aria-hidden="true">{paused ? "▶" : "⏸"}</span>
      <span>{paused ? "Resume" : "Pause everything"}</span>
    </button>
  );
}
