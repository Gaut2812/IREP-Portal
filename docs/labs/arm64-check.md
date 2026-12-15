# arm64 check for the OCI A1 pilot server

Phase P0 spike (REAL_WORLD_LABS_SPEC.md v1.7, S9 and 13.7). **Preliminary:** run on 2026-12-15 from an x86 PC
against public release listings and image manifests (nothing installed or pulled). Re-run
`infra/oci-free/scripts/arm64-check.sh` on the A1 itself in milestone O3 and replace this file.

Result: every item the pilot server needs has an arm64 build, **except the ClamAV image the production stack uses**.

| Item | arm64 | Detail |
|---|---|---|
| Sysbox CE (Docker & K8s isolation) | yes | v0.7.2: `sysbox-ce_0.7.2.linux_arm64.deb` |
| k3s (shared cluster, D10) | yes | v1.37.3+k3s1: `k3s-arm64` |
| kind (full-cluster fallback) | yes | v0.33.0: `kind-linux-arm64` |
| code-server (IDE, F6) | yes | v4.150.0: `code-server_4.150.0_arm64.deb` |
| OpenTofu (infra code) | yes | v1.13.11: `tofu_1.13.11_linux_arm64.zip` |
| Helm | yes | `helm-v3.16.3-linux-arm64.tar.gz` |
| AWS CLI v2 | yes | `awscli-exe-linux-aarch64.zip` |
| PyTorch CPU (v1.1 tracks) | yes | 2.15.0: `torch-2.15.0-cp312-cp312-manylinux_2_28_aarch64.whl` |
| scikit-learn | yes | 1.10.0 cp312 aarch64 wheel |
| pandas | yes | 3.1.2 cp312 aarch64 wheel |
| moto (cloud emulator) | yes | 5.2.7, pure Python |
| PostgreSQL `postgres:16-alpine` | yes | linux/arm64 in the manifest list |
| Valkey `valkey/valkey:8-alpine` | yes | |
| Keycloak `quay.io/keycloak/keycloak:26.0.7` | yes | |
| **ClamAV `clamav/clamav:1.4`** | **no** | Alpine image is amd64 only. **Fix:** `clamav/clamav-debian:1.4` has arm64; `infra/oci-free/compose/oci.override.yml` uses it. Confirm `CLAMD_CONF_*` and `clamdcheck.sh` behave the same in O3 |
| Caddy `caddy:2` | yes | |
| JupyterHub `quay.io/jupyterhub/jupyterhub:5` | yes | |
| Ubuntu 24.04 (lab image base) | yes | |
| Forgejo `codeberg.org/forgejo/forgejo:11` | yes | pin the LTS tag at build time |
| Forgejo runner `code.forgejo.org/forgejo/runner:6` | yes | |
| Registry `registry:2` | yes | |
| moto server image | yes | |
| Juice Shop (Cyber Range) | yes | runs on the x86 Micro anyway |

Not covered by this check, to do in O3: our own images (`irep-api`, `irep-web`, `irep-caddy`, the four lab images in
`infra/labs/images`) must be built multi-arch with `docker buildx` (spec 13.7); Sysbox and k3s must actually run on
the A1's kernel, which a listing cannot prove.
