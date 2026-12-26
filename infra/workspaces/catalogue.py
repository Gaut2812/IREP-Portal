"""What each lab environment gets: image, computer size, storage and approved Internet hosts."""

GIT = ("github.com", "api.github.com", "codeload.github.com", "*.githubusercontent.com")
CODE = ("pypi.org", "files.pythonhosted.org", "registry.npmjs.org", *GIT)
PYTORCH = ("download.pytorch.org", "download-r2.pytorch.org")
MODELS = (*PYTORCH, "huggingface.co", "*.huggingface.co", "*.hf.co")
SYSTEM = ("archive.ubuntu.com", "security.ubuntu.com")
IMAGES = ("auth.docker.io", "registry-1.docker.io", "production.cloudfront.docker.com", "production.cloudflare.docker.com", "*.r2.cloudflarestorage.com",
          "ghcr.io", "quay.io", "*.quay.io", "registry.k8s.io", "*.pkg.dev", "public.ecr.aws", "*.cloudfront.net",
          "dl-cdn.alpinelinux.org", "deb.debian.org")
IAC = ("registry.terraform.io", "releases.hashicorp.com", "checkpoint-api.hashicorp.com", "registry.opentofu.org", "galaxy.ansible.com")


def container(*hosts):
    return dict(vm=False, hosts=(*CODE, *hosts))


def machine(cpu, ram, disk, *hosts):
    """A real virtual machine. disk is in MiB and includes the student's changes to the system."""
    return dict(vm=True, cpu=cpu, ram=ram, disk=disk, hosts=(*CODE, *SYSTEM, *hosts))


profiles = {
    "python": container(*PYTORCH),
    "notebook": container(*MODELS),
    "web": container(),
    "java": container("repo.maven.apache.org"),
    "cpp": container(),
    "torch": container(*MODELS),
    "tensorflow": container(*MODELS),
    "database": container(),
    "linux": machine(2, 2, 8192),
    "network": machine(2, 2, 8192, "example.com", "www.example.com"),
    "devops": machine(4, 4, 20480, *IMAGES, *IAC),
    "cloud": machine(4, 3, 16384, *IMAGES, *IAC),
}
