# IREP pilot server on OCI Always Free

The OCI A1 runs the IREP portal and labs for real students (REAL_WORLD_LABS_SPEC.md v1.7, decision D11).
Everything here **needs a person's review** before it is applied (`CLAUDE.md`: changes to `infra/`).

| Path | What | Milestone | State |
|---|---|---|---|
| `tofu/` | OpenTofu: VCN, public and no-egress private subnet, A1 2 OCPU / 12 GB, x86 Micro for the Cyber Range, 100 GB data volume, backup bucket, ₹1 budget alert | O1 | written, not applied; `tofu fmt`, `tofu validate` and `tofu test` pass (OpenTofu 1.13.11) |
| `compose/oci.override.yml` | The `infra/prod` stack sized for the A1: memory limits, Keycloak tuned (D9), ClamAV on the arm64 Debian image | O5 | written; limits are estimates until measured |
| `scripts/arm64-check.sh` | Which tools and images exist for arm64 | O3 / P0 | run from a PC on 2026-12-15 (`docs/labs/arm64-check.md`); re-run on the A1 |
| `scripts/measure-capacity.sh` | Peak memory per container under load | P0 | to run on the A1 |
| `ansible/` | Host setup: nftables, Docker, Sysbox, k3s, `/srv`, quotas | O2 | not written yet |

OpenTofu, not Terraform: Terraform's BSL licence is not OSI open source, and the pilot allows OSI licences only.
The files are the same HCL; `tofu` replaces `terraform` in every command.

## First run

Before you start, in the OCI console: create the tenancy in **Mumbai or Hyderabad** (the home region cannot change),
upgrade it to **Pay As You Go** (spec 13.8: no trial expiry or idle reclaim surprises; Always Free stays free), and
check the **Limits** page for the A1 allowance (the code assumes 2 OCPU / 12 GB).

```bash
cd infra/oci-free/tofu
cp terraform.tfvars.example terraform.tfvars      # fill in; git-ignored
tofu init
tofu plan                                         # must show only Always Free shapes and <= 200 GB of volumes
tofu apply
```

- "Out of host capacity" on the A1: set `availability_domain_index` to another domain, or retry later. Re-running is safe.
- A plan with `a1_ocpus = 3`, `a1_memory_gb = 16` or more than 200 GB of volumes must fail: that is the guard.
- The private subnet has no route out. The Micro gets its images from the A1's registry.

Then, on the A1 (`ssh ubuntu@<a1_public_ip>`):

```bash
bash infra/oci-free/scripts/arm64-check.sh        # every row "yes" before going on
# after the stack is up (O5) and under a realistic load:
bash infra/oci-free/scripts/measure-capacity.sh 30
```

Copy the reviewed outputs to `docs/labs/arm64-check.md` and `docs/labs/capacity.md`, and update the limits in
`compose/oci.override.yml` and the budget table in the spec (15.2).

## Starting the portal on the A1

```bash
cd infra/prod                                     # .env filled in as in docs/deploy/DEPLOY.md
docker compose -f docker-compose.yml -f ../oci-free/compose/oci.override.yml build
docker compose -f docker-compose.yml -f ../oci-free/compose/oci.override.yml up -d
```

The images must be built for arm64 (on the A1 itself, or `docker buildx --platform linux/arm64` elsewhere).

### Offline checks (no Oracle account needed)

```bash
cd tofu
tofu fmt -check && tofu init -backend=false && tofu validate
tofu test    # tests/always_free_guard.tftest.hcl: mocked provider; >2 OCPU, >12 GB, >200 GB storage,
             # a region outside India or SSH open to a range must all fail at plan time
```
