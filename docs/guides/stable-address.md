# Give a roaming host a stable address

**Status:** Released in v2.0.0. Applies to `main`.

**A host that changes networks.** Kubernetes expects a node to keep its address
for the life of the cluster. On a laptop that moves between Wi-Fi networks, k3s
keeps the address it saw at startup: the in-cluster `kubernetes` service then
points at an address that no longer exists, and the console shows no instances
while `/api/state` waits for timeouts. Give k3s a fixed identity on a dummy
interface, and advertise the stable address clients actually use separately:

```ini
# /etc/systemd/system/k3s-node-ip.service
[Unit]
Description=Stable dummy IP for k3s node identity
Before=k3s.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/sh -c 'ip link show dummy0 >/dev/null 2>&1 || ip link add dummy0 type dummy; ip addr replace 192.0.2.10/32 dev dummy0; ip link set dummy0 up'

[Install]
WantedBy=multi-user.target
```

```yaml
# /etc/rancher/k3s/config.yaml
node-ip: "192.0.2.10"
advertise-address: "192.0.2.10"
node-external-ip: "198.51.100.10"   # a stable overlay address, for example
flannel-iface: "dummy0"
tls-san:
  - "192.0.2.10"
  - "198.51.100.10"
```

Enable the unit and restart k3s once. The node then reports the dummy address as
its InternalIP and the stable address as its ExternalIP; `BASE_DOMAIN` should be
pinned to the ExternalIP (the scripts prefer ExternalIP when auto-detecting).
Changing Wi-Fi no longer changes the address of the API, the nodes or Flannel.

The console is then at `http://console.<your-domain>`. The browser shows its
own login screen and keeps an HttpOnly session cookie; HTTP Basic auth remains
available on the API for curl, scripts and CI.

```bash
./scripts/console-password.sh              # show the login and the password
./scripts/console-password.sh <password>   # change the password
```

The user is `CONSOLE_USER` in `config.env`; the password lives in a Kubernetes
Secret, and the console is rolled whenever either changes, so what the script
prints is always what the running console accepts.

---
