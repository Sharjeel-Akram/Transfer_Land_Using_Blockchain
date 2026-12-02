# Deployment Guide

This guide covers a local demo and a single Linux VM. The repository currently targets the Hyperledger Fabric test network; it is **not production-ready for legal land records**. For architecture and application flows, see the [Developer Guide](./Developer%20Guide.md).

## 1. Components and versions

| Component | Repository expectation |
| --- | --- |
| Fabric peer/orderer tools and images | Fabric 2.5.16 |
| Fabric CA | 1.5.17 |
| CouchDB | 3.1.1 |
| Node.js | `package.json` declares Node >= 12; use a currently supported LTS and test the legacy Fabric SDK dependencies. |
| MySQL | MySQL 8.0 in the provided local setup. |
| Network | Docker Engine/Desktop and Docker Compose. |

The `network.sh` script expects Fabric binaries in `Source/bin` and Fabric config in `Source/config`. These are generated prerequisites and may not be included in a fresh Git clone.

## 2. Local deployment on Windows

The repository's Fabric scripts are Bash scripts. On Windows, use Ubuntu in WSL2 for Fabric/Docker commands and PowerShell for the Node application, as described in the root README.

### Prerequisites

1. Install Git, Docker Desktop with Linux containers, and an Ubuntu WSL2 distribution.
2. Enable Docker Desktop's WSL integration for that Ubuntu distribution.
3. Install Node.js/npm on Windows (or in WSL) and verify `node --version` and `npm --version`.
4. Clone the repository if it is not already present:

```powershell
git clone https://github.com/Sharjeel-Akram/Transfer_Land_Using_Blockchain
cd Transfer_Land_Using_Blockchain
```

### Install Fabric command-line tools

Do this in WSL/Ubuntu. The installer clones the Fabric samples repository and downloads the matching binaries/configuration:

```bash
cd /path/to/Transfer_Land_Using_Blockchain/Source
curl -sSLO https://raw.githubusercontent.com/hyperledger/fabric/main/scripts/install-fabric.sh
chmod +x install-fabric.sh
./install-fabric.sh --fabric-version 2.5.16 --ca-version 1.5.17 samples binary

# network.sh in this project expects these directories one level above land-network
mkdir -p bin config
cp -a fabric-samples/bin/. bin/
cp -a fabric-samples/config/. config/
test -x bin/peer && test -x bin/configtxgen && test -f config/core.yaml
```

If `fabric-samples` already exists, back it up or use a clean tools directory before running the installer. The Docker images are pinned by the Compose files and will be pulled when the network starts.

### Start the Fabric network and deploy chaincode

Run in WSL/Ubuntu from the repository's Fabric network directory:

```bash
cd /path/to/Transfer_Land_Using_Blockchain/Source/land-network
./network.sh up createChannel -c mychannel -ca -s couchdb
./network.sh deployCC \
  -ccn basic \
  -ccp ../asset-transfer-basic/chaincode-javascript \
  -c mychannel \
  -ccl javascript
```

The first command creates development certificates, starts the three CAs, orderer, two peers and CouchDB state stores, and creates `mychannel`. The second packages/installs/approves/commits the `basic` JavaScript chaincode on that channel. Wait for the script to report successful deployment before starting the application.

### Start MySQL and load the schema

The current app expects MySQL at `localhost:3306`, database `test`, user `root` and an empty password. This configuration is **demo-only**. The following binds MySQL to loopback so it is not directly exposed to the LAN:

```bash
cd /path/to/Transfer_Land_Using_Blockchain

docker run --name land-demo-mysql \
  -e MYSQL_ALLOW_EMPTY_PASSWORD=yes \
  -e MYSQL_DATABASE=test \
  -p 127.0.0.1:3306:3306 \
  -v land-demo-mysql:/var/lib/mysql \
  -d mysql:8.0

docker exec land-demo-mysql mysql -uroot -e \
  "ALTER USER 'root'@'%' IDENTIFIED WITH mysql_native_password BY ''; ALTER USER 'root'@'localhost' IDENTIFIED WITH mysql_native_password BY '';"

docker exec -i land-demo-mysql mysql -uroot \
  < Source/asset-transfer-basic/application-javascript/database/schema.sql
docker exec -i land-demo-mysql mysql -uroot \
  < Source/asset-transfer-basic/application-javascript/database/demo_seed.sql
```

Use the schema import once per fresh database. The seed contains synthetic sample data only and currently does not align cleanly with `InitLedger()`; see the Developer Guide before approving those seed rows. If the named container already exists, start it with `docker start land-demo-mysql`; do not recreate or remove its volume just to restart the app.

