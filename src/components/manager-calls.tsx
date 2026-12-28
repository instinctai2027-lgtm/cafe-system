"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { apiFetch } from "@/lib/ui/api";
import { useI18n } from "@/lib/i18n/client";
import { errorMessage } from "@/lib/ui/error-message";

export interface ManagerCallView {
  id: string;
  branchId: string;
  calledByName: string;
  note: string | null;
  status: "OPEN" | "ACKNOWLEDGED";
  createdAt: string;
}

/**
 * The two halves of one feature, side by side in the header.
 *
 * A member of staff gets a button that calls the branch manager and asks for
 * confirmation first, so a mis-tap on a tablet does not page anybody. The manager
 * gets the list of open calls, with who called and when, and a button that marks
 * the call received - it stays in the header until they press it, because the
 * whole point is that the manager may not be looking when the call is made.
 *
 * Both poll, for the same reason the kitchen does: a header that only refreshes on
 * navigation would be a notification the manager never receives. The open count
 * comes from the poll too - it used to be rendered on the server, so the red state
 * only appeared after a page refresh while the calls underneath it were already
 * live.
 *
 * A waiting call is loud on purpose: a red strip that stays at the top of the
 * screen until somebody presses "received", and a short tone when a new one
 * arrives. The manager is usually not looking at the header when the counter
 * calls.
 */
