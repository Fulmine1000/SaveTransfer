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


function ps2Entry(b, off, mode, cluster, length, name) {
  new DataView(b.buffer, b.byteOffset, b.byteLength).setUint16(off, mode, true);
  new DataView(b.buffer, b.byteOffset, b.byteLength).setUint32(off + 4, length, true);
  new DataView(b.buffer, b.byteOffset, b.byteLength).setUint32(off + 0x10, cluster, true);
  b.set(Buffer.from(name, "ascii"), off + 0x40);
}
function makePs2Card(withSpare = false) {
  const raw = new Uint8Array(8 * 1024 * 1024);
  raw.set(Buffer.from("Sony PS2 Memory Card Format ", "ascii"), 0);
  const dv = new DataView(raw.buffer);
  dv.setUint16(0x28, 512, true);
  dv.setUint16(0x2a, 2, true);
  dv.setUint16(0x2c, 16, true);
  dv.setUint32(0x30, 8192, true);
  dv.setUint32(0x34, 41, true);
  dv.setUint32(0x38, 8135, true);
  dv.setUint32(0x3c, 0, true);
  raw[0x150] = 2;
  for (let i = 0; i < 32; i++) dv.setUint32(0xd0 + i * 4, 0xffffffff, true);
  dv.setUint32(0x50, 8, true);
  for (let i = 1; i < 32; i++) dv.setUint32(0x50 + i * 4, 0xffffffff, true);
  const indirect = raw.subarray(8 * 1024, 9 * 1024);
  new DataView(indirect.buffer, indirect.byteOffset).setUint32(0, 9, true);
  const fat = raw.subarray(9 * 1024, 10 * 1024);
  const fatView = new DataView(fat.buffer, fat.byteOffset);
  fatView.setUint32(0, 0xffffffff, true); // root directory cluster offset 0
  fatView.setUint32(4, 0x80000002, true); // save directory cluster offset 1 -> 2
  fatView.setUint32(8, 0xffffffff, true); // end of save directory chain
  fatView.setUint32(12, 0xffffffff, true); // file cluster offset 3
  ps2Entry(raw, 41 * 1024, 0x8020, 0, 2, ".");
  ps2Entry(raw, 41 * 1024 + 512, 0x8020, 1, 3, "BASLUS-12345");
  ps2Entry(raw, 42 * 1024, 0x8020, 1, 0, ".");
  ps2Entry(raw, 42 * 1024 + 512, 0x8020, 1, 0, "..");
  ps2Entry(raw, 43 * 1024, 0x8010, 3, 5, "save.dat");
  raw.set(Buffer.from("HELLO"), 44 * 1024);
  if (!withSpare) return raw;
  const pages = raw.length / 512;
  const out = new Uint8Array(pages * 528);
  for (let p = 0; p < pages; p++) out.set(raw.subarray(p * 512, p * 512 + 512), p * 528);
  return out;
}

test("PS2 memory card extracts directory files from 512-byte page image", () => {
  const card = makePs2Card(false);
  const result = A.inspectPs2Card(card);
  assert.equal(result.valid, true);
  assert.equal(result.files.length, 1);
  assert.equal(result.files[0].name, "BASLUS-12345/save.dat");
  assert.equal(Buffer.from(result.files[0].bytes).toString("ascii"), "HELLO");
});
test("PS2 memory card converts a save folder to PSU", () => {
  const report = A.inspectPs2Card(makePs2Card(false));
  assert.equal(report.psuSaves.length, 1);
  const psu = A.buildPs2Psu(report.psuSaves[0]);
  assert.equal(psu.length, 3072);
  assert.equal(psu[0], 0x20);
  assert.equal(psu[1], 0x80);
  assert.equal(psu[512 + 0x40], 0x2e);
  assert.equal(psu[1024 + 0x40], 0x2e);
  assert.equal(psu[1536 + 0x40], 0x73);
  assert.equal(Buffer.from(psu.slice(2053)).every(x => x === 0), true);
});

test("PS2 memory card extracts from 528-byte page dump with spare area", () => {
  const result = A.inspectPs2Card(makePs2Card(true));
  assert.equal(result.format, "PS2 raw dump con spare/ECC area");
  assert.equal(result.files.length, 1);
  assert.equal(Buffer.from(result.files[0].bytes).toString("ascii"), "HELLO");
});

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

