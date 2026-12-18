// The warm-up help (warm-up spec 2.7, proxy screen spec 2.9). The "How warm-up works" button of
// the warm-up dialog opens it in a dialog of its own, which goes to document.body over the
// warm-up dialog.

import { useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Icon } from "../ui/icons.tsx";

export function WarmupHelpButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="quiet" onClick={() => setOpen(true)}>
        <Icon name="book" />
        How warm-up works
      </Button>
      {open
        ? createPortal(
            <Dialog title="How warm-up works" onClose={() => setOpen(false)}>
              <WarmupHelpText />
            </Dialog>,
            document.body,
          )
        : null}
    </>
  );
}

function WarmupHelpText() {
  return (
    <div className="help-entry" data-testid="help-warmup">
      <p>
        A robot in the app browses ordinary sites in a new profile before its first use. It opens sites, reads,
        scrolls, follows links inside a site, answers cookie banners, searches and can watch a video. This builds
        history, cookies and a cache.
      </p>
      <p>A warm-up session runs on the hidden display by default, so no window covers your screen.</p>
      <p>
        The profile needs a proxy whose exit is in the country of its locale. A site list of that country must
        exist. A mismatch starts no session.
      </p>
      <p>
        The robot never signs in, signs up, posts, comments, buys or adds to a cart. It never solves or clicks a
        captcha, clicks an ad or downloads a file. A captcha stops the session and pauses the profile until you
        resume it.
      </p>
      <p>
        With captcha solving on for the profile, the solvers of the Solvers tab try the captcha first. The session
        stops only when they fail.
      </p>
    </div>
  );
}
