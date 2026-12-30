// Windows: test the already-onboarded path in a disposable profile.
const { app, BrowserWindow, globalShortcut } = require("electron");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { setTimeout: wait } = require("node:timers/promises");
const fs = require("node:fs");
const path = require("node:path");
const profile = process.argv[2];
if (process.platform !== "win32" || !profile || fs.readdirSync(profile).length)
  throw Error("Use node scripts/run-window.js check-bar-start on Windows.");
app.setPath("userData", profile);
app.setLoginItemSettings = () => {};
const shortcut = "Control+Alt+O";
app.on("browser-window-created", (_, window) => {
  window.webContents.on("did-fail-load", (_, code) =>
    console.error("Load failed", code),
  );
  window.webContents.on("render-process-gone", (_, info) =>
    console.error("Renderer stopped", info.reason),
  );
});
fs.writeFileSync(
  path.join(profile, "preferences.json"),
  JSON.stringify({
    onboarded: true,
    voice: false,
    autoListen: false,
    automaticUpdates: false,
    provider: "here",
    shortcut,
  }),
);
require("../app/main");
app
  .whenReady()
  .then(async () => {
    const deadline = Date.now() + 40000;
    while (Date.now() < deadline) {
      const bar = BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().endsWith("/bar.html"),
      );
      if (bar?.isVisible() && !bar.webContents.isLoading()) {
        const run = (script) => bar.webContents.executeJavaScript(script);
        const ready = await run(
          'typeof finish === "function" && !!document.getElementById("prompt")',
        );
        if (ready && globalShortcut.isRegistered(shortcut)) {
          console.log("Onboarded bar loaded and Ctrl+Alt+O registered.");
          const visible = () =>
            BrowserWindow.getAllWindows().filter(
              (win) =>
                !win.isDestroyed() &&
                win.webContents.getURL().endsWith("/bar.html"),
            );
          assert.equal(visible().length, 1);
          const launch = () =>
            spawn(process.execPath, [app.getAppPath()], {
              cwd: app.getAppPath(),
              env: { ...process.env, ELECTRON_RUN_AS_NODE: "" },
              stdio: "ignore",
              windowsHide: true,
            });
          const launched = [launch(), launch()];
          try {
            await Promise.all(
              launched.map(
                (child) =>
                  new Promise((resolve, reject) => {
                    child.once("error", reject);
                    child.once("exit", resolve);
                    setTimeout(
                      () => reject(Error("A repeated launch stayed open")),
                      5000,
                    ).unref();
                  }),
              ),
            );
          } finally {
            for (const child of launched) child.kill();
          }
          await wait(250);
          assert.equal(visible().length, 1, "One bar after repeated launches");
          console.log("Repeated launches exited and left one bar.");
          const close = '$("close-bar")';
          await run(`${close}.focus()`);
          for (
            let i = 0;
            i < 20 && (await run(`${close}.offsetWidth`)) < 30;
            i++
          )
            await wait(50);
          assert.deepEqual(
            await run(
              `[${close}.ariaLabel, ${close}.offsetWidth, panel.offsetWidth, panel.offsetHeight]`,
            ),
            ["Close", 30, 240, 42],
          );
          const hidden = new Promise((resolve) => bar.once("hide", resolve));
          await run(`${close}.click()`);
          await hidden;
          assert.equal(bar.isVisible(), false);
          app.emit("second-instance", {}, ["opensky"], profile, {
            waylandOnly: false,
          });
          assert.equal(bar.isVisible(), true);
          console.log(
            "Close hides the idle bar and a second launch reopens it.",
          );
          return app.quit();
        }
      }
      await wait(100);
    }
    console.error("The bar or shortcut was unavailable.", {
      registered: globalShortcut.isRegistered(shortcut),
      windows: BrowserWindow.getAllWindows().map((win) => ({
        bar: win.webContents.getURL().endsWith("/bar.html"),
        visible: win.isVisible(),
        loading: win.webContents.isLoading(),
      })),
    });
    app.exit(1);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
