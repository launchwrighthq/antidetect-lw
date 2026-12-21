// The accepted risks of one stage. A new stage starts unaccepted, so a tick never carries over
// to another package.

import { useState } from "react";
import type { StagedExtension } from "../../api/types.ts";

export interface RiskAcceptance {
  accepted: boolean;
  setAccepted(accepted: boolean): void;
  // True when the stage has no risk or the person accepted them.
  cleared: boolean;
  // The codes for the acceptRisks of the commit.
  acceptRisks: string[];
}

export function useRiskAcceptance(staged: StagedExtension | null): RiskAcceptance {
  const [acceptedStage, setAcceptedStage] = useState<string | null>(null);
  const stageId = staged?.stageId ?? null;
  const accepted = stageId !== null && acceptedStage === stageId;
  const risks = staged?.risks ?? [];
  return {
    accepted,
    setAccepted: (next) => setAcceptedStage(next ? stageId : null),
    cleared: risks.length === 0 || accepted,
    acceptRisks: accepted ? risks.map((risk) => risk.code) : [],
  };
}
