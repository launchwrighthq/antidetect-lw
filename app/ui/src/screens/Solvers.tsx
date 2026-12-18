// The Solvers tab (captcha-solvers spec 2.10, R1). Section cards at the full content width, top
// to bottom: the header with the master switch and today's line, the solver order, the captcha
// types, attempts and timing, the excluded sites, the recent solves and the help entry. Each
// change saves at once through PATCH /api/solvers. A refused value shows on its field.

import { useState } from "react";
import {
  SOLVER_SETTING_RANGES,
  type ProviderId,
  type SolverEventsResponse,
  type SolverSettings,
  type SolversResponse,
  type SolverView,
} from "@antidetect/contracts";
import { CoreApiError } from "../api/client.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { HelpPanel } from "../app/HelpPanel.tsx";
import { toError, useAsync } from "../app/useAsync.ts";
import { Button } from "../ui/Button.tsx";
import { Switch } from "../ui/controls.tsx";
import { Banner, Empty, PageHeader, SettingList, SettingRow } from "../ui/layout.tsx";
import { useToasts } from "../ui/ToastProvider.tsx";
import { CaptchaTypes } from "./solvers/CaptchaTypes.tsx";
import { ExcludedSites } from "./solvers/ExcludedSites.tsx";
import { RECENT_SOLVES_LIMIT, RecentSolves, type ProfileLabel } from "./solvers/RecentSolves.tsx";
import { SetKeyDialog } from "./solvers/SetKeyDialog.tsx";
import { SolverOrder } from "./solvers/SolverOrder.tsx";
import { todayLine } from "./solvers/solverText.ts";
import { TimingSection } from "./solvers/TimingSection.tsx";
import "./solvers/solvers.css";

interface SolversData {
  view: SolversResponse;
  events: SolverEventsResponse;
  profiles: Map<string, ProfileLabel>;
}

export function Solvers() {
  const client = useCoreClient();
  const { state, reload } = useAsync<SolversData>(async () => {
    const [view, events, profiles] = await Promise.all([
      client.getSolvers(),
      client.listSolverEvents({ limit: RECENT_SOLVES_LIMIT }),
      client.listProfiles(),
    ]);
    return { view, events, profiles: new Map(profiles.map((profile) => [profile.id, { name: profile.name, color: profile.color }])) };
  }, [client]);

  if (state.status === "loading") return <div className="screen-status">Loading solvers</div>;
  if (state.status === "error") {
    return (
      <div className="screen-status">
        <Empty
          title="Could not read the solver settings."
          text={state.error.message}
          actions={
            <Button variant="primary" onClick={reload}>
              Retry
            </Button>
          }
        />
      </div>
    );
  }
  return <SolversPage initial={state.data} />;
}

function SolversPage({ initial }: { initial: SolversData }) {
  const client = useCoreClient();
  const [view, setView] = useState(initial.view);
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const toasts = useToasts();
  const [keyFor, setKeyFor] = useState<SolverView | null>(null);
  const settings = view.settings;
  const today = { ...initial.events.today, paidCap: settings.paidSolvesPerDay };

  function setFieldError(field: string, message: string | null) {
    setErrors((current) => {
      const next = { ...current };
      if (message === null) delete next[field];
      else next[field] = message;
      return next;
    });
  }

  // One key for every settings write, so a run of switch clicks updates one toast.
  async function apply(patch: Partial<SolverSettings>) {
    setView(await client.updateSolverSettings(patch));
    toasts.show({ key: "solver-settings", tone: "ok", text: "Saved the solver settings" });
  }

  function showError(text: string) {
    toasts.show({ tone: "danger", text });
  }

  async function save(patch: Partial<SolverSettings>) {
    try {
      await apply(patch);
    } catch (caught) {
      // A refused number shows on its own field; any other refusal shows as a message.
      const field = caught instanceof CoreApiError ? caught.fields.field : undefined;
      if (typeof field === "string" && field in SOLVER_SETTING_RANGES) setFieldError(field, toError(caught).message);
      else showError(toError(caught).message);
    }
  }

  async function refresh() {
    try {
      setView(await client.getSolvers());
    } catch (caught) {
      showError(`Could not read the solvers: ${toError(caught).message}`);
    }
  }

  const noEndpoint = view.noEndpointProfileIds.map((id) => initial.profiles.get(id)?.name ?? id);
  return (
    <div className="page solvers">
      <PageHeader
        title="Captcha solvers"
        help={todayLine(today)}
        actions={
          <span className="solvers-master">
            <span className="setting-label">Solve captchas automatically</span>
            <Switch label="Solve captchas automatically" checked={settings.enabled} onChange={(next) => void save({ enabled: next })} />
          </span>
        }
      />
      {noEndpoint.length > 0 ? (
        <Banner tone="warn">
          No captcha watcher runs for {noEndpoint.join(", ")}. The engine of {noEndpoint.length === 1 ? "this profile" : "these profiles"}{" "}
          has no automation endpoint.
        </Banner>
      ) : null}

      <SolverOrder solvers={view.solvers} onChain={(chain) => void save({ chain })} onSetKey={setKeyFor} onTested={() => void refresh()}>
        <SettingList>
          <SettingRow
            label="Solve through the profile's proxy"
            description="A provider task uses the profile's fixed proxy and user agent. Off sends every task without a proxy."
          >
            <Switch
              label="Solve through the profile's proxy"
              checked={settings.solveThroughProxy}
              onChange={(next) => void save({ solveThroughProxy: next })}
            />
          </SettingRow>
        </SettingList>
      </SolverOrder>

      <CaptchaTypes kinds={settings.kinds} solvers={view.solvers} onKind={(kind, on) => void save({ kinds: { [kind]: on } as SolverSettings["kinds"] })} />

      <TimingSection settings={settings} errors={errors} onError={setFieldError} onSave={(patch) => void save(patch)} />

      <ExcludedSites hosts={settings.excludedHosts} onSave={(hosts) => apply({ excludedHosts: hosts })} onRemove={(hosts) => void save({ excludedHosts: hosts })} />

      <RecentSolves events={initial.events.events} profiles={initial.profiles} />

      <HelpPanel topic="solvers" />

      {keyFor !== null && keyFor.paid ? (
        <SetKeyDialog
          provider={keyFor.id as ProviderId}
          keySet={keyFor.keySet}
          onClose={() => setKeyFor(null)}
          onDone={() => {
            setKeyFor(null);
            void refresh();
          }}
        />
      ) : null}
    </div>
  );
}

