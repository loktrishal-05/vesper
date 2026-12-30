// Capture the real saved-workflow implementation in an offscreen report
// editor. The fixture driver sends input only to that Chromium document.
// Run through scripts/start.js so Windows keeps Electron's output pipe open.
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { reportTask } = require("./report-task");

const output = process.argv[2];
const whisper = process.argv[3] && path.resolve(process.argv[3]);
if (!output) throw Error("Supply an output directory.");
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "brassline-demo-"));
app.setPath("userData", directory);
app.commandLine.appendSwitch("force-device-scale-factor", "1");
app.dock?.hide();

const heading = {
  ready: "Request · Run workflow daily report",
  totals: "01 · Include totals",
  preview: "02 · Preview the report",
  save: "03 · Save and verify the draft",
};

async function run() {
  const window = new BrowserWindow({
    show: false,
    width: 960,
    height: 540,
    useContentSize: true,
    webPreferences: {
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  try {
    const html = `<!doctype html><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
      <title>Brassline · Workflow demo</title>
      <style>
        * { box-sizing: border-box; }
        html { background: #211b17; padding: 134px 80px 60px; }
        html::before, html::after { position: absolute; left: 80px; }
        html::before { content: "BRASSLINE / WORKFLOW DEMO"; top: 45px; color: #f3ca8e; font: 650 16px system-ui; letter-spacing: .12em; }
        html::after { content: attr(data-stage); top: 78px; color: #fff7e8; font: 500 24px system-ui; }
        body { margin: 0; min-height: 270px; padding: 42px; color: #271c14; background: #f5e9d4; font: 22px/1.5 system-ui; }
        h1 { font-size: 38px; margin: 0; }
        p { font-variant-numeric: tabular-nums; }
        label { display: inline-flex; align-items: center; gap: 10px; margin-right: 16px; }
        input { accent-color: #8b522e; }
        button { font: inherit; border: 0; padding: 10px 18px; background: #271c14; color: #fff7e8; }
        button:disabled { background: #26534b; }
      </style><body></body>`;
    await window.loadURL("data:text/html," + encodeURIComponent(html));
    fs.mkdirSync(output, { recursive: true });
    await reportTask(window.webContents, directory, whisper, async (stage) => {
      await window.webContents.executeJavaScript(
        `document.documentElement.dataset.stage = ${JSON.stringify(heading[stage])};
        new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
      );
      const image = await window.webContents.capturePage();
      if (image.isEmpty()) throw Error("Empty demo frame: " + stage);
      fs.writeFileSync(path.join(output, `${stage}.png`), image.toPNG());
    });
  } finally {
    window.destroy();
  }
}

app.whenReady().then(
  async () => {
    try {
      await run();
      app.exit();
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  },
  (error) => {
    console.error(error);
    app.exit(1);
  },
);
