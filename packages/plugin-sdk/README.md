# Local extension SDK

This dependency-free ESM client supports the two declarative packages in `examples/`. Pass an authenticated transport that returns parsed JSON and throws on non-success HTTP responses. The server independently checks the workspace administrator and the exact manifest against its compiled catalog. No downloaded code executes.

```js
import { extensions } from "./index.js";
const client = extensions(workspaceId, authenticatedJson);
await client.install(releaseHealthJsonText);
await client.change("release-health", "enable");
const counts = await client.releaseHealth();
```

For local notifications call `client.notify(message, operationId)` with a stable UUID per message. Retry with the same UUID. The receiver writes a local receipt only. Uninstall retains these receipts. An administrator can install using the Portfolio Extensions panel and pasted JSON without a network catalog. This SDK does not authorize third-party binaries, custom JavaScript or network destinations.
