# IREP pilot server on OCI Always Free (REAL_WORLD_LABS_SPEC.md v1.7: D11, sections 13.2-13.8). Milestone O1.
#
#   VCN 10.20.0.0/16
#   ├─ public  10.20.1.0/24  A1 "irep-a1": portal + Keycloak + JupyterHub + shared services (443/80 in, SSH from admin)
#   └─ private 10.20.2.0/24  Micro "irep-cyber-1": Cyber Range target. Route table has NO internet or NAT route.
#
# Safe to re-run: "Out of host capacity" on create -> change availability_domain_index and apply again.

data "oci_identity_availability_domains" "ads" {
  compartment_id = var.tenancy_ocid
}

locals {
  ad           = data.oci_identity_availability_domains.ads.availability_domains[var.availability_domain_index].name
  vcn_cidr     = "10.20.0.0/16"
  public_cidr  = "10.20.1.0/24"
  private_cidr = "10.20.2.0/24"
  tags         = { "project" = "irep", "stage" = "pilot" }
}

# ------------------------------------------------------------------ images (latest Ubuntu 24.04 per shape)
data "oci_core_images" "ubuntu_arm" {
  compartment_id           = var.compartment_ocid
  operating_system         = "Canonical Ubuntu"
  operating_system_version = "24.04"
  shape                    = "VM.Standard.A1.Flex"
  sort_by                  = "TIMECREATED"
  sort_order               = "DESC"
}

data "oci_core_images" "ubuntu_x86_micro" {
  compartment_id           = var.compartment_ocid
  operating_system         = "Canonical Ubuntu"
  operating_system_version = "24.04"
  shape                    = "VM.Standard.E2.1.Micro"
  sort_by                  = "TIMECREATED"
  sort_order               = "DESC"
}

# ------------------------------------------------------------------ network
resource "oci_core_vcn" "irep" {
  compartment_id = var.compartment_ocid
  cidr_blocks    = [local.vcn_cidr]
  display_name   = "irep-vcn"
  dns_label      = "irep"
  freeform_tags  = local.tags
}

resource "oci_core_internet_gateway" "igw" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.irep.id
  display_name   = "irep-igw"
  enabled        = true
}

resource "oci_core_route_table" "public" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.irep.id
  display_name   = "irep-public-rt"
  route_rules {
    destination       = "0.0.0.0/0"
    destination_type  = "CIDR_BLOCK"
    network_entity_id = oci_core_internet_gateway.igw.id
  }
}

# No rules: the Cyber Range subnet has no way out (spec 13.6). Its images come from the A1's registry.
resource "oci_core_route_table" "private" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.irep.id
  display_name   = "irep-private-rt-no-egress"
}

resource "oci_core_security_list" "public" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.irep.id
  display_name   = "irep-public-sl"

  egress_security_rules {
    destination = "0.0.0.0/0"
    protocol    = "all" # the host needs apt, images and mirrors; student containers are blocked on the host (nftables, O2)
  }

  ingress_security_rules {
    source   = var.admin_cidr
    protocol = "6"
    tcp_options {
      min = 22
      max = 22
    }
  }

  dynamic "ingress_security_rules" {
    for_each = toset(var.https_cidrs)
    content {
      source   = ingress_security_rules.value
      protocol = "6"
      tcp_options {
        min = 443
        max = 443
      }
    }
  }

  # 80 only to redirect to https and for certificate challenges (Caddy).
  dynamic "ingress_security_rules" {
    for_each = toset(var.https_cidrs)
    content {
      source   = ingress_security_rules.value
      protocol = "6"
      tcp_options {
        min = 80
        max = 80
      }
    }
  }

  # Path MTU discovery inside the VCN.
  ingress_security_rules {
    source   = local.vcn_cidr
    protocol = "1"
    icmp_options {
      type = 3
      code = 4
    }
  }
}

resource "oci_core_security_list" "private" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.irep.id
  display_name   = "irep-private-sl"

  # Only the A1 may talk to the target (reverse proxy /cyber/<session>, admin SSH via the A1).
  ingress_security_rules {
    source   = local.public_cidr
    protocol = "6"
  }

  egress_security_rules {
    destination = local.public_cidr # replies and image pulls from the A1's registry; nothing else
    protocol    = "6"
  }
}

