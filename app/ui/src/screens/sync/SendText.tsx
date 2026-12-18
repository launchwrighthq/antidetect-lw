// The Send text box (window-synchronizer spec 2.7, D16). The person writes one text with
// spintax {a|b|c} and {profile}. Preview asks the core for one variant per profile, Draw
// again asks for new ones, and Send types exactly the previewed variants. A profile with
// no focused text field shows text_input_unavailable on its row.

import { useState } from "react";
import type { FollowerStatus, SyncFollower, TextSendResult, TextVariant } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { toError } from "../../app/useAsync.ts";
import { Button } from "../../ui/Button.tsx";
import { Banner } from "../../ui/layout.tsx";

const skipReasons: Record<FollowerStatus, string> = {
  in_sync: "it is not in the preview",
  lagging: "it is lagging",
  diverged: "it is diverged",
  error: "it has an error",
};

const resultTexts: Record<string, string> = {
  text_input_unavailable: "No focused text field: nothing was typed.",
};

export function SendText({ followers }: { followers: SyncFollower[] }) {
  const client = useCoreClient();
  const [text, setText] = useState("");
  const [variants, setVariants] = useState<TextVariant[] | null>(null);
  const [results, setResults] = useState<Map<string, TextSendResult>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (failure) {
      setError(toError(failure).message);
    } finally {
      setBusy(false);
    }
  }

  const preview = () =>
    act(async () => {
      setVariants(await client.previewSyncText(text));
      setResults(new Map());
    });

  const send = () =>
    act(async () => {
      if (variants === null) return;
      const sent = await client.sendSyncText(variants.map(({ profileId, text: typed }) => ({ profileId, text: typed })));
      setResults(new Map(sent.map((result) => [result.profileId, result])));
    });

  const listed = new Set(variants?.map((variant) => variant.profileId) ?? []);
  const skipped = variants === null ? [] : followers.filter((follower) => !listed.has(follower.profileId));

  return (
    <section className="sync-send" aria-label="Send text">
      <h2>Send text</h2>
      <div className="sync-send-box">
        <div className="field">
          <textarea
            aria-label="Text to send"
            className="sync-send-text"
            rows={3}
            value={text}
            placeholder="{Hi|Hello}, is this still available?"
            onChange={(event) => {
              setText(event.target.value);
              setVariants(null);
              setResults(new Map());
            }}
          />
          <span className="field-hint">
            Types into the focused field of each profile. {"{a|b}"} picks one per profile. {"{profile}"} is its name.
          </span>
        </div>
        {error ? <Banner tone="danger">{error}</Banner> : null}
        {variants !== null ? (
          <ul className="sync-variants" aria-label="Variants">
            {variants.map((variant) => (
              <VariantRow key={variant.profileId} variant={variant} result={results.get(variant.profileId)} />
            ))}
          </ul>
        ) : null}
        {skipped.map((follower) => (
          <p key={follower.profileId} className="sync-note">
            {`${follower.name} is skipped: ${skipReasons[follower.status]}.`}
          </p>
        ))}
        <div className="actions sync-send-actions">
          {variants === null ? (
            <Button disabled={busy || text.trim() === ""} onClick={() => void preview()}>
              Preview
            </Button>
          ) : (
            <>
              <Button disabled={busy} onClick={() => void preview()}>
                Draw again
              </Button>
              <Button variant="primary" disabled={busy || variants.length === 0} onClick={() => void send()}>
                Send
              </Button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function VariantRow({ variant, result }: { variant: TextVariant; result: TextSendResult | undefined }) {
  return (
    <li className="sync-variant" aria-label={variant.name}>
      <span className="sync-variant-name">{variant.name}</span>
      <span className="sync-variant-text">{variant.text}</span>
      {result ? (
        result.ok ? (
          <span className="sync-variant-result" data-tone="ok">
            Typed
          </span>
        ) : (
          <span className="sync-variant-result" data-tone="danger" role="alert">
            {resultTexts[result.code ?? ""] ?? `Not typed: ${result.code ?? "unknown error"}`}
          </span>
        )
      ) : null}
    </li>
  );
}
