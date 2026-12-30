# Install Brassline on Windows

This guide is for the **private `loktrishal-05/opensky` fork**. It is not a signed release and it does not auto-update. An installed copy can only be recommended after its installer has been built, reviewed, and its hash checked. Today the upstream `.exe` is not that installer.

Brassline is the product name in the app. The installer, Start menu shortcut and saved profile still use the legacy Opensky identifiers.

## Before you begin

- Use a Windows x64 computer with an interactive desktop.
- Sign in to GitHub as the owner of this private repository. Never post a GitHub token, provider key, screen recording, or a filled-in preferences file in an issue or a shared screenshot.
- Use a disposable checkout when trying source, and review the native helpers and the build before you have them act on your desktop.
- Brassline uses the original Opensky package identifiers and preference directory. Installing it at the default location can replace an existing Opensky installation and reuse its settings. Use an isolated Windows profile or test machine if you need independent copies.

## Option A: an installer from a private release

1. Only if that release exists, download the **Windows x64 Setup `.exe`** and the SHA-256 published with that exact build. Do not use a similarly named file from the upstream project.
2. Open PowerShell in the repository checkout, get the installer's hash with `Get-FileHash -Path .\Opensky-0.9.11-win-x64-Setup.exe -Algorithm SHA256`, and compare it with the published SHA-256. Use its path and that value:

   ```powershell
   npm run install:windows -- -Installer .\dist\Opensky-0.9.11-win-x64-Setup.exe -Sha256 '<published-sha256>'
   ```

3. The command checks the supplied file and runs the NSIS package for the current user. If Windows shows an untrusted publisher, confirm the source and hash first; don't turn down platform security just to install it. It starts the installer; run Option B first if no verified Setup exists.

`npm run install:windows` does **not** download a release or turn off Windows' signature checks.

## Option B: build the full Windows package locally

Opensky's packaged voice and model functionality uses two compiled local helpers and a small Windows control helper. This needs a compiler and more setup than running from source. These steps are **not yet verified for this build**.

1. Install **Node.js 24 (x64)**, **Git**, a normal **Visual Studio Build Tools** installation with the **Desktop development with C++** workload and CMake, and a Windows SDK. Keep the compiler in a temporary location if you're only packaging; do not add a Visual Studio instance to a normal desktop just to test this fork.
2. Sign into the private repository with `gh auth login`, then clone it to a disposable folder. Run the lockfile and installation checks from the checkout:

   ```powershell
   git clone https://github.com/loktrishal-05/opensky.git
   Set-Location .\opensky
   node scripts/check-lockfile.js
   npm ci --ignore-scripts
   npm run check
   ```

3. Build the native helpers and the package:

   ```powershell
   npm run dist
   ```

   `servers` builds the pinned Whisper/Whisper fallback, the local vision server and Opensky's controls helper. `dist` runs the package verification after packaging. A build with missing helpers or a failed package check is not installable; fix the reported issue instead of removing checks.

4. The build hook compares the installed source and resources with this checkout and rejects an unexpected or missing native component. An unsigned first build is not authenticity proof: inspect the build output and changed source before running it.
5. Compute the built installer's SHA-256 and install that exact file:

   ```powershell
   Get-FileHash .\dist\Opensky-0.9.11-win-x64-Setup.exe -Algorithm SHA256
   npm run install:windows -- -Installer .\dist\Opensky-0.9.11-win-x64-Setup.exe -Sha256 '<hash-from-Get-FileHash>'
   ```

6. If you own the repository and want to distribute this exact unsigned fork build to another device, make a **private draft release** and upload the installer and checksum from `dist/` only after checking the installer. The owner's GitHub login is needed to download a private release. Do not publish provider keys, preferences, source logs or prebuilt upstream binaries in that release.

### Building prerequisites and cleanup

The native builds fetch **pinned source** from `ggml-org/whisper.cpp` and `ggml-org/llama.cpp`, and download the fixed Whisper model from Hugging Face. These are build-time tools, not an extra app runtime. The C++ Build Tools/CMake installation can use gigabytes of space; install them somewhere you can remove after the build. Delete the disposable compiler/toolchain and source build directories once the installer has been checked. Removing a toolchain never removes the saved Opensky connection or the built installer. Do not delete a shared compiler installation other projects still use.

The installer can run **without Git, npm, CMake or Build Tools** on a supported Windows x64 computer.

## Start and verify

1. Open the new **Opensky** from the Start menu. In setup choose **Decide later** to test local commands first, or configure an AI in **Settings → Your AI**. The single-instance guard closes redundant launches and brings forward the existing instance.
2. Check the shortcut shown under **Settings → Shortcut**. Hover over or Tab to the idle bar to reveal **Close** and Settings. Close hides the bar. **Stop** remains reachable during a task. **Quit Brassline** is in the tray/taskbar menu.
3. In **Settings → Ask before**, set the desired protection. Even **Never** skips only ordinary model approvals; numbered selections, sensitive workflow and browser steps still ask. Setup/OS prompts for microphone and screen capture are separate.
4. Run **one harmless end-to-end request** on a disposable window; read the reply and inspect the result. This live path is **not yet verified** for the current private package. If it fails, don't claim the task succeeded or broaden permissions as a workaround.
5. Use the tray’s quit command to stop the old app before launching the installed shortcut. Because the build keeps the original package and profile identifiers, the installer may replace an existing copy at the same location.

## Connections and local helpers

- **ChatGPT or Antigravity:** setup/settings guides sign-in with the relevant local CLI. Those providers process model content according to their own plans and policies. Sign in from a dedicated terminal when setup asks, then return to Opensky.
- **A compatible OpenAI-style API:** enter its HTTPS address and model, or a private LAN address if appropriate. A separate device on the network can host a compatible model server, but that **serves a model to Opensky**; it is not remote control of the Windows desktop.
- **On this PC:** the package needs the local model server. The Qwen model itself downloads when you choose it in setup; signing out does not delete it.
- **Phones and other devices:** there is no built-in remote-control relay or mobile app for Opensky's Windows desktop. Other devices can open a web site in their own copy, while Opensky's browser window, screen, microphone and clicks belong to the machine running Opensky. Do not expose the desktop control helper on a network.

See [the product guide](../PRODUCT.md), [security rules](../SECURITY.md), [source build commands](../README.md#build-from-source), and the [operational commands](commands.md).
