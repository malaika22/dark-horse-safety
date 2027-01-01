"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

/** The page that is open and has something to lose. */
let asking: (() => Promise<boolean>) | null = null;
/** It put an extra step in the browser's history: Back then first lands on the same page, and there is time to ask. */
let held = false;

/** For a Back button of the app: how many steps to go back, 0 to stay. */
export async function stepsBack() {
  if (asking && !(await asking())) return 0;
  const steps = held ? 2 : 1;
  held = false;
  return steps;
}

/** While `on`, leaving the page asks first: a link, the Back button of the app or the browser, closing the tab. */
export function useLeaveGuard(on: boolean, ask: () => Promise<boolean>) {
  const router = useRouter();
  const now = React.useRef({ on, ask });
  const leaving = React.useRef(false);
  React.useEffect(() => {
    now.current = { on, ask };
  });

  React.useEffect(() => {
    const own = async () => {
      const ok = await now.current.ask();
      leaving.current = ok;
      return ok;
    };
    const hold = () => {
      held = true;
      window.history.pushState(window.history.state, "", window.location.href);
    };
    const onBack = (event: PopStateEvent) => {
      // use-url-search sends its own event when it changes the address.
      if (!held || leaving.current || !event.isTrusted) return;
      held = false;
      // Saved since: the extra step is not one the user knows about.
      if (!now.current.on) return window.history.back();
      void own().then((ok) => (ok ? window.history.back() : hold()));
    };
    const onLink = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
      const to = new URL(link.href, window.location.href);
      if (to.origin !== window.location.origin || (to.pathname === window.location.pathname && to.search === window.location.search)) return;
      event.preventDefault();
      event.stopPropagation();
      void own().then((ok) => ok && router.push(to.pathname + to.search + to.hash));
    };
    const onClose = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("popstate", onBack);
    if (on) {
      asking = own;
      if (!held) hold();
      // Before the link's own handler.
      document.addEventListener("click", onLink, true);
      window.addEventListener("beforeunload", onClose);
    }
    return () => {
      if (asking === own) asking = null;
      window.removeEventListener("popstate", onBack);
      document.removeEventListener("click", onLink, true);
      window.removeEventListener("beforeunload", onClose);
    };
  }, [on, router]);
  // The page is gone, and its extra step with it.
  React.useEffect(() => () => void (held = false), []);
}