test("unwraps common PS1 card containers MEM, PSV/PSX and GME", () => {
  const raw = A.buildMcrFromMcs(makeMcs()).bytes;
  const cases = [
    { size: 64, magic: "VgsM", name: "card.mem", offset: 64, container: "Connectix VGS MEM" },
    { size: 256, magic: "PSV", name: "card.psx", offset: 256, container: "PlayStation Magazine PSV/PSX" },
    { size: 0x0f40, magic: "123-456-STD\0", name: "card.gme", offset: 0x0f40, container: "InterAct DexDrive GME" }
  ];
  for (const item of cases) {
    const wrapped = new Uint8Array(item.size + raw.length);
    wrapped.set(Buffer.from(item.magic, "ascii"), 0);
    wrapped.set(raw, item.offset);
    const result = A.unwrapPs1Card(wrapped, item.name);
    assert.equal(result.container, item.container);
    assert.deepEqual(Buffer.from(result.bytes), Buffer.from(raw));
    assert.equal(A.extractMcsFiles(result).outputs.length, 1);
  }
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

function writeBE16(b, o, v) { b[o] = (v >>> 8) & 255; b[o + 1] = v & 255; }
function setGcChecksum(b, start, end, offset) {
  let sum = 0, inv = 0;
  for (let i = start; i < end; i += 2) {
    const w = (b[i] << 8) | b[i + 1];
    sum = (sum + w) & 0xffff;
    inv = (inv + (w ^ 0xffff)) & 0xffff;
  }
  if (sum === 0xffff) sum = 0;
  if (inv === 0xffff) inv = 0;
  writeBE16(b, offset, sum);
  writeBE16(b, offset + 2, inv);
}
function makeRawCard() {
  const block = 8192;
  const card = new Uint8Array(0x80000);
  card.fill(0xff);
  writeBE16(card, 0x22, 4);
  setGcChecksum(card, 0, 0x1fc, 0x1fc);

  const dir = card.subarray(block, block * 2);
  dir.fill(0xff);
  dir.set(Buffer.from("GAFE01", "ascii"), 0);
  dir.set(Buffer.from("TESTSAVE", "ascii"), 8);
  writeBE16(dir, 0x36, 5);
  writeBE16(dir, 0x38, 1);
  writeBE16(dir, 0x1ffa, 0);
  setGcChecksum(dir, 0, 0x1ffc, 0x1ffc);
  card.set(dir, block * 2);

  const bat = card.subarray(block * 3, block * 4);
  bat.fill(0);
  writeBE16(bat, 4, 0);
  writeBE16(bat, 6, 58);
  writeBE16(bat, 8, 5);
  writeBE16(bat, 10, 0xffff);
  setGcChecksum(bat, 4, block, 0);
  card.set(bat, block * 4);

  for (let i = 0; i < block; i++) card[block * 5 + i] = i & 255;
  return card;
}

test("GameCube RAW -> GCI exports a verified save to Dolphin folder", async () => {
  const card = makeRawCard();
  const report = A.inspectDolphinRaw(card);
  assert.equal(report.valid, true);
  assert.equal(report.saves.length, 1);
  assert.equal(report.saves[0].region, "USA");
  const result = A.prepareDolphinRaw(card);
  assert.equal(result.exported, 1);
  const zip = new Uint8Array(await result.blob.arrayBuffer());
  assert.deepEqual([...zip.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
});

test("rejects a GCI with a non-whole data block", () => {
  const gci = new Uint8Array(64 + 8191);
  gci.set(Buffer.from("GAFE01", "ascii"), 0);
  assert.equal(A.detectGci(gci, "bad.gci").valid, false);
});


function makeSfo() {
  const keys = Buffer.from("TITLE\0TITLE_ID\0CATEGORY\0", "ascii");
  const fields = [
    { key: 0, fmt: 0x0204, data: Buffer.from("Demo PSP Save\0", "utf8") },
    { key: 6, fmt: 0x0204, data: Buffer.from("ULUS12345\0", "ascii") },
    { key: 15, fmt: 0x0204, data: Buffer.from("MS\0", "ascii") }
  ];
  const indexStart = 20, keyStart = indexStart + fields.length * 16;
  const dataStart = keyStart + keys.length;
  const total = dataStart + fields.reduce((n, e) => n + e.data.length, 0);
  const out = Buffer.alloc(total);
  out.write("\0PSF", 0, "binary");
  out.writeUInt32LE(0x00000101, 4);
  out.writeUInt32LE(keyStart, 8);
  out.writeUInt32LE(dataStart, 12);
  out.writeUInt32LE(fields.length, 16);
  let dataOffset = 0;
  fields.forEach((e, i) => {
    const off = indexStart + i * 16;
    out.writeUInt16LE(e.key, off);
    out.writeUInt16LE(e.fmt, off + 2);
    out.writeUInt32LE(e.data.length, off + 4);
    out.writeUInt32LE(e.data.length, off + 8);
    out.writeUInt32LE(dataOffset, off + 12);
    e.data.copy(out, dataStart + dataOffset);
    dataOffset += e.data.length;
  });
  keys.copy(out, keyStart);
  return out;
}

test("PARAM.SFO reads PlayStation save metadata without modifying payloads", () => {
  const report = A.inspectParamSfo(makeSfo());
  assert.equal(report.valid, true);
  assert.equal(report.title, "Demo PSP Save");
  assert.equal(report.titleId, "ULUS12345");
  assert.equal(report.category, "MS");
  assert.equal(report.entryCount, 3);
});

test("PARAM.SFO rejects invalid table offsets and signatures", () => {
  const badMagic = makeSfo();
  badMagic[1] = 0x41;
  assert.throws(() => A.inspectParamSfo(badMagic), /Firma/);
  const badOffset = makeSfo();
  badOffset.writeUInt32LE(0xffffffff, 12);
  assert.throws(() => A.inspectParamSfo(badOffset), /Indici/);
});


test("combines multiple MCS saves into one PS1 memory card and extracts them intact", () => {
  const first = makeMcs(1);
  const second = makeMcs(2);
  second[10] = 0x43; // distinct internal filename, checksum must be regenerated
  checksum(second.subarray(0, 128));
  const result = A.buildMcrFromMcsFiles([first, second]);
  assert.equal(result.report.valid, true);
  assert.equal(result.report.saves.length, 2);
  assert.deepEqual(result.saves.map(x => x.blocks), [1, 2]);
  const extracted = A.extractMcsFiles(result.bytes);
  assert.equal(extracted.outputs.length, 2);
  assert.deepEqual(Buffer.from(extracted.outputs[0].bytes.slice(128)), Buffer.from(first.slice(128)));
  assert.deepEqual(Buffer.from(extracted.outputs[1].bytes.slice(128)), Buffer.from(second.slice(128)));
});

test("rejects a multi-MCS set that exceeds PS1 memory card capacity", () => {
  assert.throws(() => A.buildMcrFromMcsFiles(Array.from({ length: 16 }, () => makeMcs(1))), /al massimo 15/);
});

function makePsSaveSfo() { return makeSfo(); }

test("PS3 SAVEDATA folder inspection reads metadata and flags PFD without changing files", () => {
  const sfo = makePsSaveSfo();
  const report = A.inspectPlayStationSaveFolder([
    { path: "PS3/SAVEDATA/BLUS12345/PARAM.SFO", bytes: sfo },
    { path: "PS3/SAVEDATA/BLUS12345/PARAM.PFD", bytes: new Uint8Array([1, 2, 3]) },
    { path: "PS3/SAVEDATA/BLUS12345/ICON0.PNG", bytes: new Uint8Array([4, 5]) }
  ]);
  assert.equal(report.valid, true);
  assert.equal(report.platform, "PlayStation 3");
  assert.equal(report.title, "Demo PSP Save");
  assert.equal(report.fileCount, 3);
  assert.equal(report.securityFiles.length, 1);
  assert.equal(report.payloadConverted, false);
});

test("PS4 sce_sys save folder inspection identifies platform and metadata", () => {
  const report = A.inspectPlayStationSaveFolder([
    { path: "PS4/SAVEDATA/CUSA12345/sce_sys/param.sfo", bytes: makePsSaveSfo() },
    { path: "PS4/SAVEDATA/CUSA12345/sce_sys/keystone", bytes: new Uint8Array([1]) },
    { path: "PS4/SAVEDATA/CUSA12345/savedata.bin", bytes: new Uint8Array([2, 3]) }
  ]);
  assert.equal(report.platform, "PlayStation 4");
  assert.equal(report.format, "Cartella PS4 SAVEDATA");
  assert.equal(report.securityFiles.length, 2);
  assert.equal(report.payloadConverted, false);
});

test("PlayStation save folder inspection rejects missing or malformed PARAM.SFO", () => {
  assert.throws(() => A.inspectPlayStationSaveFolder([{ path: "PS3/SAVEDATA/ABC/file.bin", bytes: new Uint8Array([1]) }]), /esattamente un PARAM.SFO/);
  assert.throws(() => A.inspectPlayStationSaveFolder([{ path: "PS4/SAVEDATA/ABC/sce_sys/param.sfo", bytes: new Uint8Array([1, 2]) }]), /PARAM.SFO troppo piccolo/);
});

test("PS3/PS4 folder backup preserves source files and rejects unsafe paths", async () => {
  const sfo = makePsSaveSfo();
  const inputs = [
    { path: "PS3/SAVEDATA/BLUS12345/PARAM.SFO", bytes: sfo },
    { path: "PS3/SAVEDATA/BLUS12345/PARAM.PFD", bytes: new Uint8Array([9, 8, 7]) }
  ];
  const result = A.packagePlayStationSaveFolder(inputs);
  assert.equal(result.report.platform, "PlayStation 3");
  const zip = new Uint8Array(await result.blob.arrayBuffer());
  assert.deepEqual([...zip.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
  assert.equal(result.name, "PlayStation-3-SaveTransfer-Backup.zip");
  assert.throws(() => A.packagePlayStationSaveFolder([
    { path: "PS4/SAVEDATA/ABC/sce_sys/param.sfo", bytes: sfo },
    { path: "../outside.bin", bytes: new Uint8Array([1]) }
  ]), /Percorso file non sicuro/);
});

function makePs2PsuFixture(name = "BASLUS-12345") {
  const out = new Uint8Array(3072);
  ps2Entry(out, 0, 0x8020, 1, 3, name);
  ps2Entry(out, 512, 0x8020, 1, 0, ".");
  ps2Entry(out, 1024, 0x8020, 0, 0, "..");
  ps2Entry(out, 1536, 0x8010, 3, 5, "save.dat");
  out.set(Buffer.from("HELLO", "ascii"), 2048);
  return out;
}

test("PS2 PSU imports into a rebuilt memory card and passes file-content round-trip", () => {
  const source = makePs2PsuFixture();
  const parsed = A.parsePs2Psu(source);
  assert.equal(parsed.valid, true);
  assert.equal(parsed.files.length, 1);
  assert.equal(Buffer.from(parsed.files[0].bytes).toString("ascii"), "HELLO");
  const built = A.buildPs2CardFromPsuFiles([{ name: "BASLUS-12345.psu", bytes: source }]);
  assert.equal(built.bytes.length, 8 * 1024 * 1024);
  assert.equal(built.report.valid, true);
  const inspected = A.inspectPs2Card(built.bytes);
  assert.equal(inspected.psuSaves.length, 1);
  assert.equal(inspected.files.length, 1);
  assert.equal(inspected.files[0].name, "BASLUS-12345/save.dat");
  assert.equal(Buffer.from(inspected.files[0].bytes).toString("ascii"), "HELLO");
});

test("PS2 PSU importer rejects truncated payloads and duplicate save folders", () => {
  const source = makePs2PsuFixture();
  assert.throws(() => A.parsePs2Psu(source.slice(0, -1)), /troncati|allineato/);
  assert.throws(() => A.buildPs2CardFromPsuFiles([
    { name: "one.psu", bytes: source },
    { name: "two.psu", bytes: source }
  ]), /stesso nome directory/);
});

function makeLegoSfo(titleId) {
  const keys = Buffer.from("TITLE\0TITLE_ID\0CATEGORY\0", "ascii");
  const fields = [
    { key: 0, fmt: 0x0204, data: Buffer.from("LEGO Dimensions\0", "utf8") },
    { key: 6, fmt: 0x0204, data: Buffer.from(titleId + "\0", "ascii") },
    { key: 15, fmt: 0x0204, data: Buffer.from("SD\0", "ascii") }
  ];
  const indexStart = 20, keyStart = indexStart + fields.length * 16;
  const dataStart = keyStart + keys.length;
  const total = dataStart + fields.reduce((n, item) => n + item.data.length, 0);
  const out = Buffer.alloc(total);
  out.write("\0PSF", 0, "binary");
  out.writeUInt32LE(0x00000101, 4);
  out.writeUInt32LE(keyStart, 8);
  out.writeUInt32LE(dataStart, 12);
  out.writeUInt32LE(fields.length, 16);
  let dataOffset = 0;
  fields.forEach((item, index) => {
    const off = indexStart + index * 16;
    out.writeUInt16LE(item.key, off);
    out.writeUInt16LE(item.fmt, off + 2);
    out.writeUInt32LE(item.data.length, off + 4);
    out.writeUInt32LE(item.data.length, off + 8);
    out.writeUInt32LE(dataOffset, off + 12);
    item.data.copy(out, dataStart + dataOffset);
    dataOffset += item.data.length;
  });
  keys.copy(out, keyStart);
  return out;
}

function makeLegoDimensionsPayload() {
  const payload = new Uint8Array(308045);
  const view = new DataView(payload.buffer);
  const chunk = 1080;
  payload.set([0x53, 0x7e, 0xee, 0x4d], chunk);
  view.setUint32(chunk + 4, 1, true);
  view.setUint32(chunk + 8, 0, true);
  view.setUint32(chunk + 12, 0, true);
  const rec = chunk + 20;
  view.setUint32(rec, 0x11223344, true);
  view.setUint32(rec + 4, 24, true);
  const entry = rec + 8;
  view.setUint32(entry, 0x12345678, true);
  view.setUint32(entry + 4, 1, true);
  view.setUint32(entry + 8, 0x55667788, true);
  view.setUint32(entry + 12, 0, true);
  view.setUint32(entry + 16, 0x99aabbcc, true);
  view.setUint32(entry + 20, 0, true);
  view.setUint32(rec + 32, 0x11223344, true);
  return payload;
}

function makeLegoDimensionsPs3File(payload) {
  const b = new Uint8Array(Math.ceil((24 + payload.length) / 1024) * 1024);
  const v = new DataView(b.buffer);
  v.setUint32(0, 13, false);
  v.setUint32(4, (0x502c3f10 + 13) >>> 0, false);
  v.setUint32(8, 0, false);
  v.setUint32(12, 0x502c3f10, false);
  v.setUint32(16, 0x1234abcd, false);
  v.setUint32(20, payload.length, false);
  b.set(payload, 24);
  return b;
}

test("LEGO Dimensions converts PS3 to PS4 and back with a payload round-trip", async () => {
  const sourcePayload = makeLegoDimensionsPayload();
  const ps3 = A.convertLegoDimensionsSaveFolder([
    { path: "PS3/SAVEDATA/BLES02105000/PARAM.SFO", bytes: makeLegoSfo("BLES02105") },
    { path: "PS3/SAVEDATA/BLES02105000/GAME01", bytes: makeLegoDimensionsPs3File(sourcePayload) }
  ]);
  assert.equal(ps3.report.source, "PS3");
  assert.equal(ps3.report.target, "PS4");
  assert.equal(ps3.report.game, "LEGO Dimensions");
  assert.equal(ps3.report.payloadConverted, true);
  assert.equal(ps3.report.swappedFields, 2);
  const ps4Main = ps3.files.find(x => x.name === "V2GAME01");
  const ps4Legacy = ps3.files.find(x => x.name === "GAME01");
  assert.ok(ps4Main);
  assert.ok(ps4Legacy);
  assert.equal(new DataView(ps4Main.bytes.buffer).getUint32(0, true), 13);
  assert.equal(new DataView(ps4Main.bytes.buffer).getUint32(20, true), sourcePayload.length + 8);
  assert.equal(new DataView(ps4Legacy.bytes.buffer).getUint32(20, true), 100417 + 8);

  const ps4Back = A.convertLegoDimensionsSaveFolder([
    { path: "PS4/SAVEDATA/CUSA01176/sce_sys/param.sfo", bytes: makeLegoSfo("CUSA01176") },
    ...ps3.files.map(x => ({ path: "PS4/SAVEDATA/CUSA01176/" + x.name, bytes: x.bytes }))
  ]);
  assert.equal(ps4Back.report.source, "PS4");
  assert.equal(ps4Back.report.target, "PS3");
  const ps3Main = ps4Back.files.find(x => x.name === "GAME01");
  assert.ok(ps3Main);
  assert.deepEqual(
    [...ps3Main.bytes.subarray(24, 24 + sourcePayload.length)],
    [...sourcePayload]
  );
  const zip = new Uint8Array(await ps3.blob.arrayBuffer());
  assert.deepEqual([...zip.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
});

test("LEGO Dimensions converter refuses unrelated game IDs and malformed payloads", () => {
  const payload = makeLegoDimensionsPayload();
  assert.throws(() => A.convertLegoDimensionsSaveFolder([
    { path: "PS3/SAVEDATA/OTHER/PARAM.SFO", bytes: makeLegoSfo("BLES99999") },
    { path: "PS3/SAVEDATA/OTHER/GAME01", bytes: makeLegoDimensionsPs3File(payload) }
  ]), /non identifica LEGO Dimensions/);
  assert.throws(() => A.convertLegoDimensionsSaveFolder([
    { path: "PS3/SAVEDATA/BLES02105000/PARAM.SFO", bytes: makeLegoSfo("BLES02105") },
    { path: "PS3/SAVEDATA/BLES02105000/GAME01", bytes: new Uint8Array([1, 2, 3]) }
  ]), /Header del salvataggio/);
});

function hexBytes(hex) {
  return Uint8Array.from(hex.match(/../g).map(x => parseInt(x, 16)));
}
function writeBe32(bytes, offset, value) {
  bytes[offset] = value >>> 24; bytes[offset + 1] = value >>> 16;
  bytes[offset + 2] = value >>> 8; bytes[offset + 3] = value;
}
function makeGta5Payload(schemaByte = 0x5a, pmapVersion = 0x1c) {
  const b = new Uint8Array(112);
  b.set(Buffer.from("PSIN", "ascii"), 0);
  writeBe32(b, 4, 16); // relative PMAP pointer, not a game version

  b.set(Buffer.from("PMAP", "ascii"), 16);
  writeBe32(b, 20, 32);
  writeBe32(b, 24, pmapVersion);
  writeBe32(b, 28, (1 << 16) | 0x7070);
  writeBe32(b, 32, 0x12345678);
  writeBe32(b, 36, 8);
  writeBe32(b, 40, 0);
  writeBe32(b, 44, 8);

  b.set(Buffer.from("PSCH", "ascii"), 48);
  writeBe32(b, 52, 24);
  writeBe32(b, 56, 1);
  writeBe32(b, 60, 0x12345678);
  writeBe32(b, 64, 8);
  b.fill(schemaByte, 68, 72);

  b.set(Buffer.from("PSIG", "ascii"), 72);
  b.set(Buffer.from("CHKS", "ascii"), 92);
  writeBe32(b, 96, 0x14);
  writeBe32(b, 100, 112);
  b.fill(0x70, 108, 112);
  const range = b.slice(0, 112);
  range.fill(0, 100, 108);
  writeBe32(b, 104, A.gta5Joaat(range, 0x3fac7125));
  return b;
}
function makeGta5Ps4Plain(payload) {
  const b = new Uint8Array(0x114 + payload.length);
  writeBe32(b, 0, 1);
  const title = Buffer.from("GTA V Test Save", "utf16le");
  b.set(title.subarray(0, 256), 4);
  const seed = A.gta5Joaat(Uint8Array.from([1, 0, 0, 0]), 0);
  writeBe32(b, 0x104, A.gta5Joaat(b.subarray(4, 0x104), seed));
  b.set(payload, 0x114);
  return b;
}

test("GTA V AES-256 ECB matches the standard AES-256 known-answer vector", () => {
  const key = hexBytes("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f");
  const plain = hexBytes("00112233445566778899aabbccddeeff");
  const expected = "8ea2b7ca516745bfeafc49904b496089";
  const encrypted = A.gta5AesEcb(plain, true, key);
  assert.equal(Buffer.from(encrypted).toString("hex"), expected);
  assert.deepEqual(A.gta5AesEcb(encrypted, false, key), plain);
});

test("GTA V PS3 and PS4 save crypto decrypts, validates CHKS and re-encrypts", async () => {
  const payload = makeGta5Payload();
  const ps3Enc = A.encryptGta5Save(payload);
  assert.equal(ps3Enc.report.platform, "PS3");
  const ps3Bytes = new Uint8Array(await ps3Enc.blob.arrayBuffer());
  const ps3Info = A.inspectGta5Save(ps3Bytes);
  assert.equal(ps3Info.platform, "PS3");
  assert.equal(ps3Info.encrypted, true);
  assert.equal(ps3Info.checksum.valid, true);
  const ps3Dec = A.decryptGta5Save(ps3Bytes);
  assert.deepEqual(new Uint8Array(await ps3Dec.blob.arrayBuffer()), payload);

  const ps4Plain = makeGta5Ps4Plain(payload);
  const ps4Enc = A.encryptGta5Save(ps4Plain);
  assert.equal(ps4Enc.report.platform, "PS4");
  const ps4Bytes = new Uint8Array(await ps4Enc.blob.arrayBuffer());
  const ps4Info = A.inspectGta5Save(ps4Bytes);
  assert.equal(ps4Info.platform, "PS4");
  assert.equal(ps4Info.encrypted, true);
  assert.equal(ps4Info.checksum.valid, true);
  const ps4Dec = A.decryptGta5Save(ps4Bytes);
  assert.deepEqual(new Uint8Array(await ps4Dec.blob.arrayBuffer()), ps4Plain);
});

test("GTA V parses PMAP and PSCH tables without mislabeling the PSIN pointer as a version", async () => {
  for (const pmapVersion of [0x1c, 0x1d, 0x1e, 0x1f]) {
    const plain = makeGta5Payload(0x5a, pmapVersion);
    const encrypted = new Uint8Array(await A.encryptGta5Save(plain).blob.arrayBuffer());
    const info = A.inspectGta5Save(encrypted);
    assert.equal(info.pmapVersion, pmapVersion);
    assert.equal(info.pmapEntryCount, 1);
    assert.equal(info.pmapEntries[0].hash, "12345678");
    assert.equal(info.pmapEntries[0].offset, 8);
    assert.equal(info.pmapEntries[0].length, 8);
    assert.equal(info.schemaEntryCount, 1);
    assert.match(info.schemaFingerprint, /^[0-9a-f]{8}$/);
    assert.equal(info.revision.gamePatch, null);
    const decrypted = new Uint8Array(await A.decryptGta5Save(encrypted).blob.arrayBuffer());
    assert.deepEqual(decrypted, plain);
  }
});

test("GTA V mapping analyzer compares PMAP blocks and PSCH offsets without claiming conversion", async () => {
  const payload = makeGta5Payload();
  const ps3 = new Uint8Array(await A.encryptGta5Save(payload).blob.arrayBuffer());
  const ps4 = new Uint8Array(await A.encryptGta5Save(makeGta5Ps4Plain(payload)).blob.arrayBuffer());
  const report = A.analyzeGta5Mapping(ps3, ps4);
  assert.equal(report.sourcePlatform, "PS3");
  assert.equal(report.targetPlatform, "PS4");
  assert.equal(report.pmap.sameSize, 1);
  assert.equal(report.pmap.byteIdentical, 1);
  assert.equal(report.schema.commonHashes, 1);
  assert.equal(report.schema.sameOffsets, 1);
  assert.equal(report.conversionReady, false);
  assert.match(report.warning, /diagnostico soltanto/);
  assert.throws(() => A.analyzeGta5Mapping(ps3, ps3), /salvataggio PS3 e uno PS4/);
});

test("GTA V cross-generation conversion fails closed until a real mapper exists", async () => {
  const payload = makeGta5Payload();
  const ps3 = new Uint8Array(await A.encryptGta5Save(payload).blob.arrayBuffer());
  const ps4Template = new Uint8Array(await A.encryptGta5Save(makeGta5Ps4Plain(payload)).blob.arrayBuffer());
  assert.throws(() => A.convertGta5Save(ps3, ps4Template), /mappatura verificata/);
  const incompatible = new Uint8Array(await A.encryptGta5Save(makeGta5Ps4Plain(makeGta5Payload(0x33))).blob.arrayBuffer());
  assert.throws(() => A.convertGta5Save(ps3, incompatible), /mappatura verificata/);
});
