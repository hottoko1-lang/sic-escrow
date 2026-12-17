const CONTRACT = "0x6a156bb17046cb941b79ac7691b242163f98a472";
const RPC = process.env.BASE_RPC || "https://base-rpc.publicnode.com";

async function rpc(method, params) {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(json.error.message);
  return json.result;
}

function word(hex, index) {
  return hex.slice(2 + index * 64, 2 + (index + 1) * 64);
}

const versionHex = await rpc("eth_call", [{ to: CONTRACT, data: "0xffa1ad74" }, "latest"]);
const len = Number(BigInt("0x" + word(versionHex, 1)));
const version = Buffer.from(versionHex.slice(2 + 128, 2 + 128 + len * 2), "hex").toString();
const next = Number(BigInt(await rpc("eth_call", [{ to: CONTRACT, data: "0xfdc3d8d7" }, "latest"])));
console.log("version", version);
console.log("nextTaskId", next);
if (version !== "SICEscrow-0.3.0") throw new Error("unexpected version");
if (next < 5) throw new Error("expected tasks 1 to 4");

const statuses = ["None","Open","Assigned","Submitted","Disputed","Accepted","Refunded","Resolved","Cancelled"];
for (let id = 1; id < next; id++) {
  const data = "0x1d65e77e" + id.toString(16).padStart(64, "0");
  const hex = await rpc("eth_call", [{ to: CONTRACT, data }, "latest"]);
  const amount = BigInt("0x" + word(hex, 2));
  const status = Number(BigInt("0x" + word(hex, 7)));
  console.log("task", id, statuses[status] || status, "storedAmount", amount.toString());
}
