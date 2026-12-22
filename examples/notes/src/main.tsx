import React from "react";
import ReactDOM from "react-dom/client";
import "koi-ui/style.css";
import { App } from "./App";
import { KoiApp } from "./data";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <KoiApp>
      <App />
    </KoiApp>
  </React.StrictMode>,
);
