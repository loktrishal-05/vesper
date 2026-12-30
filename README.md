# Vesper

**Give your desktop a direction.** Speak or type from a compact command bar. Vesper navigates visible apps, works through a goal, and tells you what it checked before calling it complete.

![Vesper — Give your desktop a direction. A smoked-glass lens framed by cold silver.](docs/vesper/banner.png)

[Watch the demo](#demo) · [See the interface](#interface) · [Install](#download) · [System design](#system-design) · [Connect devices](#connect-another-device) · [Compare](#comparison)

## Demo

[![Screen recording: Vesper opens the Fieldnotes page, scrolls to the harbor trail, then returns to the top](docs/vesper/navigation-demo.gif)](docs/vesper/navigation-demo.mp4)

**[Watch the full screen recording (MP4)](docs/vesper/navigation-demo.mp4)** · [Download the MP4](https://github.com/loktrishal-05/vesper/raw/refs/heads/main/docs/vesper/navigation-demo.mp4)

This is a continuous recording of the running app. Watch the commands enter Vesper’s bar, open the sample site, scroll down to **The harbor trail**, then return to **A day by the water**. The recording is silent. It captures the Vesper and sample browser windows; the wheel input is confined to that browser. No model, microphone, external website or personal desktop was used.

## Interface

| Command bar                                                                            | Approval settings                                                             |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| ![Vesper command bar showing a reply to a sample budget question](docs/vesper/bar.png) | ![Vesper settings with the review choices visible](docs/vesper/approvals.png) |
| Keep the assistant close without replacing your workspace.                             | Decide when the assistant should pause for review.                            |

The command bar and settings use blue-black surfaces and silver lettering, with glacial cyan reserved for active signals. The cinematic lens appears on the first-run screen. These are screenshots of the app with sample data.

![Vesper setup with the cinematic lens, welcome instructions and a compact sample command](docs/vesper/setup.png)

## Download

**Private repository. No tested installer is published.** Start from source or follow the [Windows packaging guide](docs/install-windows.md). The [private Releases page](https://github.com/loktrishal-05/vesper/releases) is the place to check for a future installer.

### Build from source

Use Git and Node.js 24. Sign in to GitHub with an account that has access to the private repository. On Linux, configure the [desktop tools](docs/linux.md) first.

```sh
git clone https://github.com/loktrishal-05/vesper.git vesper
cd vesper
node scripts/check-lockfile.js
npm ci --ignore-scripts
npm start
```

### Package on Windows

On a Windows x64 build machine with Visual Studio C++ Build Tools, the Windows SDK and CMake, run these from the checkout:

```powershell
npm run dist
```

The package command builds and verifies the native components. Packaging has not been confirmed on the current private revision. Vesper keeps the legacy `Opensky` package and profile identifiers. Installing at the default location can replace an existing Opensky installation and reuse its settings.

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
4. Choose **Quick** for a short request or **Mission** for a goal with several steps. Use **Stop** to end active work, **Close** to hide the idle bar, or **Quit Vesper** to exit.

### Local commands

| Try                         | Result                                                                             |
| --------------------------- | ---------------------------------------------------------------------------------- |
| `scroll down`               | Scroll the current view without a model call.                                      |
| `open downloads`            | Open the Downloads folder.                                                         |
| `show numbers`              | Label eligible controls on supported desktops; choosing one still requires review. |
| `run workflow daily report` | Replay a workflow you have already saved under that name.                          |

See [the complete command and workflow reference](docs/commands.md).

### Quick, Mission and saved workflows

| Mode               | Best for                                                                   | What you should see                                                                                                                           |
| ------------------ | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **Quick**          | One bounded request: “Point to the search box” or “Summarize this screen.” | A short action or answer. Exact built-ins bypass the model.                                                                                   |
| **Mission**        | A goal with dependencies: “Prepare a draft, then check that it’s saved.”   | The model plans and acts over multiple observations. A completion claim needs a fresh read with specific evidence.                            |
| **Saved workflow** | A repeatable sequence in an app you already know.                          | Steps run locally. Named and state-checked targets can still require review. The app stops if the target or expected state no longer matches. |

Choose the AI connection under **Settings → Your AI** and the execution mode under **Settings → More → Task mode**. Task mode is hidden with MiniCPM Live. With a desktop-capable model connected, use a disposable editor and say: **“Make a draft titled Weekly Notes. Include three empty checklist items. Don’t send or publish it.”** Check the document before continuing. If the model needs a cleaner view, bring the editor forward and try a narrower request.

For a separate saved-workflow example, see the [local Whisper report walkthrough](docs/vesper/daily-report.mp4). To reproduce it with the included disposable editor and a built local Whisper server, run:

```powershell
node scripts/start.js scripts/vesper-demo.js "$env:TEMP\vesper-demo" vendor/whisper/win-x64
```

That command captures verified workflow stages. It does not require an AI account or an open personal document.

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

### Mission control loop

```mermaid
sequenceDiagram
    actor User
    participant V as Vesper main process
    participant AI as Selected connection
    participant G as Local Guard
    participant App as Target application
    User->>V: State the goal
    V->>AI: Request + current observation
    loop Until complete, stopped or blocked
        AI->>V: Proposed action batch
        V->>G: Check action schema, target, focus and approval
        opt Review is required
            G-->>User: Show the exact action and consequence
            User->>G: Allow or deny
        end
        alt Valid and allowed
            G->>App: Deliver supported input
            App-->>V: Read observable outcome
            V->>AI: Action result and a new observation as needed
        else Invalid, denied or stale
            G-->>V: Hold input and report what changed
        end
    end
    AI-->>V: Completion claim
    V->>AI: Fresh read-only observation for verification
    V-->>User: Verified result or blocker
```

### Device and data boundaries

| Boundary                  | What crosses it                                                                                                                                                   |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Microphone → local speech | Temporary audio for speech recognition. With local transcription, downstream model requests use text.                                                             |
| Desktop → selected model  | The request, relevant screenshots, and prior context where applicable. Live modes may send voice and screen updates as described in [Security](SECURITY.md).      |
| Model → desktop           | A bounded set of supported actions through the Guard. Model responses do not run shell commands or authorize their own actions.                                   |
| App → disk                | Preferences and explicitly saved workflows; personal memory and typed history are opt-in. Sensitive stored values use the platform’s available encrypted storage. |

### Source map

| Path                             | Start here                                                                          |
| -------------------------------- | ----------------------------------------------------------------------------------- |
| [`app/`](app/)                   | Electron main process, renderers, model connectors, voice and Mission orchestration |
| [`app/controls/`](app/controls/) | Target inspection, Guard, approval window and native control helpers                |
| [`design/`](design/)             | Design tokens, screen prototype and reference captures                              |
| [`scripts/`](scripts/)           | Start, smoke tests, package verification and demo capture                           |
| [`test/`](test/)                 | Offline regression fixtures and cross-platform behavior checks                      |

Read the [product guide](PRODUCT.md) and [security and privacy details](SECURITY.md) for platform and provider differences.

## Choose a connection

| Connection                  | Use it for                                                                                                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Built-in commands           | Local navigation and saved workflows without a model or account.                                                                        |
| On-device speech and vision | Local transcription and, on supported builds, local vision after the model download.                                                    |
| Compatible server           | An OpenAI-compatible endpoint and a vision model with native tool calls.                                                                |
| Connected provider          | Optional account or API-backed models, including the ChatGPT/Codex and Antigravity connectors. Access and costs depend on the provider. |

### Connect another device

1. **Two desktop assistants:** clone or install Vesper on each desktop. Open setup independently and choose the model on each device. Microphone access, shortcuts, preferences, and desktop actions belong to each machine.
2. **One desktop and one model server:** run an OpenAI-compatible vision server on your private network. In Vesper, open **Settings → Your AI → Switch → Your own server**. Enter the server’s actual base URL, such as `https://vision.example.net/v1`, and select the model that supports screenshots and tool calls. Complete the connection check.
3. **Verify the boundary:** the model host receives the requests; Vesper still acts only on the desktop running it. There is no phone relay, remote desktop control or cross-device preference sync.

See [local model servers](docs/local.md) for Ollama, LM Studio and local Whisper setup.

## Comparison

|                  | Vesper                                                                                | Upstream Opensky                                                             | OpenAI Skydive                                                                |
| ---------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Distribution     | Private MIT-licensed source fork; installer pending                                   | Public MIT-licensed project; upstream downloads for Mac, Windows and Linux   | Feature in the ChatGPT desktop app on supported Mac and Windows systems       |
| Task style       | Voice or text, Quick and Mission modes, local workflow replay                         | Voice or text, desktop actions and local workflow replay                     | Real-time voice or text with mid-task steering and screen annotations         |
| Model choice     | Supported cloud connections, compatible APIs or local vision                          | Supported cloud connections, compatible APIs or local vision                 | Models and speeds available through eligible ChatGPT plans                    |
| Voice and screen | Local Whisper with request-based screenshots, or supported live provider modes        | Local transcription and request-based screenshots, plus supported live modes | Live screen video and microphone audio in voice mode                          |
| Review and stop  | Separate review for mandatory actions; Stop and target checks                         | Local approval and takeover checks                                           | User takeover, Stop and review for certain actions                            |
| Why choose it    | Private fork with its own interface, evidence-checked Mission and configurable models | Public releases, community support and upstream platform documentation       | Turnkey ChatGPT experience with continuous vision and voice on eligible plans |

Sources: [upstream Opensky](https://github.com/saadkamal/opensky), [OpenAI’s Skydive announcement](https://openai.com/index/meet-skydive/), and [Skydive access and controls](https://learn.chatgpt.com/docs/features/skydive). The demo is a workflow illustration; there are no matched speed or accuracy results across the three products.

## Troubleshooting

| If you see this                             | Try this                                                                                         |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Git returns 404 for the clone               | Sign in with the GitHub account that can read `loktrishal-05/vesper`. The repository is private. |
| The shortcut does nothing                   | Open Vesper from its tray or menu bar icon and check **Settings → Shortcut**.                    |
| Local commands work, but screen tasks don’t | Check screen access and confirm the selected model accepts both images and native tools.         |
| Mission pauses before acting                | Read the review or blocker. Bring the intended window to the foreground before restarting.       |
| The inline demo does not animate            | Open or download the MP4 from the [Demo](#demo) section. This screen recording is silent.        |

## Development

```sh
npm run check
npm run smoke
```

The smoke test uses an isolated profile and synthetic screen data. See [contributor commands](CONTRIBUTING.md), [design rules](DESIGN.md), and [desktop test scenarios](docs/desktop-benchmarks.md).

## Credits

Vesper is a private fork of [Opensky](https://github.com/saadkamal/opensky) by Saad Kamal and the Opensky contributors. The upstream project, its public releases and its [translated guides](docs/languages/README.md) remain available separately. This repository retains the original copyright notice and [MIT license](LICENSE).

The cinematic artwork was generated in Codex from the smoked-glass and silver reference direction. Interface screenshots, the navigation recording and the workflow walkthrough were captured from the running app and isolated sample windows.