### Start the local web app

In PowerShell:

```powershell
Set-Location "D:\path\to\Transfer_Land_Using_Blockchain\Source\asset-transfer-basic\application-javascript"
npm ci
$env:PORT = "3001"
$env:SUPER_ADMIN_USERNAME = "<choose-admin-username>"
$env:SUPER_ADMIN_PASSWORD = "<choose-a-unique-admin-password>"
npm start
```

Open `http://localhost:3001`. Do not use the code's fallback Super Admin credentials outside a throwaway local demo. The app listens on `127.0.0.1`, not on every network interface.

To try the application, register two synthetic Creator accounts at `/register_user_form`, sign in to `/admin/login` using the environment-configured Super Admin identity, approve the citizens, and create/activate a Patwari account from the Patwari control panel. Fabric CA must be running for registration to create usable wallet identities. Demo accounts stored in another database are not created by the schema or seed scripts.

### Optional protected public demo

Run a second Node process in another PowerShell terminal. Use a unique passcode and a long random session secret; these are separate from the citizen and Super Admin credentials:

```powershell
Set-Location "D:\path\to\Transfer_Land_Using_Blockchain\Source\asset-transfer-basic\application-javascript"
$env:PORT = "3002"
$env:PUBLIC_DEMO_USERNAME = "demo"
$env:PUBLIC_DEMO_PASSWORD = "<choose-a-long-demo-only-passcode>"
$env:SESSION_SECRET = "<generate-a-long-random-secret>"
$env:SUPER_ADMIN_USERNAME = "<choose-admin-username>"
$env:SUPER_ADMIN_PASSWORD = "<choose-a-unique-admin-password>"
npm start
```

Then start a temporary Cloudflare tunnel in another terminal:

```powershell
& "C:\Program Files (x86)\cloudflared\cloudflared.exe" tunnel --no-autoupdate --url http://127.0.0.1:3002
```

The displayed `trycloudflare.com` address is temporary. It only works while the tunnel, app, Fabric and MySQL remain running. The Basic Auth gate protects the demo URL; app login is still required for citizen functions.

## 3. Deployment on a Linux VM

Use a single Ubuntu VM for a demo. Keep the Fabric network, MySQL and Node app on the same machine initially because the generated connection profile points to `localhost`. A production multi-host deployment needs revised connection profiles, TLS/DNS planning and a managed secrets strategy.

### VM and network access

