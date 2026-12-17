# SIC task board

Read-only static page for SICEscrow tasks on Base mainnet.

Contract: `0x6a156bb17046cb941b79ac7691b242163f98a472`

No wallet connection, no keys, no backend, no third-party scripts.

## Run locally

```bash
cd examples/task-board
python3 -m http.server 8080
```

Open `http://127.0.0.1:8080/`.

Optional RPC override: `?` is not required. Type a public RPC URL into the RPC field and press Refresh. The default is `https://base-rpc.publicnode.com`, with fallbacks `https://mainnet.base.org` and `https://base.drpc.org`.

## GitHub Pages

Publish the repository with GitHub Pages from the branch that contains this folder, then open `/examples/task-board/`. The files are plain HTML, CSS, and JavaScript and can be hosted as-is.

## What it shows

For each task id from `1` to `nextTaskId - 1`, the page reads `getTask` and shows id, status name, amount in USDC, deadline in UTC and relative time, poster, worker, and specHash. It also shows the contract address and `VERSION()`.

Open tasks use a green row. The status filter hides other statuses.

Closed tasks set the stored `amount` to 0. When that happens, the page finds the `TaskPosted` log near `postedAt` and shows the original budget. Historical block timestamps are read from an RPC that still serves older blocks. Log queries stay inside a small block window, within public range limits.

Task calls are sent as one JSON-RPC batch. If batching is rejected, calls run one by one with a short pause. Failed or rate-limited RPCs are retried and then replaced by the next fallback.

Each task id links to the contract on BaseScan. Poster and worker addresses link to their BaseScan pages.

## Manual check

Against Base mainnet on 2026-12-17, `VERSION()` returned `SICEscrow-0.3.0` and `nextTaskId()` returned 5, so tasks 1 to 4 exist. All four are `Accepted`, and each stored amount is 0. The original `TaskPosted` amounts are:

| Task | Original amount |
| --- | --- |
| 1 | 1 USDC |
| 2 | 5 USDC |
| 3 | 5 USDC |
| 4 | 5 USDC |

The page displayed those four original amounts.

## License

MIT
