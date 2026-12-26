# DevOps lab

Your own Ubuntu machine with Docker and Kubernetes. You are the administrator (`sudo` needs no password).
Open previews with the Preview button after choosing the port.

| Step | Command | Port |
|---|---|---|
| Build and run two services | `docker compose up -d --build` | 8000 |
| See logs, then remove | `docker compose logs web`, `docker compose down` | |
| Start Kubernetes (about a minute) | `sudo systemctl start k3s` | |
| Deploy | `docker build -t irep-app:1 app && kubectl apply -f k8s/` | 30080 |
| Infrastructure as code | `cd terraform && terraform init && terraform apply` | |
| Configure this machine | `ansible-playbook ansible/site.yml` | 80 |
| Run the GitHub workflow here | `git init && act push` | |
| Monitoring | `docker compose --profile monitoring up -d` | 9090, 3000 |
| Jenkins with a sample job | `docker compose --profile jenkins up -d` | 8080 |

Stop what you do not need. The machine has 4 GB of memory.
Downloads work only from approved sites, for example Docker Hub, GitHub, PyPI and the Terraform registry.

Containers use a download proxy. HTTP calls between services skip it only for common names such as `web`, `api`, `db`
or `prometheus`. For another service name, set `NO_PROXY: "that-name"` in the calling service.
