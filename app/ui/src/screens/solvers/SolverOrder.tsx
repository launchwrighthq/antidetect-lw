// The Solver order section (captcha-solvers spec 2.10, D3). One row per chain entry in chain
// order: a grip to drag the row, up and down buttons for the keyboard, the name with its mode
// chip, the kinds of the entry, the key state, the balance, Set key, Test and the enabled
// switch. Built-in needs no key and has no balance. Test reads the balance or shows the
// provider error code. A vision solver has no balance: a good Test shows "Key works"
// (vision-captcha-solver 2.7). Both entries of a service share its key, balance and Test
// state (puzzle mode spec 2.9, D9, D10).

import { useState, type DragEvent, type ReactNode } from "react";
import { solverEntryKey, type ProviderId, type SolverChainEntry, type SolverTestResponse, type SolverView } from "@antidetect/contracts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { toError } from "../../app/useAsync.ts";
import { Button } from "../../ui/Button.tsx";
import { Switch } from "../../ui/controls.tsx";
import { Icon } from "../../ui/icons.tsx";
import { Chip, Section } from "../../ui/layout.tsx";
import { balanceText, entryName, KIND_LABELS, MODE_LABELS, MODE_TONES, noBalanceHint } from "./solverText.ts";

export interface SolverOrderProps {
  solvers: SolverView[];
  onChain(next: SolverChainEntry[]): void;
  onSetKey(solver: SolverView): void;
  // A Test call can change the stored balance or clear an unavailable mark.
  onTested(): void;
  children?: ReactNode;
}

type TestState = { status: "busy" } | { status: "done"; result: SolverTestResponse };

function chainOf(solvers: readonly SolverView[]): SolverChainEntry[] {
  return solvers.map((solver) => ({ id: solver.id, mode: solver.mode, enabled: solver.enabled }));
}

// key is solverEntryKey of the entry to move.
function moved(solvers: readonly SolverView[], key: string, to: number): SolverChainEntry[] {
  const chain = chainOf(solvers);
  const from = chain.findIndex((entry) => solverEntryKey(entry) === key);
  const [entry] = chain.splice(from, 1);
  chain.splice(to, 0, entry!);
  return chain;
}

export function SolverOrder({ solvers, onChain, onSetKey, onTested, children }: SolverOrderProps) {
  const client = useCoreClient();
  // The solverEntryKey of the dragged row.
  const [dragging, setDragging] = useState<string | null>(null);
  const [tests, setTests] = useState<Partial<Record<ProviderId, TestState>>>({});

  async function test(id: ProviderId) {
    setTests((current) => ({ ...current, [id]: { status: "busy" } }));
    let result: SolverTestResponse;
    try {
      result = await client.testSolver(id);
    } catch (caught) {
      result = { ok: false, errorCode: "request_failed", message: toError(caught).message };
    }
    setTests((current) => ({ ...current, [id]: { status: "done", result } }));
    onTested();
  }

  function drop(event: DragEvent, to: number) {
    event.preventDefault();
    if (dragging !== null) onChain(moved(solvers, dragging, to));
    setDragging(null);
  }

  return (
    <Section
      title="Solver order"
      note="Each captcha tries the entries from the top. Puzzle entries click the puzzle in the profile's browser."
    >
      <ol className="solver-rows" aria-label="Solver order">
        {solvers.map((solver, index) => {
          const key = solverEntryKey(solver);
          const name = entryName(solver);
          return (
            <li
              key={key}
              className="solver-row"
              data-dragging={dragging === key ? "" : undefined}
              draggable
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", key);
                setDragging(key);
              }}
              onDragOver={(event) => {
                if (dragging !== null) event.preventDefault();
              }}
              onDrop={(event) => drop(event, index)}
              onDragEnd={() => setDragging(null)}
            >
              <span className="solver-move">
                <GripMark />
                <Button
                  variant="quiet"
                  size="sm"
                  icon
                  className="solver-up"
                  aria-label={`Move ${name} up`}
                  disabled={index === 0}
                  onClick={() => onChain(moved(solvers, key, index - 1))}
                >
                  <Icon name="chevron" />
                </Button>
                <Button
                  variant="quiet"
                  size="sm"
                  icon
                  aria-label={`Move ${name} down`}
                  disabled={index === solvers.length - 1}
                  onClick={() => onChain(moved(solvers, key, index + 1))}
                >
                  <Icon name="chevron" />
                </Button>
              </span>
              <span className="solver-name">
                <span className="solver-title">
                  <span className="setting-label">{solver.label}</span>
                  <Chip tone={MODE_TONES[solver.mode]}>{MODE_LABELS[solver.mode]}</Chip>
                </span>
                <span className="solver-kinds">
                  {solver.kinds.map((kind) => (
                    <Chip key={kind}>{KIND_LABELS[kind]}</Chip>
                  ))}
                </span>
              </span>
              <span className="solver-key">
                <KeyState solver={solver} />
              </span>
              <span className="solver-balance">
                <BalanceState solver={solver} test={solver.paid ? tests[solver.id as ProviderId] : undefined} />
              </span>
              <span className="solver-actions">
                <Button size="sm" disabled={!solver.paid} aria-label={`Set key for ${solver.label}`} onClick={() => onSetKey(solver)}>
                  Set key
                </Button>
                <Button
                  size="sm"
                  disabled={!solver.paid || tests[solver.id as ProviderId]?.status === "busy"}
                  aria-label={`Test ${solver.label}`}
                  onClick={() => void test(solver.id as ProviderId)}
                >
                  Test
                </Button>
              </span>
              <Switch
                label={`Use ${name}`}
                checked={solver.enabled}
                onChange={(next) =>
                  onChain(chainOf(solvers).map((entry) => (solverEntryKey(entry) === key ? { ...entry, enabled: next } : entry)))
                }
              />
            </li>
          );
        })}
      </ol>
      {children}
    </Section>
  );
}

function KeyState({ solver }: { solver: SolverView }) {
  if (!solver.paid) return <span className="muted">No key needed</span>;
  return solver.keySet ? <Chip tone="ok">Key set</Chip> : <Chip tone="warn">No key</Chip>;
}

function BalanceState({ solver, test }: { solver: SolverView; test: TestState | undefined }) {
  if (!solver.paid) return null;
  if (test?.status === "busy") return <span className="muted">Testing</span>;
  if (test?.status === "done" && !test.result.ok) {
    return (
      <span className="solver-error" title={test.result.message}>
        {test.result.errorCode}
      </span>
    );
  }
  if (solver.unavailable !== null) return <span className="solver-error">Unavailable: {solver.unavailable}</span>;
  const result = test?.status === "done" ? test.result : null;
  const balance = result?.ok ? result.balance : solver.lastBalance;
  if (balance !== null) {
    return (
      <span>
        Balance <strong>{balanceText(balance.amount, balance.currency)}</strong>
      </span>
    );
  }
  // A model vendor has no balance call, so a good Test answers balance null (vision spec D7).
  if (result?.ok) return <Chip tone="ok">Key works</Chip>;
  return <span className="muted">{noBalanceHint(solver)}</span>;
}

// The six-dot drag grip. The icon set has none (spec 2.10).
function GripMark() {
  return (
    <svg className="solver-grip" width="10" height="16" viewBox="0 0 10 16" aria-hidden="true">
      {[2, 8].flatMap((x) => [3, 8, 13].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.5" fill="currentColor" />))}
    </svg>
  );
}
