terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}

# Uses the emulators on this machine, see irep-cloud.
provider "aws" {
  s3_use_path_style = true
}

resource "aws_vpc" "lab" {
  cidr_block = "10.20.0.0/16"
}

resource "aws_subnet" "web" {
  vpc_id     = aws_vpc.lab.id
  cidr_block = "10.20.1.0/24"
}

resource "aws_s3_bucket" "site" {
  bucket = "irep-site"
}
