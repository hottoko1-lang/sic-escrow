const CONTRACT = "0x6a156bb17046cb941b79ac7691b242163f98a472";
const DEFAULT_RPCS = [
  "https://base-rpc.publicnode.com",
  "https://mainnet.base.org",
  "https://base.drpc.org",
];
const SELECTORS = {
  version: "0xffa1ad74",
  nextTaskId: "0xfdc3d8d7",
  getTask: "0x1d65e77e",
};
const TASK_POSTED = "0x07de8ee6900cae3cc430b65d983b76e725019e9352ace666ad09cfbafe5c0c96";
const STATUSES = [
  "None",
  "Open",
  "Assigned",
  "Submitted",
  "Disputed",
  "Accepted",
  "Refunded",
  "Resolved",
  "Cancelled",
];
const ZERO = "0x0000000000000000000000000000000000000000";

const els = {
  version: document.getElementById("version"),
  count: document.getElementById("task-count"),
  rpcUsed: document.getElementById("rpc-used"),
  rpc: document.getElementById("rpc"),
  filter: document.getElementById("status-filter"),
  status: document.getElementById("status"),
  rows: document.getElementById("rows"),
  form: document.getElementById("controls"),
};

let tasks = [];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pad64(value) {
  return BigInt(value).toString(16).padStart(64, "0");
}

function word(hex, index) {
  const start = 2 + index * 64;
  return hex.slice(start, start + 64);
}

function addrFromWord(w) {
  return "0x" + w.slice(24);
}

function decodeString(hex) {
  const offset = Number(BigInt("0x" + word(hex, 0)));
  const lenIndex = offset / 32;
  const len = Number(BigInt("0x" + word(hex, lenIndex)));
  const dataStart = 2 + (lenIndex + 1) * 64;
  const bytes = hex.slice(dataStart, dataStart + len * 2);
  let out = "";
  for (let i = 0; i < bytes.length; i += 2) out += String.fromCharCode(parseInt(bytes.slice(i, i + 2), 16));
  return out;
}

function decodeTask(hex, id) {
  if (!hex || hex === "0x") throw new Error("empty getTask result");
  const status = Number(BigInt("0x" + word(hex, 7)));
  return {
    id,
    poster: addrFromWord(word(hex, 0)),
    worker: addrFromWord(word(hex, 1)),
    storedAmount: BigInt("0x" + word(hex, 2)),
    deadline: Number(BigInt("0x" + word(hex, 3))),
    postedAt: Number(BigInt("0x" + word(hex, 4))),
    status,
    statusName: STATUSES[status] || "Unknown(" + status + ")",
    specHash: "0x" + word(hex, 8),
    amount: null,
    amountSource: "stored",
  };
}

function rpcList() {
  const custom = els.rpc.value.trim();
  if (!custom) return DEFAULT_RPCS.slice();
  return [custom, ...DEFAULT_RPCS.filter((url) => url !== custom)];
}

async function rpcCall(urls, payload) {
  let lastError = null;
  for (const url of urls) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (res.status === 429 || res.status >= 500) {
          lastError = new Error(url + " HTTP " + res.status);
          await sleep(400 * (attempt + 1));
          continue;
        }
        if (!res.ok) {
          lastError = new Error(url + " HTTP " + res.status);
          break;
        }
        const json = await res.json();
        const items = Array.isArray(json) ? json : [json];
        const failed = items.find((item) => item.error);
        if (failed) {
          lastError = new Error(url + ": " + failed.error.message);
          if (/rate|limit|too many/i.test(failed.error.message)) {
            await sleep(500 * (attempt + 1));
            continue;
          }
          break;
        }
        return { url, json };
      } catch (err) {
        lastError = err;
        await sleep(300 * (attempt + 1));
      }
    }
  }
  throw lastError || new Error("all RPCs failed");
}

async function ethCall(urls, data) {
  const { url, json } = await rpcCall(urls, {
    jsonrpc: "2.0",
    id: 1,
    method: "eth_call",
    params: [{ to: CONTRACT, data }, "latest"],
  });
  return { url, result: json.result };
}

