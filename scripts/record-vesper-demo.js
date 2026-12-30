// Record two Vesper-owned windows, continuously. Never acquire the desktop,
// microphone, system clipboard, or a real provider. Run with scripts/start.js.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { setTimeout: wait } = require("node:timers/promises");
const {
  app,
  BrowserWindow,
  desktopCapturer,
  session,
  shell,
} = require("electron");

const output = process.argv[2];
if (process.platform !== "win32" || !output)
  throw Error("Supply an output MP4 path on Windows.");
const url = "https://fieldnotes.invalid/";
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-recording-"));
app.setPath("userData", profile);
app.setVersion(require("../package.json").version);
app.getPreferredSystemLanguages = () => ["en-US"];
app.commandLine.appendSwitch("force-device-scale-factor", "1");
for (const name of Object.keys(process.env)) {
  if (/(?:_API_KEY|^OPENSKY_|^HYPRLAND_INSTANCE_SIGNATURE$)/.test(name))
    delete process.env[name];
}
fs.writeFileSync(
  path.join(profile, "preferences.json"),
  JSON.stringify({
    onboarded: true,
    voice: false,
    autoListen: false,
    automaticUpdates: false,
    provider: "here",
  }),
);

const denied = () => {
  throw Error("The recording cannot use the real desktop or network.");
};
global.fetch = shell.openExternal = desktopCapturer.getSources = denied;
const driver = require("../app/native");
Object.assign(driver, {
  screenshot: denied,
  click: denied,
  type: denied,
  press: denied,
  move: denied,
  focus: () => false,
  clicks: () => 0,
  strokes: () => 0,
  typing: () => false,
  pressing: () => false,
  beginInput: () => {},
  enterHeld: () => false,
});
let site;
const wheels = [];
driver.scroll = async (delta) => {
  assert.equal(site?.webContents.getURL(), url);
  wheels.push(delta);
  // Deliver a genuine Chromium wheel event inside the fixture window only.
  site.webContents.sendInputEvent({
    type: "mouseWheel",
    x: 420,
    y: 340,
    deltaX: 0,
    deltaY: -delta,
    canScroll: true,
  });
};

const fixture = `<!doctype html><meta charset="utf-8"><title>Fieldnotes</title>
<style>
  * { box-sizing:border-box }
  html { font: 18px/1.5 system-ui; color:#0c2130; background:#e6eef2 }
  body { margin:0 }
  header { position:sticky; top:0; display:flex; justify-content:space-between; padding:18px 40px; background:#e6eef2; border-bottom:1px solid #9aaebc; font-weight:650 }
  section { min-height:515px; padding:58px 80px; border-bottom:1px solid #9aaebc }
  section:nth-child(2) { background:#bcd4e2 }
  section:nth-child(3) { background:#d2e3dd }
  h1, h2 { font: 62px/1.05 Georgia, serif; margin:8px 0 18px }
  p { max-width:42ch }
  .tag { font-size:14px; font-weight:700; letter-spacing:.15em }
  .note { padding-top:22px; color:#36566c }
</style>
<header><span>FIELDNOTES</span><span>Sample reading list</span></header>
<main>
  <section><span class="tag">01 / ARRIVAL</span><h1>A day by the water</h1><p>A sample guide to the harbor, the old ferry terminal, and the walking paths along the south shore.</p><p class="note">Start here · Reading time 4 minutes</p></section>
  <section><span class="tag">02 / ROUTE</span><h2>The harbor trail</h2><p>Start at the ferry terminal and follow the blue trail markers to the old lighthouse. The walk takes forty minutes.</p><p class="note">Waypoint · Lighthouse lookout</p></section>
  <section><span class="tag">03 / DEPARTURE</span><h2>Before you leave</h2><p>Bring a water bottle and a light layer. You can return along the shore path or take the ferry.</p></section>
</main>`;

const partition = session.fromPartition;
session.fromPartition = function (...args) {
  const isolated = partition.apply(this, args);
  isolated.protocol.handle("https", (request) =>
    request.url === url
      ? new Response(fixture, {
          headers: { "content-type": "text/html; charset=UTF-8" },
        })
      : new Response(null, { status: 404 }),
  );
  return isolated;
};

require("../app/main");

async function until(check, description) {
  const end = performance.now() + 6000;
  while (performance.now() < end) {
    const value = await check();
    if (value) return value;
    await wait(40);
  }
  throw Error("Timed out waiting for " + description);
}

