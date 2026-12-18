// The Captcha types section (captcha-solvers spec 2.10, D7). One switch per kind of 2.4 with
// the solvers that cover it. A kind that no solver covers shows "No solver yet": the watcher
// detects and logs it as no-solver.

import { SOLVER_KINDS, type SolverKind, type SolverSettings, type SolverView } from "@antidetect/contracts";
import { Switch } from "../../ui/controls.tsx";
import { Chip, Section, SettingRow } from "../../ui/layout.tsx";
import { coveringSolvers, KIND_LABELS, KIND_ROW_LABELS, kindDescription } from "./solverText.ts";

export interface CaptchaTypesProps {
  kinds: SolverSettings["kinds"];
  solvers: SolverView[];
  onKind(kind: SolverKind, on: boolean): void;
}

export function CaptchaTypes({ kinds, solvers, onKind }: CaptchaTypesProps) {
  return (
    <Section title="Captcha types" note="A type that is off is detected and logged, never solved.">
      <div className="solver-grid">
        {SOLVER_KINDS.map((kind) => {
          const label = KIND_ROW_LABELS[kind] ?? KIND_LABELS[kind];
          return (
            <SettingRow key={kind} label={label} description={kindDescription(kind, solvers)}>
              {coveringSolvers(kind, solvers).length === 0 ? <Chip>No solver yet</Chip> : null}
              <Switch label={label} checked={kinds[kind]} onChange={(next) => onKind(kind, next)} />
            </SettingRow>
          );
        })}
      </div>
    </Section>
  );
}
