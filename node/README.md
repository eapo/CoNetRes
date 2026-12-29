# CoNetRes Node.js host

This is the Node.js version of the CoNetRes map. It speaks the same `conetres-node-v1` protocol as the PHP shared-hosting app.

## Run

```bash
cd node
node server.js
```

The default address is `http://127.0.0.1:8081`. Set `PORT` to change it.

## Peer sync

1. Open Peer nodes in the menu.
2. Add the other node's base address, for example `http://127.0.0.1:8080` for the PHP host.
3. Choose Sync peers.

Each node keeps its own store. Sync exchanges public resource records and keeps the newer `updated_at` value when the same record exists on both sides. Profiles and contact requests stay on the node where they were created.
