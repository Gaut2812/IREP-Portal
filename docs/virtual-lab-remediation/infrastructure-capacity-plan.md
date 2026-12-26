# Virtual Lab: capacity plan

**Measured** and **projected** values are kept apart. Only the first table was measured. Nothing in the second table was tested, and no server was bought.

## 1. Measured on the development computer

12 threads (Intel i5-12450HX), 7.6 GB for Docker, one NVIDIA RTX 3050 with 6 GB, browsers and other programs on the same computer.

| Students at once | Started | Start, median / maximum | Terminal answer, median | Lost connections | Free memory of the computer |
|---:|---:|---:|---:|---:|---:|
| 1 | 1 | 1.9 / 1.9 s | 18 ms | 0 | 961 MB |
| 5 | 5 | 3.0 / 4.6 s | 13 ms | 0 | 798 MB |
| 10 | 5, the others waited in the queue | 3.6 / 6.2 s | 14 ms | 0 | 377 MB (lowest 291 MB) |

**Verified capacity of this computer: 5 students in container labs, or 1 in a virtual machine lab.** Runs with 25 and more students were not started.

| Environment | Memory in use |
|---|---|
| Web lab, editor open | 128 to 150 MB of 2 GB (container) |
| Cloud lab, emulators running | 1.85 GB of 3.5 GB (virtual machine with QEMU) |
| Only one virtual machine fits at the same time next to the other services | The manager refuses or queues a second one |

## 2. Projected need

Rules of the manager (`infra/workspaces/manager.py`): 1 GB for each container lab, memory of the machine plus 0.5 GB for each virtual machine (Linux and Networking 2.5 GB, Cloud 3.5 GB, DevOps 4.5 GB), 1.5 GB kept free. It gives out at most four virtual processors for each real one, and each lab has two (DevOps and Cloud four).

| Students at once | Memory, all containers | Memory, all Linux machines | Memory, all DevOps | Cores | Storage | Virtual machines | Lab servers |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 12 GB | 27 GB | 47 GB | 5 | 160 GB | up to 10 | 1 |
| 25 | 27 GB | 64 GB | 114 GB | 13 | 250 GB | up to 25 | 1 |
| 50 | 52 GB | 127 GB | 227 GB | 25 | 400 GB | up to 50 | 1 |
| 100 | 102 GB | 252 GB | 452 GB | 50 | 700 GB | up to 100 | 1 to 2 |
| 200 | 202 GB | 502 GB | 902 GB | 100 | 1.3 TB | up to 200 | 2 to 4 |
| 500 | 502 GB | 1.3 TB | 2.3 TB | 250 | 3.1 TB | up to 500 | 5 to 10 |

- **Cores:** 2 virtual processors for each student, 4 virtual for each real one. DevOps and Cloud need twice as much. Classes that compile or train at the same moment need more.
- **Storage:** 6 GB for each student (limit of one project), 60 GB for images, 40 GB reserve. A student with several projects needs more; set a rule for old projects.
- **GPU:** one student at a time for each card. For a class of 25, plan CPU training with small data, booked GPU time, or several cards. Sharing one card among students is not built.
- **Bandwidth (assumption, not measured):** 1 Mbit/s for each active student, short peaks of 10 Mbit/s when an editor opens. 25 students: a line with 100 Mbit/s is enough. Package downloads go out through the filter and count too.
- **Database:** an open lab sends a sign of life every 15 seconds, about 4 requests a minute for each student. 500 students make about 35 requests a second. PostgreSQL with 2 cores and 4 GB is enough for that; the API then needs about 4 processes. Not measured.
- **Manager:** it uses one waiting thread for each session and one JSON file for its records. One server with up to 200 seats is the configured maximum.

## 3. What to install

| Stage | Portal server | Lab server |
|---|---|---|
| Pilot, 25 students, one Linux lab at a time or container labs | 2 to 4 cores, 8 GB | **16 cores, 64 GB, 500 GB NVMe, x86-64 with KVM** |
| Two classes, 50 students | 4 cores, 16 GB | 32 cores, 128 GB, 1 TB |
| 100 students | 4 to 8 cores, 16 GB, database apart | Two servers of the size above |
| 200 and more | As above, several API processes | Several servers. **This needs a change first:** sessions and queue must move from the manager's files to PostgreSQL or Valkey, and the API must choose a server |

## 4. Oracle Cloud

- The free A1 servers have Arm processors. The lab images are built for x86-64, and A1 offers no nested KVM. **They can carry the portal, not these labs.** Container labs would need Arm images first; the virtual machine labs cannot run there.
- x86-64 flexible instances (E4, E5) fit the container labs. Whether `/dev/kvm` is available on such an instance must be checked on a test instance before any decision; bare metal shapes have it and cost much more.
- GPU shapes are paid and must be requested. Check driver and stock in the region first.
- The files in `infra/workspaces/prod` use only Docker, Caddy and a private network, so they also run at other providers.

## 5. Before the numbers count

1. Run `scripts/perf.mjs` with 10 and 25 students from **another** computer against the lab server.
2. Watch `irep_lab_memory_free_mib` and the queue in Prometheus during one real class.
3. Then set the number of seats on the Live page. Do not raise it above what was measured.

## 6. How the server protects itself

A workspace starts only when a seat, planned memory, really free memory, processor share and 4 GB of disk are there. Others wait in a queue. Idle workspaces stop after 15 minutes, a session ends after 2 hours, and a project cannot grow above its limit. Raising the limits does not add memory: with 7.6 GB for Docker the manager still refuses.
