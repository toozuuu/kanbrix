import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { installBrowserTranslateSafety } from "./lib/browserTranslateSafe";
import "./index.css";

installBrowserTranslateSafety();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
