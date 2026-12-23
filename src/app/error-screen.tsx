import { Button, ConfirmDialog } from "koi-ui";
import { Component, useState, type ReactNode } from "react";
import { DataLoadError } from "../react/create-koi-app.js";
import { Card, Folder } from "./startup-screen.js";

/** What the error screen's buttons do. */
export interface ErrorActions {
  /** Loads everything from the vault again. */
  tryAgain(): void;
  /** Reloads the whole page. */
  restart(): void;
  /** Opens the folder picker. */
  chooseFolder(): void;
  /** Moves the app's folder aside (e.g. to "koiban.broken-2026-12-23"), then loads again. Gives the new name. */
  startBlank(): Promise<string>;
}

/**
 * Catches errors from the components inside it (loading the data, or the app's own screens) and shows
 * `fallback` instead of a blank window. A new `key` starts it fresh.
 */
export class ErrorCatcher extends Component<{ fallback: (error: unknown) => ReactNode; children: ReactNode }, { error?: unknown; caught: boolean }> {
  state = { error: undefined as unknown, caught: false };

  static getDerivedStateFromError(error: unknown) {
    return { error, caught: true };
  }

  componentDidCatch(error: unknown) {
    console.error("[koi-core]", error); // for devtools, or adb logcat on a phone
  }

  render() {
    return this.state.caught ? this.props.fallback(this.state.error) : this.props.children;
  }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The card shown for an error while loading the data or in a screen. */
export function ErrorScreen({ appName, folder, error, actions }: { appName: string; folder: string; error: unknown; actions: ErrorActions }) {
  const [confirming, setConfirming] = useState(false);
  const [moving, setMoving] = useState(false);
  const [moveProblem, setMoveProblem] = useState<string>();
  const loading = error instanceof DataLoadError;

  const startBlank = () => {
    setConfirming(false);
    setMoving(true);
    actions.startBlank().catch((failure) => {
      setMoving(false);
      setMoveProblem(`Moving the files failed: ${message(failure)}`);
    });
  };

  return (
    <Card
      appName={appName}
      stacked
      title={loading ? "Couldn't read your data" : `Something went wrong in ${appName}`}
      actions={
        <>
          <Button variant="primary" disabled={moving} onClick={actions.tryAgain}>Try again</Button>
          <Button disabled={moving} onClick={actions.restart}>Restart app</Button>
          <Button disabled={moving} onClick={actions.chooseFolder}>Choose another folder</Button>
          <Button variant="danger" disabled={moving} onClick={() => setConfirming(true)}>Start blank…</Button>
        </>
      }
    >
      <Folder name={folder} />
      <p style={{ color: "var(--muted)" }}>{message(error)}</p>
      {moveProblem && <p style={{ color: "var(--danger)" }}>{moveProblem}</p>}
      {confirming && (
        <ConfirmDialog
          open
          title="Start blank?"
          summary={`Start ${appName} with no data? Its files are moved to a "${appName}.broken-…" folder in the vault, and other apps keep theirs. Close ${appName} on your other devices first: one that is still open puts its copy of the data back.`}
          confirmLabel="Start blank"
          rejectLabel="Cancel"
          danger
          onConfirm={startBlank}
          onReject={() => setConfirming(false)}
        />
      )}
    </Card>
  );
}
