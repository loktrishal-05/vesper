![Brassline — Voice in. Work done.](docs/brassline/hero.svg)

# Brassline

**A voice-first desktop assistant with Quick and Mission modes.** Speak or type from a compact command bar. Brassline can navigate visible apps, work through a task, and tell you what it checked before calling it complete. You choose the model, and **Stop** stays within reach.

[Watch the demo](#demo) · [See the interface](#interface) · [Install](#download) · [System design](#system-design) · [Compare](#comparison)

## Demo

[![A sample report showing two entries and a total of 42 after the workflow saved a draft](docs/brassline/demo-poster.png)](docs/brassline/daily-report.mp4)

**[Watch the daily report workflow · MP4](docs/brassline/daily-report.mp4)**

Brassline hears “Run workflow daily report,” selects **Include totals**, previews the report, saves a draft, and checks for **Draft saved**. The clip uses actual frames from an isolated Electron run, synthetic speech transcribed by local Whisper, and a sample editor with a review fixture. Playback is paced for readability. No microphone, hosted model or personal desktop was used.

## Interface

| Command bar                                                                                  | Approval settings                                                                   |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| ![Brassline command bar showing a reply to a sample budget question](docs/brassline/bar.png) | ![Brassline settings with the review choices visible](docs/brassline/approvals.png) |
| Keep the assistant close without replacing your workspace.                                   | Decide when the assistant should pause for review.                                  |

The new interface uses a graphite surface, ivory labels, brass accents and a segmented listening meter. These are screenshots of the app with sample data.

![Brassline welcome screen with a progress scale and brass controls](docs/brassline/setup.png)

## Download

**Private repository. No tested installer is published.** Start from source or follow the [Windows packaging guide](docs/install-windows.md). The [private Releases page](https://github.com/loktrishal-05/opensky/releases) is the place to check for a future installer.

### Build from source

Use Git and Node.js 24. Sign in to GitHub with an account that has access to the private repository. On Linux, configure the [desktop tools](docs/linux.md) first.

```sh
git clone https://github.com/loktrishal-05/opensky.git brassline
cd brassline
node scripts/check-lockfile.js
npm ci --ignore-scripts
npm start
```

### Package on Windows

On a Windows x64 build machine with Visual Studio C++ Build Tools, the Windows SDK and CMake, run these from the checkout:

```powershell
npm run dist
```

The package command builds and verifies the native components. Packaging has not been confirmed on the current private revision. Brassline keeps the legacy `Opensky` package and profile identifiers. Installing at the default location can replace an existing Opensky installation and reuse its settings.

### Install a verified Windows package

Once a verified private installer exists, compare its SHA-256 with the checksum supplied for that build. Double-click the verified Setup `.exe`, or run this from the source checkout:

```powershell
npm run install:windows -- -Installer '.\dist\Opensky-0.9.11-win-x64-Setup.exe' -Sha256 '<published-sha256>'
```

Updates to this private build are manual. Upstream Opensky downloads are a separate product.

## Your first task

1. Open the bar using the system tray or menu, or the shortcut shown in **Settings → Shortcut**.
2. In setup, choose **Decide later** to try a local command, or configure **Your AI** for requests that need screen reasoning.
3. Type `label Hello` to put a temporary mark on the screen, or `open calculator` to open a supported app. With local speech configured, you can say the same commands.
4. Choose **Quick** for a short request or **Mission** for a goal with several steps. Use **Stop** to end active work, **Close** to hide the idle bar, or **Quit Brassline** to exit.

### Local commands

| Try                         | Result                                                                             |
| --------------------------- | ---------------------------------------------------------------------------------- |
| `scroll down`               | Scroll the current view without a model call.                                      |
| `open downloads`            | Open the Downloads folder.                                                         |
| `show numbers`              | Label eligible controls on supported desktops; choosing one still requires review. |
| `run workflow daily report` | Replay a workflow you have already saved under that name.                          |

See [the complete command and workflow reference](docs/commands.md).

## System design

```mermaid
flowchart LR
    U["Voice or typed request"] --> R["Electron bar"]
    R -->|"Sandboxed preload IPC"| M["Main process"]
    M --> C{"Built-in or workflow?"}
    C -->|"Yes"| L["Local command or replay"]
    C -->|"No"| P["Selected model connection"]
    P --> G["Validate actions and current target"]
    L --> G
    G --> A{"Approval required?"}
    A -->|"Yes"| V["Separate trusted review"]
    V -->|"Allowed"| D["Desktop driver"]
    A -->|"No"| D
    D --> O["Observe the result"]
    O --> M
```

| Layer              | Responsibility                                                                          | Entry point                                                         |
| ------------------ | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| UI and IPC         | Bar, setup, settings and narrow window-specific bridges                                 | [bar](app/bar.js), [setup](app/setup.js), [preload](app/preload.js) |
| Task controller    | Request routing, provider sessions, audio and capture lifecycles, cancellation          | [main process](app/main.js), [local commands](app/commands.js)      |
| Action policy      | Validate the whole batch, match the target and focus, handle approvals and cancellation | [guard](app/controls/guard.js), [review](app/controls/review.js)    |
| Driver             | Screen capture and controls for Windows, macOS and supported Linux desktops             | [native](app/native.js), [Linux](app/linux.js)                      |
| Mission and replay | Track the goal, require fresh completion evidence, or replay stored local steps         | [Mission](app/mission.js), [workflows](app/workflows.js)            |

### Request workflow

- **Voice → text:** When local speech is enabled, Whisper transcribes the command on this computer. Local commands and saved workflows can run without sending anything to a model.
- **Observation → action:** For other requests, the configured provider receives the request and whatever screen data its mode requires. The app validates proposed desktop actions before dispatch and rechecks focus and target around input.
- **Approval → execution:** Actions that require approval use a separate trusted review. A model reply cannot approve an action. Stop, denied approval or an invalid target can end the run.
- **Quick → Mission:** Quick uses a shorter interaction loop. Mission tracks the goal, can correct a rejected plan within limits, and requires a fresh observation with evidence before accepting a completion claim.

Read the [product guide](PRODUCT.md) and [security and privacy details](SECURITY.md) for platform and provider differences.

## Choose a connection

| Connection                  | Use it for                                                                                                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Built-in commands           | Local navigation and saved workflows without a model or account.                                                                        |
| On-device speech and vision | Local transcription and, on supported builds, local vision after the model download.                                                    |
| Compatible server           | An OpenAI-compatible endpoint and a vision model with native tool calls.                                                                |
| Connected provider          | Optional account or API-backed models, including the ChatGPT/Codex and Antigravity connectors. Access and costs depend on the provider. |

**Another computer:** install Brassline separately on each desktop, or have one computer host a compatible model and point the other copy at that private network endpoint in **Your AI → Connect your own server**. A network model server receives requests from the desktop running Brassline. There is no phone relay, desktop takeover from another computer, or cross-device preference sync.

## Comparison

|                  | Brassline                                                                      | Upstream Opensky                                                             | OpenAI Skydive                                                          |
| ---------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Distribution     | Private MIT-licensed source fork; installer pending                            | Public MIT-licensed project; upstream downloads for Mac, Windows and Linux   | Feature in the ChatGPT desktop app on supported Mac and Windows systems |
| Task style       | Voice or text, Quick and Mission modes, local workflow replay                  | Voice or text, desktop actions and local workflow replay                     | Real-time voice or text with mid-task steering and screen annotations   |
| Model choice     | Supported cloud connections, compatible APIs or local vision                   | Supported cloud connections, compatible APIs or local vision                 | Models and speeds available through eligible ChatGPT plans              |
| Voice and screen | Local Whisper with request-based screenshots, or supported live provider modes | Local transcription and request-based screenshots, plus supported live modes | Live screen video and microphone audio in voice mode                    |
| Review and stop  | Separate review for mandatory actions; Stop and target checks                  | Local approval and takeover checks                                           | User takeover, Stop and review for certain actions                      |

Sources: [upstream Opensky](https://github.com/saadkamal/opensky), [OpenAI’s Skydive announcement](https://openai.com/index/meet-skydive/), and [Skydive access and controls](https://learn.chatgpt.com/docs/features/skydive). The demo is a workflow illustration; there are no matched speed or accuracy results across the three products.

## Development

```sh
npm run check
npm run smoke
```

The smoke test uses an isolated profile and synthetic screen data. See [contributor commands](CONTRIBUTING.md), [design rules](DESIGN.md), and [desktop test scenarios](docs/desktop-benchmarks.md).

## Credits

Brassline is a private fork of [Opensky](https://github.com/saadkamal/opensky) by Saad Kamal and the Opensky contributors. The upstream project, its public releases and its [translated guides](docs/languages/README.md) remain available separately. This repository retains the original copyright notice and [MIT license](LICENSE).
