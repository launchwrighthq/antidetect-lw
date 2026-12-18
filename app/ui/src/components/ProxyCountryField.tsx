// The country field of a provider or script proxy (programmable proxy spec A2). It
// asks the core for the countries the source can lease and offers only those. When
// the core cannot list them, it offers every country and says why under the field.

import type { ProxyCountriesDto, ProxyCountriesQuery } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { countryName } from "../app/countries.ts";
import { useAsync, type AsyncState } from "../app/useAsync.ts";
import { FieldGroup } from "../ui/controls.tsx";
import { CountryPicker } from "./CountryPicker.tsx";

export interface ProxyCountryFieldProps {
  label: string;
  ariaLabel: string;
  value: string;
  onChange(code: string): void;
  // null asks nothing and offers every country, such as before a script is picked.
  query: ProxyCountriesQuery | null;
  allowAny: boolean;
  error?: string | null;
}

export function ProxyCountryField(props: ProxyCountryFieldProps) {
  const client = useCoreClient();
  const key = props.query === null ? "" : JSON.stringify(props.query);
  const { state } = useAsync<ProxyCountriesDto | null>(
    () => (props.query === null ? Promise.resolve(null) : client.listProxyCountries(props.query)),
    [client, key],
  );
  const available = state.status === "ready" && state.data !== null ? state.data.countries : null;
  return (
    <FieldGroup
      label={props.label}
      hint={availabilityHint(state)}
      error={props.error ?? missingError(props.value, available)}
    >
      <CountryPicker
        label={props.ariaLabel}
        value={props.value}
        onChange={props.onChange}
        available={available}
        allowAny={props.allowAny}
      />
    </FieldGroup>
  );
}

function availabilityHint(state: AsyncState<ProxyCountriesDto | null>): string | undefined {
  if (state.status === "loading") return "Loading the countries of the source.";
  if (state.status === "error") return `Could not list the countries: ${state.error.message.replace(/\.?$/, ".")} Every country is shown.`;
  if (state.data === null) return undefined;
  if (state.data.countries === null) return `${state.data.note ?? "The source lists no countries."} Every country is shown.`;
  const count = state.data.countries.length;
  return `${count} ${count === 1 ? "country" : "countries"} available from the source.`;
}

function missingError(value: string, available: readonly string[] | null): string | null {
  if (value === "" || available === null || available.includes(value)) return null;
  return `The source does not offer ${countryName(value)} (${value}).`;
}
