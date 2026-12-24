import { test } from "node:test";
import assert from "node:assert/strict";
(globalThis as any).window ??= { document: { hasFocus: () => true } };
(globalThis as any).document ??= (globalThis as any).window.document;
const { clearToasts, pushToast, toastList } = await import("./toasts.ts");
const said = () => toastList().map((t) => `${t.kind}:${t.text}${t.undo ? ` [${t.undo}]` : ""}`);

test("a new message takes the place of the last, and an error stays", () => {
  clearToasts();
  pushToast({ text: "Set a", kind: "info", undo: "Set a" }, 0);
  pushToast({ text: "Couldn't save", kind: "error" }, 1000);
  pushToast({ text: "Set b", kind: "info", undo: "Set b" }, 2000);
  assert.deepEqual(said(), ["error:Couldn't save", "info:Set b [Set b]"]);
  pushToast({ text: "Couldn't save", kind: "error" }, 3000);   // said again: once
  assert.deepEqual(said(), ["info:Set b [Set b]", "error:Couldn't save"]);
});

test("what to do next, said right after an edit, keeps the edit's Undo; later it doesn't", () => {
  clearToasts();
  pushToast({ text: "Place Village 1", kind: "info", undo: "Place Village 1" }, 0);
  pushToast({ text: "Placed Village 1. Keep clicking for more.", kind: "info" }, 20);
  assert.deepEqual(said(), ["info:Placed Village 1. Keep clicking for more. [Place Village 1]"]);
  pushToast({ text: "Saved the layout", kind: "info" }, 5000);
  assert.deepEqual(said(), ["info:Saved the layout"]);
  pushToast(null);
  assert.deepEqual(said(), []);
});
