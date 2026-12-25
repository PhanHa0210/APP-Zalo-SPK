"use client";

import { useEffect, useRef, useState } from "react";
import { CircleArrowUp, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ClinicHeader } from "@/components/clinic-header";
import { APP_RELEASE } from "@/lib/app-release";
import styles from "./app-update-notice.module.css";

const MIN_CHECK_GAP = 30_000;
const UPDATE_TRANSITION_MS = 2_000;
const RELOAD_RECOVERY_MS = 10_000;
type UpdatePhase = "preparing" | "reloading" | null;

/**
 * A long-lived client can continue using its initial JS after a new deployment.
 * Detect newer releases without reloading an active compose, send or lookup flow.
 */
export function AppUpdateNotice({ idle }: { idle: boolean }) {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [attention, setAttention] = useState(false);
  const attentionShown = useRef(false);
  const [phase, setPhase] = useState<UpdatePhase>(null);
  const [updateError, setUpdateError] = useState("");
  const updateLocked = useRef(false);
  const currentIdle = useRef(idle);
  const prepareTimer = useRef<number | null>(null);
  const recoveryTimer = useRef<number | null>(null);
  const checkOnIdle = useRef<(() => void) | null>(null);
  const wasIdle = useRef(idle);

  useEffect(() => {
    if (!APP_RELEASE) return;
    let lastCheck = -Infinity;
    let active: AbortController | null = null;
    let stopped = false;

    async function check() {
      if (stopped || document.hidden || !navigator.onLine || active ||
          Date.now() - lastCheck < MIN_CHECK_GAP) return;
      lastCheck = Date.now();
      const controller = new AbortController();
      active = controller;
      const timeout = window.setTimeout(() => controller.abort(), 5_000);
      try {
        // The release endpoint is public and contains no patient data. Do not
        // send cookies (an old deployment's skew-protection cookie may pin it).
        const response = await fetch("/api/version", {
          method: "GET",
          credentials: "omit",
          cache: "no-store",
          mode: "same-origin",
          signal: controller.signal,
        });
        if (!response.ok) return;
        const payload = await response.json() as { version?: unknown };
        if (!stopped && !controller.signal.aborted &&
            typeof payload.version === "string" && payload.version.trim()) {
          setUpdateAvailable(payload.version !== APP_RELEASE);
        }
      } catch {
        // Offline/older backend: no prompt, no navigation, no retry loop.
      } finally {
        window.clearTimeout(timeout);
        if (active === controller) active = null;
      }
    }

    checkOnIdle.current = () => { void check(); };
    void check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    window.addEventListener("online", check);
    return () => {
      stopped = true;
      active?.abort();
      checkOnIdle.current = null;
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
      window.removeEventListener("online", check);
    };
  }, []);

  // No polling. A genuine transition from working to idle is another opportunity
  // to check, including when the tab has remained in focus the whole time.
  useEffect(() => {
    currentIdle.current = idle;
    const returnedToIdle = idle && !wasIdle.current;
    wasIdle.current = idle;
    if (returnedToIdle) checkOnIdle.current?.();
  }, [idle]);

  // One short entrance + three attention beats on the first safe appearance only.
  // Reopening a form and returning to idle must not animate the same notice again.
  useEffect(() => {
    if (!updateAvailable) {
      attentionShown.current = false;
      setAttention(false);
    } else if (!idle) {
      setAttention(false);
    } else if (!attentionShown.current) {
      attentionShown.current = true;
      setAttention(true);
    }
  }, [updateAvailable, idle]);

  // Timeouts are only created by an explicit update click, never in the background.
  useEffect(() => () => {
    if (prepareTimer.current !== null) window.clearTimeout(prepareTimer.current);
    if (recoveryTimer.current !== null) window.clearTimeout(recoveryTimer.current);
    updateLocked.current = false;
  }, []);

  function canReloadNow() {
    // Check current workflow and live controls again just before navigation.
    if (!currentIdle.current || !navigator.onLine || document.querySelector("dialog[open]")) return false;
    return !Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      'input:not([type="hidden"]), textarea',
    )).some((field) => !field.disabled && field.getClientRects().length > 0 && field.value.trim());
  }

  function stopUpdate(message: string) {
    if (prepareTimer.current !== null) window.clearTimeout(prepareTimer.current);
    if (recoveryTimer.current !== null) window.clearTimeout(recoveryTimer.current);
    prepareTimer.current = recoveryTimer.current = null;
    updateLocked.current = false;
    setPhase(null);
    setUpdateError(message);
  }

  function update() {
    if (updateLocked.current || !canReloadNow()) return;
    updateLocked.current = true;
    setUpdateError("");
    setPhase("preparing");
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    prepareTimer.current = window.setTimeout(() => {
      prepareTimer.current = null;
      if (!updateLocked.current || !canReloadNow()) {
        stopUpdate("Hoàn tất thao tác rồi thử cập nhật lại.");
        return;
      }
      setPhase("reloading");
      // If the old document remains after a cancelled/failed navigation, offer
      // a manual retry. A new document mounts normally with no saved loading flag.
      recoveryTimer.current = window.setTimeout(() => {
        stopUpdate("Chưa tải được bản mới. Bấm Cập nhật để thử lại.");
      }, RELOAD_RECOVERY_MS);
      try {
        window.location.reload();
      } catch {
        stopUpdate("Chưa tải được bản mới. Bấm Cập nhật để thử lại.");
      }
    }, reduceMotion ? 0 : UPDATE_TRANSITION_MS);
  }

  const updating = phase !== null;
  // Do not change working layouts or hit targets except during an explicit click.
  if (!updating && (!updateAvailable || !idle)) return null;

  return (
    <>
      <section aria-label="Cập nhật ứng dụng"
        className={`mx-auto mt-3 grid w-full max-w-[398px] grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-panel border border-primary bg-brand-soft px-3 py-2.5 shadow-float ${attention ? styles.attention : ""}`}>
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid size-9 shrink-0 place-items-center rounded-control border border-brand-border bg-card text-brand-ink">
            <CircleArrowUp className="size-5" aria-hidden="true" />
          </span>
          <p className="min-w-0 text-control-emphasis font-bold leading-snug text-foreground" role="status">Có bản cập nhật mới.</p>
        </div>
        <Button type="button" variant="outline" size="sm" className="border-primary bg-card text-brand-ink font-bold hover:bg-brand-hover" disabled={updating} onClick={update}>
          <RefreshCw className={updating ? "size-icon motion-safe:animate-spin" : "size-icon"} aria-hidden="true" />
          {updating ? "Đang cập nhật…" : "Cập nhật"}
        </Button>
        {updateError ? <p role="alert" className="col-span-full text-xs text-secondary-foreground">{updateError}</p> : null}
      </section>
      {updating ? (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-background/95 px-4">
          <div role="status" aria-live="polite" aria-busy="true" aria-label="Đang cập nhật ứng dụng"
            className="w-full max-w-sm space-y-5 rounded-panel border border-brand-border bg-card px-6 py-7 text-center shadow-panel">
            <ClinicHeader compact />
            <div className="space-y-1.5">
              <p className="text-lg font-bold text-foreground">Đang cập nhật phiên bản mới…</p>
              <p className="text-sm text-muted-foreground">
                {phase === "preparing" ? "Chuẩn bị tải phiên bản mới." : "Đang tải lại ứng dụng."}
              </p>
            </div>
            <div aria-hidden="true" className="mx-auto h-1.5 w-48 max-w-full overflow-hidden rounded-full bg-brand-soft motion-reduce:hidden">
              <div className="lookup-bar h-full w-1/3 rounded-full bg-primary" />
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
