import React from "react";
import ReactDOM from "react-dom/client";
import StartShell from "./StartShell";
import { ensureLangLoaded, getLang } from "./lib/i18n";
import "./index.css";

const renderApp = () => {
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <StartShell />
    </React.StrictMode>
  );
};

// Zero Vietnamese bytes for English readers; zero English flash for Vietnamese readers.
if (getLang() === "vi") {
  void ensureLangLoaded("vi").finally(renderApp);
} else {
  renderApp();
}

// After a deploy, an open tab may ask for a code chunk the new site no longer has: reload once
// to pick up the new version instead of leaving a broken screen.
window.addEventListener("vite:preloadError", (event) => {
  const KEY = "agentp.reloadedForUpdate";
  try {
    if (sessionStorage.getItem(KEY)) return;
    sessionStorage.setItem(KEY, "1");
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});
window.addEventListener("load", () => {
  try {
    sessionStorage.removeItem("agentp.reloadedForUpdate");
  } catch {
    // ignore
  }
});

// Offline support on the published site: the app's own files are kept so it opens without a network.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL })
      .catch(() => undefined);
  });
}
