// The provider import (spec section 2.5, D25, R28). It saves the seller's API key
// once, lists the endpoints in the chosen exit country and fills the proxy form
// with the one the user picks. The key goes to the core secrets file through the daemon.

import { useState } from "react";
import type { ProviderEndpoint, ProxyProvider } from "../api/types.ts";
import { proxyProviders } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { Button } from "../ui/Button.tsx";
import { Field, FieldGroup } from "../ui/controls.tsx";
import { Banner } from "../ui/layout.tsx";
import { CountryPicker } from "./CountryPicker.tsx";

export interface ProviderImportProps {
  // The exit country lives in the profile options. Without the change handler,
  // as in the standalone proxy editor, the country control does not render.
  exitCountry?: string | null;
  onExitCountryChange?(value: string | null): void;
  onPick(endpoint: ProviderEndpoint): void;
}

export function ProviderImport({ exitCountry, onExitCountryChange, onPick }: ProviderImportProps) {
  const client = useCoreClient();
  const [provider, setProvider] = useState<ProxyProvider>("iproyal");
  const [apiKey, setApiKey] = useState("");
  const [endpoints, setEndpoints] = useState<ProviderEndpoint[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function importEndpoints() {
    setError(null);
    setBusy(true);
    try {
      if (apiKey.trim().length > 0) {
        await client.saveProviderKey(provider, apiKey.trim());
        setApiKey("");
      }
      const country = exitCountry && exitCountry.length > 0 ? exitCountry : undefined;
      setEndpoints(
        country
          ? await client.importProviderEndpoints(provider, country)
          : await client.importProviderEndpoints(provider),
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="provider-import">
      <summary>Import from a provider</summary>
      <div className="grid-2">
        <Field label="Provider">
          <select
            aria-label="Proxy provider"
            value={provider}
            onChange={(event) => setProvider(event.target.value as ProxyProvider)}
          >
            {proxyProviders.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </Field>
        {onExitCountryChange ? (
          <FieldGroup label="Exit country" hint="The provider returns an endpoint in this country. Empty asks for any country.">
            <CountryPicker
              label="Exit country"
              value={exitCountry ?? ""}
              onChange={(code) => onExitCountryChange(code === "" ? null : code)}
              available={null}
              allowAny
            />
          </FieldGroup>
        ) : null}
      </div>
      <Field label="API key" hint="Sent once to the core and stored on this computer, readable only by your user.">
        <input
          aria-label="Provider API key"
          type="password"
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
        />
      </Field>
      <Button className="provider-import-run" onClick={importEndpoints} disabled={busy}>
        {busy ? "Importing" : "Import endpoints"}
      </Button>
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {endpoints.length > 0 ? (
        <ul className="endpoint-list">
          {endpoints.map((endpoint, index) => (
            <li key={`${endpoint.host}:${endpoint.port}:${index}`}>
              <span className="mono">
                {endpoint.type} {endpoint.host}:{endpoint.port}
              </span>
              <Button size="sm" onClick={() => onPick(endpoint)}>
                Use
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </details>
  );
}
