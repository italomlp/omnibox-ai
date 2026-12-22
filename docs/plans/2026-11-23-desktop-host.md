# Desktop and Host implementation plan

Goal: distribute the existing SPA through Tauri and an optional Docker Compose Host.

1. Add tested host model catalog, streamed downloads, and a privacy guard that also blocks the Host proxy on localhost.
2. Expose explicit model management in Settings, with no background requests and cancellation when privacy mode is enabled.
3. Add a static nginx container with an isolated Ollama service, persistent model volume, and optional GPU overlays.
4. Add Tauri desktop configuration, scripts, minimal permissions, and platform build checks.
5. Document setup, security, GPU requirements, platform limitations, and verify lint, tests, build, and available container/desktop tooling.
