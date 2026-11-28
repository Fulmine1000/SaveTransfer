const test = require("node:test");
const assert = require("node:assert/strict");
const A = require("../adapter-engine.js");

function checksum(frame) {
  let x = 0;
  for (let i = 0; i < 127; i++) x ^= frame[i];
  frame[127] = x;
}

function makeMcs(blocks = 1) {
  const b = new Uint8Array(128 + 8192 * blocks);
  const e = b.subarray(0, 128);
  e[0] = 0x51;
  e[4] = 0x00; e[5] = 0x20 * blocks; // blocks * 8192 bytes
  e[8] = 0xff; e[9] = 0xff;
  const name = Buffer.from("BASLUS-12345TEST", "ascii");
  e.set(name.subarray(0, 20), 10);
  checksum(e);
  for (let i = 128; i < b.length; i++) b[i] = i & 255;
  return b;
}

test("MCS -> MCR -> MCS round-trip preserves save data", () => {
  const original = makeMcs();
  const card = A.buildMcrFromMcs(original);
  assert.equal(card.bytes.length, 131072);
  assert.equal(card.report.valid, true);
  assert.equal(card.report.saves.length, 1);
  const extracted = A.extractMcsFiles(card.bytes);
  assert.equal(extracted.outputs.length, 1);
  assert.equal(extracted.outputs[0].bytes[0], original[0]);
  assert.deepEqual(Buffer.from(extracted.outputs[0].bytes.slice(128)), Buffer.from(original.slice(128)));
});

test("MCS multi-block -> MCR -> MCS preserves block order", () => {
  const original = makeMcs(2);
  const card = A.buildMcrFromMcs(original);
  assert.equal(card.report.saves[0].blocks.length, 2);
  const extracted = A.extractMcsFiles(card.bytes);
  assert.equal(extracted.outputs.length, 1);
  assert.equal(extracted.outputs[0].bytes[0], original[0]);
  assert.deepEqual(Buffer.from(extracted.outputs[0].bytes.slice(128)), Buffer.from(original.slice(128)));
});

test("rejects an MCS with a broken directory checksum", () => {
  const bad = makeMcs();
  bad[127] ^= 0xff;
  assert.throws(() => A.buildMcrFromMcs(bad), /Checksum/);
});

test("recognizes and packages a valid GCI without changing its bytes", async () => {
  const gci = new Uint8Array(64 + 8192);
  gci.set(Buffer.from("GAFE01", "ascii"), 0);
  const report = A.detectGci(gci, "test.gci");
  assert.equal(report.valid, true);
  assert.equal(report.region, "USA");
  const packed = A.prepareDolphinGci(gci, "test.gci");
  assert.equal(packed.name.includes("USA"), true);
  const bytes = new Uint8Array(await packed.blob.arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
});

test("rejects a GCI with a non-whole data block", () => {
  const gci = new Uint8Array(64 + 8191);
  gci.set(Buffer.from("GAFE01", "ascii"), 0);
  assert.equal(A.detectGci(gci, "bad.gci").valid, false);
});
