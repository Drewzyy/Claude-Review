import { useEffect, useLayoutEffect, useState } from "react";

// A first-open walkthrough. Each step can point at a real button (by its data-tour name)
// and say what to click. Steps with no target show a centered card. The tour drives the
// app to the right screen itself, so the user can just read and press Next.
export interface TourStep { page: string; tab?: string; target?: string; title: string; text: string }

export function Tour({ steps, onNavigate, onClose }: { steps: TourStep[]; onNavigate: (s: TourStep) => void; onClose: () => void }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const step = steps[i];
  const last = i === steps.length - 1;

  useEffect(() => { onNavigate(step); /* eslint-disable-next-line */ }, [i]);

  useLayoutEffect(() => {
    let raf = 0, tries = 0, el: HTMLElement | null = null;
    const clear = () => document.querySelectorAll(".tour-on").forEach((e) => e.classList.remove("tour-on"));
    const measure = () => { if (el) setRect(el.getBoundingClientRect()); };
    const find = () => {
      el = step.target ? document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`) : null;
      if (step.target && !el && tries++ < 40) { raf = requestAnimationFrame(find); return; } // target renders after navigation
      clear();
      if (el) { el.classList.add("tour-on"); el.scrollIntoView({ block: "center", behavior: "smooth" }); measure(); }
      else setRect(null);
    };
    find();
    window.addEventListener("resize", measure);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", measure); clear(); };
  }, [i]);

  // Place the card near the target with enough clearance, clamped to the viewport; center it when there is no target.
  const W = 320, M = 16;
  let style: React.CSSProperties = { left: `calc(50% - ${W / 2}px)`, top: "38%" };
  if (rect) {
    const below = rect.bottom + 12, above = rect.top - 12;
    const top = below + 180 < window.innerHeight ? below : Math.max(M, above - 180);
    const left = Math.min(Math.max(M, rect.left), window.innerWidth - W - M);
    style = { left, top };
  }
  return <div className="tour-scrim">
    {rect && <div className="tour-ring" style={{ left: rect.left - 6, top: rect.top - 6, width: rect.width + 12, height: rect.height + 12 }} />}
    <div className="tour-card" style={{ ...style, width: W }}>
      <div className="tour-count">Step {i + 1} of {steps.length}</div>
      <h3 style={{ margin: "2px 0 6px" }}>{step.title}</h3>
      <p className="muted small" style={{ margin: "0 0 12px", lineHeight: 1.55 }}>{step.text}</p>
      <div className="row" style={{ justifyContent: "space-between", margin: 0 }}>
        <button className="pill" onClick={onClose}>Skip</button>
        <div className="row" style={{ margin: 0, gap: 8 }}>
          {i > 0 && <button onClick={() => setI(i - 1)}>Back</button>}
          <button className="primary" onClick={() => (last ? onClose() : setI(i + 1))}>{last ? "Done" : "Next"}</button>
        </div>
      </div>
    </div>
  </div>;
}
