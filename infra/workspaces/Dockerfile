# Student workspace images. "base" carries every language runtime so that any project can mix them.
FROM gitpod/openvscode-server:1.105.1@sha256:5e7b8750749f282940a799ed59ccd02fac698ef6744f9113ac01c0ef8e76485e AS ide
FROM node:22.22.0-bookworm-slim@sha256:dd9d21971ec4395903fa6143c2b9267d048ae01ca6d3ea96f16cb30df6187d94 AS node
RUN npm install -g typescript tsx && npm cache clean --force

# Editor extensions, pinned, from Open VSX. Unpacked as built-in extensions so they need no network at run time.
FROM python:3.11.15-slim-bookworm@sha256:d29f48a31a8b408ed19272ca1e7b10ebae13b240a27e862d3d4217c528e2e0c3 AS extensions
COPY <<'PY' /fetch.py
import hashlib, io, json, pathlib, re, urllib.request, zipfile
for path, target in [
    ("ms-python/python/linux-x64/2026.14.0", "ms-python.python"),
    ("ms-python/debugpy/linux-x64/2026.6.0", "ms-python.debugpy"),
    ("ms-pyright/pyright/1.1.402", "ms-pyright.pyright"),
    ("charliermarsh/ruff/linux-x64/2026.102.0", "charliermarsh.ruff"),
    ("llvm-vs-code-extensions/vscode-clangd/0.6.0", "llvm-vs-code-extensions.vscode-clangd"),
]:
    space, name, *middle, version = path.split("/")
    suffix = "@" + middle[0] if middle else ""
    url = f"https://open-vsx.org/api/{path}/file/{space}.{name}-{version}{suffix}"
    data = urllib.request.urlopen(url + ".vsix").read()
    assert hashlib.sha256(data).hexdigest() == urllib.request.urlopen(url + ".sha256").read().decode().split()[0], path
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        for item in z.infolist():
            if item.filename.startswith("extension/") and not item.is_dir():
                out = pathlib.Path("/ext", target, item.filename[len("extension/"):])
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_bytes(z.read(item))
                out.chmod(0o755 if item.external_attr >> 16 & 0o111 else 0o644)
# One Run button: the IREP runner also saves imports, reports exit codes and can be stopped. Debugging stays with debugpy.
manifest = pathlib.Path("/ext/ms-python.python/package.json")
data = json.loads(manifest.read_text())
del data["contributes"]["menus"]["editor/title/run"]
manifest.write_text(json.dumps(data))
# debugpy keeps small state files inside its own folder, which is read-only here. irep-start creates the target.
pathlib.Path("/ext/ms-python.debugpy/.noConfigDebugAdapterEndpoints").symlink_to("/tmp/irep-debugpy")

# This server has no AI provider, yet the editor opens an unusable chat pane that takes the keyboard focus.
# The defaults apply before any settings file is read, so change them in the bundle.
bundle = pathlib.Path("/workbench.js")
text = bundle.read_text(encoding="utf8")
for pattern, new in [
    (r'(chat\.disableAIFeatures":\{type:"boolean",description:[^{}]*?default:)!1', r"\1!0"),
    (r'(secondarySideBar\.defaultVisibility":\{type:"string",enum:\[[^\]]*\],default:)"visibleInWorkspace"', r'\1"hidden"'),
    # The terminal waits for a queue of 45 start-up items that run only while the browser is idle, or else one
    # every 500 ms. On a busy computer the first terminal stayed blank for up to 28 seconds.
    (r"(let o=0;const a=r===4\?3e3:)500(,l=c=>)", r"\g<1>20\2"),
]:
    text, count = re.subn(pattern, new, text)
    assert count == 1, pattern
bundle.write_text(text, encoding="utf8")
PY
COPY --from=ide /home/.openvscode-server/out/vs/code/browser/workbench/workbench.js /workbench.js
RUN python /fetch.py

