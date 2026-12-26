# Networking lab

A real network inside your own machine. It cannot reach other students or the campus network.

```
client 10.10.1.10 --- router 10.10.1.1 | 10.10.2.1 --- web1 10.10.2.11, web2 10.10.2.12, lb 10.10.2.20
```

1. `irep-net up`, then `irep-net status`
2. `irep-net run client ping -c 2 web1.lab` and `irep-net run client traceroute -n 10.10.2.11`
3. `irep-net run client dig web1.lab`
4. `bash servers.sh`, then `irep-net run client curl http://web1.lab`
5. Load balancing: `irep-net run lb haproxy -D -f /workspace/haproxy.cfg`, then `irep-net run client curl http://lb.lab`
6. Firewall: `irep-net run router iptables -A FORWARD -p tcp -d 10.10.2.11 --dport 80 -j DROP`
7. Watch packets: `irep-net run router tcpdump -n -i eth0`
8. `irep-net down`
