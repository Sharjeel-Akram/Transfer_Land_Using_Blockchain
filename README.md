# Transfer_Land_Using_Blockchain

Land-transfer demo built with Hyperledger Fabric, Node.js, Express, and MySQL.

## Guides

- [Developer Guide](Documentation/Developer%20Guide.md) - repository map, component interactions and end-to-end code flows.
- [Deployment Guide](Documentation/Deployment%20Guide.md) - local Windows/WSL setup and Linux VM deployment.

## Local demo setup

These commands use the actual paths in this repository. Run Fabric commands from Ubuntu/WSL and Node commands from PowerShell.

### Start Fabric and deploy chaincode

```bash
cd "Source/land-network"
./network.sh up createChannel -c mychannel -ca -s couchdb
docker compose -f compose/compose-ca.yaml -f compose/docker/docker-compose-ca.yaml up -d
./network.sh deployCC -ccn basic -ccp ../asset-transfer-basic/chaincode-javascript -c mychannel -ccl javascript
```

### Create the local MySQL database

Run these commands from the repository root in WSL. This demo expects a local MySQL instance on port 3306, with a blank root password. The following Docker setup binds MySQL to this computer only:

```bash
docker run --name land-demo-mysql -e MYSQL_ALLOW_EMPTY_PASSWORD=yes -e MYSQL_DATABASE=test -p 127.0.0.1:3306:3306 -v land-demo-mysql:/var/lib/mysql -d mysql:8.0
docker exec land-demo-mysql mysql -uroot -e "ALTER USER 'root'@'%' IDENTIFIED WITH mysql_native_password BY ''; ALTER USER 'root'@'localhost' IDENTIFIED WITH mysql_native_password BY '';"
docker exec -i land-demo-mysql mysql -uroot < "Source/asset-transfer-basic/application-javascript/database/schema.sql"
docker exec -i land-demo-mysql mysql -uroot < "Source/asset-transfer-basic/application-javascript/database/demo_seed.sql"
```

### Run the web application

```powershell
cd "Source\asset-transfer-basic\application-javascript"
npm install
npm start
```

Open `http://localhost:3001`.

## Temporary public demo

Only use synthetic data. The app's current database connection uses a blank MySQL root password, and Fabric is configured as a test network.

Start a second, passcode-protected app instance in PowerShell:

```powershell
$env:PUBLIC_DEMO_USERNAME = "demo"
$env:PUBLIC_DEMO_PASSWORD = "<choose a strong demo-only passcode>"
$env:SESSION_SECRET = "<generate a separate random secret>"
$env:PORT = "3002"
npm start
```

In another terminal, run:

```powershell
& "C:\Program Files (x86)\cloudflared\cloudflared.exe" tunnel --no-autoupdate --url http://127.0.0.1:3002
```

The printed `trycloudflare.com` URL is temporary and works only while the app, Fabric, MySQL, and tunnel remain running. This setup is for demos only, not production land records.
