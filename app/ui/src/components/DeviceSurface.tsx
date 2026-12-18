// Reads the full surface a device presents (spec section 2.2) from one
// DeviceConfig. The device picker and the editor preview show it. It groups the
// surfaces the way the patch table does, so a reader checks one device at a
// glance. Display only: no edit, no network call.

import type { ReactNode } from "react";
import type { DeviceConfig } from "../api/types.ts";

export interface DeviceSurfaceProps {
  config: DeviceConfig;
}

export function DeviceSurface({ config }: DeviceSurfaceProps) {
  const nav = config.navigator;
  const uaData = nav.userAgentData;
  const screen = config.screen;
  return (
    <div className="surface">
      <SurfaceGroup title="Navigator">
        <Row label="User agent" value={nav.userAgent} mono wrap />
        <Row label="Platform" value={nav.platform} mono />
        <Row label="Cores" value={String(nav.hardwareConcurrency)} />
        <Row label="Memory" value={`${nav.deviceMemory} GB`} />
        <Row label="Languages" value={nav.languages.join(", ")} />
        <Row label="Touch points" value={String(nav.maxTouchPoints)} />
      </SurfaceGroup>
      <SurfaceGroup title="Client Hints">
        <Row label="Platform" value={`${uaData.platform} ${uaData.platformVersion}`} />
        <Row label="Architecture" value={`${uaData.architecture} ${uaData.bitness}-bit`} mono />
        <Row label="Mobile" value={uaData.mobile ? "yes" : "no"} />
        <Row label="Model" value={uaData.model.length > 0 ? uaData.model : "none"} />
      </SurfaceGroup>
      <SurfaceGroup title="Screen">
        <Row label="Size" value={`${screen.width} x ${screen.height}`} mono />
        <Row label="Pixel ratio" value={String(screen.devicePixelRatio)} />
        <Row label="Color depth" value={String(screen.colorDepth)} />
        <Row label="Orientation" value={screen.orientation.type} />
      </SurfaceGroup>
      <SurfaceGroup title="WebGL">
        <Row label="Vendor" value={config.webgl.unmaskedVendor} />
        <Row label="Renderer" value={config.webgl.unmaskedRenderer} mono wrap />
      </SurfaceGroup>
      <SurfaceGroup title="Locale">
        <Row label="Timezone" value={config.timezone} mono />
        <Row label="Locale" value={config.locale} />
        <Row label="First day" value={config.firstDayOfWeek === 0 ? "Sunday" : "Monday"} />
      </SurfaceGroup>
      <SurfaceGroup title="Network and sensors">
        <Row label="Connection" value={`${config.networkInfo.effectiveType} ${config.networkInfo.downlink} Mbps`} />
        <Row label="Sensors" value={config.sensors.available ? "live" : "none"} />
        <Row label="Battery" value={`${Math.round(config.battery.level * 100)}%${config.battery.charging ? " charging" : ""}`} />
      </SurfaceGroup>
      <SurfaceGroup title="Fonts">
        <Row label="Count" value={String(config.fonts.length)} />
        <Row label="List" value={config.fonts.join(", ")} wrap />
      </SurfaceGroup>
      <SurfaceGroup title="TLS and H2">
        <Row label="Template" value={config.tls.templateId} mono />
        <Row label="JA3" value={config.tls.ja3 ?? "n/a"} mono wrap />
        <Row label="JA4" value={config.tls.ja4 ?? "n/a"} mono wrap />
      </SurfaceGroup>
    </div>
  );
}

function SurfaceGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="surface-group">
      <h4>{title}</h4>
      <dl>{children}</dl>
    </section>
  );
}

interface RowProps {
  label: string;
  value: string;
  mono?: boolean;
  wrap?: boolean;
}

function Row({ label, value, mono, wrap }: RowProps) {
  const classes = ["surface-value"];
  if (mono) classes.push("mono");
  if (wrap) classes.push("wrap");
  return (
    <div className="surface-row">
      <dt>{label}</dt>
      <dd className={classes.join(" ")}>{value}</dd>
    </div>
  );
}
