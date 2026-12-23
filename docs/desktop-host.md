# Desktop and OmniBox AI Host

Both distributions use the same static SPA as the web release. They do not synchronize browser data, settings, keys, model caches, or history between devices. Export or back up your own data before changing origins. Keys and local data remain unencrypted, as on the web.

## Desktop

Install Node.js 24, Rust and the [Tauri 2 prerequisites](https://tauri.app/start/prerequisites/) for your operating system. Run `npm ci`, then `npm run desktop:dev` for development or `npm run desktop:build` to build installers in `src-tauri/target/release/bundle/`. Build on each target operating system. Windows builds produce an NSIS installer; MSI is excluded because Windows Installer cannot safely represent the current prerelease version. On macOS, update the numeric `CFBundleShortVersionString` and `CFBundleVersion` in `src-tauri/Info.plist` when changing the app version; prerelease builds sharing those numbers need a separate monotonically increasing build-version policy before distributing updates. The desktop application loads the packaged SPA without a remote web server. The system WebView runtime must be installed; the Windows installer may download WebView2 if it is missing, so offline installation requires WebView2 to be present beforehand. Provider access and uncached model downloads still need network access.

WebGPU, microphone, speech, file uploads and external links depend on the OS WebView and device. Check them on each target before distribution. Local Ollama still requires a separately running Ollama instance and its CORS configuration. Ollama can route some models to its cloud even through a localhost address; to keep inference local, disable its cloud features with `OLLAMA_NO_CLOUD=1` or its server configuration and restart it. In privacy mode the app checks the daemon’s `/api/status` before sending a prompt, and blocks requests if it cannot confirm cloud features are disabled; older Ollama versions without this endpoint must be updated or WebLLM used instead. The check observes the configuration reported at that moment; it requires a trusted local Ollama endpoint and cannot prevent a proxy from misreporting its state or a daemon configuration changing between the check and the request. Desktop and browser storage are separate.

## Host

Install Docker Engine and Docker Compose. In the repository root:

```sh
docker compose up --build -d
```

Open `http://localhost:8080`. Open **Settings**, go to the **Local Ollama (Daemon)** card, and use **Refresh installed models**, **Pull Any Model**, or **Suggested Models** to download, select, or delete any Ollama model tag directly from the UI. Select an installed model to configure Ollama for the Host, then choose Ollama as the provider in any tool. The model is downloaded by the Host, not by the browser. The curated suggestions include `gemma3:1b` and `qwen3:4b-instruct` (prefer `qwen3:4b-instruct` over the thinking-only `qwen3:4b` alias, which may exhaust the response budget before producing an answer), and you can pull or delete any valid Ollama model tag. Model downloads may require several GB; the `models` volume survives container recreation. `docker compose down -v` removes it.

The default binds to loopback only. To access from a trusted LAN, explicitly set `OMNIBOX_BIND_ADDRESS` to the server's LAN address (or `0.0.0.0`) before starting Compose. Use `OMNIBOX_PORT` to change the port. The app has no authentication: anyone who can access it can request inference and model pulls/deletes. The NGINX reverse proxy exposes only `/omnibox-host/api/status`, `/omnibox-host/api/tags`, `/omnibox-host/api/pull`, `/omnibox-host/api/delete`, and `/omnibox-host/v1/chat/completions`, with `Origin` (including `X-Forwarded-Host` support for `tailscale serve`, Caddy, and Nginx Proxy Manager), `Sec-Fetch-Site`, and JSON `Content-Type` CSRF guards. Do not expose it to the internet; use an authenticated HTTPS reverse proxy or VPN under your control when remote access is required. The Ollama container itself is not published on the host network. The supplied Compose configuration disables Ollama cloud features with `OLLAMA_NO_CLOUD=1`; pulling new models still requires network access to Ollama's registry on the Host server.

**Privacy Hard-Drop Mode** works with the verified same-origin OmniBox Host (`/omnibox-host`) as well as direct localhost Ollama (`http://localhost:11434`). Before sending any prompt in privacy mode, the app verifies `/api/status` reports `cloud.disabled === true` (`OLLAMA_NO_CLOUD=1`) and blocks inference if cloud routing is enabled or `/api/status` is unavailable. Cloud API providers (OpenAI, Gemini, Anthropic, OpenRouter) and remote/cross-origin Ollama URLs remain strictly blocked in privacy mode. Model management (refresh, pull, delete) is allowed in privacy mode against the verified same-origin Host or direct localhost Ollama; pulling new models downloads public model weights from Ollama's registry on the Host server without sending user prompts. A browser on another machine uses its own storage; WebGPU runs on that client, whereas the selected Host model runs on the server. HTTPS on an upstream proxy avoids mixed-content restrictions.

### GPU options

CPU is the default. For NVIDIA, install compatible host drivers and the NVIDIA Container Toolkit, then run:

```sh
docker compose -f compose.yaml -f compose.nvidia.yaml up --build -d
```

For supported AMD GPUs on Linux, install compatible host drivers and expose `/dev/kfd` and `/dev/dri`. The Docker daemon must have access to these devices: Docker Desktop on Linux may run the daemon in a VM without `/dev/kfd`, even when the host has an AMD GPU. A native Docker Engine with supported drivers is one alternative:

```sh
docker compose -f compose.yaml -f compose.amd.yaml up --build -d
```

GPU availability depends on hardware, drivers, container runtime, Ollama and model support; inspect `docker compose logs ollama` to verify actual acceleration. See [Ollama Docker documentation](https://docs.ollama.com/docker) for current hardware requirements. CPU, NVIDIA, AMD and desktop hardware must be validated on their respective machines before release.

### Prebuilt Docker image and CasaOS homelab

Pushes to `main` automatically bump the prerelease version (`scripts/version.mjs`), build and publish a multi-architecture (`linux/amd64`, `linux/arm64`) container image to GitHub Container Registry at `ghcr.io/italomlp/omnibox-ai:latest` (and `:<version>`), build Linux desktop packages (`.deb`, `.rpm`, `.AppImage`; macOS and Windows are excluded from automated pre-releases for now), and create a tagged GitHub Pre-release with the packages and `SHA256SUMS.txt` via `.github/workflows/release.yml`.

> **First-time GHCR note:** GitHub creates new container packages as **Private** by default. Before pulling from CasaOS without credentials, open the package settings on GitHub and change `ghcr.io/italomlp/omnibox-ai` visibility to **Public**.

The container accepts `OLLAMA_UPSTREAM` (default `ollama:11434`, with optional `http://` prefix stripped) and `OMNIBOX_LISTEN_PORT` (default `80`) so it can proxy a bundled Ollama container, a LAN/bridged Ollama server, or a stock native host Ollama over `network_mode: host`.

Three CasaOS-ready Compose files are provided under `deploy/casaos/`. In CasaOS, open **App Store → Install a customized app → Import** and upload or paste the option that matches your setup:

- **All-in-one stack ([deploy/casaos/docker-compose.yml](../deploy/casaos/docker-compose.yml)):** Runs OmniBox AI together with a bundled `ollama/ollama:latest` container (`OLLAMA_NO_CLOUD=1`) storing models under `/DATA/AppData/omnibox-ai/ollama`. Uncomment the NVIDIA or AMD ROCm device blocks in the file if your CasaOS server has a supported GPU.
- **Native host Ollama via host networking ([deploy/casaos/docker-compose.host-ollama.yml](../deploy/casaos/docker-compose.host-ollama.yml)):** Runs only the OmniBox AI web container with `network_mode: host`, `OMNIBOX_LISTEN_PORT=8080`, and `OLLAMA_UPSTREAM=127.0.0.1:11434`. Connects directly to a stock Ollama systemd service on the CasaOS host without changing Ollama's `127.0.0.1` bind address. Configure `OLLAMA_NO_CLOUD=1` on the host Ollama service to keep inference strictly local.
- **Existing bridged/LAN Ollama server ([deploy/casaos/docker-compose.external-ollama.yml](../deploy/casaos/docker-compose.external-ollama.yml)):** Runs only the OmniBox AI web container on standard bridge networking and proxies via `OLLAMA_UPSTREAM` (defaults to `host.docker.internal:11434`, or set `<lan-ip>:11434` / another container name on a shared Docker network). Requires the target Ollama instance to listen on the Docker bridge or LAN interface, and `OLLAMA_NO_CLOUD=1` to keep inference strictly local.

**CasaOS / LAN notes:**
- Open the app from the CasaOS dashboard (default port `8080`), open **Settings → Local Ollama (Daemon)**, and use **Refresh installed models**, **Pull Any Model**, or **Suggested Models** to manage and select models. Privacy Hard-Drop Mode stays enabled out of the box whenever your Ollama upstream sets `OLLAMA_NO_CLOUD=1` (enabled by default in the all-in-one stack).
- Browsers treat plain `http://<casaos-ip>:8080` as a non-secure context: **OmniBox Host (server-side Ollama) works over LAN HTTP**, while browser-side WebGPU/WebLLM and microphone capture require HTTPS (for example via Caddy, Nginx Proxy Manager, or `tailscale serve` — all supported via `X-Forwarded-Host` origin verification).
- Do not expose port `8080` directly to the internet; use a VPN or authenticated HTTPS reverse proxy for remote access.