async function batchCalls(urls, calls) {
  const payload = calls.map((call, i) => ({
    jsonrpc: "2.0",
    id: i + 1,
    method: call.method,
    params: call.params,
  }));
  try {
    const { url, json } = await rpcCall(urls, payload);
    if (!Array.isArray(json)) throw new Error("batch unsupported");
    const byId = new Map(json.map((item) => [item.id, item]));
    return {
      url,
      results: payload.map((item) => {
        const got = byId.get(item.id);
        if (!got || got.error) throw new Error(got && got.error ? got.error.message : "missing batch item");
        return got.result;
      }),
    };
  } catch (err) {
    const results = [];
    let url = urls[0];
    for (const call of calls) {
      const got = await rpcCall(urls, { jsonrpc: "2.0", id: 1, method: call.method, params: call.params });
      url = got.url;
      results.push(got.json.result);
      await sleep(80);
    }
    return { url, results };
  }
}

const ARCHIVE_RPCS = [
  "https://mainnet.base.org",
  "https://base-mainnet.public.blastapi.io",
  "https://base.drpc.org",
];

async function blockTimestamp(urls, number) {
  const ordered = [...ARCHIVE_RPCS, ...urls.filter((url) => !ARCHIVE_RPCS.includes(url))];
  const { json } = await rpcCall(ordered, {
    jsonrpc: "2.0",
    id: 1,
    method: "eth_getBlockByNumber",
    params: ["0x" + number.toString(16), false],
  });
  if (!json.result || !json.result.timestamp) throw new Error("block timestamp unavailable");
  return Number(BigInt(json.result.timestamp));
}

async function blockAtOrBefore(urls, timestamp, latest) {
  let lo = 1;
  let hi = latest;
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2);
    const ts = await blockTimestamp(urls, mid);
    if (ts <= timestamp) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

async function originalAmount(urls, task, latest) {
  const latestTs = await blockTimestamp(urls, latest);
  const sample = Math.max(1, latest - 1000);
  const sampleTs = await blockTimestamp(urls, sample);
  const span = latest - sample;
  const secondsPerBlock = span > 0 && latestTs > sampleTs ? (latestTs - sampleTs) / span : 0.2;
  let center = latest - Math.round((latestTs - task.postedAt) / secondsPerBlock);
  center = Math.min(latest, Math.max(1, center));
  let centerTs = await blockTimestamp(urls, center);
  for (let i = 0; i < 4 && Math.abs(centerTs - task.postedAt) > 30; i++) {
    const adjusted = center - Math.round((centerTs - task.postedAt) / secondsPerBlock);
    center = Math.min(latest, Math.max(1, adjusted));
    centerTs = await blockTimestamp(urls, center);
  }
  if (Math.abs(centerTs - task.postedAt) > 120) {
    center = await blockAtOrBefore(urls, task.postedAt, latest);
    centerTs = await blockTimestamp(urls, center);
  }
  if (centerTs > task.postedAt) {
    while (center > 1 && (await blockTimestamp(urls, center)) > task.postedAt) center -= 1;
  } else {
    while (center < latest && (await blockTimestamp(urls, center + 1)) <= task.postedAt) center += 1;
  }
  const from = Math.max(0, center - 8);
  const to = Math.min(latest, center + 8);
  const { json } = await rpcCall(urls, {
    jsonrpc: "2.0",
    id: 1,
    method: "eth_getLogs",
    params: [{
      address: CONTRACT,
      fromBlock: "0x" + from.toString(16),
      toBlock: "0x" + to.toString(16),
      topics: [TASK_POSTED, "0x" + pad64(task.id)],
    }],
  });
  const log = json.result && json.result[0];
  if (!log) return null;
  return BigInt("0x" + log.data.slice(2, 66));
}

function formatUsdc(amount) {
  const neg = amount < 0n;
  const value = neg ? -amount : amount;
  const whole = value / 1000000n;
  const frac = (value % 1000000n).toString().padStart(6, "0").replace(/0+$/, "");
  return (neg ? "-" : "") + whole.toString() + (frac ? "." + frac : "");
}

function formatUtc(seconds) {
  if (!seconds) return "—";
  return new Date(seconds * 1000).toISOString().replace(".000Z", "Z");
}

function relative(seconds) {
  if (!seconds) return "—";
  const delta = seconds * 1000 - Date.now();
  const abs = Math.abs(delta);
  const units = [
    ["day", 86400000],
    ["hour", 3600000],
    ["minute", 60000],
  ];
  for (const [name, size] of units) {
    if (abs >= size || name === "minute") {
      const n = Math.round(abs / size);
      const label = n + " " + name + (n === 1 ? "" : "s");
      return delta >= 0 ? "in " + label : label + " ago";
    }
  }
  return "—";
}

function shortAddr(address) {
  if (!address || address.toLowerCase() === ZERO) return "—";
  return address.slice(0, 6) + "…" + address.slice(-4);
}

