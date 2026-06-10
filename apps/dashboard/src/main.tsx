import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import "./styles.css";
import "./visual-polish.css";
import "./visual-materiality.css";

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("CK_DASHBOARD_ROOT_MISSING");
}

createRoot(rootElement).render(<App />);