export function ManagerCalls({
  branchId,
  canCall,
  canAnswer,
  openCount,
}: {
  branchId: string;
  canCall: boolean;
  canAnswer: boolean;
  openCount: number;
}) {
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [calls, setCalls] = useState<ManagerCallView[]>([]);
  const [showList, setShowList] = useState(false);
  // Live, from the poll: the server-rendered number was frozen until a refresh.
  const [waiting, setWaiting] = useState(openCount);

  const load = useCallback(async () => {
    if (!canAnswer && !canCall) return;
    try {
      const data = await apiFetch<{ calls: ManagerCallView[] }>(
        `/api/manager-calls?branch=${branchId}`,
      );
      // One card per person: a row left behind by an older build must not put
      // the same waiting customer on the board twice.
      const seen = new Set<string>();
      const unique = data.calls.filter((call) => {
        const key = `${call.status}:${call.calledByName}`;
        if (call.status !== "OPEN") return true;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      setCalls(unique);
      setWaiting(unique.filter((call) => call.status === "OPEN").length);
    } catch {
      // A header poll must never raise an error of its own.
    }
  }, [canAnswer, canCall, branchId]);

  // A tone the first time a call is seen, so a manager reading something else
  // hears it. Browsers only allow audio after a gesture; the manager has already
  // clicked by the time a call arrives, and a blocked tone is not an error.
  // The strip is fixed to the top of the window, so the page has to make room for
  // it: without this it covers the header's own buttons.
  const bannerRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const body = document.body;
    const element = bannerRef.current;
    if (!(canAnswer && waiting > 0) || !element) {
      body.style.paddingTop = '';
      return;
    }
    const apply = () => {
      body.style.paddingTop = `${element.offsetHeight}px`;
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(element);
    return () => {
      observer.disconnect();
      body.style.paddingTop = '';
    };
  }, [canAnswer, waiting]);

  const announced = useRef<Set<string>>(new Set());
  const audio = useRef<AudioContext | null>(null);
  useEffect(() => {
    const openCalls = calls.filter((call) => call.status === "OPEN");
    const fresh = openCalls.filter((call) => !announced.current.has(call.id));
    for (const call of openCalls) announced.current.add(call.id);
    if (!canAnswer || fresh.length === 0) return;
    try {
      audio.current ??= new AudioContext();
      const context = audio.current;
      void context.resume();
      const start = context.currentTime;
      [0, 0.22].forEach((offset, index) => {
        const tone = context.createOscillator();
        const gain = context.createGain();
        tone.type = "sine";
        tone.frequency.value = index === 0 ? 880 : 1180;
        gain.gain.setValueAtTime(0.0001, start + offset);
        gain.gain.exponentialRampToValueAtTime(0.2, start + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.18);
        tone.connect(gain).connect(context.destination);
        tone.start(start + offset);
        tone.stop(start + offset + 0.2);
      });
    } catch {
      // No audio available; the red strip still shows the call.
    }
  }, [calls, canAnswer]);

  useEffect(() => {
    if (!canAnswer && !canCall) return;
    void load();
    // A call is somebody standing at the counter waiting. The branch stream says
    // the moment one is raised, and the short poll is only a safety net for a
    // dropped stream.
    const events = new EventSource(`/api/events?branch=${branchId}`);
    events.addEventListener("orders", () => void load());
    const timer = setInterval(() => void load(), 3_000);
    return () => {
      clearInterval(timer);
      events.close();
    };
  }, [canAnswer, canCall, branchId, load]);

  async function raise(): Promise<void> {
    setBusy(true);
    setMessage(null);
    try {
      const result = await apiFetch<{ call: ManagerCallView; already: boolean }>("/api/manager-calls", {
        method: "POST",
        body: JSON.stringify({ branchId }),
      });
      setConfirming(false);
      setMessage(result.already ? t("call.already") : t("call.sent"));
      // Show the call as raised at once, so the button cannot be tapped twice.
      await load();
    } catch (caught) {
      setMessage(errorMessage(caught, t, "call.failed"));
    } finally {
      setBusy(false);
    }
  }

  async function acknowledge(callId: string): Promise<void> {
    setBusy(true);
    try {
      await apiFetch("/api/manager-calls", {
        method: "PATCH",
        body: JSON.stringify({ callId }),
      });
      await load();
    } catch (caught) {
      setMessage(errorMessage(caught, t, "call.failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canCall ? (
        <button
          type="button"
          onClick={() => {
            setMessage(null);
            setConfirming(true);
          }}
          className="rounded-md border border-neutral-300 px-2.5 py-1 text-xs font-medium"
        >
          {t("call.button")}
        </button>
      ) : null}

      {/* A wrong tap is undone by the person who made it, without waiting for a
          manager: the call they raised is theirs to take back. */}
      {canCall && calls.some((call) => call.status === "OPEN") ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            const mine = calls.find((call) => call.status === "OPEN");
            if (mine) void acknowledge(mine.id);
          }}
          className="rounded-md border border-red-300 px-2.5 py-1 text-xs font-medium text-red-700"
        >
          {t("call.withdraw")}
        </button>
      ) : null}

      {/*
       * A real dialog in the middle of the screen, not a strip inside the header.
       * This action pages a person, so it has to be read before it is done: a title,
       * a full sentence saying what will happen, and two buttons big enough to hit
       * deliberately on a tablet.
       */}
      {/*
       * Rendered into the body, not into the header: the header carries a
       * backdrop-blur, which makes it the containing block for a fixed child, and
       * the dialog was being clipped to the height of the header strip.
       */}
      {confirming && typeof document !== "undefined"
        ? createPortal(
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/40 p-4">
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="call-manager-title"
                className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl"
              >
                <h2 id="call-manager-title" className="text-lg font-semibold">
                  {t("call.title")}
                </h2>
                <p className="mt-2 text-sm leading-6 text-neutral-600">
                  {t("call.confirm")}
                </p>
                <div className="mt-5 flex flex-col gap-2 sm:flex-row">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void raise()}
                    className="flex-1 rounded-xl bg-neutral-900 px-4 py-3 text-sm font-medium text-white disabled:opacity-50"
                  >
                    {t("call.yes")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirming(false)}
                    className="flex-1 rounded-xl border border-neutral-300 px-4 py-3 text-sm font-medium"
                  >
                    {t("common.cancel")}
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}

      {canAnswer ? (
        <button
          type="button"
          onClick={() => setShowList((current) => !current)}
          aria-live="polite"
          className={`rounded-md px-2.5 py-1 text-xs font-medium ${
            waiting > 0
              ? "animate-pulse bg-red-600 text-white"
              : "border border-neutral-300"
          }`}
        >
          {waiting > 0
            ? t("call.openCount", { count: waiting })
            : t("call.none")}
        </button>
      ) : null}

      {message ? (
        <span className="text-xs text-neutral-600">{message}</span>
      ) : null}

      {/*
       * The call itself, not just a number in the header: a manager who is on
       * another screen still has to see who is waiting. It sits at the top of the
       * page until the call is received, and each call is received from here.
       */}
      {canAnswer && waiting > 0 && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={bannerRef}
              role="alert"
              className="fixed inset-x-0 top-0 z-40 flex flex-wrap items-center justify-center gap-3 bg-red-600 px-4 py-2 text-sm text-white shadow-lg"
            >
              <span className="font-semibold">{t("call.banner")}</span>
              <span className="flex flex-wrap items-center gap-2">
                {calls
                  .filter((call) => call.status === "OPEN")
                  .map((call) => (
                    <span
                      key={call.id}
                      className="flex items-center gap-2 rounded-full bg-red-700/60 px-3 py-1"
                    >
                      {/* Who is waiting, and nothing else: no clock ticking on
                          the call. */}
                      <span>{call.calledByName}</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void acknowledge(call.id)}
                        className="rounded bg-white px-2 py-0.5 text-xs font-medium text-red-700 disabled:opacity-50"
                      >
                        {t("call.ack")}
                      </button>
                    </span>
                  ))}
              </span>
            </div>,
            document.body,
          )
        : null}

      {showList && canAnswer ? (
        <div className="absolute top-14 z-20 w-72 rounded-xl border border-neutral-200 bg-white p-2 shadow-lg">
          {calls.length === 0 ? (
            <p className="p-2 text-xs text-neutral-500">{t("call.empty")}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {calls.map((call) => (
                <li
                  key={call.id}
                  className="flex items-center justify-between gap-2 rounded-lg bg-neutral-50 px-2 py-1.5"
                >
                  <span className="text-xs font-medium">
                    {call.calledByName}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void acknowledge(call.id)}
                    className="rounded bg-neutral-900 px-2 py-1 text-[11px] text-white disabled:opacity-50"
                  >
                    {t("call.ack")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
