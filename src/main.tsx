import { render } from "@solidjs/web";
import App from "./app/App";
import { installDebugHook } from "./state/debug";
import "./styles/tokens.css";
import "./styles/app.css";

const root = document.getElementById("app");
if (!root) throw new Error("Missing #app mount point");

render(() => <App />, root);
installDebugHook();
