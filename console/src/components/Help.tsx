import type { ReactNode } from "react";
import { BookOpen, CircleHelp, LogOut } from "lucide-react";
import { Button } from "./ui";

// The console's own manual.
//
// It lives here, as a tab, so the answer to "how do I do this" is one click
// away from the thing that does it - and it cannot drift out of date in a
// README nobody opens.

function Section({
  n,
  title,
  wide,
  children,
}: {
  n: string;
  title: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={`sheet bg-paper ${wide ? "lg:col-span-2" : ""}`}>
      <header className="flex items-baseline gap-2.5 px-4 pt-3 pb-2 border-b rule-faint">
        <span className="font-mono text-[11px] text-faint">{n}</span>
        <h3 className="text-[13px] font-bold text-ink">{title}</h3>
      </header>
      <div className="px-4 py-3 text-[12px] text-muted leading-relaxed space-y-2.5">
        {children}
      </div>
    </section>
  );
}

function Code({ children }: { children: ReactNode }) {
  return (
    <code className="font-mono text-[11px] text-ink bg-tint border border-faint px-1 py-0.5 whitespace-nowrap">
      {children}
    </code>
  );
}

function Pre({ children }: { children: ReactNode }) {
  return (
    <pre className="bg-tint border border-faint p-2.5 font-mono text-[11px] text-ink overflow-x-auto leading-relaxed">
      {children}
    </pre>
  );
}

// A title and the sentence that explains it, used for the buttons and chips.
function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[86px_1fr] gap-2.5 items-baseline">
      <span className="font-mono text-[11px] text-ink">{term}</span>
      <span>{children}</span>
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <div className="border-l-2 border-accent pl-2.5 text-[12px] text-muted">{children}</div>
  );
}

