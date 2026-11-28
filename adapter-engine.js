(function (root) {
  "use strict";

  const CARD_SIZE = 131072;
  const BLOCK_SIZE = 8192;
  const FRAME_SIZE = 128;

  const bytesOf = value => value instanceof Uint8Array ? value : new Uint8Array(value);
  const readU16 = (b, o) => b[o] | (b[o + 1] << 8);
  const readU32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  const writeU16 = (b, o, v) => { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; };
  const writeU32 = (b, o, v) => { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; };
  const xor = (b, start, end) => { let x = 0; for (let i = start; i < end; i++) x ^= b[i]; return x; };
  const checksumFrame = b => b[127] === xor(b, 0, 127);
  const setChecksum = b => { b[127] = xor(b, 0, 127); };
  const ascii = (b, start, end) => {
    let s = "";
    for (let i = start; i < end && b[i] !== 0; i++) s += b[i] >= 32 && b[i] <= 126 ? String.fromCharCode(b[i]) : "?";
    return s;
  };
  const safeName = s => (s || "SAVE").replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "").slice(0, 48) || "SAVE";

  function validatePs1Card(input) {
    const b = bytesOf(input);
    const errors = [];
    if (b.length !== CARD_SIZE) errors.push("La memory card PS1 deve essere esattamente 131072 byte (128 KiB).");
    if (b.length < CARD_SIZE) return { valid: false, errors, saves: [] };
    if (b[0] !== 0x4d || b[1] !== 0x43) errors.push('Firma della memory card assente: atteso "MC".');
    if (!checksumFrame(b.subarray(0, 128))) errors.push("Checksum del frame header non valido.");

    const directory = [];
    const saves = [];
    for (let i = 0; i < 15; i++) {
      const off = 128 + i * FRAME_SIZE;
      const e = b.subarray(off, off + FRAME_SIZE);
      directory.push({ index: i, offset: off, state: e[0], checksumValid: checksumFrame(e), next: readU16(e, 8) });
    }
    for (let i = 0; i < 15; i++) {
      const entry = directory[i];
      if (entry.state !== 0x51) continue;
      const e = b.subarray(entry.offset, entry.offset + FRAME_SIZE);
      const size = readU32(e, 4);
      const name = ascii(e, 10, 31);
      const save = { name, size, firstBlock: i, blocks: [], valid: true, errors: [] };
      if (!name) save.errors.push("Nome file vuoto.");
      if (!size || size % BLOCK_SIZE !== 0 || size > 15 * BLOCK_SIZE) save.errors.push("Dimensione dichiarata non valida.");
      if (!entry.checksumValid) save.errors.push("Checksum della directory entry non valido.");
      const expected = Math.ceil(size / BLOCK_SIZE);
      let current = i;
      const seen = new Set();
      for (let n = 0; n < expected && save.errors.length === 0; n++) {
        if (current < 0 || current >= 15 || seen.has(current)) {
          save.errors.push("Catena dei blocchi non valida o ciclica.");
          break;
        }
        seen.add(current);
        const dir = directory[current];
        const expectedState = n === 0 ? 0x51 : (n === expected - 1 ? 0x53 : 0x52);
        if (!dir || dir.state !== expectedState) {
          save.errors.push("Stato dei blocchi incoerente con la catena del salvataggio.");
          break;
        }
        if (n > 0 && !dir.checksumValid) {
          save.errors.push("Checksum di una directory entry della catena non valido.");
          break;
        }
        save.blocks.push(current);
        if (n < expected - 1) {
          if (dir.next > 14) {
            save.errors.push("Puntatore al blocco successivo fuori intervallo.");
            break;
          }
          current = dir.next;
        } else if (dir.next !== 0xffff) {
          save.errors.push("Il blocco finale non termina con FFFF.");
        }
      }
      if (save.blocks.length === expected && !save.errors.length) {
        save.data = save.blocks.map(index => b.slice((index + 1) * BLOCK_SIZE, (index + 2) * BLOCK_SIZE));
      } else {
        save.valid = false;
      }
      if (save.errors.length) save.valid = false;
      saves.push(save);
    }
    const allocated = directory.filter(e => [0x51, 0x52, 0x53].includes(e.state));
    return {
      valid: errors.length === 0,
      errors,
      saves,
      directory: directory.map(({ index, state, checksumValid, next }) => ({ index, state, checksumValid, next })),
      allocatedBlocks: allocated.length,
      freeBlocks: 15 - allocated.length
    };
  }

  function extractMcsFiles(input) {
    const b = bytesOf(input);
    const report = validatePs1Card(b);
    if (!report.valid) throw new Error(report.errors.join(" "));
    const outputs = [];
    for (const save of report.saves) {
      if (!save.valid) continue;
      const dataSize = save.size;
      const out = new Uint8Array(FRAME_SIZE + dataSize);
      const firstEntryOffset = 128 + save.firstBlock * FRAME_SIZE;
      out.set(b.slice(firstEntryOffset, firstEntryOffset + FRAME_SIZE), 0);
      let pos = FRAME_SIZE;
      for (const blockIndex of save.blocks) {
        const block = b.slice((blockIndex + 1) * BLOCK_SIZE, (blockIndex + 2) * BLOCK_SIZE);
        out.set(block, pos);
        pos += BLOCK_SIZE;
      }
      outputs.push({ name: safeName(save.name) + ".mcs", bytes: out, saveName: save.name, blocks: save.blocks.length });
    }
    return { outputs, report };
  }

  function buildMcrFromMcs(input) {
    const mcs = bytesOf(input);
    if (mcs.length < FRAME_SIZE + BLOCK_SIZE) throw new Error("File MCS troppo piccolo.");
    const entry = mcs.slice(0, FRAME_SIZE);
    if (!checksumFrame(entry)) throw new Error("Checksum della directory entry MCS non valido.");
    const size = readU32(entry, 4);
    if (!size || size % BLOCK_SIZE !== 0 || size > 15 * BLOCK_SIZE) throw new Error("Dimensione del salvataggio MCS non valida.");
    if (mcs.length !== FRAME_SIZE + size) throw new Error("La dimensione del file MCS non corrisponde alla dimensione dichiarata.");
    const count = size / BLOCK_SIZE;
    if (count > 15) throw new Error("Il salvataggio richiede più blocchi di quelli disponibili su una memory card PS1.");
    const name = ascii(entry, 10, 31);
    if (!name) throw new Error("Nome salvataggio mancante nella directory entry MCS.");

    const card = new Uint8Array(CARD_SIZE);
    card.fill(0xff);
    card.fill(0, 0, 128);
    card[0] = 0x4d; card[1] = 0x43; setChecksum(card.subarray(0, 128));

    for (let i = 0; i < 15; i++) {
      const off = 128 + i * FRAME_SIZE;
      const dir = card.subarray(off, off + FRAME_SIZE);
      dir.fill(0);
      dir[0] = 0xa0;
      writeU16(dir, 8, 0xffff);
      setChecksum(dir);
    }

    const first = entry.slice();
    first[0] = 0x51;
    writeU32(first, 4, size);
    writeU16(first, 8, count === 1 ? 0xffff : 1);
    setChecksum(first);
    card.set(first, 128);

    for (let i = 1; i < count; i++) {
      const off = 128 + i * FRAME_SIZE;
      const dir = card.subarray(off, off + FRAME_SIZE);
      dir.fill(0);
      dir[0] = i === count - 1 ? 0x53 : 0x52;
      writeU16(dir, 8, i === count - 1 ? 0xffff : i + 1);
      setChecksum(dir);
    }

    for (let i = 0; i < count; i++) {
      const srcStart = FRAME_SIZE + i * BLOCK_SIZE;
      const dstStart = (i + 1) * BLOCK_SIZE;
      card.set(mcs.subarray(srcStart, srcStart + BLOCK_SIZE), dstStart);
    }

    const check = validatePs1Card(card);
    if (!check.valid || check.saves.length !== 1 || !check.saves[0].valid) {
      throw new Error("Verifica interna della memory card ricostruita non riuscita.");
    }
    return { bytes: card, name: safeName(name) + ".mcr", report: check };
  }

  function crc32(bytes) {
    let c = 0xffffffff;
    for (const byte of bytes) {
      c ^= byte;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function makeZip(files) {
    const enc = new TextEncoder();
    const local = [], central = [];
    let offset = 0;
    for (const file of files) {
      const name = enc.encode(file.name.replace(/\\/g, "/"));
      const data = bytesOf(file.bytes);
      const crc = crc32(data);
      const lh = new Uint8Array(30 + name.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true);
      lv.setUint32(14, crc, true); lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true);
      lv.setUint16(26, name.length, true); lh.set(name, 30);
      local.push(lh, data);
      const ch = new Uint8Array(46 + name.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
      cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true);
      cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true); ch.set(name, 46);
      central.push(ch);
      offset += lh.length + data.length;
    }
    const centralSize = central.reduce((n, x) => n + x.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true);
    return new Blob([...local, ...central, end], { type: "application/zip" });
  }

  function detectGci(input, filename) {
    const b = bytesOf(input);
    const errors = [];
    if (!/\.gci$/i.test(filename || "")) errors.push("Estensione GCI non riconosciuta.");
    if (b.length < 64 || (b.length - 64) % BLOCK_SIZE !== 0) errors.push("Dimensione GCI non valida: attesi 64 byte di header e blocchi da 8192 byte.");
    const gameId = b.length >= 4 ? String.fromCharCode(...b.slice(0, 4)) : "";
    const maker = b.length >= 6 ? String.fromCharCode(...b.slice(4, 6)) : "";
    if (!/^[A-Za-z0-9]{4}$/.test(gameId)) errors.push("Game ID non valido nell'header GCI.");
    if (!/^[A-Za-z0-9]{2}$/.test(maker)) errors.push("Maker ID non valido nell'header GCI.");
    const regionMap = { E: "USA", P: "EUR", J: "JAP", K: "KOR" };
    const region = regionMap[gameId[3]] || null;
    if (!region) errors.push("Regione non riconosciuta dal Game ID: non creo un percorso Dolphin ipotetico.");
    return { valid: errors.length === 0, errors, gameId, maker, region, blocks: b.length >= 64 ? (b.length - 64) / BLOCK_SIZE : 0 };
  }

  function prepareDolphinGci(input, filename) {
    const b = bytesOf(input);
    const report = detectGci(b, filename);
    if (!report.valid) throw new Error(report.errors.join(" "));
    const base = safeName((filename || "save.gci").replace(/\.gci$/i, "")) + ".gci";
    const readme = new TextEncoder().encode(
      "SaveTransfer - Pacchetto Dolphin GCI\n" +
      "Gioco ID: " + report.gameId + "\nMaker: " + report.maker +
      "\nRegione: " + report.region + "\nBlocchi dati: " + report.blocks +
      "\n\nIl file GCI originale e' preservato byte per byte.\n" +
      "Importare nella cartella GCI Folder / " + report.region + " / Card A.\n"
    );
    return {
      blob: makeZip([
        { name: report.region + "/Card A/" + base, bytes: b },
        { name: "SaveTransfer-INFO.txt", bytes: readme }
      ]),
      name: "Dolphin-" + report.region + "-" + base.replace(/\.gci$/i, "") + ".zip",
      report
    };
  }

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name; a.style.display = "none";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  const api = {
    version: "0.1.0",
    validatePs1Card,
    extractMcsFiles,
    buildMcrFromMcs,
    detectGci,
    prepareDolphinGci,
    makeZip,
    downloadBlob
  };
  root.SaveTransferAdapters = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;

  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", () => {
      const panel = document.querySelector("#tool .panel");
      const fileInput = document.getElementById("file");
      if (!panel || !fileInput) return;
      const area = document.createElement("div");
      area.id = "adapterActions";
      area.className = "meta";
      area.innerHTML = "<strong>Adattatori disponibili</strong><p>Le operazioni si attivano solo per formati riconosciuti. Il file originale non viene modificato.</p><div class='adapter-buttons'></div><div class='adapter-status' aria-live='polite'></div>";
      const buttons = area.querySelector(".adapter-buttons");
      const status = area.querySelector(".adapter-status");
      const report = document.getElementById("report");
      const addButton = (label, action) => {
        const button = document.createElement("button");
        button.type = "button"; button.className = "secondary"; button.textContent = label;
        button.addEventListener("click", async () => {
          button.disabled = true; status.textContent = "Controllo e preparazione in corso…";
          try { await action(); }
          catch (e) { status.textContent = "Operazione non completata: " + e.message; }
          finally { button.disabled = false; }
        });
        buttons.appendChild(button);
      };
      addButton("PS1: estrai i salvataggi da MCR/MCD", async () => {
        const f = (fileInput.files && fileInput.files[0]) || root.SaveTransferSelectedFile;
        if (!f) throw new Error("Seleziona prima un file.");
        const ext = f.name.split(".").pop().toLowerCase();
        if (!["mcr", "mcd", "mc"].includes(ext)) throw new Error("Seleziona una memory card PS1 .mcr, .mcd o .mc.");
        const result = extractMcsFiles(await f.arrayBuffer());
        if (!result.outputs.length) throw new Error("Nessun salvataggio attivo e integro trovato.");
        const zip = makeZip(result.outputs.map(x => ({ name: x.name, bytes: x.bytes })));
        downloadBlob(zip, "PS1-Salvataggi-Estratti.zip");
        status.textContent = result.outputs.length + " salvataggio/i estratto/i in formato MCS. " + result.report.freeBlocks + " blocchi liberi rilevati.";
      });
      addButton("PS1: crea memory card MCR da MCS", async () => {
        const f = (fileInput.files && fileInput.files[0]) || root.SaveTransferSelectedFile;
        if (!f) throw new Error("Seleziona prima un file.");
        if (!/\.mcs$/i.test(f.name)) throw new Error("Seleziona un singolo file .mcs.");
        const result = buildMcrFromMcs(await f.arrayBuffer());
        downloadBlob(new Blob([result.bytes], { type: "application/octet-stream" }), result.name);
        status.textContent = "Memory card MCR creata e verificata internamente. Salvataggio: " + result.report.saves[0].name + ".";
      });
      addButton("GameCube: prepara GCI per Dolphin", async () => {
        const f = (fileInput.files && fileInput.files[0]) || root.SaveTransferSelectedFile;
        if (!f) throw new Error("Seleziona prima un file.");
        const result = prepareDolphinGci(await f.arrayBuffer(), f.name);
        downloadBlob(result.blob, result.name);
        status.textContent = "Pacchetto Dolphin pronto. ID " + result.report.gameId + ", regione " + result.report.region + ". Il GCI originale non è stato alterato.";
      });
      panel.appendChild(area);
      const refresh = () => {
        const f = (fileInput.files && fileInput.files[0]) || root.SaveTransferSelectedFile;
        for (const button of buttons.querySelectorAll("button")) button.disabled = !f;
        status.textContent = f ? "File selezionato: " + f.name + ". Scegli un adattatore compatibile." : "Seleziona un file per attivare gli adattatori.";
      };
      fileInput.addEventListener("change", refresh);
      refresh();
    });
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
