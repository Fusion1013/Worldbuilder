import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "leaflet/dist/leaflet.css";
import "./styles.css";
import { App } from "./App.tsx";
import { PlayerApp } from "./player/PlayerApp.tsx";

// the player window (opened from the GM's Players menu) runs its own small app
const isPlayer = new URLSearchParams(location.search).has("player");
createRoot(document.getElementById("root")!).render(<StrictMode>{isPlayer ? <PlayerApp /> : <App />}</StrictMode>);
