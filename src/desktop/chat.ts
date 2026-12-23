import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ChatApi, ChatEvent } from "../core/chat.js";

/** Claude Code through the app's Tauri part (its `chat_*` commands and `chat-event` events). Only for apps that offer tools and keep the chat. */
export const desktopChat: ChatApi = {
  send: ({ message, session, system, port, token }) => invoke<number>("chat_send", { message, session, system, port, token }),
  cancel: (run) => invoke("chat_cancel", { run }),
  onEvent: (handler) => listen<ChatEvent>("chat-event", ({ payload }) => handler(payload)),
};