FROM python:3.11.15-slim-bookworm@sha256:d29f48a31a8b408ed19272ca1e7b10ebae13b240a27e862d3d4217c528e2e0c3 AS base
RUN apt-get update && apt-get install -y --no-install-recommends \
      git curl less nano procps zip unzip bash-completion libatomic1 libstdc++6 \
      gcc g++ gdb make cmake openjdk-17-jdk-headless sqlite3 \
    && rm -rf /var/lib/apt/lists/* \
    && useradd -m -u 1000 -s /bin/bash lab && mkdir /workspace && chown lab:lab /workspace
RUN --mount=type=cache,target=/tmp/pip PIP_CACHE_DIR=/tmp/pip pip install flask fastapi uvicorn pytest
COPY --from=node /usr/local/ /usr/local/
COPY --from=ide /home/.openvscode-server /opt/ide
# The project environment is copied into each volume. Built at its final path so its scripts stay valid.
RUN python -m venv --system-site-packages /workspace/.venv && mv /workspace/.venv /opt/venv-template && chmod -R a+rX /opt/venv-template
RUN echo '. /opt/irep/bashrc' >> /etc/bash.bashrc
ENV HOME=/home/lab TMPDIR=/home/lab/.tmp VIRTUAL_ENV=/workspace/.venv SHELL=/bin/bash \
    PATH=/workspace/.venv/bin:/opt/ide/bin:/usr/local/bin:/usr/bin:/bin \
    LANG=C.UTF-8 PIP_DISABLE_PIP_VERSION_CHECK=1 NPM_CONFIG_UPDATE_NOTIFIER=false \
    NEXT_TELEMETRY_DISABLED=1 MPLBACKEND=Agg
WORKDIR /workspace
USER 1000:1000
CMD ["irep-start","code"]

# Lab tooling, laid over every image last so that changing it does not reinstall the libraries below it.
FROM scratch AS tools
COPY --from=extensions /workbench.js /opt/ide/out/vs/code/browser/workbench/workbench.js
COPY --from=extensions /ext/ms-python.python /opt/ide/extensions/ms-python.python
COPY --from=extensions /ext/ms-python.debugpy /opt/ide/extensions/ms-python.debugpy
COPY --from=extensions /ext/ms-pyright.pyright /opt/ide/extensions/ms-pyright.pyright
COPY --from=extensions /ext/charliermarsh.ruff /opt/ide/extensions/charliermarsh.ruff
COPY extension /opt/ide/extensions/irep-runner
COPY runtime/settings.json runtime/bashrc /opt/irep/
COPY --chmod=755 runtime/irep-run runtime/irep-relay runtime/irep-start /usr/local/bin/

FROM base AS python
COPY --from=tools / /

FROM base AS science
USER root
RUN --mount=type=cache,target=/tmp/pip PIP_CACHE_DIR=/tmp/pip pip install jupyterlab==4.7.0 numpy pandas matplotlib seaborn scikit-learn scipy pillow opencv-python-headless ipython ipykernel plotly streamlit
USER 1000:1000

# Excel files in pandas. A layer of its own, late, so that the large libraries before it stay as they were built.
FROM science AS notebook
USER root
RUN --mount=type=cache,target=/tmp/pip PIP_CACHE_DIR=/tmp/pip pip install openpyxl==3.1.5
COPY --from=tools / /
USER 1000:1000

FROM base AS web
USER root
# HOME and TMPDIR: npm would otherwise leave root-owned caches in every student home and break their "npm install".
# Node looks for modules in parent folders, so /node_modules serves projects that have not run "npm install".
RUN export HOME=/root TMPDIR=/tmp && npm install --prefix /opt/web react react-dom next vite @vitejs/plugin-react typescript express && npm cache clean --force && ln -s /opt/web/node_modules /node_modules
ENV PATH=/workspace/.venv/bin:/workspace/node_modules/.bin:/opt/web/node_modules/.bin:/opt/ide/bin:/usr/local/bin:/usr/bin:/bin
COPY --from=tools / /
USER 1000:1000

FROM base AS java
USER root
RUN apt-get update && apt-get install -y --no-install-recommends maven && rm -rf /var/lib/apt/lists/*
COPY --from=tools / /
USER 1000:1000

FROM base AS cpp
USER root
RUN apt-get update && apt-get install -y --no-install-recommends clangd && rm -rf /var/lib/apt/lists/*
COPY --from=extensions /ext/llvm-vs-code-extensions.vscode-clangd /opt/ide/extensions/llvm-vs-code-extensions.vscode-clangd
COPY --from=tools / /
USER 1000:1000

# PostgreSQL and MariaDB run as the student, on loopback, started by bridge/databases. Data stays in the home volume.
FROM base AS database
USER root
RUN export TMPDIR=/tmp && apt-get update && apt-get install -y --no-install-recommends postgresql postgresql-contrib mariadb-server && rm -rf /var/lib/apt/lists/* /var/lib/mysql /var/lib/postgresql
RUN --mount=type=cache,target=/tmp/pip PIP_CACHE_DIR=/tmp/pip pip install "psycopg[binary]" pymysql
COPY --from=tools / /
USER 1000:1000

FROM science AS torch
USER root
RUN --mount=type=cache,target=/tmp/pip PIP_CACHE_DIR=/tmp/pip pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu && PIP_CACHE_DIR=/tmp/pip pip install transformers
RUN --mount=type=cache,target=/tmp/pip PIP_CACHE_DIR=/tmp/pip pip install openpyxl==3.1.5
COPY --from=tools / /
USER 1000:1000

FROM science AS torch-gpu
USER root
RUN --mount=type=cache,target=/tmp/pip PIP_CACHE_DIR=/tmp/pip pip install torch==2.11.0 torchvision --index-url https://download.pytorch.org/whl/cu128 && PIP_CACHE_DIR=/tmp/pip pip install transformers
RUN --mount=type=cache,target=/tmp/pip PIP_CACHE_DIR=/tmp/pip pip install openpyxl==3.1.5
COPY --from=tools / /
USER 1000:1000

FROM science AS tensorflow
USER root
RUN --mount=type=cache,target=/tmp/pip PIP_CACHE_DIR=/tmp/pip pip install tensorflow-cpu
RUN --mount=type=cache,target=/tmp/pip PIP_CACHE_DIR=/tmp/pip pip install openpyxl==3.1.5
COPY --from=tools / /
USER 1000:1000


# --- Virtual machines -------------------------------------------------------------------------------------------------
# Labs that need root, systemd, containers or a kernel run in a real Ubuntu machine. Each stage below adds the tools of
# one lab. "disk-*" turns that file system into a disk image, and the final stage pairs it with QEMU.
FROM ubuntu:24.04@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09 AS guest
RUN rm -f /etc/dpkg/dpkg.cfg.d/excludes && apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      linux-image-virtual systemd systemd-sysv systemd-resolved dbus udev kmod sudo openssh-server openssh-client ca-certificates \
      curl wget git less nano vim-tiny man-db bash-completion procps psmisc htop lsof strace sysstat file tree jq zip unzip rsync acl \
      iproute2 iputils-ping iputils-tracepath traceroute dnsutils net-tools netcat-openbsd iptables nftables ufw \
      cron at logrotate rsyslog python3 python3-venv python3-pip build-essential gdb \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --reinstall --no-install-recommends coreutils bash findutils grep sed tar util-linux passwd
COPY --from=ide /home/.openvscode-server /opt/ide
COPY --chmod=644 vm/units/ /etc/systemd/system/
COPY --chmod=755 vm/setup.sh vm/irep-agent vm/irep-key /usr/local/bin/
RUN setup.sh && rm /usr/local/bin/setup.sh

FROM guest AS guest-network
COPY --chmod=755 vm/irep-net /usr/local/bin/
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      nginx-light haproxy dnsmasq-base tcpdump nmap iperf3 socat mtr-tiny openssl whois ethtool bridge-utils apache2-utils \
    && systemctl disable nginx haproxy && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*.deb

# Release files, pinned by checksum. A changed file stops the build.
FROM guest AS downloads
WORKDIR /d
COPY <<'SUMS' /d/sums
c020da3e2b9e6ab1484119034bfe4233aa2b1669fc10e2455edded020ccd0510  terraform.zip
fd5382d25a14f19fd03c6190407bd1e940492b81cbf72c00a6d0743a0eba7068  tofu.zip
SUMS
RUN curl -fsSL -o terraform.zip https://releases.hashicorp.com/terraform/1.17.3/terraform_1.17.3_linux_amd64.zip \
    && curl -fsSL -o tofu.zip https://github.com/opentofu/opentofu/releases/download/v1.13.13/tofu_1.13.13_linux_amd64.zip \
    && sha256sum -c sums && mkdir /out && unzip -qo terraform.zip terraform -d /out && unzip -qo tofu.zip tofu -d /out
FROM guest AS downloads-devops
WORKDIR /d
COPY <<'SUMS' /d/sums
ad6b0a993104a25431e33689048daa021c446e0dbe084da22ab3efe4cea65107  k3s
9bd1081c012605c23abab108706f6b6e6a21901018c7525ae189893dbfe7dc08  k3s-images.tar.zst
244abf6b011257ae959be907d618a8243863991020190c9107e151b545e32cdd  act.tar.gz
SUMS
RUN k=https://github.com/k3s-io/k3s/releases/download/v1.37.4%2Bk3s1 \
    && curl -fsSL -o k3s $k/k3s && curl -fsSL -o k3s-images.tar.zst $k/k3s-airgap-images-amd64.tar.zst \
    && curl -fsSL -o act.tar.gz https://github.com/nektos/act/releases/download/v0.2.99/act_Linux_x86_64.tar.gz \
    && sha256sum -c sums && tar xzf act.tar.gz act && chmod 755 k3s act
FROM guest AS downloads-cloud
WORKDIR /d
COPY <<'SUMS' /d/sums
814ff4b326b77832924082ce5b23a562795d56972db977a6fe0a64ff683c7129  aws.zip
75a98e5fd27078170a9ad33ff87a630d1248595cacf91b464a9c341b2213de61  gcloud.tar.gz
6d4d63ecde9772b34aea4a23d159179dab050ad5d0163d2718d619c88728d8ab  weed.tar.gz
0f2f9f6884417acd5cc27126a9aa237ccc627372a4aa5008b399641de6db9469  gcs.tar.gz
SUMS
RUN curl -fsSL -o aws.zip https://awscli.amazonaws.com/awscli-exe-linux-x86_64-2.44.7.zip \
    && curl -fsSL -o gcloud.tar.gz https://dl.google.com/dl/cloudsdk/channels/rapid/downloads/google-cloud-cli-596.0.1-linux-x86_64.tar.gz \
    && curl -fsSL -o weed.tar.gz https://github.com/seaweedfs/seaweedfs/releases/download/4.59/linux_amd64.tar.gz \
    && curl -fsSL -o gcs.tar.gz https://github.com/fsouza/fake-gcs-server/releases/download/v1.56.1/fake-gcs-server_1.56.1_Linux_amd64.tar.gz \
    && sha256sum -c sums && unzip -q aws.zip && ./aws/install && tar xzf gcloud.tar.gz -C /opt \
    && mkdir /out && tar xzf weed.tar.gz -C /out weed && tar xzf gcs.tar.gz -C /out fake-gcs-server && chown root:root /out/*
FROM guest AS azure
RUN python3 -m venv /opt/az && /opt/az/bin/pip install --no-cache-dir -q azure-cli==2.94.1
FROM guest AS oracle
RUN python3 -m venv /opt/oci && /opt/oci/bin/pip install --no-cache-dir -q oci-cli==3.99.1
FROM guest AS moto
RUN python3 -m venv /opt/moto && /opt/moto/bin/pip install --no-cache-dir -q 'moto[server]==5.2.7'
FROM node AS azurite
RUN npm install --prefix /opt/azurite azurite@3.38.0 && npm cache clean --force

# Docker runs inside the student's own machine. The host's Docker is never reachable from here.
FROM guest AS guest-docker
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      docker.io docker-compose-v2 docker-buildx ansible-core python3-docker zstd && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*.deb \
    && usermod -aG docker lab && systemctl disable docker.service && systemctl enable docker.socket
COPY vm/docker/daemon.json /etc/docker/daemon.json
COPY --chown=1000:1000 vm/docker/config.json /home/lab/.docker/config.json
COPY vm/docker/config.json /root/.docker/config.json
COPY --from=downloads /out/ /usr/local/bin/
# One copy of each Terraform provider, on the system disk and not in every project.
RUN install -d -o lab -g lab /home/lab/.terraform.d /home/lab/.terraform.d/plugin-cache && echo 'TF_PLUGIN_CACHE_DIR="/home/lab/.terraform.d/plugin-cache"' >> /etc/environment

FROM guest-docker AS guest-devops
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends gh nginx-light \
    && systemctl disable nginx && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*.deb
COPY --from=downloads-devops /d/k3s /d/act /usr/local/bin/
COPY --from=downloads-devops /d/k3s-images.tar.zst /opt/irep/
COPY vm/docker/k3s.service /etc/systemd/system/
# Kubernetes starts when the student asks for it: sudo systemctl start k3s
RUN ln -s k3s /usr/local/bin/kubectl && install -d -o lab -g lab /home/lab/.kube && ln -s /etc/rancher/k3s/k3s.yaml /home/lab/.kube/config \
    && echo 'KUBECONFIG="/etc/rancher/k3s/k3s.yaml"' >> /etc/environment && printf -- '-P ubuntu-latest=node:22-bookworm-slim\n' > /home/lab/.actrc

FROM guest-docker AS guest-cloud
COPY --from=downloads-cloud /usr/local/aws-cli /usr/local/aws-cli
COPY --from=downloads-cloud /opt/google-cloud-sdk /opt/google-cloud-sdk
COPY --from=downloads-cloud /out/ /usr/local/bin/
COPY --from=azure /opt/az /opt/az
COPY --from=oracle /opt/oci /opt/oci
COPY --from=moto /opt/moto /opt/moto
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=azurite /opt/azurite /opt/azurite
COPY vm/cloud/s3.json /opt/irep/
COPY vm/cloud/*.service /etc/systemd/system/
COPY --chmod=755 vm/cloud/irep-cloud /usr/local/bin/
COPY --chown=1000:1000 vm/cloud/aws-config /home/lab/.aws/config
COPY --chown=1000:1000 --chmod=600 vm/cloud/aws-credentials /home/lab/.aws/credentials
RUN ln -s /usr/local/aws-cli/v2/current/bin/aws /usr/local/bin/aws && ln -s /opt/az/bin/az /opt/oci/bin/oci /opt/google-cloud-sdk/bin/gcloud /opt/google-cloud-sdk/bin/gsutil /usr/local/bin/ \
    && chown lab:lab /home/lab/.aws && printf 'AZURE_STORAGE_CONNECTION_STRING="UseDevelopmentStorage=true"\nAZURE_CORE_COLLECT_TELEMETRY="false"\n' >> /etc/environment \
    && printf 'CLOUDSDK_CORE_PROJECT="irep-local"\nCLOUDSDK_AUTH_DISABLE_CREDENTIALS="true"\nCLOUDSDK_CORE_DISABLE_USAGE_REPORTING="true"\nCLOUDSDK_API_ENDPOINT_OVERRIDES_STORAGE="http://localhost:4443/storage/v1/"\n' >> /etc/environment \
    && systemctl enable irep-moto irep-s3 irep-azurite irep-gcs

FROM python:3.11.15-slim-bookworm@sha256:d29f48a31a8b408ed19272ca1e7b10ebae13b240a27e862d3d4217c528e2e0c3 AS qemu
RUN apt-get update && apt-get install -y --no-install-recommends qemu-system-x86 qemu-utils openssh-client e2fsprogs procps curl \
    && rm -rf /var/lib/apt/lists/* && useradd -m -u 1000 -s /bin/bash lab && mkdir /workspace /vm && chown lab:lab /workspace
COPY --chmod=755 vm/irep-vm vm/irep-exec /usr/local/bin/
ENV HOME=/home/lab

FROM qemu AS mkdisk
COPY --chmod=755 vm/mkdisk /usr/local/bin/

FROM mkdisk AS disk-linux
RUN --mount=type=bind,from=guest,target=/rootfs,rw --mount=type=bind,from=tools,target=/tools mkdisk
FROM qemu AS linux
COPY --from=disk-linux /vm/ /vm/
USER 1000:1000
CMD ["irep-vm"]

FROM mkdisk AS disk-network
RUN --mount=type=bind,from=guest-network,target=/rootfs,rw --mount=type=bind,from=tools,target=/tools mkdisk
FROM qemu AS network
COPY --from=disk-network /vm/ /vm/
USER 1000:1000
CMD ["irep-vm"]

FROM mkdisk AS disk-devops
RUN --mount=type=bind,from=guest-devops,target=/rootfs,rw --mount=type=bind,from=tools,target=/tools mkdisk
FROM qemu AS devops
COPY --from=disk-devops /vm/ /vm/
USER 1000:1000
CMD ["irep-vm"]

FROM mkdisk AS disk-cloud
RUN --mount=type=bind,from=guest-cloud,target=/rootfs,rw --mount=type=bind,from=tools,target=/tools mkdisk
FROM qemu AS cloud
COPY --from=disk-cloud /vm/ /vm/
USER 1000:1000
CMD ["irep-vm"]
