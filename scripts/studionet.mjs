import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { abi, createAccount, createClient } from "genlayer-js";
import { studionet } from "genlayer-js/chains";
import { keccak256 } from "viem";

const verify = process.argv.includes("--verify");
const resume = process.argv.includes("--resume");
const journal = verify ? "proofs/studionet.json" : "proofs/work/proof.json";
const endpoint = "https://studio.genlayer.com/api";
const client = createClient({ chain: studionet });
const contractCode = await readFile("contracts/mirror_escrow.py");
const sourceHash = createHash("sha256").update(contractCode).digest("hex");
const artifact = { package: "picocolors", version: "1.1.1", path: "LICENSE", size: 787,
  sha256: "6582629e2979466878f6014313dcc2f3756c9616148682227ce3063dde310750" };
const label = `${artifact.package}@${artifact.version}/${artifact.path}`;
const mirrors = ["https://cdn.jsdelivr.net/npm/", "https://unpkg.com/"].map(host => host + label);
const deposit = 1_000_000_000_000_000n;
const txPlan = [
  { label: "deploy" },
  { label: "fund-escrow", method: "fund", value: deposit },
  { label: "deliver-artifact", method: "deliver", value: 0n },
];

async function rpc(method, params = []) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(25_000),
  });
  assert(response.ok, `RPC HTTP ${response.status}`);
  const result = await response.json();
  assert(!result.error, result.error?.message);
  return result.result;
}

async function read(operation) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (attempt === 3 || !/429|50[0234]|internal|timeout|fetch failed|temporarily|abort/i.test(String(error))) throw error;
      await sleep(3000 * (attempt + 1));
    }
  }
}

function canonical(value) {
  if (typeof value === "bigint") return Number(value);
  if (Array.isArray(value)) return value.map(canonical);
  if (value instanceof Map) return canonical(Object.fromEntries(value));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

const expectedEvidence = { matched: true, mirrors: mirrors.map(() => ({
  bytes: artifact.size, http: 200, sha256: artifact.sha256,
})) };

async function checkMirrors() {
  await Promise.all(mirrors.map(url => read(async () => {
    const result = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    assert.equal(result.status, 200, `Mirror HTTP ${result.status}`);
    const bytes = Buffer.from(await result.arrayBuffer());
    assert.equal(bytes.length, artifact.size);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), artifact.sha256);
  })));
}

const balanceAt = async address => BigInt(await rpc("eth_getBalance", [address, "latest"]));

async function finalized(hash) {
  for (let attempt = 0; attempt < 95; attempt++) {
    let receipt;
    try {
      receipt = await rpc("eth_getTransactionByHash", [hash]);
    } catch (error) {
      if (attempt === 94) throw error;
    }
    const status = receipt?.status_name ?? receipt?.status;
    if (status === "FINALIZED") return receipt;
    assert.notEqual(status, "CANCELED");
    await sleep(5000);
  }
  throw new Error(`Finalization timed out for ${hash}`);
}

function checkReceipt(receipt, entry, address) {
  assert.equal(receipt.hash ?? receipt.tx_id, entry.hash);
  assert.equal((receipt.to_address ?? receipt.recipient).toLowerCase(), address.toLowerCase());
  assert.equal((receipt.from_address ?? receipt.sender).toLowerCase(), entry.sender.toLowerCase());
  assert.equal(receipt.result_name ?? receipt.result, "MAJORITY_AGREE");
  const leader = receipt.consensus_data.leader_receipt[0];
  const votes = Object.values(receipt.consensus_data.votes);
  const agree = votes.filter(vote => vote === "agree").length;
  assert(agree > votes.length / 2);
  assert(["SUCCESS", "FINISHED_WITH_RETURN"].includes(leader.execution_result));
  return { status: "FINALIZED", execution: leader.execution_result, agree, votes: votes.length };
}

assert.equal(await read(() => rpc("eth_chainId")), "0xf22f", "StudioNet only");
if (!verify) assert.equal(BigInt(await read(() => rpc("eth_gasPrice"))), 0n);
const prior = verify || resume ? JSON.parse(await readFile(journal, "utf8")) : null;
const revision = prior?.revision ?? process.env.MIRROR_ESCROW_REVISION;
assert.match(revision, /^[a-f0-9]{40}$/);
const ledger = prior ?? { network: "studionet", revision, source_sha256: sourceHash, artifact, mirrors,
  beneficiary: createAccount().address, deposit_wei: deposit.toString(), transactions: [] };
assert.equal(ledger.source_sha256, sourceHash);
assert.deepEqual(ledger.artifact, artifact);
assert.deepEqual(ledger.mirrors, mirrors);
assert.equal(ledger.deposit_wei, deposit.toString());
const view = (functionName, args = []) => read(() => client.readContract({ address: ledger.contract, functionName, args })).then(canonical);
const save = () => writeFile(journal, JSON.stringify(ledger, null, 2) + "\n");
if (!prior) {
  await mkdir("proofs/work", { recursive: true });
  ledger.beneficiary_before_wei = (await read(() => balanceAt(ledger.beneficiary))).toString();
  assert.equal(ledger.beneficiary_before_wei, "0");
  await writeFile(journal, JSON.stringify(ledger, null, 2) + "\n", { flag: "wx" });
}
if (verify) assert.deepEqual(ledger.transactions.map(entry => entry.label), txPlan.map(step => step.label));

