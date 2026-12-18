// The documentation dialogs (proxy screen spec 2.8, D8). A repository Markdown page, which the
// build bundles, opens in a wide dialog with a list of its level 2 headings at the top. A link
// shows a title and a book icon, never the path of the page. The dialog goes to document.body, so
// a DocLink can sit inside a paragraph or another dialog.

import { useId, useState } from "react";
import { createPortal } from "react-dom";
import cdpAccessDoc from "../../../../docs/cdp-access.md?raw";
import proxyScriptsDoc from "../../../../docs/proxy-scripts.md?raw";
import { docSections, MarkdownDoc } from "../components/MarkdownDoc.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Icon } from "../ui/icons.tsx";

export interface DocDialogProps {
  title: string;
  source: string;
  onClose(): void;
}

export function DocDialog({ title, source, onClose }: DocDialogProps) {
  const idPrefix = `doc${useId()}`;
  const sections = docSections(source, idPrefix);
  return createPortal(
    <Dialog title={title} wide onClose={onClose}>
      {sections.length > 0 ? (
        <nav className="doc-sections" aria-label="Sections">
          {sections.map((section) => (
            <button key={section.id} type="button" className="doc-section-link" onClick={() => scrollToSection(section.id)}>
              {section.text}
            </button>
          ))}
        </nav>
      ) : null}
      <MarkdownDoc source={source} idPrefix={idPrefix} />
    </Dialog>,
    document.body,
  );
}

function scrollToSection(id: string) {
  const target = document.getElementById(id);
  if (target === null) throw new Error(`The page has no section with the id ${id}.`);
  target.scrollIntoView({ block: "start", behavior: "smooth" });
}

interface DocLinkProps {
  label: string;
  title: string;
  source: string;
}

export function DocLink({ label, title, source }: DocLinkProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <a
        href="#"
        className="help-doc"
        onClick={(event) => {
          event.preventDefault();
          setOpen(true);
        }}
      >
        <Icon name="book" />
        {label}
      </a>
      {open ? <DocDialog title={title} source={source} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export function CdpAccessDocLink() {
  return <DocLink label="Playwright and Puppeteer snippets" title="Playwright and Puppeteer access" source={cdpAccessDoc} />;
}

export function ProxyScriptFormatDialog({ onClose }: { onClose(): void }) {
  return <DocDialog title="Proxy script format" source={proxyScriptsDoc} onClose={onClose} />;
}