export function Help({
  baseDomain,
  namespace,
  version,
  onLogout,
}: {
  baseDomain?: string;
  namespace?: string;
  version?: string;
  onLogout?: () => void;
}) {
  const d = baseDomain || "<your-domain>";

  return (
    <div>
      <div className="sheet sheet-shadow-sm bg-paper p-4 mb-5 flex items-start gap-3">
        <div className="mt-0.5 text-accent">
          <BookOpen size={16} />
        </div>
        <div className="text-[12px] text-muted leading-relaxed">
          <span className="text-ink">This console makes rooms for agents.</span> A card is one
          container: a full OpenCode server, its own shell, its own files, reachable at a
          hostname of its own. Nothing on it is precious — delete the container and its sessions
          and workspace go with it, unless it was made persistent. Everything below is the
          manual for the buttons that do exactly that.
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Section n="01" title="Start an instance">
          <p>
            <span className="text-ink">New instance</span> asks for a name, a provider, a model,
            a password, a memory limit and whether the instance should keep its work. The name
            becomes the hostname, so it must be a DNS label: lowercase, digits, dashes.
          </p>
          <Pre>
            {`name      demo            -> code.demo.${d}
provider  free / paid     the free opencode/* models need no key
model     what the agent runs on
password  empty = generated
memory    4Gi is a good default
sessions  disposable / persistent`}
          </Pre>
          <p>
            It is live in a few seconds. The password is shown on the card and stored nowhere
            else — copy it, or read it again with <Code>atum password demo</Code>.
          </p>
        </Section>

        <Section n="02" title="The card, chip by chip">
          <Row term="version">the OpenCode release baked into this container</Row>
          <Row term=":31006">
            the node port it was given. A hostname is how you reach it; the port is plumbing
          </Row>
          <Row term="1/1 ready">containers running / containers in the pod</Row>
          <Row term="0.46i / 26i">
            the last memory sample against its limit; 0 until the first sample.
            <Code>i</Code> is GiB
          </Row>
          <Row term="3d ago">when the pod started</Row>
          <Row term="hosts">every app published from it, with its url</Row>
        </Section>

        <Section n="03" title="The buttons" wide>
          <p>
            Four actions sit on the card and the rest are behind the{" "}
            <span className="text-ink">⋯</span> button, so the card keeps its credentials and SSH
            details in view. An asleep instance shows <Code>Wake</Code> in place of Open and Shell,
            because there is no pod for them to reach.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2.5">
            <Row term="Open">the instance's own UI, signed in, in a new tab</Row>
            <Row term="Logs">the container's stdout/stderr, live; the conversation is in the session</Row>
            <Row term="Shell">
              a real terminal inside the container, in <Code>/workspace</Code>
            </Row>
            <Row term="Files">
              the workspace tree. Click a file to save it — the console reads no pages
            </Row>
            <Row term="Pair">
              expose the instance through OpenCode's own tunnel and show the QR, for the
              mobile app
            </Row>
            <Row term="Restart">roll the pod. Sessions and files go, unless persistent</Row>
            <Row term="Duplicate">a new instance with the same model, memory and volumes</Row>
            <Row term="Destroy">delete the pod, the volumes, the hosts and the SSH key</Row>
          </div>
          <p className="text-muted">
            Everything after <Code>Shell</Code> is in the <span className="text-ink">⋯</span> menu,
            <Code>Files</Code> stays on the card, and <Code>Upgrade</Code> appears in the menu only
            when the node has a newer build.
          </p>
        </Section>

        <Section n="04" title="Hosts — showing an app" wide>
          <p>
            The instance's own UI lives on <Code>code.&lt;instance&gt;.&lt;domain&gt;</Code>, so
            the plain <Code>&lt;instance&gt;.&lt;domain&gt;</Code> belongs to the apps inside it.
            Each published app gets a subdomain of its own:
          </p>
          <Pre>
            {`code.demo.${d}      the OpenCode UI
blog.demo.${d}      an app on port 4321
api.demo.${d}       another app, port 8080`}
          </Pre>
          <p>
            The <span className="text-ink">name</span> is a DNS label you choose, and it is
            unique inside the container: the room for the port. The{" "}
            <span className="text-ink">port</span> is a setting — publishing another port under
            the same name re-points that host. One container, as many apps as you want.
          </p>
          <p className="text-ink pt-1">From the console or the CLI:</p>
          <Pre>{`atum expose demo 4321 --name blog
atum ports demo
atum unexpose demo 4321`}</Pre>
          <p className="text-ink pt-1">From inside the container, by the agent itself:</p>
          <Pre>{`curl -s -X POST -H "authorization: Bearer $PUBLISH_TOKEN" \\
     -H 'content-type: application/json' \\
     -d '{"port":4321,"name":"blog"}' \\
     "$CONSOLE_URL/api/instances/$INSTANCE_NAME/ports"`}</Pre>
          <p>
            Every instance carries an <Code>AGENTS.md</Code> in <Code>/workspace</Code> that
            explains this to the agent, token included — so "show me this" is enough, and the
            agent knows to ask first.
          </p>
          <Note>
            The app must listen on <Code>0.0.0.0</Code>. A host reaches the pod's address, not
            the container's loopback: an app on <Code>127.0.0.1</Code> or <Code>::1</Code>{" "}
            answers <span className="text-signal">502</span>. The reply to a publish says so,
            and so does the AGENTS.md. The fix is one flag:{" "}
            <Code>npm run dev -- --host 0.0.0.0</Code>.
          </Note>
          <p>
            Hosts are removed when the port is unexposed and when the instance is destroyed.
            Nothing is allocated per host beyond the Ingress itself.
          </p>
        </Section>

        <Section n="05" title="The agent — OpenCode" wide>
          <p>
            Every instance runs <span className="text-ink">OpenCode</span>: its own server, its
            own UI, sessions, files and a real shell. There is one agent, not a harness menu.
          </p>
          <Row term="build">
            the default mode: it can read, edit and run commands in the workspace
          </Row>
          <Row term="plan">
            the read-only mode: it analyses and proposes, and does not change files
          </Row>
          <Row term="session">
            the conversation is kept in the instance; closing the tab does not end it
          </Row>
          <Row term="provider">
            a model comes from a provider you configure in the console; the key is written
            into that instance only
          </Row>
          <Row term="shell">
            <Code>Shell</Code> opens a real pty in <Code>/workspace</Code>; ssh reaches the same
            container
          </Row>
          <Row term="files">
            every instance serves a read-only file api of its own, so <Code>Files</Code> works
            from the browser and from an agent
          </Row>
          <Row term="pair">
            <Code>Pair</Code> is OpenCode's own remote tunnel for the mobile app
          </Row>
          <Note>
            The first start downloads the OpenCode release into the shared, version-keyed
            cache; afterwards it is on the node and the instance starts in seconds.
          </Note>
        </Section>

        <Section n="06" title="Files and the shell">
          <p>
            <span className="text-ink">Files</span> is a reader, not a previewer: it walks{" "}
            <Code>/workspace</Code> and hands you a file to save. It does not render what the
            agent built — a published app does that, in your own browser, on its own origin.
          </p>
          <p>
            <span className="text-ink">Shell</span> is a real PTY inside the container, over the
            OpenCode server's own terminal, relayed by the console. Root, in{" "}
            <Code>/workspace</Code>.
          </p>
          <p>
            On a desktop the shell is a window: drag the header to move it, drag any edge or
            corner to resize it, and use <Code>A−</Code>/<Code>A+</Code> to change the text size.
            Double-click the header to recentre it, and <Code>Escape</Code> closes it. The arrow
            opens the same live shell in a window of its own — the running command and its
            scrollback go with it, because it is the same PTY, not a second one.
          </p>
        </Section>

        <Section n="06a" title="The activity log" wide>
          <p>
            <span className="text-ink">Activity</span> is the record of what happened: every
            instance created, destroyed, restarted or exposed, every sleep and wake (including
            a refusal and its reason), every key and certificate handed out, every provider and
            secret changed, every sign in, and every MCP tool that wrote. It says who, what,
            against which instance, and whether it came from this page, the api, or an agent.
          </p>
          <p>
            It is kept in the cluster, not in this page, so reloading or redeploying the
            console does not erase it. Export it as JSON, or read the same records from{" "}
            <Code>/api/audit</Code> and <Code>kubectl logs</Code>.
          </p>
          <p>
            <span className="text-ink">Search</span> it by who, what, instance or door — every
            word has to match, so <Code>alex destroy</Code> finds alex's destroys and not every
            line. Narrow with the group buttons and the actor menu, and it{" "}
            <span className="text-ink">pages</span> by the screenful: 25 rows in the desktop table,
            10 cards on a phone. <Code>Export</Code> downloads what the filter shows, not the whole
            trail.
          </p>
        </Section>

        <Section n="06b" title="Memory and session history" wide>
          <p>
            The <span className="text-ink">Memory</span> tab reports two stores. Documents are
            written through the API and the MCP tools, not one by one from this page; the backups
            below are the exception, because moving a console is an operator's job.
          </p>
          <p>
            <span className="text-ink">Memory</span> is a small document store with embeddings —
            text you put there deliberately, so it can be found by meaning rather than by keyword.
            It is written <span className="text-ink">on demand</span> through the API or an agent:
            nothing is indexed automatically. Flat with <Code>tags</Code>, not folders. A put
            re-embeds only the passages whose text changed, so re-saving an unchanged document
            costs nothing, and an overwrite keeps the previous text as a numbered version you can
            read back. An agent may add and overwrite; only an operator can delete, so an agent
            cannot erase another's work.
          </p>
          <p>
            <span className="text-ink">Session history</span> is a copy of every instance's
            OpenCode sessions, pulled from the instance over its own API. The console listens to
            each instance's event stream and polls as a fallback, so the copy keeps itself current
            without anyone asking. <span className="text-ink">Destroying a sandbox does not delete
            what was said in it</span> — the last sync happens before the deletion, and the rows
            stay, marked as coming from a source that is gone. A sandbox re-created under the same
            name starts fresh; its old history stays marked.
          </p>
          <p>
            <span className="text-ink">Two switches, decided when an instance is created.</span>{" "}
            <Code>Memory tools</Code> gives that sandbox's agent the five memory tools —{" "}
            <Code>rag_put</Code>, <Code>rag_get</Code>, <Code>rag_list</Code>, <Code>rag_search</Code>{" "}
            and <Code>rag_status</Code> — through a token of its own. That token reaches the memory
            store and nothing else: no instance list, no other sandbox, no deleting. A sandbox
            created without it gets no token at all, and the credential is revoked the moment the
            instance is destroyed. <Code>Session history kept</Code> decides whether the console
            copies this instance's sessions into the archive at all; off, nothing is copied —
            not by the engine, and not by the last sync that runs just before a destroy. It stays
            in the sandbox. Both default on, both are shown on the instance's card afterwards, and
            duplicating an instance inherits both from its source.
          </p>
          <p>
            Both are one file each on the console's volume, deliberately separate: a fault in one
            can never damage the other. Transcripts are read on{" "}
            <Code>/api/v1/history</Code>, memory on <Code>/api/v1/rag</Code> and the MCP tools —
            and the engine that keeps the archive current can be nudged with{" "}
            <Code>POST /api/v1/history/sync</Code>.
          </p>
          <p>
            <span className="text-ink">Backup</span> is admin-only, in the Memory tab: it exports
            each store as a gzipped SQLite snapshot (<Code>rag.db</Code> and{" "}
            <Code>sessions.db</Code>) and imports one back. <Code>merge</Code> keeps what is here
            and adds missing ids; <Code>replace</Code> lets the file win for the ids it contains.
            Neither deletes a row the file does not mention. Importing memory keeps its vectors, so
            the target must use the same embedding model; a mismatch is refused rather than
            silently ranked as nonsense.
          </p>
        </Section>

        <Section n="06c" title="Who can do what" wide>
          <p>
            The <span className="text-ink">Access</span> tab is where people and agents are given
            authority. Four roles, and nothing finer:{" "}
            <Code>admin</Code> does everything, <Code>operator</Code> runs instances but never sees
            a key or another person, <Code>viewer</Code> reads, and <Code>agent</Code> is an MCP
            client that can read and prompt but not create, destroy or open a shell.
          </p>
          <p>
            A token is a person's authority narrowed and handed to an agent. It records its owner,
            its role, and optionally the instances it may touch — so one agent can be confined to
            <Code>daily-digest</Code> and no other. A token can never be more powerful than whoever
            minted it, and cannot mint another token.
          </p>
          <p>
            The same rule answers for the page, the API and MCP: they share one capability table, so
            a permission cannot be enforced in one place and forgotten in another. If you lock
            yourself out, the <Code>CONSOLE_PASSWORD</Code> account still works and is always admin.
          </p>
        </Section>

        <Section n="07" title="Secrets">
          <p>
            One store, one tab: the names the agents read, and the API keys of the providers.
            A value is <span className="text-ink">write-only</span> — the API never returns it,
            not even to this UI. An empty field keeps the value that is already there.
          </p>
          <Row term="name">
            what the agent sees: <Code>GITHUB_TOKEN</Code>
          </Row>
          <Row term="hosts">where the broker may send it — nothing else is allowed</Row>
          <Row term="provider">
            a key that belongs to a provider is labelled, and changing it here changes what the
            next container gets
          </Row>
          <Note>
            A provider key <span className="text-ink">is</span> written into the containers made
            with it, so the harness is configured from the first prompt. Named secrets are not:
            they go through the broker and stay out of the container.
          </Note>
        </Section>

        <Section n="08" title="Providers and models">
          <p>
            A provider is an endpoint plus a key. A new instance carries{" "}
            <span className="text-ink">every</span> configured provider and is granted every key,
            so you can switch the model to any provider later instead of recreating it — the
            provider picked at create only decides the default. <Code>OpenCode Go</Code> is a
            catalog provider, so it receives only the key and keeps OpenCode's own routing.
          </p>
          <p>
            Use <span className="text-ink">Custom (OpenAI-compatible)</span> for any other
            endpoint. Give it an id, a label and the API base URL — usually ending in{" "}
            <Code>/v1</Code>, not the full <Code>/chat/completions</Code> URL.
          </p>
          <p>
            <span className="text-ink">Test connection</span> reads the model list without
            saving, shows the status and latency, and fills the Models field.{" "}
            <span className="text-ink">Refresh models</span> does it again for one provider or
            for all of them. Saving also refreshes the list; a failure is shown instead of
            being hidden.
          </p>
          <p>
            The <span className="text-ink">model list is read from the endpoint</span> (
            <Code>&lt;baseURL&gt;/models</Code>) and refreshed when it is older than ten
            minutes, and again on every create. Free models are listed first, so the picker
            opens on something that costs nothing, and a list longer than a screen gets a
            filter of its own. Models an endpoint adds or retires need no edit here; a model
            the endpoint says cannot call tools is left out, because an agent cannot use it.
          </p>
          <p>
            Replace a key and the next container carries the new one. Containers already
            running keep the key they were made with.
          </p>
        </Section>

        <Section n="09" title="Memory and persistence">
          <p>
            Memory is a <span className="text-ink">creation-time</span> setting: it bounds the
            server and the agent's own tooling — an install, a build, a test suite. Too low a
            limit kills the server in the middle of a request, so it cannot be changed on a
            running instance.
          </p>
          <p>
            <span className="text-ink">Disposable</span> is the default: the workspace and the
            session history are an <Code>emptyDir</Code>, gone with the pod.{" "}
            <span className="text-ink">Persistent</span> puts both on volumes of their own, so
            they survive a restart, an eviction, or the pod being replaced. Everything else
            about an instance is still disposable.
          </p>
          <p>
            A <span className="text-ink">persistent</span> instance can also{" "}
            <span className="text-ink">sleep</span>. That stops the pod, so its RAM goes back
            to the machine, while the volumes, host, SSH port and secrets stay.{" "}
            <span className="text-ink">Wake</span> starts it again on the same volumes, and the
            work is read back off them.
          </p>
          <p>
            A <span className="text-ink">disposable</span> instance cannot sleep, and the
            button is disabled: its work is in the pod, so stopping the pod would delete it
            rather than keep it. The card says <Code>disposable</Code> for the same reason. To
            sleep one, create a persistent instance and move the work there — an instance's
            volumes are fixed when it is created, so there is nothing to convert in place.
            Sleep closes any shells the console had open in it.
          </p>
          <p>
            <span className="text-ink">Upgrade</span> moves an instance to a newer OpenCode build
            when the node has one. The pod is replaced, so anything running in it stops and open
            shells close — but if the new version will not start, the old one is put back and the
            page says so, rather than leaving a working instance down. Work survives on a persistent
            instance; on a disposable one it does not, because it never did. The CLI is{" "}
            <Code>atum upgrade demo</Code>.
          </p>
          <p>
            Each instance shows a <span className="text-ink">health</span> state rather than just
            "ready": <Code>starting</Code> for a fresh pod, <Code>degraded</Code> if it crashed and
            recovered, <Code>crashloop</Code> if it is restarting over and over, and{" "}
            <Code>down</Code> if nothing is ready. Every change is recorded in Activity, so "when did
            this break" is answerable later.
          </p>
        </Section>

        <Section n="09b" title="On a phone" wide>
          <p>
            The bar at the bottom holds what you open daily -{" "}
            <span className="text-ink">Instances</span>, <span className="text-ink">Usage</span> and{" "}
            <span className="text-ink">Activity</span> - plus <Code>More</Code>, which opens the
            rest: memory, secrets, providers, access and this page. Seven icons across a small
            screen left each one too narrow to read, and one of them was missing entirely.
          </p>
          <p>
            Held sideways, the bar stays at the bottom and the header shrinks, so a terminal keeps
            most of the screen. The console is installable: "Add to Home screen" on Android and iOS
            gives it an icon and no browser chrome.
          </p>
        </Section>

        <Section n="10" title="The command line" wide>
          <p>
            The same API, from a terminal. <Code>atum</Code> reads the console's address and
            password from the repository's <Code>config.env</Code>.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5">
            <Pre>{`atum list                 the instances
atum state                everything, as json
atum create demo --model opencode/big-pickle \\
            --memory 4Gi
atum open demo            open, signed in
atum password demo
atum ssh demo            the ssh command
atum key demo            the private key`}</Pre>
            <Pre>{`atum logs demo
atum restart demo
atum hibernate demo       stop the pod, keep the volumes
atum wake demo
atum versions             the OpenCode builds on the node
atum upgrade demo         move to the newest build
atum destroy demo
atum ports demo
atum expose demo 4321 --name blog
atum unexpose demo 4321
atum secrets              the names and their policy`}</Pre>
          </div>
        </Section>

        <Section n="11" title="Worth knowing" wide>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2.5">
            <Row term="not live">
              this page is a snapshot. It reads the cluster when it loads and when you press
              the ⟳ — an agent that publishes a host while you are looking needs that refresh.
              The cpu/ram counter is the one exception: it reads itself every fifteen seconds
            </Row>
            <Row term="console">
              rolling the console never touches the instances: it is a separate pod that only
              reads and writes their objects
            </Row>
            <Row term="ssh">
              <Code>Connect</Code> issues a certificate valid for ten minutes —{" "}
              <Code>atum ssh &lt;name&gt;</Code> uses it and cleans up. The static key is offered
              too, for <Code>~/.ssh/config</Code> and scp, with a warning: it is long-lived and
              lands in your Downloads
            </Row>
            <Row term="expose">
              inside the container, <Code>expose 4321 blog</Code> publishes an app;{" "}
              <Code>expose list</Code> and <Code>expose rm 4321</Code> do the rest
            </Row>
            <Row term="egress">
              a container may reach the internet, DNS and this namespace, and nothing private —
              not the node, not the cluster API, not the tailnet
            </Row>
            <Row term="removed">
              hosts, SSH keys, volumes and the publish token all go with the instance. Nothing
              is left to clean up
            </Row>
            <Row term="help">
              this tab is the manual. If a feature is missing here, it is not implemented —
              that is the rule this page keeps
            </Row>
          </div>
        </Section>
      </div>

      <div className="mt-5">
        <Section n="12" title="About" wide>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2.5">
            <Row term="console">
              <span className="font-mono text-[12px] text-ink">{version || "dev"}</span>
              <span className="text-muted"> — the build that served this page</span>
            </Row>
            <Row term="api">
              <Code>/api/v1</Code> — the OpenAPI spec is at{" "}
              <Code>/api/v1/openapi.json</Code>
            </Row>
            <Row term="namespace">
              <span className="font-mono text-[12px] text-ink">{namespace || "atum"}</span>
              <span className="text-muted"> — where the console and its instances run</span>
            </Row>
            <Row term="engine">
              the OpenCode release is baked into each instance; the card shows which one
            </Row>
          </div>
          <p className="pt-1">
            This page is the console&apos;s own manual, so it describes the build in front of you
            rather than an older release.{" "}
            <Code>GET /healthz</Code> answers the same version without signing in.
          </p>
        </Section>
      </div>

      <p className="mt-6 text-[11px] text-muted leading-relaxed">
        <span className="text-ink">Install it:</span> in Chrome or Edge use the install
        button in the address bar or the header. On iPhone and iPad, open this page in
        Safari, tap Share, then <span className="text-ink">Add to Home Screen</span>.
      </p>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <p className="flex items-center gap-2 text-[11px] text-muted">
          <CircleHelp size={12} />
          The cards, the tabs and these notes describe the console as it ships, not an older
          release.
        </p>
        <div className="flex-1" />
        {onLogout ? (
          <Button variant="subtle" size="sm" onClick={onLogout}>
            <LogOut size={13} />
            Sign out
          </Button>
        ) : null}
      </div>
    </div>
  );
}
