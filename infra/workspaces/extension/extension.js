const vscode = require("vscode");
let running; // The TaskExecution started by the Run button.

function activate(context) {
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 1000);
  const show = (text, command, tooltip) => Object.assign(status, { text, command, tooltip }).show();
  const idle = (note = "") => show("$(play) Run" + note, "irep.run", "Save and run the current file (Ctrl+F5)");
  const setRunning = (value) => vscode.commands.executeCommand("setContext", "irep.running", value);

  async function target(uri) {
    if (!uri) {
      let doc = vscode.window.activeTextEditor?.document;
      if (!doc) return void vscode.window.showErrorMessage("Open a file to run it.");
      if (doc.isUntitled) {
        if (!(await doc.save())) return;
        doc = vscode.window.activeTextEditor?.document;
      }
      uri = doc?.uri;
    }
    if (uri?.scheme !== "file") return void vscode.window.showErrorMessage("Save this file in the workspace first.");
    // Save every open file: the program may import the others. Just after the editor has opened, a save can still be
    // under way when saveAll returns, so wait for the result instead of reporting a failure.
    const dirty = () => vscode.workspace.textDocuments.find((d) => d.isDirty && d.uri.toString() === uri.toString());
    const until = Date.now() + 15000;
    await vscode.workspace.saveAll(false);
    while (dirty() && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      await dirty()?.save();
    }
    if (dirty()) return void vscode.window.showErrorMessage("The file could not be saved, so it was not run.");
    return uri;
  }
  async function interpreter(uri) {
    try {
      const ext = vscode.extensions.getExtension("ms-python.python");
      return ext?.isActive ? ext.exports.environments.getActiveEnvironmentPath(uri).path : undefined;
    } catch {
      return undefined;
    }
  }
  async function finished(execution) {
    if (!execution) return;
    const done = new Promise((resolve) => {
      const sub = vscode.tasks.onDidEndTask((e) => {
        if (e.execution === execution) resolve(sub.dispose());
      });
      setTimeout(() => resolve(sub.dispose()), 4000);
    });
    execution.terminate();
    await done;
  }
  async function run(uri, args = "") {
    uri = await target(uri);
    if (!uri) return;
    await finished(running);
    const python = await interpreter(uri);
    const env = python && python.startsWith("/") ? { IREP_PYTHON: python } : {};
    const name = vscode.workspace.asRelativePath(uri);
    const call = args ? ["--args", args, uri.fsPath] : [uri.fsPath];
    const task = new vscode.Task(
      { type: "irep", file: name },
      vscode.TaskScope.Workspace,
      "Run " + name,
      "IREP",
      new vscode.ProcessExecution("/usr/local/bin/irep-run", call, { cwd: "/workspace", env }),
      [],
    );
    task.presentationOptions = {
      reveal: vscode.TaskRevealKind.Always,
      panel: vscode.TaskPanelKind.Dedicated,
      focus: true,
      echo: false,
      clear: true,
      showReuseMessage: false,
    };
    running = await vscode.tasks.executeTask(task);
    await setRunning(true);
    show("$(debug-stop) Stop " + name, "irep.stop", "Stop the running program");
  }

  context.subscriptions.push(
    status,
    vscode.commands.registerCommand("irep.run", (uri) => run(uri instanceof vscode.Uri ? uri : undefined)),
    vscode.commands.registerCommand("irep.runArgs", async (uri) => {
      const value = await vscode.window.showInputBox({
        prompt: "Command-line arguments",
        placeHolder: '--epochs 5 "file name.csv"',
        value: context.workspaceState.get("args", ""),
      });
      if (value === undefined) return;
      await context.workspaceState.update("args", value);
      await run(uri instanceof vscode.Uri ? uri : undefined, value);
    }),
    vscode.commands.registerCommand("irep.stop", () => running?.terminate()),
    vscode.tasks.onDidEndTaskProcess((e) => {
      if (e.execution !== running) return;
      idle(e.exitCode === undefined ? " · stopped" : " · exit " + e.exitCode);
    }),
    vscode.tasks.onDidEndTask((e) => {
      if (e.execution !== running) return;
      running = undefined;
      void setRunning(false);
      if (status.command === "irep.stop") idle(" · stopped");
    }),
  );
  idle();
}
module.exports = { activate };
