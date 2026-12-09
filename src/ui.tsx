import { useEffect, useState } from "react";
// Two-step confirm. window.confirm is async in the Mac app (dialog plugin), so `if (confirm())` is always true there.
// This arms on first click and fires on the second, and works the same in the browser preview.
export function ConfirmButton({ onConfirm, children, className = "pill", armedLabel }: { onConfirm: () => void; children: React.ReactNode; className?: string; armedLabel?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 4000); return () => clearTimeout(t); }, [armed]);
  return <button className={className} onClick={() => { if (armed) { setArmed(false); onConfirm(); } else setArmed(true); }}>
    {armed ? (armedLabel ?? "Click again to confirm") : children}</button>;
}
