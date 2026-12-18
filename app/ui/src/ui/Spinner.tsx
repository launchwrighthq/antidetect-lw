// A small ring in the accent token that turns while work runs. The text beside it names the work,
// so the ring is hidden from assistive technology.

import "./spinner.css";

export function Spinner({ size = 14 }: { size?: number }) {
  return <span className="spinner" aria-hidden="true" style={{ width: size, height: size }} />;
}
