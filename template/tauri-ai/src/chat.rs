// Runs Claude Code for the in-app chat, desktop only. This can run only `claude`, with arguments built
// here; the page gives just the message, the session to continue and the agent server's port and token.
// Each line Claude prints is sent to the page as a `chat-event`.
use serde_json::json;
use std::{
    collections::HashMap,
    path::PathBuf,
    process::Stdio,
    sync::{Arc, Mutex, atomic::{AtomicU64, Ordering}},
};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::{io::{AsyncBufReadExt, AsyncReadExt, BufReader}, process::Command, sync::oneshot};

/// The name the app's tools have for Claude Code (its tools are called `mcp__app__<tool>`).
const SERVER_NAME: &str = "app";

#[derive(Default)]
pub struct Chats {
    /// Running chats, each with the sender that stops it.
    running: Mutex<HashMap<u64, oneshot::Sender<()>>>,
    next_run: AtomicU64,
}

/// Where Claude Code usually lives. A desktop app does not see the PATH of the user's shell, so these
/// are tried before the PATH.
fn usual_places() -> Vec<PathBuf> {
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from);
    let name = if cfg!(windows) { "claude.exe" } else { "claude" };
    let mut places = Vec::new();
    if let Some(home) = &home {
        places.push(home.join(".local").join("bin").join(name));
        places.push(home.join(".claude").join("local").join(name));
        places.push(home.join(".npm-global").join("bin").join(name));
    }
    if cfg!(not(windows)) {
        places.push(PathBuf::from("/opt/homebrew/bin").join(name));
        places.push(PathBuf::from("/usr/local/bin").join(name));
    }
    if let Some(path) = std::env::var_os("PATH") {
        places.extend(std::env::split_paths(&path).map(|folder| folder.join(name)));
    }
    places
}

fn find_claude() -> Option<PathBuf> {
    usual_places().into_iter().find(|path| path.is_file())
}

/// The folders to add to the PATH of Claude Code, so a `claude` installed with npm finds its `node`.
fn path_for_claude(claude: &PathBuf) -> std::ffi::OsString {
    let mut folders: Vec<PathBuf> = Vec::new();
    folders.extend(claude.parent().map(PathBuf::from));
    if cfg!(not(windows)) {
        folders.push(PathBuf::from("/opt/homebrew/bin"));
        folders.push(PathBuf::from("/usr/local/bin"));
    }
    folders.extend(std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()));
    std::env::join_paths(folders).unwrap_or_default()
}

/// Sends `message` to Claude Code, which can use only the app's tools. `session` continues an earlier
/// chat. Gives the run's id; the output arrives as `chat-event`s:
/// `{ run, kind: "line", line }` for each output line, then `{ run, kind: "end", code, error }`.
/// Fails with "not-found" when Claude Code is not installed.
#[tauri::command]
pub async fn chat_send(
    app: AppHandle,
    chats: State<'_, Arc<Chats>>,
    message: String,
    session: Option<String>,
    system: Option<String>,
    port: u16,
    token: String,
) -> Result<u64, String> {
    let claude = find_claude().ok_or("not-found")?;
    // A folder of its own: Claude Code keeps a chat per folder, and it must not read a project's files.
    let folder = app.path().app_data_dir().map_err(|error| error.to_string())?.join("chat");
    std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;

    let servers = json!({ "mcpServers": { SERVER_NAME: {
        "type": "http",
        "url": format!("http://127.0.0.1:{port}/mcp"),
        "headers": { "Authorization": format!("Bearer {token}") },
    } } });

    let mut command = Command::new(&claude);
    command
        .arg("-p").arg(&message)
        .args(["--output-format", "stream-json", "--verbose", "--include-partial-messages"])
        .arg("--mcp-config").arg(servers.to_string())
        .arg("--strict-mcp-config")
        // No shell, file or web tools: only the app's tools, which ask the user before changing anything.
        .args(["--tools", ""])
        .arg("--allowedTools").arg(format!("mcp__{SERVER_NAME}"))
        .current_dir(&folder)
        .env("PATH", path_for_claude(&claude))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if let Some(session) = session.filter(|session| !session.is_empty()) {
        command.arg("--resume").arg(session);
    }
    if let Some(system) = system.filter(|system| !system.is_empty()) {
        command.arg("--append-system-prompt").arg(system);
    }
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // no console window

    let mut child = command.spawn().map_err(|error| error.to_string())?;
    let stdout = child.stdout.take().ok_or("no output")?;
    let mut stderr = child.stderr.take().ok_or("no error output")?;

    let run = chats.next_run.fetch_add(1, Ordering::SeqCst);
    let (stop_sender, mut stop_receiver) = oneshot::channel();
    chats.running.lock().unwrap().insert(run, stop_sender);
    let chats = chats.inner().clone();

    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        let reading = async {
            while let Ok(Some(line)) = lines.next_line().await {
                let _ = app.emit("chat-event", json!({ "run": run, "kind": "line", "line": line }));
            }
        };
        let stopped = tokio::select! {
            _ = reading => false,
            _ = &mut stop_receiver => true,
        };
        if stopped {
            let _ = child.kill().await;
        }
        let code = child.wait().await.ok().and_then(|status| status.code());
        let mut error = String::new();
        let _ = stderr.read_to_string(&mut error).await;
        chats.running.lock().unwrap().remove(&run);
        let _ = app.emit("chat-event", json!({ "run": run, "kind": "end", "code": code, "stopped": stopped, "error": error.trim() }));
    });
    Ok(run)
}

/// Stops a running chat (the answer is cut off); its `end` event follows.
#[tauri::command]
pub fn chat_cancel(chats: State<'_, Arc<Chats>>, run: u64) {
    if let Some(sender) = chats.running.lock().unwrap().remove(&run) {
        let _ = sender.send(());
    }
}
