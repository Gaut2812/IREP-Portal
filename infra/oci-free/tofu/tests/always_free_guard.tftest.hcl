# Offline tests (no OCI account): `tofu test` with a mocked provider. They prove the Always Free guard rails:
# over-sized plans fail before anything is created (REAL_WORLD_LABS_SPEC.md 13.10, milestone O1).

mock_provider "oci" {
  mock_data "oci_identity_availability_domains" {
    defaults = { availability_domains = [{ name = "AD-1", id = "ad1", compartment_id = "c" }] }
  }
  mock_data "oci_core_images" {
    defaults = { images = [{
      id             = "ocid1.image.oc1..test", agent_features = [], base_image_id = "", billable_size_in_gbs = "0",
      compartment_id = "c", create_image_allowed = true, defined_tags = {}, display_name = "Canonical-Ubuntu-24.04",
      freeform_tags  = {}, image_source_details = [], instance_id = "", launch_mode = "PARAVIRTUALIZED",
      launch_options = [], listing_type = "", operating_system = "Canonical Ubuntu", operating_system_version = "24.04",
      size_in_mbs    = "0", state = "AVAILABLE", time_created = "2026-01-01T00:00:00Z"
    }] }
  }
  mock_data "oci_objectstorage_namespace" {
    defaults = { namespace = "testns" }
  }
}

variables {
  tenancy_ocid       = "ocid1.tenancy.oc1..test"
  user_ocid          = "ocid1.user.oc1..test"
  fingerprint        = "00:00"
  private_key_path   = "/dev/null"
  compartment_ocid   = "ocid1.tenancy.oc1..test"
  ssh_public_key     = "ssh-ed25519 AAAA test"
  admin_cidr         = "203.0.113.7/32"
  budget_alert_email = "ops@example.in"
}

run "always_free_defaults_plan" {
  command = plan
  assert {
    condition     = oci_core_instance.a1.shape == "VM.Standard.A1.Flex" && oci_core_instance.a1.shape_config[0].ocpus == 2 && oci_core_instance.a1.shape_config[0].memory_in_gbs == 12
    error_message = "The A1 must be 2 OCPU / 12 GB by default."
  }
  assert {
    condition     = local.storage_total_gb == 200
    error_message = "Default volumes must add up to exactly the 200 GB allowance."
  }
  assert {
    condition     = length(oci_core_route_table.private.route_rules) == 0
    error_message = "The Cyber Range subnet must have no route out."
  }
  assert {
    condition     = oci_core_subnet.private.prohibit_public_ip_on_vnic == true
    error_message = "The private subnet must not hand out public IPs."
  }
}

run "three_ocpus_are_refused" {
  command = plan
  variables { a1_ocpus = 3 }
  expect_failures = [var.a1_ocpus]
}

run "more_than_12_gb_is_refused" {
  command = plan
  variables { a1_memory_gb = 16 }
  expect_failures = [var.a1_memory_gb]
}

run "more_than_200_gb_of_volumes_is_refused" {
  command = plan
  variables { data_volume_gb = 120 }
  expect_failures = [terraform_data.always_free_guard]
}

run "region_outside_india_is_refused" {
  command = plan
  variables { region = "us-ashburn-1" }
  expect_failures = [var.region]
}

run "ssh_open_to_a_range_is_refused" {
  command = plan
  variables { admin_cidr = "0.0.0.0/0" }
  expect_failures = [var.admin_cidr]
}
