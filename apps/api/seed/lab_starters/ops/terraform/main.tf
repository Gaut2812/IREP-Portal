terraform {
  required_providers {
    local = { source = "hashicorp/local" }
  }
}

resource "local_file" "inventory" {
  filename = "${path.module}/inventory.txt"
  content  = "web server on port 8000\n"
}
