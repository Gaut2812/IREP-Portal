#!/bin/bash
# Build step: turn the Ubuntu container image into a bootable guest.
set -eux
proxy=http://irep-lab-egress:3128
none=localhost,127.0.0.1,::1,10.0.2.15,10.42.0.0/16,10.43.0.0/16,172.16.0.0/12,192.168.0.0/16,.svc,.cluster.local
cat > /etc/environment <<E
PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
HTTP_PROXY="$proxy"
HTTPS_PROXY="$proxy"
NO_PROXY="$none"
http_proxy="$proxy"
https_proxy="$proxy"
no_proxy="$none"
LANG="C.UTF-8"
E
mkdir -p /etc/systemd/system.conf.d /etc/systemd/network /etc/systemd/journald.conf.d /etc/apt/apt.conf.d /etc/ssh/sshd_config.d
printf '[Manager]\nDefaultEnvironment="HTTP_PROXY=%s" "HTTPS_PROXY=%s" "NO_PROXY=%s" LANG=C.UTF-8\nDefaultTimeoutStopSec=8s\n' $proxy $proxy "$none" > /etc/systemd/system.conf.d/irep.conf
echo 'APT::Update::Error-Mode "any"; Acquire::Retries "3";' > /etc/apt/apt.conf.d/80irep
echo 'Defaults env_keep += "HTTP_PROXY HTTPS_PROXY NO_PROXY http_proxy https_proxy no_proxy"
lab ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/irep && chmod 440 /etc/sudoers.d/irep
printf '[Match]\nName=eth0\n[Network]\nDHCP=ipv4\nLinkLocalAddressing=no\n' > /etc/systemd/network/10-eth0.network
printf '[Journal]\nStorage=persistent\nSystemMaxUse=100M\n' > /etc/systemd/journald.conf.d/irep.conf
printf 'PasswordAuthentication no\nPermitRootLogin prohibit-password\nUseDNS no\n' > /etc/ssh/sshd_config.d/irep.conf
echo '/dev/vda / ext4 defaults,x-systemd.growfs 0 1
workspace /workspace 9p trans=virtio,version=9p2000.L,msize=262144,cache=mmap,nofail 0 0' > /etc/fstab
userdel -r ubuntu 2>/dev/null || true
# The proxy has a one-word name, which systemd-resolved does not look up on its own.
mkdir -p /etc/systemd/resolved.conf.d && printf "[Resolve]\nResolveUnicastSingleLabel=yes\nLLMNR=no\n" > /etc/systemd/resolved.conf.d/irep.conf
useradd -m -u 1000 -s /bin/bash -G adm,sudo lab
mkdir -p /workspace /opt/irep && chown lab:lab /workspace
ln -sf /usr/bin/python3 /usr/local/bin/python; ln -sf /usr/bin/python3 /usr/local/bin/python3
echo '. /opt/irep/bashrc' >> /etc/bash.bashrc; rm -f /home/lab/.bashrc
echo irep-lab > /etc/hostname 2>/dev/null || true
: > /etc/machine-id
systemctl enable systemd-networkd systemd-resolved ssh cron irep-key irep-ide irep-agent
systemctl disable apt-daily.timer apt-daily-upgrade.timer motd-news.timer systemd-networkd-wait-online ssh.socket 2>/dev/null || true
systemctl mask systemd-networkd-wait-online
rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*.deb /etc/ssh/ssh_host_*
