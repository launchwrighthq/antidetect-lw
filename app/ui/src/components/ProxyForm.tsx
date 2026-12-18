// The proxy editing surface (spec section 2.5). The profile editor embeds it and
// the standalone proxy screen wraps it. There a mode control picks no proxy or a
// proxy; the profile editor has its own connection control and hides this one.
// A pasted line, the fields or a provider import fill the proxy. The password is
// write-only: the stored secret lives in the core secrets file and never reads back, so
// an empty password field keeps it.

import { useRef, useState } from "react";
import type { ProxyCheckResult, ProxyInput, ProxyRecord, ProxyType } from "../api/types.ts";
import type { ParsedProxy } from "@antidetect/contracts";
import { DEFAULT_PROXY, hostError, portError, proxyRecordToInput } from "../app/proxyDraft.ts";
import { Button } from "../ui/Button.tsx";
import { Field, FieldGroup, Segmented } from "../ui/controls.tsx";
import { ProviderImport } from "./ProviderImport.tsx";
import { ProxyCheck } from "./ProxyCheck.tsx";
import { ProxyPaste } from "./ProxyPaste.tsx";

export interface ProxyFormProps {
  value: ProxyInput | null;
  onChange(value: ProxyInput | null): void;
  // The stored proxy of the profile. It tells whether a password is saved and
  // lets the check of an unchanged proxy run on the stored password.
  saved?: ProxyRecord | null;
  profileId?: string | null;
  // A check of this session that the form shows again after a remount.
  initialCheck?: ProxyCheckResult | null;
  onCheckResult?(result: ProxyCheckResult | null): void;
  // The exit country lives in the profile options (spec 2.5, D25). The profile
  // editor passes it; the standalone proxy editor leaves it out.
  exitCountry?: string | null;
  onExitCountryChange?(value: string | null): void;
  // false hides the No proxy / Proxy control. The caller then never passes null.
  modeControl?: boolean;
}

const TYPE_OPTIONS: { value: ProxyType; label: string; disabled?: boolean }[] = [
  { value: "HTTP", label: "HTTP" },
  { value: "HTTPS", label: "HTTPS" },
  { value: "SOCKS5", label: "SOCKS5" },
  { value: "SSH", label: "SSH", disabled: true },
  { value: "WIREGUARD", label: "WireGuard", disabled: true },
];

export function ProxyForm(props: ProxyFormProps) {
  const { value, onChange, saved = null, profileId = null, modeControl = true } = props;
  const [check, setCheck] = useState<ProxyCheckResult | null>(props.initialCheck ?? null);
  // The proxy the mode control restores after a switch to No proxy and back.
  const lastProxy = useRef<ProxyInput | null>(value ?? proxyRecordToInput(saved));

  function showCheck(result: ProxyCheckResult | null) {
    setCheck(result);
    props.onCheckResult?.(result);
  }

  function change(next: ProxyInput | null) {
    if (value !== null) lastProxy.current = value;
    if (check !== null) showCheck(null);
    onChange(next);
  }

  function patch(part: Partial<ProxyInput>) {
    change({ ...(value ?? DEFAULT_PROXY), ...part });
  }

  function fillFromPaste(parsed: ParsedProxy) {
    change({
      type: parsed.type ?? value?.type ?? DEFAULT_PROXY.type,
      host: parsed.host,
      port: parsed.port,
      username: parsed.username,
      password: parsed.password,
      provider: null,
    });
  }

  return (
    <div className="proxy-form">
      {modeControl ? (
        <Segmented
          ariaLabel="Proxy mode"
          value={value === null ? "none" : "proxy"}
          onChange={(mode) => change(mode === "none" ? null : (lastProxy.current ?? DEFAULT_PROXY))}
          options={[
            { value: "none", label: "No proxy" },
            { value: "proxy", label: "Proxy" },
          ]}
        />
      ) : null}
      {value === null ? (
        <p className="proxy-note">The profile connects directly, from the IP address of this computer.</p>
      ) : (
        <>
          <ProxyPaste onParsed={fillFromPaste} />
          <FieldGroup label="Type" hint="SSH and WireGuard are not available yet.">
            <Segmented
              ariaLabel="Proxy type"
              value={value.type}
              onChange={(type) => patch({ type: type as ProxyType })}
              options={TYPE_OPTIONS}
            />
          </FieldGroup>
          <div className="proxy-endpoint">
            <Field label="Host" error={value.host.length > 0 ? hostError(value.host) : null}>
              <input
                aria-label="Proxy host"
                className="mono"
                value={value.host}
                placeholder="proxy.example.com"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={value.host.length > 0 && hostError(value.host) !== null}
                onChange={(event) => patch({ host: event.target.value })}
              />
            </Field>
            <Field label="Port" error={portError(value.port)}>
              <input
                aria-label="Proxy port"
                className="mono"
                type="number"
                min={1}
                max={65535}
                value={Number.isNaN(value.port) ? "" : value.port}
                aria-invalid={portError(value.port) !== null}
                onChange={(event) => patch({ port: event.target.valueAsNumber })}
              />
            </Field>
          </div>
          <div className="grid-2">
            <Field label="Username">
              <input
                aria-label="Proxy username"
                value={value.username ?? ""}
                autoComplete="off"
                onChange={(event) => patch({ username: event.target.value })}
              />
            </Field>
            <PasswordField
              value={value.password}
              credentialSet={saved?.credentialSet ?? false}
              onChange={(password) => patch({ password })}
            />
          </div>
          <ProxyCheck
            value={value}
            saved={saved}
            profileId={profileId}
            result={check}
            onResult={showCheck}
          />
          <ProviderImport
            exitCountry={props.exitCountry}
            onExitCountryChange={props.onExitCountryChange}
            onPick={(endpoint) =>
              change({
                type: endpoint.type,
                host: endpoint.host,
                port: endpoint.port,
                username: endpoint.username ?? undefined,
                provider: endpoint.provider,
              })
            }
          />
        </>
      )}
    </div>
  );
}

interface PasswordFieldProps {
  value: string | undefined;
  credentialSet: boolean;
  onChange(value: string | undefined): void;
}

// With a saved password and nothing typed, the field says so and the save sends
// no password. Change opens an empty input; Keep saved drops what was typed.
function PasswordField({ value, credentialSet, onChange }: PasswordFieldProps) {
  const [changing, setChanging] = useState(false);

  if (credentialSet && value === undefined && !changing) {
    return (
      <FieldGroup label="Password" hint="Stored on this computer, readable only by your user. Save keeps it.">
        <div className="proxy-secret">
          <span>Password saved</span>
          <Button size="sm" variant="quiet" onClick={() => setChanging(true)}>
            Change
          </Button>
        </div>
      </FieldGroup>
    );
  }

  return (
    <div className="proxy-password">
      <Field
        label="Password"
        hint={credentialSet ? "Replaces the saved password on save." : "Stored on this computer, readable only by your user."}
      >
        <input
          aria-label="Proxy password"
          type="password"
          value={value ?? ""}
          autoFocus={changing}
          autoComplete="new-password"
          onChange={(event) => onChange(event.target.value)}
        />
      </Field>
      {credentialSet ? (
        <Button
          size="sm"
          variant="quiet"
          onClick={() => {
            setChanging(false);
            onChange(undefined);
          }}
        >
          Keep saved
        </Button>
      ) : null}
    </div>
  );
}
