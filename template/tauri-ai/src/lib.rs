// The plugins koi-core needs, plus the agent server (desktop only). The app's own code is all TypeScript.
#[cfg(desktop)]
mod mcp;
__CHAT_MOD__
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_os::init());

    // Must come after the fs plugin: it saves and restores the fs plugin's allowed folders.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_persisted_scope::init());

    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_android_fs::init());

    #[cfg(desktop)]
    let builder = builder
        .manage(std::sync::Arc::new(mcp::Bridge::default()))__CHAT_MANAGE__
        .invoke_handler(tauri::generate_handler![mcp::mcp_start, mcp::mcp_stop, mcp::mcp_register, mcp::mcp_result__CHAT_COMMANDS__]);

    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