function linkAddr(address) {
  if (!address || address.toLowerCase() === ZERO) return "—";
  const a = document.createElement("a");
  a.href = "https://basescan.org/address/" + address;
  a.textContent = shortAddr(address);
  a.title = address;
  a.className = "mono";
  return a;
}

function render() {
  const filter = els.filter.value;
  els.rows.replaceChildren();
  const visible = tasks.filter((task) => filter === "all" || task.statusName === filter);
  for (const task of visible) {
    const tr = document.createElement("tr");
    if (task.statusName === "Open") tr.className = "open";
    const cells = [];
    const id = document.createElement("a");
    id.href = "https://basescan.org/address/" + CONTRACT;
    id.textContent = String(task.id);
    cells.push(id);

    const status = document.createElement("span");
    status.textContent = task.statusName;
    status.className = "status-name";
    cells.push(status);

    const amount = document.createElement("span");
    if (task.amount == null) amount.textContent = "unavailable";
    else {
      amount.textContent = formatUsdc(task.amount);
      if (task.amountSource === "posted-log") amount.title = "Original amount from TaskPosted; stored amount is 0 after settlement";
    }
    cells.push(amount);
    cells.push(document.createTextNode(formatUtc(task.deadline)));
    cells.push(document.createTextNode(relative(task.deadline)));
    cells.push(linkAddr(task.poster));
    cells.push(linkAddr(task.worker));
    const spec = document.createElement("span");
    spec.className = "mono";
    spec.textContent = task.specHash;
    spec.title = task.specHash;
    cells.push(spec);

    for (const cell of cells) {
      const td = document.createElement("td");
      if (cell instanceof Node) td.append(cell);
      else td.textContent = cell;
      tr.append(td);
    }
    els.rows.append(tr);
  }
  if (!visible.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 8;
    td.textContent = "No tasks match this filter.";
    tr.append(td);
    els.rows.append(tr);
  }
}

function fillFilter() {
  const current = els.filter.value || "all";
  els.filter.replaceChildren();
  const all = document.createElement("option");
  all.value = "all";
  all.textContent = "All";
  els.filter.append(all);
  for (const name of STATUSES) {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    els.filter.append(opt);
  }
  els.filter.value = current;
}

async function load() {
  els.status.className = "status";
  els.status.textContent = "Loading tasks…";
  els.rows.replaceChildren();
  const urls = rpcList();
  try {
    const head = await batchCalls(urls, [
      { method: "eth_call", params: [{ to: CONTRACT, data: SELECTORS.version }, "latest"] },
      { method: "eth_call", params: [{ to: CONTRACT, data: SELECTORS.nextTaskId }, "latest"] },
      { method: "eth_blockNumber", params: [] },
    ]);
    const version = decodeString(head.results[0]);
    const next = Number(BigInt(head.results[1]));
    const latest = Number(BigInt(head.results[2]));
    els.version.textContent = version;
    els.count.textContent = String(Math.max(0, next - 1));
    els.rpcUsed.textContent = head.url;

    const ids = [];
    for (let id = 1; id < next; id++) ids.push(id);
    const taskCalls = ids.map((id) => ({
      method: "eth_call",
      params: [{ to: CONTRACT, data: SELECTORS.getTask + pad64(id) }, "latest"],
    }));
    const loaded = taskCalls.length ? await batchCalls(urls, taskCalls) : { results: [] };
    tasks = loaded.results.map((hex, i) => decodeTask(hex, ids[i]));

    for (const task of tasks) {
      if (task.storedAmount > 0n) {
        task.amount = task.storedAmount;
        task.amountSource = "stored";
        continue;
      }
      if (task.statusName === "None") {
        task.amount = 0n;
        continue;
      }
      try {
        const original = await originalAmount(urls, task, latest);
        if (original == null) {
          task.amount = task.storedAmount;
          task.amountSource = "stored";
        } else {
          task.amount = original;
          task.amountSource = "posted-log";
        }
      } catch (err) {
        task.amount = null;
        task.amountSource = "error";
      }
    }
    render();
    els.status.textContent = "Loaded " + tasks.length + " task" + (tasks.length === 1 ? "" : "s") + " from " + head.url + ".";
  } catch (err) {
    els.status.className = "status error";
    els.status.textContent = "Could not read the contract: " + (err && err.message ? err.message : err) + ". Retry, or set another public RPC.";
  }
}

fillFilter();
els.form.addEventListener("submit", (event) => {
  event.preventDefault();
  load();
});
els.filter.addEventListener("change", render);
load();