resource "oci_core_subnet" "public" {
  compartment_id             = var.compartment_ocid
  vcn_id                     = oci_core_vcn.irep.id
  cidr_block                 = local.public_cidr
  display_name               = "irep-public"
  dns_label                  = "pub"
  route_table_id             = oci_core_route_table.public.id
  security_list_ids          = [oci_core_security_list.public.id]
  prohibit_public_ip_on_vnic = false
}

resource "oci_core_subnet" "private" {
  compartment_id             = var.compartment_ocid
  vcn_id                     = oci_core_vcn.irep.id
  cidr_block                 = local.private_cidr
  display_name               = "irep-private-cyber"
  dns_label                  = "cyber"
  route_table_id             = oci_core_route_table.private.id
  security_list_ids          = [oci_core_security_list.private.id]
  prohibit_public_ip_on_vnic = true
}

# ------------------------------------------------------------------ the A1 server
resource "oci_core_instance" "a1" {
  compartment_id      = var.compartment_ocid
  availability_domain = local.ad
  display_name        = "irep-a1"
  shape               = "VM.Standard.A1.Flex"
  freeform_tags       = local.tags

  shape_config {
    ocpus         = var.a1_ocpus
    memory_in_gbs = var.a1_memory_gb
  }

  create_vnic_details {
    subnet_id        = oci_core_subnet.public.id
    assign_public_ip = true
    hostname_label   = "a1"
  }

  source_details {
    source_type             = "image"
    source_id               = data.oci_core_images.ubuntu_arm.images[0].id
    boot_volume_size_in_gbs = var.a1_boot_gb
  }

  metadata = {
    ssh_authorized_keys = var.ssh_public_key
  }

  lifecycle {
    ignore_changes = [source_details[0].source_id] # a newer image must never rebuild the server
  }
}

resource "oci_core_volume" "data" {
  compartment_id      = var.compartment_ocid
  availability_domain = local.ad
  display_name        = "irep-a1-data"
  size_in_gbs         = var.data_volume_gb
  freeform_tags       = local.tags
}

resource "oci_core_volume_attachment" "data" {
  attachment_type = "paravirtualized"
  instance_id     = oci_core_instance.a1.id
  volume_id       = oci_core_volume.data.id
  display_name    = "irep-a1-data"
}

# ------------------------------------------------------------------ Cyber Range target (x86 Micro, private)
resource "oci_core_instance" "cyber" {
  count               = var.create_cyber_micro ? 1 : 0
  compartment_id      = var.compartment_ocid
  availability_domain = local.ad
  display_name        = "irep-cyber-1"
  shape               = "VM.Standard.E2.1.Micro"
  freeform_tags       = local.tags

  create_vnic_details {
    subnet_id        = oci_core_subnet.private.id
    assign_public_ip = false
    hostname_label   = "cyber1"
  }

  source_details {
    source_type             = "image"
    source_id               = data.oci_core_images.ubuntu_x86_micro.images[0].id
    boot_volume_size_in_gbs = var.micro_boot_gb
  }

  metadata = {
    ssh_authorized_keys = var.ssh_public_key
  }

  lifecycle {
    ignore_changes = [source_details[0].source_id]
  }
}

# ------------------------------------------------------------------ backups (Object Storage, 10 GB free)
data "oci_objectstorage_namespace" "ns" {
  compartment_id = var.tenancy_ocid
}

resource "oci_objectstorage_bucket" "backups" {
  compartment_id = var.compartment_ocid
  namespace      = data.oci_objectstorage_namespace.ns.namespace
  name           = "irep-backups"
  access_type    = "NoPublicAccess"
  versioning     = "Disabled"
  freeform_tags  = local.tags
}

# ------------------------------------------------------------------ cost guard (spec 13.8 item 4)
resource "oci_budget_budget" "guard" {
  compartment_id = var.tenancy_ocid
  amount         = var.budget_amount
  reset_period   = "MONTHLY"
  target_type    = "COMPARTMENT"
  targets        = [var.compartment_ocid]
  display_name   = "irep-always-free-guard"
}

resource "oci_budget_alert_rule" "any_spend" {
  budget_id      = oci_budget_budget.guard.id
  threshold      = 100
  threshold_type = "PERCENTAGE"
  type           = "ACTUAL"
  recipients     = var.budget_alert_email
  display_name   = "irep-any-spend"
  message        = "IREP OCI tenancy has a cost. Always Free should cost nothing: check for a paid resource now."
}