1. Provision an Ubuntu LTS VM with enough disk for Docker images, ledger volumes and CA state.
2. Permit SSH only from trusted administrator IPs. For public HTTP access, expose only ports 80/443 at the cloud firewall. Do **not** expose MySQL 3306, CouchDB 5984/7984, peer 7051/9051, orderer 7050 or CA ports to the Internet.
3. Install Docker Engine and the Compose plugin using the [official Docker Engine instructions](https://docs.docker.com/engine/install/ubuntu/).
4. Install Git, curl and a currently supported Node.js LTS. Ensure the `docker` command and `docker compose` work for the deployment operator.
5. Clone the project into a stable path, for example `/opt/Transfer_Land_Using_Blockchain`, and follow the Fabric binary installation and network/chaincode steps in sections 2 above, using Linux paths.

The Compose files publish several Fabric development ports on the VM. Enforce the firewall at both the cloud security-group layer and host layer; do not rely only on the app binding to loopback.

### Database and application configuration

For a demo VM, create MySQL using the loopback-bound Docker command in section 2 and load `schema.sql`. For anything beyond a disposable demo:

- Do not use a blank root password. Create a least-privilege application user and update the database connection configuration in `routes.js` to use environment variables and that user.
- Set distinct strong values for `SUPER_ADMIN_USERNAME` and `SUPER_ADMIN_PASSWORD`. The current source has fallback development credentials.
- Set `PUBLIC_DEMO_USERNAME`, `PUBLIC_DEMO_PASSWORD` and `SESSION_SECRET` when enabling the public Basic Auth gate. The source exits at startup if only one Basic Auth value is set or if public mode lacks a session secret.
- Keep secrets in a root-readable environment file or a secrets manager, not in Git or a shell script. Protect the file with restrictive permissions (for example `chmod 600`).
- The current Express session store is in-memory. Use a persistent session store before running multiple app instances or relying on sessions surviving restarts.
- Keep the generated `application-javascript/wallet` and Fabric CA/organization private material readable only by the service account that needs it.
- Keep `application-javascript/private-uploads/` on persistent storage writable by the app service account. It contains original parcel photos and deed PDFs; losing it leaves database file records without their documents.

Example environment file for a protected single-instance demo (replace every placeholder):

```text
PORT=3002
PUBLIC_DEMO_USERNAME=demo
PUBLIC_DEMO_PASSWORD=<unique-demo-only-passcode>
SESSION_SECRET=<long-random-session-secret>
SUPER_ADMIN_USERNAME=<unique-admin-username>
SUPER_ADMIN_PASSWORD=<unique-admin-password>
```

`app.js` does not load a `.env` file automatically. Environment variables must be supplied by systemd, the shell, or the chosen service manager.

### Run the app with systemd

Create a dedicated unprivileged service account, install npm dependencies, and ensure the service account can write its wallet directory and read the generated Fabric connection profile/certificates. Create `/etc/land-registry/app.env` with the environment above and restrictive permissions.

Example `/etc/systemd/system/land-registry.service`:

```ini
[Unit]
Description=Land Registry Node application
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
User=landapp
WorkingDirectory=/opt/Transfer_Land_Using_Blockchain/Source/asset-transfer-basic/application-javascript
EnvironmentFile=/etc/land-registry/app.env
ExecStart=/usr/bin/node app.js
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Adjust `/usr/bin/node` to the path returned by `command -v node` on the VM. Start and inspect the service:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now land-registry
sudo systemctl status land-registry
sudo journalctl -u land-registry -f
```

Fabric and MySQL must also have restart policies or their own systemd/Compose management. Starting Node alone does not start the ledger network.

### Publish through HTTPS

Put Nginx, Caddy or a managed HTTPS proxy in front of the app. Keep Node bound to `127.0.0.1` and proxy to `http://127.0.0.1:3002`. Terminate TLS at the proxy, enable `X-Forwarded-Proto` and `Host` forwarding, and do not open port 3002 publicly. Use a stable DNS name and a valid TLS certificate.

For a temporary test only, Cloudflare Quick Tunnel can target `http://127.0.0.1:3002`. For an always-available URL, use a named Cloudflare Tunnel or a domain/reverse-proxy setup; Quick Tunnel URLs are ephemeral.

## 4. Verification checklist

Run these checks after startup:

```bash
docker ps
# For a local-only instance:
curl -I http://127.0.0.1:3001/
# For the protected instance:
curl -u "$PUBLIC_DEMO_USERNAME:$PUBLIC_DEMO_PASSWORD" -I http://127.0.0.1:3002/
```

Then verify in a browser:

1. Public landing page loads.
2. Registration creates a pending citizen account while Fabric CA is online.
3. Super Admin login/dashboard load and can approve that synthetic user.
4. Approved citizen can sign in and open the registry/search/history pages.
5. Submit a synthetic parcel with at least one photo and one dummy PDF deed. Confirm the Super Admin forwards it, the Patwari reviews and signs it, and only the final Super Admin approval publishes it to Fabric.
6. Submit a purchase request between two active Creator accounts. Confirm the seller sees an anonymous request before Super Admin approval, then sees the buyer's registered identity after approval. Test seller, buyer and Patwari signatures; ownership should remain unchanged until the final Patwari signature.
7. As a parcel owner, submit an update or decommission request. Confirm the parcel stays unchanged until a Patwari approves it and that its history remains available after decommission.
8. Check app logs (`journalctl` or the terminal), Docker container status and MySQL logs if any request returns 5xx.

There is no dedicated health-check endpoint in the current app. A successful landing-page response alone does not prove that MySQL, Fabric, CA enrollment and chaincode calls all work.

## 5. Data safety and shutdown

- Use synthetic data only. This network is a Fabric test network with development CA/CouchDB settings.
- Back up the MySQL volume, Fabric ledger volumes, generated organization/CA materials, application wallet and `Source/asset-transfer-basic/application-javascript/private-uploads/` before maintenance. Workflow file metadata and signatures are in MySQL, but original parcel files are stored separately on disk.
- `./network.sh down` is destructive: its implementation removes Compose volumes, ledger data, generated organization/CA material and channel artifacts. Do not use it as an ordinary stop/restart command when you need to preserve data.
- Stop the Node process with Ctrl+C locally or `sudo systemctl stop land-registry` on a VM. To stop Docker components while retaining state, use carefully reviewed `docker compose stop` commands; do not add `--volumes`.
- Keep public access behind HTTPS and a strong demo gate. This prototype's visible and wallet-based signatures, identity fields and printable agreement are not official e-signatures or a legally recognized Inteqal. It still requires database, credential, session-store, chaincode-authorization, identity-document and seed-data work before it can be considered production-grade.