const backdrop = `<!doctype html><meta charset="utf-8"><style>
  * { box-sizing:border-box }
  body { margin:0; background:#0c1520 }
  canvas { display:block }
</style><canvas width="1280" height="720"></canvas><script>
  const canvas = document.querySelector("canvas");
  const context = canvas.getContext("2d");
  async function image(data) {
    if (!data) return null;
    const picture = new Image();
    picture.src = data;
    await picture.decode();
    return picture;
  }
  async function compose(bar, site, commandText) {
    const [command, page] = await Promise.all([image(bar), image(site)]);
    context.fillStyle = "#0c1520";
    context.fillRect(0, 0, 1280, 720);
    context.fillStyle = "#142436";
    context.fillRect(32, 103, 1216, 593);
    context.font = "600 27px system-ui";
    context.fillStyle = "#f4f9ff";
    context.fillText("Vesper", 33, 63);
    context.font = "15px system-ui";
    context.fillStyle = "#a0bddd";
    context.fillText("LIVE WINDOW CAPTURE  /  LOCAL NAVIGATION", 155, 61);
    context.fillStyle = "#e6eef2";
    context.font = "17px Consolas, monospace";
    context.textAlign = "right";
    context.fillText(commandText, 1248, 61);
    context.textAlign = "start";
    if (page) {
      context.drawImage(page, 48, 123, 1184, 557);
    } else {
      context.fillStyle = "#e6eef2";
      context.fillRect(48, 123, 1184, 557);
      context.fillStyle = "#23394c";
      context.font = "31px Georgia";
      context.textAlign = "center";
      context.fillText("Waiting for Vesper to open the sample site", 640, 428);
      context.textAlign = "start";
    }
    if (command) {
      const w = command.width * 1.4;
      context.drawImage(command, (1280 - w) / 2, 134, w, command.height * 1.4);
    }
  }
</script>`;

async function record(bar) {
  const stage = new BrowserWindow({
    width: 1280,
    height: 720,
    useContentSize: true,
    enableLargerThanScreen: true,
    show: false,
    webPreferences: {
      offscreen: true,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  const encoder = spawn(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "image2pipe",
      "-framerate",
      "20",
      "-vcodec",
      "png",
      "-i",
      "pipe:0",
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "20",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      output,
    ],
    { stdio: ["pipe", "ignore", "inherit"], windowsHide: true },
  );
  const exited = once(encoder, "exit");
  encoder.stdin.on("error", () => {});
  const run = (code) => bar.webContents.executeJavaScript(code);
  let finished = false;
  let commandText = "";
  async function commands() {
    const submit = async (text) => {
      await run(
        "closeSettings();closeSheet();show('idle');input.value='';refresh()",
      );
      for (let size = 1; size <= text.length; size++) {
        commandText = text.slice(0, size);
        await run(`input.value=${JSON.stringify(commandText)};refresh()`);
        await wait(39);
      }
      await wait(420);
      await run('$("command").requestSubmit()');
    };
    await wait(850);
    await submit("open browser " + url);
    site = await until(
      () =>
        BrowserWindow.getAllWindows().find(
          (win) => win.webContents.getURL() === url && win.isVisible(),
        ),
      "the sample site",
    );
    site.setContentSize(1184, 557);
    await require("./browser-fixture").waitForFixturePaint(site.webContents);
    const position = () => site.webContents.executeJavaScript("scrollY");
    await wait(1100);
    await submit("scroll down 520");
    const bottom = await until(async () => {
      const value = await position();
      return value > 300 && value;
    }, "the trail to scroll into view");
    await wait(1500);
    await submit("scroll up 520");
    await until(
      async () => (await position()) < bottom - 250,
      "the top of the article",
    );
    assert.deepEqual(wheels, [520, -520]);
    await wait(1800);
  }
  try {
    await stage.loadURL(
      "data:text/html;charset=UTF-8," + encodeURIComponent(backdrop),
    );
    const outcome = commands().finally(() => {
      finished = true;
    });
    outcome.catch(() => {});
    const start = performance.now();
    let number = 0;
    while (!finished && performance.now() - start < 21000) {
      const [command, page] = await Promise.all([
        bar.webContents.capturePage(),
        site?.webContents.capturePage(),
      ]);
      await stage.webContents.executeJavaScript(
        `compose(${JSON.stringify(command.toDataURL())}, ${JSON.stringify(page?.toDataURL() ?? "")}, ${JSON.stringify(commandText)})`,
      );
      const image = await stage.webContents.capturePage();
      assert(!image.isEmpty());
      const frames = Math.max(
        1,
        Math.floor((performance.now() - start) / 50) - number,
      );
      const png = image.toPNG();
      for (let n = 0; n < frames; n++) {
        assert.equal(encoder.exitCode, null, "FFmpeg stopped recording");
        if (!encoder.stdin.write(png)) await once(encoder.stdin, "drain");
        number++;
      }
      await wait(Math.max(0, start + number * 50 - performance.now()));
    }
    await outcome;
    encoder.stdin.end();
    const [code] = await exited;
    assert.equal(code, 0);
    console.log(
      `Recorded ${number} frames; Vesper opened the site and scrolled it both ways.`,
    );
  } finally {
    encoder.stdin.destroy();
    if (encoder.exitCode === null) encoder.kill();
    stage.destroy();
  }
}

app.whenReady().then(async () => {
  try {
    const bar = await until(
      () =>
        BrowserWindow.getAllWindows().find(
          (win) =>
            win.isVisible() &&
            !win.webContents.isLoading() &&
            win.webContents.getURL().endsWith("/bar.html"),
        ),
      "Vesper's command bar",
    );
    await record(bar);
    app.exit();
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
