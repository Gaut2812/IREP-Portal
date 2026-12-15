# OpenTofu (MPL-2.0), not Terraform (BSL): the spec's pilot rule allows OSI licences only (REAL_WORLD_LABS_SPEC.md 0.4).
terraform {
  required_version = ">= 1.8.0"
  required_providers {
    oci = {
      source  = "oracle/oci"
      version = "~> 6.0" # TODO(spec): pin the exact version at build time and record it in docs/labs/versions.md
    }
  }
}

provider "oci" {
  tenancy_ocid     = var.tenancy_ocid
  user_ocid        = var.user_ocid
  fingerprint      = var.fingerprint
  private_key_path = var.private_key_path
  region           = var.region
}
