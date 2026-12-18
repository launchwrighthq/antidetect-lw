// The device picker (spec section 2.6). It browses the device database, filters
// by OS, class, Chrome version and freshness, and reads the full surface a
// device presents. In pick mode it returns a chosen device to the profile
// editor. A stale device is one past the freshness window (spec section 2.3).

import { useMemo, useState } from "react";
import type { CoreClient } from "../api/client.ts";
import type { DeviceDetail, DeviceSummary } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { useAsync } from "../app/useAsync.ts";
import { Button } from "../ui/Button.tsx";
import { DeviceSurface } from "../components/DeviceSurface.tsx";
import { HostFitWarning } from "../components/HostFitWarning.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Icon } from "../ui/icons.tsx";
import { Chip, Empty, PageHeader } from "../ui/layout.tsx";
import { deviceFacets, emptyDeviceFilter, filterDevices, majorVersion } from "./deviceFilter.ts";

export interface DevicePickerProps {
  onPick?(device: DeviceSummary): void;
}

export function DevicePicker({ onPick }: DevicePickerProps) {
  const client = useCoreClient();
  const { state, reload } = useAsync<DeviceSummary[]>(() => client.listDevices(), [client]);
  const [filter, setFilter] = useState(emptyDeviceFilter);
  const [detail, setDetail] = useState<DeviceDetail | null>(null);

  if (state.status === "loading") return <div className="screen-status">Loading devices</div>;
  if (state.status === "error") {
    return (
      <div className="screen-status">
        <Empty
          title="Could not read the device database."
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

  const devices = state.data;
  const facets = deviceFacets(devices);
  const visible = filterDevices(devices, filter);

  return (
    <div className={onPick ? "device-picker" : "page device-picker"}>
      {onPick ? null : (
        <PageHeader
          title="Devices"
          help="Real device fingerprints. A new profile takes one of them."
        />
      )}
      <div className="list-toolbar">
        <label className="search">
          <Icon name="search" />
          <input
            type="search"
            placeholder="Search devices"
            aria-label="Search devices"
            value={filter.search}
            onChange={(event) => setFilter({ ...filter, search: event.target.value })}
          />
        </label>
        <FacetSelect
          label="OS"
          value={filter.os}
          options={facets.os}
          onChange={(os) => setFilter({ ...filter, os })}
        />
        <FacetSelect
          label="Class"
          value={filter.deviceClass}
          options={facets.deviceClass}
          onChange={(deviceClass) => setFilter({ ...filter, deviceClass })}
        />
        <FacetSelect
          label="Chrome"
          value={filter.chromeVersion}
          options={facets.chromeVersion}
          onChange={(chromeVersion) => setFilter({ ...filter, chromeVersion })}
        />
        <label className="filter">
          <span>Freshness</span>
          <select
            aria-label="Filter by freshness"
            value={filter.freshness}
            onChange={(event) =>
              setFilter({ ...filter, freshness: event.target.value as typeof filter.freshness })
            }
          >
            <option value="all">All</option>
            <option value="fresh">Fresh</option>
            <option value="stale">Stale</option>
          </select>
        </label>
        <span className="list-count">
          {visible.length} of {devices.length}
        </span>
      </div>
      {devices.length === 0 ? (
        <Empty title="The device database is empty." />
      ) : visible.length === 0 ? (
        <Empty title="No device matches the filter." />
      ) : (
        <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Class</th>
              <th>OS</th>
              <th>Chrome</th>
              <th>Source</th>
              <th>Collected</th>
              <th>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {visible.map((device) => (
              <tr key={device.id} className={device.stale ? "device-stale" : undefined}>
                <td>{device.deviceClass}</td>
                <td>{device.os}</td>
                <td>{majorVersion(device.chromeVersion)}</td>
                <td>{device.source}</td>
                <td>
                  <span className="cell-tags">
                    {device.collectedAt.slice(0, 10)}
                    {device.stale ? <Chip tone="warn">stale</Chip> : null}
                    {device.needsVersionBump ? <Chip>update Chrome</Chip> : null}
                    {device.complete === false ? <Chip tone="warn">no measured GPU/OS data</Chip> : null}
                  </span>
                </td>
                <td className="row-actions">
                  <Button size="sm" onClick={() => void openDetail(client, device.id, setDetail)}>
                    View
                  </Button>
                  {onPick ? (
                    <Button size="sm" variant="primary" onClick={() => onPick(device)}>
                      Select
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
      {detail ? (
        <Dialog
          title={`${detail.deviceClass} (${detail.os})`}
          wide
          onClose={() => setDetail(null)}
          footer={
            onPick ? (
              <Button
                variant="primary"
                onClick={() => {
                  onPick(detail);
                  setDetail(null);
                }}
              >
                Select this device
              </Button>
            ) : null
          }
        >
          <HostFitWarning device={detail} />
          <DeviceSurface config={detail.config} />
        </Dialog>
      ) : null}
    </div>
  );
}

async function openDetail(client: CoreClient, id: string, setDetail: (detail: DeviceDetail) => void) {
  setDetail(await client.getDevice(id));
}

interface FacetSelectProps {
  label: string;
  value: string | null;
  options: string[];
  onChange(value: string | null): void;
}

function FacetSelect({ label, value, options, onChange }: FacetSelectProps) {
  return (
    <label className="filter">
      <span>{label}</span>
      <select
        aria-label={`Filter by ${label}`}
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value === "" ? null : event.target.value)}
      >
        <option value="">All</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}
