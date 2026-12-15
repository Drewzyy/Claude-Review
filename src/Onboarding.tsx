// Step-by-step guide for onboarding a study. Every step's done/not-done state is read from the
// saved data, so it doubles as a live checklist. Nothing here stores or sends anything.
export interface Step { label: string; done: boolean; hint: string; go?: { text: string; onClick: () => void } }

export function Onboarding({ steps, title = "Onboarding a study" }: { steps: Step[]; title?: string }) {
  const done = steps.filter((s) => s.done).length;
  return <details className="card" open={done < steps.length}>
    <summary className="small"><b>{title}</b> {done} of {steps.length} done</summary>
    <p className="muted small">Follow these in order the first time. Each line turns green once that piece is in place. You log in to Epic and REDCap yourself; ChartPilot never does.</p>
    <ol className="small onboard">
      {steps.map((s, i) => <li key={i} className={s.done ? "ok" : ""}>
        <b>{s.done ? "✓ " : ""}{s.label}</b>
        {!s.done && <> <span className="muted">{s.hint}</span>{s.go && <> <button className="pill" onClick={s.go.onClick}>{s.go.text}</button></>}</>}
      </li>)}
    </ol>
  </details>;
}
