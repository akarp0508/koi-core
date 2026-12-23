import { Brand, Button } from "koi-ui";
import type { CSSProperties, ReactNode } from "react";
import type { VaultSetupState } from "../core/vault-setup.js";

export interface StartupActions {
  choose(): void;
  tryAgain(): void;
  confirmSetup(): void;
  setUpAgain(): void;
  cancel(): void;
}

// Inline styles on koi-ui's variables, so this entry needs no CSS file of its own.
const pageStyle: CSSProperties = {
  minHeight: "100vh",
  display: "grid",
  placeItems: "center",
  padding: "var(--space-4)",
  boxSizing: "border-box",
  background: "var(--bg)",
  color: "var(--text)",
};
const cardStyle: CSSProperties = {
  width: "min(30rem, 100%)",
  padding: "var(--space-5)",
  background: "var(--surface)",
  border: "var(--border-width) solid var(--border)",
  borderRadius: "var(--radius-m)",
};
const actionsStyle: CSSProperties = { display: "flex", flexWrap: "wrap", gap: "var(--space-2)", marginTop: "var(--space-4)" };
// One full-width button per row (a grid stretches its items), for cards with many buttons.
const stackedActionsStyle: CSSProperties = { display: "grid", gap: "var(--space-2)", marginTop: "var(--space-4)" };
const mutedStyle: CSSProperties = { color: "var(--muted)" };
const folderStyle: CSSProperties = { fontFamily: "var(--font-mono)", wordBreak: "break-all" };

export function Card({ appName, title, children, actions, stacked = false }: { appName: string; title: string; children: ReactNode; actions?: ReactNode; stacked?: boolean }) {
  return (
    <main style={pageStyle}>
      <section style={cardStyle} aria-live="polite">
        <Brand name={appName} />
        <h1 style={{ fontSize: "var(--font-l)", margin: "var(--space-4) 0 var(--space-2)" }}>{title}</h1>
        {children}
        {actions && <div style={stacked ? stackedActionsStyle : actionsStyle}>{actions}</div>}
      </section>
    </main>
  );
}

export const Folder = ({ name }: { name: string }) => <p style={folderStyle}>{name}</p>;

/** The screen for one step of the start-up flow (all but "ready"). */
export function StartupScreen({ appName, state, actions }: { appName: string; state: VaultSetupState; actions: StartupActions }) {
  const busy = state.busy;
  const chooseButton = (label: string, primary = false) => (
    <Button variant={primary ? "primary" : "default"} disabled={busy} onClick={actions.choose}>{label}</Button>
  );
  const tryAgainButton = (
    <Button variant="primary" disabled={busy} onClick={actions.tryAgain}>Try again</Button>
  );

  switch (state.step) {
    case "loading":
    case "ready":
      return <Card appName={appName} title="Opening your vault…"><p style={mutedStyle}>One moment.</p></Card>;

    case "choose":
      return (
        <Card appName={appName} title="Choose a vault folder" actions={chooseButton("Choose folder…", true)}>
          <p>{appName} keeps its data in a folder you choose. Other koi apps can use the same folder, and any sync tool can sync it.</p>
          {state.message && <p style={{ color: "var(--danger)" }}>{state.message}</p>}
        </Card>
      );

    case "unreachable":
      return (
        <Card appName={appName} title="Can't open your vault" actions={<>{tryAgainButton}{chooseButton("Choose another folder")}</>}>
          <Folder name={state.folder} />
          <p style={mutedStyle}>{state.message}</p>
          <p>If it is on a drive that isn't connected, or a sync is still running, try again in a moment.</p>
        </Card>
      );

    case "confirm-setup":
      return (
        <Card
          appName={appName}
          title="Set up a vault here?"
          actions={
            <>
              <Button variant="primary" disabled={busy} onClick={actions.confirmSetup}>Set up vault</Button>
              <Button disabled={busy} onClick={actions.cancel}>Choose another</Button>
            </>
          }
        >
          <Folder name={state.folder} />
          <p>This folder is not a vault yet. Setting it up adds a hidden <code>.koi-core</code> folder.</p>
          {state.hasOtherFiles && <p style={mutedStyle}>It already contains other files. They stay as they are.</p>}
        </Card>
      );

    case "marker-missing":
      return (
        <Card
          appName={appName}
          title="This folder no longer looks like your vault"
          actions={
            <>
              {tryAgainButton}
              {chooseButton("Choose another folder")}
              <Button variant="danger" disabled={busy} onClick={actions.setUpAgain}>Set it up again here</Button>
            </>
          }
        >
          <Folder name={state.folder} />
          <p>Its hidden <code>.koi-core</code> folder is missing. The storage or the sync tool may still be catching up: try again first.</p>
          <p style={mutedStyle}>Only set it up again if you are sure this is the right folder.</p>
        </Card>
      );

    case "problem":
      return (
        <Card
          appName={appName}
          title={state.problem === "newer-version" ? `This vault needs a newer ${appName}` : "This vault's marker is damaged"}
          actions={state.problem === "newer-version" ? chooseButton("Choose another folder", true) : <>{tryAgainButton}{chooseButton("Choose another folder")}</>}
        >
          <Folder name={state.folder} />
          <p style={mutedStyle}>{state.details}</p>
          {state.problem === "newer-version" && <p>Update {appName} to open it.</p>}
        </Card>
      );

    case "error":
      return (
        <Card appName={appName} title="Something went wrong" actions={tryAgainButton}>
          <p style={mutedStyle}>{state.message}</p>
        </Card>
      );
  }
}
