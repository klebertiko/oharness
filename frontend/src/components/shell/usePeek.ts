"use client";

import { useCallback, useEffect, useRef, useState, type FocusEvent, type MouseEvent } from "react";
import { flushSync } from "react-dom";

/** Short grace so the pointer can cross a 1px gap between the strip and the list. */
export const PEEK_LEAVE_MS = 150;

function inside(host: HTMLElement | null, node: EventTarget | null): boolean {
  return Boolean(host && node instanceof Node && host.contains(node));
}

/** True when the focus move is from the keyboard, not a mouse click. */
function isKeyboardFocus(target: EventTarget | null, modality: "keyboard" | "pointer"): boolean {
  if (!(target instanceof Element)) return false;
  if (modality === "keyboard") return true;
  try {
    return target.matches(":focus-visible");
  } catch {
    return false;
  }
}

/**
 * Open state of the folded session list. CSS :hover / :focus-within / :focus-visible
 * cannot both keep the sessions in the tab order and close the list after a
 * mouse click, so React owns the flag.
 */
export function usePeek(enabled: boolean) {
  const [hover, setHover] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);
  const peekRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | 0>(0);
  const modalityRef = useRef<"keyboard" | "pointer">("pointer");
  const enabledRef = useRef(enabled);
  const openRef = useRef(false);
  const restoreLock = useRef(false);
  enabledRef.current = enabled;

  const open = Boolean(enabled && (hover || keyboard));
  openRef.current = open;

  const clearLeave = useCallback(() => {
    if (leaveTimer.current) {
      clearTimeout(leaveTimer.current);
      leaveTimer.current = 0;
    }
  }, []);

  const rememberOpener = useCallback(() => {
    const active = document.activeElement;
    const peek = peekRef.current;
    if (active instanceof HTMLElement && peek && !peek.contains(active) && hostRef.current?.contains(active)) {
      openerRef.current = active;
    }
  }, []);

  const close = useCallback(
    (restore = false) => {
      clearLeave();
      openRef.current = false;
      setHover(false);
      setKeyboard(false);
      const opener = openerRef.current;
      openerRef.current = null;
      if (restore && opener?.isConnected) {
        // focus() would otherwise look like a keyboard focusin and reopen the peek.
        restoreLock.current = true;
        opener.focus();
        restoreLock.current = false;
      }
    },
    [clearLeave],
  );

  useEffect(() => {
    if (!enabled) close(false);
  }, [enabled, close]);

  useEffect(() => () => clearLeave(), [clearLeave]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      modalityRef.current = "keyboard";
      if (!enabledRef.current) return;
      if (e.key === "Escape" && openRef.current) {
        // Swallow Esc only when focus is in the host. A hover-only peek must
        // still close, but a modal or the composer has to receive the key.
        const focusedInHost = inside(hostRef.current, document.activeElement);
        if (focusedInHost) {
          e.preventDefault();
          e.stopPropagation();
          close(true);
        } else {
          close(false);
        }
        return;
      }
      // Open before the browser walks tab order, or display:none hides the sessions.
      if (e.key !== "Tab" || e.shiftKey) return;
      const host = hostRef.current;
      const active = document.activeElement;
      if (!host || !inside(host, active)) return;
      if (peekRef.current?.contains(active)) return;
      rememberOpener();
      if (!openRef.current) {
        flushSync(() => setKeyboard(true));
        openRef.current = true;
      } else {
        setKeyboard(true);
      }
    };
    const onPointerDown = () => {
      modalityRef.current = "pointer";
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [close, rememberOpener]);

  const onPointerEnter = useCallback(() => {
    if (!enabledRef.current) return;
    clearLeave();
    setHover(true);
  }, [clearLeave]);

  const onPointerLeave = useCallback(() => {
    if (!enabledRef.current) return;
    clearLeave();
    leaveTimer.current = setTimeout(() => {
      leaveTimer.current = 0;
      setHover(false);
    }, PEEK_LEAVE_MS);
  }, [clearLeave]);

  const onFocus = useCallback(
    (e: FocusEvent<HTMLDivElement>) => {
      if (!enabledRef.current || restoreLock.current) return;
      if (!isKeyboardFocus(e.target, modalityRef.current)) return;
      clearLeave();
      rememberOpener();
      setKeyboard(true);
    },
    [clearLeave, rememberOpener],
  );

  const onBlur = useCallback((e: FocusEvent<HTMLDivElement>) => {
    if (!enabledRef.current) return;
    if (inside(hostRef.current, e.relatedTarget)) return;
    setKeyboard(false);
  }, []);

  const onClick = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      if (!enabledRef.current) return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (peekRef.current?.contains(target)) return;
      if (target.closest("button, a, [role='button']")) close(false);
    },
    [close],
  );

  return {
    open,
    peekRef,
    hostProps: {
      ref: hostRef,
      "data-open": open ? true : undefined,
      onPointerEnter,
      onPointerLeave,
      onFocus,
      onBlur,
      onClick,
    },
  };
}