async function verifyStep(step, entry) {
  const receipt = await finalized(entry.hash);
  if (!step.method) {
    const deployed = receipt.to_address ?? receipt.recipient;
    if (ledger.contract) assert.equal(ledger.contract, deployed);
    ledger.contract = deployed;
    assert.deepEqual(Buffer.from(receipt.data.contract_code, "base64"), contractCode);
    assert.equal(await read(() => client.getContractCode(deployed)), contractCode.toString("utf8"));
  }
  const checked = checkReceipt(receipt, entry, ledger.contract);
  if (step.method) {
    const returned = Buffer.from(receipt.consensus_data.leader_receipt[0].result, "base64");
    assert.equal(returned[0], 0);
    checked.result = canonical(abi.calldata.decode(returned.subarray(1)));
    if (step.method === "fund") {
      assert.equal(checked.result, "0");
    } else {
      assert.deepEqual(checked.result, expectedEvidence);
    }
  }
  if (verify) {
    for (const [key, value] of Object.entries(checked)) assert.deepEqual(entry[key], value);
  } else {
    Object.assign(entry, checked);
    await save();
  }
  console.log("Finalized", step.label, checked.execution, `${checked.agree}/${checked.votes}`);
}

for (const step of txPlan) {
  let entry = ledger.transactions.find(item => item.label === step.label);
  if (entry?.evm_hash && !entry.hash) {
    const receipt = await read(() => rpc("eth_getTransactionReceipt", [entry.evm_hash]));
    assert.equal(receipt?.status, "0x1", `Inspect the previously signed transaction ${entry.evm_hash}`);
    entry.hash = entry.evm_hash;
  }
  if (!entry?.hash) {
    assert(!verify, "Proof is missing a transaction");
    const account = createAccount();
    const balance = async () => BigInt(await rpc("eth_getBalance", [account.address, "latest"]));
    const minimumBalance = 1_000_000_000_000_000_000n;
    await read(async () => {
      if (await balance() < minimumBalance) await rpc("sim_fundAccount", [account.address, 1e18]);
    });
    assert(await read(balance) >= minimumBalance);
    if (!entry) {
      entry = { label: step.label };
      ledger.transactions.push(entry);
    }
    entry.sender = account.address;
    const signer = {
      ...account,
      async signTransaction(transaction) {
        assert.equal(transaction.chainId, studionet.id);
        assert(BigInt(transaction.value ?? 0) <= 250_000_000_000_000_000n);
        const signed = await account.signTransaction(transaction);
        entry.evm_hash = keccak256(signed);
        await save();
        return signed;
      },
    };
    const sender = createClient({ chain: studionet, account: signer });
    const budget = step.method ? { executionBudgetPerRound: 125_000_000_000_000_000n } : {};
    const quote = await read(() => sender.estimateTransactionFees({
      leaderTimeunitsAllocation: 100n, validatorTimeunitsAllocation: 200n, rotations: [0], ...budget,
    }));
    assert(quote.feeValue <= 250_000_000_000_000_000n);
    entry.test_fee_deposit_wei = quote.feeValue.toString();
    await save();
    const options = { fees: { distribution: quote.distribution, feeValue: quote.feeValue }, consensusMaxRotations: 0 };
    const args = step.method === "fund"
      ? [artifact.package, artifact.version, artifact.path, artifact.sha256, BigInt(artifact.size), ledger.beneficiary, 3600n]
      : ["0"];
    const submit = () => step.method
      ? sender.writeContract({
        ...options, address: ledger.contract, functionName: step.method, args, value: step.value,
      })
      : sender.deployContract({ ...options, code: contractCode, args: [] });
    entry.hash = await read(async () => {
      assert(!entry.evm_hash, `Inspect the previously signed transaction ${entry.evm_hash}`);
      return submit();
    });
    assert.match(entry.hash, /^0x[\da-f]{64}$/i);
    await save();
    console.log("Submitted", step.label, entry.hash);
  }
  await verifyStep(step, entry);
  if (!verify && step.method === "fund" && !ledger.transactions.some(tx => tx.label === "deliver-artifact" && tx.evm_hash)) {
    const funded = await view("get_escrow", ["0"]);
    assert.equal(funded.state, "funded");
    assert.equal(funded.amount_wei, deposit.toString());
    const locked = await view("locked_wei");
    assert.equal(locked, deposit.toString());
    const contractBalance = await read(() => balanceAt(ledger.contract));
    assert.equal(contractBalance, deposit);
    ledger.funded = { record: funded, locked_wei: locked, balance_wei: contractBalance.toString() };
    await save();
  }
}

await checkMirrors();
const released = await view("get_escrow", ["0"]);
assert.equal(released.state, "released");
assert.equal(released.artifact, label);
assert.equal(released.amount_wei, deposit.toString());
assert.equal(released.beneficiary, ledger.beneficiary.toLowerCase());
assert.equal(released.sponsor, ledger.transactions[1].sender.toLowerCase());
assert.notEqual(ledger.transactions[2].sender.toLowerCase(), released.beneficiary);
assert.deepEqual(released.evidence, expectedEvidence.mirrors);
assert.equal(ledger.funded.record.beneficiary, released.beneficiary);
const after = await read(async () => {
  const balance = await balanceAt(ledger.beneficiary);
  if (balance < deposit) throw new Error("Timeout waiting for the native payout balance");
  return balance;
});
if (verify) {
  assert.deepEqual(ledger.released.record, released);
  assert.equal(ledger.released.beneficiary_after_wei, deposit.toString());
  assert.equal(ledger.released.locked_wei, "0");
  assert.equal(ledger.released.balance_wei, "0");
} else {
  assert.equal(after, deposit);
  const locked = await view("locked_wei");
  const contractBalance = await read(() => balanceAt(ledger.contract));
  assert.equal(locked, "0");
  assert.equal(contractBalance, 0n);
  ledger.released = { record: released, beneficiary_after_wei: after.toString(), locked_wei: locked, balance_wei: contractBalance.toString() };
  await save();
}
console.log("Verified", ledger.contract, ledger.beneficiary, "native payout", after.toString());
