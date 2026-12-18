// The standalone proxy editor (spec section 2.6). A profile row opens it to set
// or check the proxy without the full editor. It loads the profile, shows the
// proxy form, and saves the proxy back to the profile. The check and the import
// live in ProxyForm, shared with the profile editor.

import { useState } from "react";
import type { ProfileDetail, ProfileSummary, ProxyInput } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { useAsync } from "../app/useAsync.ts";
import { proxyForSave, proxyProblem, proxyRecordToInput } from "../app/proxyDraft.ts";
import { Button } from "../ui/Button.tsx";
import { Banner } from "../ui/layout.tsx";
import { LeasePanel } from "../components/LeasePanel.tsx";
import { ProxyForm } from "../components/ProxyForm.tsx";

export interface ProxyEditorProps {
  profileId: string;
  onSaved(summary: ProfileSummary): void;
  onCancel(): void;
}

export function ProxyEditor({ profileId, onSaved, onCancel }: ProxyEditorProps) {
  const client = useCoreClient();
  const { state } = useAsync<ProfileDetail>(() => client.getProfile(profileId), [client, profileId]);

  if (state.status === "loading") return <div className="screen-status">Loading proxy</div>;
  if (state.status === "error") {
    return <Banner tone="danger">{state.error.message}</Banner>;
  }
  const proxy = state.data.proxy;
  if (proxy !== null && proxy.source !== "static") {
    return <SourceLease profileId={profileId} source={proxy.source} onCancel={onCancel} />;
  }
  return <ProxyEditorForm profile={state.data} onSaved={onSaved} onCancel={onCancel} />;
}

// A provider or script source has no endpoint to edit here. The dialog shows the
// lease, and the source settings stay in the profile editor.
function SourceLease({ profileId, source, onCancel }: { profileId: string; source: string; onCancel(): void }) {
  return (
    <div className="proxy-editor">
      <p className="proxy-note">
        This profile takes its proxy from a {source} source. Change the source in the profile editor, under Proxy.
      </p>
      <LeasePanel profileId={profileId} />
      <div className="proxy-editor-actions">
        <Button onClick={onCancel}>Close</Button>
      </div>
    </div>
  );
}

interface ProxyEditorFormProps {
  profile: ProfileDetail;
  onSaved(summary: ProfileSummary): void;
  onCancel(): void;
}

function ProxyEditorForm({ profile, onSaved, onCancel }: ProxyEditorFormProps) {
  const client = useCoreClient();
  const [proxy, setProxy] = useState<ProxyInput | null>(proxyRecordToInput(profile.proxy));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setError(null);
    setSaving(true);
    try {
      onSaved(await client.updateProfile(profile.id, { proxy: proxyForSave(proxy) }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setSaving(false);
    }
  }

  return (
    <div className="proxy-editor">
      <ProxyForm value={proxy} onChange={setProxy} saved={profile.proxy} profileId={profile.id} />
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <div className="proxy-editor-actions">
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="primary" disabled={saving || proxyProblem(proxy) !== null} onClick={save}>
          {saving ? "Saving" : "Save proxy"}
        </Button>
      </div>
    </div>
  );
}
