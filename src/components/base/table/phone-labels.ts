import { useEffect } from "react";
import type { RefObject } from "react";

// Phone tables (styles/tailwind.css, "Phone: no list table scrolls sideways"): the columns that stack under the name show as "Label: value", so each of
// those cells needs its column's header text as data-label. React Aria's Row/Cell are collection components that cannot be wrapped, so the label is
// set here, by the shared Table, on its own table only, and only while the screen is a phone: desktop never runs any of this.
// React does not manage the attribute, so a re-render leaves it alone.
export const labelTableCells = (table: HTMLTableElement) => {
  const heads = Array.from(table.querySelectorAll("thead tr:first-child > th")).map((th) => th.textContent?.trim() ?? "");
  if (heads.length < 5) return;
  table.querySelectorAll("tbody tr").forEach((tr) => {
    Array.from(tr.children).forEach((cell, i) => {
      if (i < 3 || i >= heads.length - 1) return;
      if (!heads[i]) { cell.toggleAttribute("data-empty", true); return; } // a column with no heading (a row chevron) has nothing to say on its own line
      if (cell.getAttribute("data-label") !== heads[i]) cell.setAttribute("data-label", heads[i]);
      const empty = (cell.textContent ?? "").trim() === "" && !cell.querySelector("svg,img,input,button"); // nothing to show: no "Label:" line
      if (empty !== cell.hasAttribute("data-empty")) cell.toggleAttribute("data-empty", empty);
    });
  });
};

const PHONE = "(max-width: 639px)";

/** Labels the cells of the table inside `scrollerRef` while the screen is a phone. One observer per table, on that table's own rows. */
export function usePhoneCellLabels(scrollerRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || typeof window === "undefined" || !window.matchMedia) return undefined;
    const mq = window.matchMedia(PHONE);
    let mo: MutationObserver | null = null;
    let frame = 0;
    const run = () => { frame = 0; const t = scroller.querySelector("table"); if (t) labelTableCells(t); };
    const stop = () => { mo?.disconnect(); mo = null; if (frame) window.cancelAnimationFrame(frame); frame = 0; };
    const start = () => {
      stop();
      if (!mq.matches) return;
      mo = new MutationObserver(() => { if (!frame) frame = window.requestAnimationFrame(run); });
      mo.observe(scroller, { childList: true, subtree: true });
      run();
    };
    start();
    mq.addEventListener("change", start);
    return () => { mq.removeEventListener("change", start); stop(); };
  }, [scrollerRef]);
}
