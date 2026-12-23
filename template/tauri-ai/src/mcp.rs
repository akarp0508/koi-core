// A generic MCP server for agents, desktop only. It knows nothing about the app: the web page
// registers the tools, and answers every call (the page runs the tool's TypeScript).
use rmcp::{
    ErrorData as McpError, RoleServer, ServerHandler,
    model::*,
    service::RequestContext,
    transport::streamable_http_server::{
        StreamableHttpServerConfig, StreamableHttpService, session::local::LocalSessionManager,
    },
};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, atomic::{AtomicU64, Ordering}},
    time::Duration,
};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::oneshot;

// A call may wait for the user's approval (up to 5 minutes), so wait a little longer than that.
const PAGE_ANSWER_TIMEOUT: Duration = Duration::from_secs(6 * 60);

/// What the page and the server share.
#[derive(Default)]
pub struct Bridge {
    /// The tools the page registered: [{ name, description, inputSchema }].
    tools: Mutex<Vec<Value>>,
    /// Calls waiting for the page's answer, by call id.
    pending: Mutex<HashMap<u64, oneshot::Sender<Value>>>,
    next_call: AtomicU64,
    /// Stops the running server.
    shutdown: Mutex<Option<oneshot::Sender<()>>>,
}

/// What the app is, for agents: handed to every agent that connects (MCP's `instructions`).
type About = Option<String>;

#[derive(Clone)]
struct PageTools {
    app: AppHandle,
    bridge: Arc<Bridge>,
    about: About,
}

impl ServerHandler for PageTools {
    fn get_info(&self) -> ServerConfig {
        let config = ServerConfig::new(ServerCapabilities::builder().enable_tools().build());
        match &self.about {
            Some(about) => config.with_instructions(about.clone()),
            None => config,
        }
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, McpError> {
        let tools = self.bridge.tools.lock().unwrap().iter().map(|tool| {
            let schema = tool["inputSchema"].as_object().cloned().unwrap_or_default();
            Tool::new(
                tool["name"].as_str().unwrap_or("unnamed").to_string(),
                tool["description"].as_str().unwrap_or("").to_string(),
                Arc::new(schema),
            )
        }).collect::<Vec<_>>();
        Ok(ListToolsResult::with_all_items(tools))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, McpError> {
        let id = self.bridge.next_call.fetch_add(1, Ordering::SeqCst);
        let (sender, receiver) = oneshot::channel();
        self.bridge.pending.lock().unwrap().insert(id, sender);
        self.app
            .emit("mcp-call", json!({ "id": id, "name": request.name, "arguments": request.arguments }))
            .map_err(|error| McpError::internal_error(error.to_string(), None))?;
        // The page answers { ok: true, text } or { ok: false, error }.
        let failure = match tokio::time::timeout(PAGE_ANSWER_TIMEOUT, receiver).await {
            Ok(Ok(answer)) if answer["ok"] == true => {
                let text = answer["text"].as_str().unwrap_or("").to_string();
                return Ok(CallToolResult::success(vec![ContentBlock::text(text)]).into());
            }
            Ok(Ok(answer)) => answer["error"].as_str().unwrap_or("The tool failed.").to_string(),
            _ => "The app did not answer in time.".to_string(),
        };
        self.bridge.pending.lock().unwrap().remove(&id);
        Ok(CallToolResult::error(vec![ContentBlock::text(failure)]).into())
    }
}

/// Starts the server on 127.0.0.1:`port`. Only requests with `Authorization: Bearer <token>` get through.
/// Fails (with the reason) if the port is taken.
#[tauri::command]
pub async fn mcp_start(app: AppHandle, bridge: State<'_, Arc<Bridge>>, port: u16, token: String, about: Option<String>) -> Result<(), String> {
    let bridge = bridge.inner().clone();
    stop(&bridge);

    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await.map_err(|error| error.to_string())?;
    let service = {
        let bridge = bridge.clone();
        StreamableHttpService::new(
            move || Ok(PageTools { app: app.clone(), bridge: bridge.clone(), about: about.clone() }),
            Arc::new(LocalSessionManager::default()),
            StreamableHttpServerConfig::default(),
        )
    };
    let expected = format!("Bearer {token}");
    let guard = axum::middleware::from_fn(move |request: axum::extract::Request, next: axum::middleware::Next| {
        let allowed = request.headers().get("authorization").and_then(|value| value.to_str().ok()) == Some(expected.as_str());
        async move {
            if allowed { next.run(request).await } else { axum::http::StatusCode::UNAUTHORIZED.into_response() }
        }
    });
    let router = axum::Router::new().nest_service("/mcp", service).layer(guard);

    let (stop_sender, stop_receiver) = oneshot::channel();
    *bridge.shutdown.lock().unwrap() = Some(stop_sender);
    tauri::async_runtime::spawn(async move {
        let _ = axum::serve(listener, router)
            .with_graceful_shutdown(async { let _ = stop_receiver.await; })
            .await;
    });
    Ok(())
}

use axum::response::IntoResponse;

fn stop(bridge: &Bridge) {
    if let Some(sender) = bridge.shutdown.lock().unwrap().take() {
        let _ = sender.send(());
    }
    // Calls still waiting get no answer, so their agents are not left hanging.
    bridge.pending.lock().unwrap().clear();
}

#[tauri::command]
pub fn mcp_stop(bridge: State<'_, Arc<Bridge>>) {
    stop(&bridge);
}

/// Replaces the tool list agents see.
#[tauri::command]
pub fn mcp_register(bridge: State<'_, Arc<Bridge>>, tools: Vec<Value>) {
    *bridge.tools.lock().unwrap() = tools;
}

/// The page's answer to an `mcp-call` event.
#[tauri::command]
pub fn mcp_result(bridge: State<'_, Arc<Bridge>>, id: u64, result: Value) {
    if let Some(sender) = bridge.pending.lock().unwrap().remove(&id) {
        let _ = sender.send(result);
    }
}
