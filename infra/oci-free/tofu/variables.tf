# Inputs for the IREP pilot server on the OCI Always Free tier (REAL_WORLD_LABS_SPEC.md v1.7: D11, section 13).
# The validations below keep the tenancy inside Always Free: going over the A1 allowance disables ALL A1
# instances (spec 13.8). Re-check the tenancy's Limits page before the first apply (spec S9).

# ------------------------------------------------------------------ OCI API access (never commit these values)
variable "tenancy_ocid" { type = string }
variable "user_ocid" { type = string }
variable "fingerprint" { type = string }
variable "private_key_path" {
  type        = string
  description = "Path to the OCI API signing key on the operator's machine. Never inside the repo."
}
variable "compartment_ocid" {
  type        = string
  description = "Compartment for every resource. The tenancy OCID works for a single-purpose tenancy."
}
variable "region" {
  type        = string
  default     = "ap-mumbai-1"
  description = "Home region only (Always Free). Mumbai or Hyderabad keeps data in India (DPDP)."
  validation {
    condition     = contains(["ap-mumbai-1", "ap-hyderabad-1"], var.region)
    error_message = "Use ap-mumbai-1 or ap-hyderabad-1: student data stays in India, and Always Free works only in the home region."
  }
}
variable "availability_domain_index" {
  type        = number
  default     = 0
  description = "Change it and re-apply when OCI answers 'Out of host capacity' (spec 13.8 item 5)."
}

# ------------------------------------------------------------------ access
variable "ssh_public_key" {
  type        = string
  description = "Operator's SSH public key (contents, not a path)."
}
variable "admin_cidr" {
  type        = string
  description = "The operator's public IP as a /32. SSH is open to this address only."
  validation {
    condition     = can(cidrhost(var.admin_cidr, 0)) && endswith(var.admin_cidr, "/32")
    error_message = "admin_cidr must be one address, for example 203.0.113.7/32."
  }
}
variable "https_cidrs" {
  type        = list(string)
  description = "Who may reach 443. Use Cloudflare's published IPv4 ranges when the domain is proxied (spec 13.6); 0.0.0.0/0 only while testing."
  default     = ["0.0.0.0/0"]
}

# ------------------------------------------------------------------ sizes (Always Free guard rails)
variable "a1_ocpus" {
  type    = number
  default = 2
  validation {
    condition     = var.a1_ocpus >= 1 && var.a1_ocpus <= 2
    error_message = "Always Free A1 is 2 OCPU in total (2026 limit; re-check the Limits page). More disables every A1 instance."
  }
}
variable "a1_memory_gb" {
  type    = number
  default = 12
  validation {
    condition     = var.a1_memory_gb >= 6 && var.a1_memory_gb <= 12
    error_message = "Always Free A1 is 12 GB in total (2026 limit). More disables every A1 instance."
  }
}
variable "a1_boot_gb" {
  type    = number
  default = 50
  validation {
    condition     = var.a1_boot_gb >= 47
    error_message = "OCI boot volumes are at least about 47 GB."
  }
}
variable "data_volume_gb" {
  type        = number
  default     = 100
  description = "/srv: home folders, registry, Forgejo, datasets, models, lab Postgres (spec 13.4)."
}
variable "create_cyber_micro" {
  type        = bool
  default     = true
  description = "The AMD Micro VM for the Cyber Range target, in the private subnet (spec 13.3 lab 6)."
}
variable "micro_boot_gb" {
  type    = number
  default = 50
}
variable "block_storage_limit_gb" {
  type        = number
  default     = 200
  description = "Always Free block storage, boot volumes included."
}

# ------------------------------------------------------------------ cost guard
variable "budget_amount" {
  type        = number
  default     = 1
  description = "Monthly budget in the tenancy's currency. With Pay As You Go (spec 13.8 item 4) any paid resource trips it at once."
}
variable "budget_alert_email" {
  type        = string
  description = "Who gets the budget alert (the OPS_ALERT_EMAIL address)."
}

locals {
  storage_total_gb = var.a1_boot_gb + var.data_volume_gb + (var.create_cyber_micro ? var.micro_boot_gb : 0)
}

# Cross-variable rule. A `check` block would only warn; a precondition fails the plan.
resource "terraform_data" "always_free_guard" {
  input = local.storage_total_gb
  lifecycle {
    precondition {
      condition     = local.storage_total_gb <= var.block_storage_limit_gb
      error_message = "Boot + data volumes add up to ${local.storage_total_gb} GB; Always Free allows ${var.block_storage_limit_gb} GB."
    }
  }
}
