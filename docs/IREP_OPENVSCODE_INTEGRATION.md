# Code Workspace

The student project route loads the actual web workbench in a dedicated iframe. The [Gitpod project](https://github.com/gitpod-io/openvscode-server) publishes MIT-licensed OpenVSCode Server. The image uses the official [1.105.1 Docker release](https://hub.docker.com/r/gitpod/openvscode-server/tags?name=1.105.1) by SHA-256 digest as an immutable build stage. A [newer source release](https://github.com/gitpod-io/openvscode-server/releases/tag/openvscode-server-v1.109.5) had no matching image in the registry during verification. Review patches before any deployment.

The Dockerfile copies the distribution into a pinned Python 3.11 Debian runtime. Its own launcher, server Node binary, extension host, explorer, terminal, settings, command palette, Git UI, language features and editor layout run upstream. The manager uses the supported token-free launcher only on the unpublished private bridge behind the authenticated gateway. See [security](IREP_WORKSPACE_SECURITY.md) for limitations. The top bar never gets a Docker credential. The file root is /workspace. Settings outside that directory are transient.

| Image profile | Included tools | Example terminal command |
| --- | --- | --- |
| python | Python 3.11, pip, Git, Flask, FastAPI, uvicorn | `python main.py` |
| notebook | Python tools plus CPU science stack, same volume in either environment | `python -c "import sklearn"` |
| web | Node 22, npm, TypeScript, Vite, React, Next.js, Git | `npm run dev` for a generated web starter |
| java | OpenJDK 17, Maven | `java src/Main.java` |
| cpp | GCC, G++, GDB, CMake and make | `g++ main.cpp -o main && ./main` |

The generated web starter serves on port 3000. Vite 8.4.4 was tested with the runner loader and an ephemeral cache. Retest the loader when updating Vite. The web image links a preinstalled dependency tree when the project has no node_modules. For an uploaded app use its local framework command with 0.0.0.0 and a supported port. Examples include `next dev -H 0.0.0.0`, `flask run --host 0.0.0.0`, `uvicorn main:app --host 0.0.0.0` and `python -m http.server 3000`. Choose 3000, 5173, 5000, 8000 or 8080 and click Preview. Preview gets a separate origin. App cookies, outside redirects and remote APIs are restricted. Framework-specific HMR and authentication flows need individual verification.

The internal network intentionally prevents general package downloads, online Git operations and marketplace activation. Add reviewed dependencies during image builds. No proprietary extensions are installed. Check extension licensing, platform support, minimum engine, hash and redistribution terms before baking an approved Open VSX VSIX into the image. Built-in highlighting and language services vary by language. Python analysis, Java/C++ debug adapters and breakpoints require separate validation. The upstream workbench can request missing optional VSDA assets and a chat agent. These features are outside the integration.

The lightweight exercises use the existing MIT-licensed [Monaco Editor](https://github.com/microsoft/monaco-editor). The project IDE uses its integrated terminal. Existing standalone terminal consumers retain [xterm.js](https://github.com/xtermjs/xterm.js) under MIT. No extra terminal service is required. Coding runs use six-second, network-disabled disposable Docker containers with a 512 MiB limit. SQL runs one SQLite statement per request with a dedicated database volume. Use Run selected for scripts containing multiple statements.
