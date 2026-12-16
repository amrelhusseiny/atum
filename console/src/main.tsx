import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

// If the page was opened with credentials embedded in the URL
// (http://user:pass@host/), relative fetch() calls inherit them and the
// browser refuses to build the request. Strip them from the address bar; the
// browser keeps sending the Authorization header on its own.
if (window.location.href.includes("@")) {
  window.history.replaceState(null, "", window.location.href.replace(/\/\/[^@/]*@/, "//"));
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Register the service worker, so the console can be installed and works
// offline for the interface.
if ("serviceWorker" in navigator) {
  // The first controller is the install, not an update. Later controller
  // changes mean a new shell is ready, so offer a reload instead of silently
  // replacing data under an open form.
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController) {
      hadController = true;
      return;
    }
    window.dispatchEvent(new Event("atum-console-update"));
  });

  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      .catch(() => {
        // Not fatal - the console just will not be installable.
      });
  });
}
