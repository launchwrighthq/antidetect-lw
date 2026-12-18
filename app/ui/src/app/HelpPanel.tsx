// The help entries of a screen. The top bar has no Help control, so a screen that needs help
// shows its entry inline. The Sync entry follows window-synchronizer spec 3.2 and risk "Flow
// correlation" of 3.5. The Solvers entry follows captcha-solvers spec 3.2 and risk "Provider
// privacy" of 3.5, and vision-captcha-solver spec 2.7. The Proxies entry follows
// tab-and-domain-proxy spec 3.2. The documentation dialogs are in
// DocLink.tsx.

import { Section } from "../ui/layout.tsx";

export type HelpTopic = "sync" | "solvers" | "proxies";

export function HelpPanel({ topic }: { topic: HelpTopic }) {
  switch (topic) {
    case "sync":
      return <SyncHelp />;
    case "solvers":
      return <SolversHelp />;
    case "proxies":
      return <ProxiesHelp />;
  }
}

function ProxiesHelp() {
  return (
    <Section title="Help">
      <div className="help-entry" data-testid="help-proxies">
        <h3>Proxies per domain and per tab</h3>
        <p>
          A request takes the first proxy that applies: the domain proxy, then the tab proxy, then the profile proxy.
          Set a domain proxy in the Proxy group of the profile editor. Set a tab proxy with Tab proxies in the menu of
          a running profile, or with &quot;Proxy for this tab&quot; in the tab menu of the browser.
        </p>
        <p>
          A domain covers itself and its subdomains, in every tab. With rules for example.com and shop.example.com, the
          longest match wins. A page also loads other hosts, and those use the tab proxy or the profile proxy. To send
          a whole page through one proxy, set a tab proxy or add its other domains to the rule.
        </p>
        <p>
          Tabs of a profile share cookies and the device. A site that is open in two tabs with two proxies sees one
          visitor from two addresses. For a separate identity, use a separate profile.
        </p>
        <p>
          A tab proxy stays with its tab through a browser restart, and a tab that the page opens takes it too. A proxy
          that fails blocks its own traffic: it never falls back to another proxy or to a direct connection.
        </p>
      </div>
    </Section>
  );
}

function SolversHelp() {
  return (
    <Section title="Help">
      <div className="help-entry" data-testid="help-solvers">
        <h3>Captcha solvers</h3>
        <p>
          While solving is on, the app watches each running profile. When a page shows a captcha, the app tries the
          solvers from the top of the order, with the attempts and timing of this tab.
        </p>
        <p>
          The built-in solver clicks the Turnstile and reCAPTCHA checkboxes with human input. It needs no key and
          costs nothing. A paid provider needs your own API key, and each solve spends credit at that provider.
          Paid solves per day sets a limit. Empty means no limit.
        </p>
        <p>
          A provider receives the page URL, the site key and captcha images. With &quot;Solve through the
          profile&apos;s proxy&quot; on, a provider task also carries the proxy login and the user agent of the
          profile. A provider never receives cookies. A site in &quot;Never solve on these sites&quot; never reaches
          a provider.
        </p>
        <p>
          Claude vision and OpenAI vision solve hCaptcha. They send the puzzle image to an AI model and answer it
          with human clicks and drags. Claude vision needs your Anthropic API key, and OpenAI vision needs your
          OpenAI API key. Only the challenge image goes to Anthropic or OpenAI: never the page, its URL, the proxy
          or cookies. Test checks the key, because these vendors have no balance to read.
        </p>
        <p>
          Each profile follows this tab by default. Its Automation group can set captcha solving on or off for that
          profile alone.
        </p>
      </div>
    </Section>
  );
}

function SyncHelp() {
  return (
    <Section title="Help">
      <div className="help-entry">
        <h3>Sync</h3>
        <p>
          What you do in the leader window repeats in each follower. Each follower waits its own random delay
          before each action, 400 to 2,500 ms by default. A maximum under 200 ms shows the Lockstep warning.
        </p>
        <p>Password typing is not mirrored. Type each follower&apos;s password in its own window.</p>
        <p>
          A follower that cannot repeat an action stops and shows the reason: the element is not found, another
          page, a page that does not load, a captcha, a lost text field, a missing tab, another dialog answer, or a
          file chooser. Resync opens the leader page. Resume checks the page after you fix it by hand.
        </p>
        <p>
          The delays break identical timing, but a site still sees each account walk the same pages within seconds.
          Choose how many accounts to sync on one site.
        </p>
      </div>
    </Section>
  );
}
