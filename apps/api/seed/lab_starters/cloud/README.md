# Cloud lab

`irep-cloud` shows which services are emulated. By default nothing here reaches a real cloud account, and nothing costs money.

| Practice | Command | Emulated by |
|---|---|---|
| AWS object storage | `aws s3 mb s3://my-bucket`, `aws s3 ls` | SeaweedFS, a real S3 server |
| AWS network and servers | `aws ec2 create-vpc --cidr-block 10.0.0.0/16` | Moto. It keeps records but starts no computers |
| AWS Lambda | `cd function && bash deploy.sh` | Moto. Your code really runs in a container |
| Infrastructure as code | `cd terraform && terraform init && terraform apply` | the same |
| Azure Blob Storage | `az storage container create -n lab` | Azurite |
| Google Cloud Storage | `gcloud storage buckets create gs://my-bucket` | fake-gcs-server |
| Oracle Cloud | `oci` | No emulator exists. Needs a real account |

After an administrator approves real AWS access, choose Connect in the portal and add `--profile company` to commands.
Bucket names and tags must then carry your request number, which the portal shows.
