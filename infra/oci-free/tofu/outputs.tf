output "a1_public_ip" {
  value       = oci_core_instance.a1.public_ip
  description = "Point the portal's DNS A record here (through Cloudflare when proxied)."
}
output "a1_private_ip" { value = oci_core_instance.a1.private_ip }
output "cyber_private_ip" {
  value = var.create_cyber_micro ? oci_core_instance.cyber[0].private_ip : null
}
output "data_volume_attachment" {
  value       = oci_core_volume_attachment.data.id
  description = "Ansible role `base` formats it (XFS, project quotas) and mounts it at /srv."
}
output "backup_bucket" {
  value = "${data.oci_objectstorage_namespace.ns.namespace}/${oci_objectstorage_bucket.backups.name}"
}
output "block_storage_used_gb" { value = local.storage_total_gb }
