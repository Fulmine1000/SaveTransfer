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

  function unwrapPs1Card(input, filename) {
    const b = bytesOf(input);
    const ext = (filename || "").split(".").pop().toLowerCase();
    if (b.length === CARD_SIZE && b[0] === 0x4d && b[1] === 0x43) {
      return { bytes: b, container: "RAW MCR/MCD", headerBytes: 0 };
    }
    if (b.length === 64 + CARD_SIZE && b[0] === 0x56 && b[1] === 0x67 && b[2] === 0x73 && b[3] === 0x4d) {
      return { bytes: b.slice(64), container: "Connectix VGS MEM", headerBytes: 64 };
    }
    if (b.length === 256 + CARD_SIZE && b[0] === 0x50 && b[1] === 0x53 && b[2] === 0x56) {
      return { bytes: b.slice(256), container: "PlayStation Magazine PSV/PSX", headerBytes: 256 };
    }
    const gmeMagic = [0x31,0x32,0x33,0x2d,0x34,0x35,0x36,0x2d,0x53,0x54,0x44,0x00];
    if (b.length === 0x0f40 + CARD_SIZE && gmeMagic.every((v, i) => b[i] === v)) {
      return { bytes: b.slice(0x0f40), container: "InterAct DexDrive GME", headerBytes: 0x0f40 };
    }
    const hint = ext ? " (estensione ." + ext + ")" : "";
    throw new Error("Contenitore PS1 non riconosciuto o dimensione non supportata" + hint + ". Sono accettati MCR/MCD raw, VGS MEM, PSV/PSX e DexDrive GME.");
  }

  function extractMcsFiles(input) {
    const unwrapped = input && input.bytes ? input : unwrapPs1Card(input);
    const b = bytesOf(unwrapped.bytes);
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
    return { outputs, report, container: unwrapped.container || "RAW MCR/MCD" };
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


  function buildMcrFromMcsFiles(inputs) {
    if (!Array.isArray(inputs) || inputs.length < 1) {
      throw new Error("Seleziona almeno un file MCS.");
    }
    if (inputs.length > 15) throw new Error("La memory card PS1 può contenere al massimo 15 salvataggi.");
    const saves = inputs.map((input, index) => {
      const mcs = bytesOf(input);
      if (mcs.length < FRAME_SIZE + BLOCK_SIZE) throw new Error("MCS " + (index + 1) + " troppo piccolo.");
      const entry = mcs.slice(0, FRAME_SIZE);
      if (!checksumFrame(entry)) throw new Error("Checksum MCS non valido nel file " + (index + 1) + ".");
      const size = readU32(entry, 4);
      if (!size || size % BLOCK_SIZE || size > 15 * BLOCK_SIZE ||
          mcs.length !== FRAME_SIZE + size) {
        throw new Error("Dimensione MCS non valida nel file " + (index + 1) + ".");
      }
      const name = ascii(entry, 10, 31);
      if (!name) throw new Error("Nome salvataggio mancante nel file MCS " + (index + 1) + ".");
      return { entry, data: mcs.slice(FRAME_SIZE), size, blocks: size / BLOCK_SIZE, name };
    });
    const totalBlocks = saves.reduce((n, save) => n + save.blocks, 0);
    if (totalBlocks > 15) throw new Error("I salvataggi richiedono " + totalBlocks + " blocchi: una memory card PS1 ne contiene al massimo 15.");
    const names = new Set();
    for (const save of saves) {
      if (names.has(save.name)) throw new Error("Due file MCS hanno lo stesso nome interno: " + save.name);
      names.add(save.name);
    }
    const card = new Uint8Array(CARD_SIZE);
    card.fill(0xff);
    card.fill(0, 0, 128);
    card[0] = 0x4d; card[1] = 0x43; setChecksum(card.subarray(0, 128));
    for (let i = 0; i < 15; i++) {
      const dir = card.subarray(128 + i * FRAME_SIZE, 128 + (i + 1) * FRAME_SIZE);
      dir.fill(0); dir[0] = 0xa0; writeU16(dir, 8, 0xffff); setChecksum(dir);
    }
    let blockCursor = 0;
    for (const save of saves) {
      const firstBlock = blockCursor;
      const first = save.entry.slice();
      first[0] = 0x51;
      writeU32(first, 4, save.size);
      writeU16(first, 8, save.blocks === 1 ? 0xffff : firstBlock + 1);
      setChecksum(first);
      card.set(first, 128 + firstBlock * FRAME_SIZE);
      for (let n = 1; n < save.blocks; n++) {
        const index = firstBlock + n;
        const dir = card.subarray(128 + index * FRAME_SIZE, 128 + (index + 1) * FRAME_SIZE);
        dir.fill(0);
        dir[0] = n === save.blocks - 1 ? 0x53 : 0x52;
        writeU16(dir, 8, n === save.blocks - 1 ? 0xffff : index + 1);
        setChecksum(dir);
      }
      for (let n = 0; n < save.blocks; n++) {
        const src = n * BLOCK_SIZE;
        const dst = (firstBlock + n + 1) * BLOCK_SIZE;
        card.set(save.data.subarray(src, src + BLOCK_SIZE), dst);
      }
      save.firstBlock = firstBlock;
      blockCursor += save.blocks;
    }
    const report = validatePs1Card(card);
    if (!report.valid || report.saves.length !== saves.length || report.saves.some(s => !s.valid)) {
      throw new Error("Verifica interna della memory card multi-salvataggio non riuscita.");
    }
    return {
      bytes: card,
      name: "SaveTransfer-PS1-MultiSave.mcr",
      report,
      saves: report.saves.map(s => ({ name: s.name, blocks: s.blocks.length }))
    };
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


  const PS2_MAGIC = "Sony PS2 Memory Card Format ";
  function ps2DataImage(input) {
    const src = bytesOf(input);
    if (src.length % 512 === 0 && src.length % 528 !== 0) return { bytes: src, spare: false, pageCount: src.length / 512 };
    if (src.length % 528 === 0) {
      const pages = src.length / 528;
      const out = new Uint8Array(pages * 512);
      for (let p = 0; p < pages; p++) out.set(src.subarray(p * 528, p * 528 + 512), p * 512);
      return { bytes: out, spare: true, pageCount: pages };
    }
    throw new Error("Dimensione memory card PS2 non valida: attesi dump dati da 512 byte/pagina o dump con spare area da 528 byte/pagina.");
  }

  function inspectPs2Card(input) {
    const normalized = ps2DataImage(input);
    const b = normalized.bytes;
    const magic = ascii(b, 0, 28);
    if (magic !== PS2_MAGIC) throw new Error("Superblock PS2 non riconosciuto.");
    const pageSize = readU16(b, 0x28);
    const pagesPerCluster = readU16(b, 0x2a);
    const pagesPerBlock = readU16(b, 0x2c);
    const clustersPerCard = readU32(b, 0x30);
    const allocOffset = readU32(b, 0x34);
    const allocEnd = readU32(b, 0x38);
    const rootCluster = readU32(b, 0x3c);
    const cardType = b[0x150];
    if (cardType !== 2) throw new Error("Il superblock non identifica una memory card PS2 standard.");
    for (let i = 0; i < 32; i++) {
      const bad = readU32(b, 0xd0 + i * 4);
      if (bad !== 0xffffffff) throw new Error("La memory card dichiara blocchi NAND difettosi: dump con bad-block remapping non ancora supportato.");
    }
    if (pageSize !== 512 || pagesPerCluster < 1 || pageSize * pagesPerCluster !== 1024 ||
        pagesPerBlock < 2 || clustersPerCard * 1024 > b.length ||
        allocOffset >= allocEnd || allocEnd > clustersPerCard || rootCluster >= clustersPerCard) {
      throw new Error("Geometria o intervallo allocabile del superblock PS2 non valido/non supportato.");
    }
    const clusterSize = pageSize * pagesPerCluster;
    const clusterCount = Math.floor(b.length / clusterSize);
    const readCluster = index => {
      if (!Number.isInteger(index) || index < 0 || index >= clusterCount) throw new Error("Cluster PS2 fuori intervallo: " + index);
      return b.subarray(index * clusterSize, (index + 1) * clusterSize);
    };
    const ifc = [];
    for (let i = 0; i < 32; i++) {
      const c = readU32(b, 0x50 + i * 4);
      if (c === 0xffffffff) break;
      if (c >= clusterCount) throw new Error("Tabella indiretta FAT PS2 fuori intervallo.");
      ifc.push(c);
    }
    if (!ifc.length) throw new Error("Tabella indiretta FAT PS2 assente.");
    function fatValue(cluster) {
      if (cluster >= allocEnd) throw new Error("Cluster non allocabile nella catena FAT: " + cluster);
      const index = cluster;
      const indirectIndex = Math.floor(index / 256);
      const indirectOffset = indirectIndex % 256;
      const doubleIndex = Math.floor(indirectIndex / 256);
      if (doubleIndex >= ifc.length) throw new Error("Indice FAT oltre la tabella indiretta disponibile.");
      const fatCluster = readU32(readCluster(ifc[doubleIndex]), indirectOffset * 4);
      if (fatCluster >= clusterCount) throw new Error("Cluster della FAT fuori intervallo.");
      return readU32(readCluster(fatCluster), (index % 256) * 4);
    }
    function chainFor(first) {
      if (first >= allocEnd) throw new Error("Primo cluster PS2 fuori intervallo.");
      const chain = [], seen = new Set();
      let current = first;
      for (let n = 0; n < clustersPerCard; n++) {
        if (seen.has(current)) throw new Error("Ciclo rilevato nella catena FAT PS2.");
        seen.add(current); chain.push(current);
        const value = fatValue(current);
        if (value === 0xffffffff) return chain;
        if ((value & 0x80000000) === 0) throw new Error("La catena FAT PS2 punta a un cluster libero.");
        current = value & 0x7fffffff;
        if (current >= allocEnd) throw new Error("Puntatore FAT PS2 fuori intervallo.");
      }
      throw new Error("Catena FAT PS2 troppo lunga.");
    }
    function readFile(first, length) {
      const chain = chainFor(first);
      const max = chain.length * clusterSize;
      if (!Number.isInteger(length) || length < 0 || length > max) throw new Error("Dimensione file PS2 incompatibile con la catena FAT.");
      const out = new Uint8Array(length);
      let pos = 0;
      for (const c of chain) {
        const part = readCluster(allocOffset + c);
        const take = Math.min(part.length, length - pos);
        if (take <= 0) break;
        out.set(part.subarray(0, take), pos); pos += take;
      }
      return { bytes: out, chain };
    }
    const entry = (buf, off) => ({
      mode: readU16(buf, off),
      length: readU32(buf, off + 4),
      cluster: readU32(buf, off + 0x10),
      name: ascii(buf, off + 0x40, off + 0x60),
      raw: buf.slice(off, off + 512)
    });
    function readDirectory(cluster, expectedEntries) {
      const chain = chainFor(cluster);
      const bytes = new Uint8Array(chain.length * clusterSize);
      chain.forEach((c, i) => bytes.set(readCluster(allocOffset + c), i * clusterSize));
      const count = expectedEntries == null ? readU32(bytes, 4) : expectedEntries;
      if (!Number.isInteger(count) || count < 2 || count > bytes.length / 512) throw new Error("Numero di voci directory PS2 non valido.");
      const entries = [];
      for (let index = 0; index < count; index++) {
        const off = index * 512;
        const e = entry(bytes, off);
        if (!(e.mode & 0x8000)) continue;
        if (!e.name) continue;
        entries.push(e);
      }
      return entries;
    }
    const files = [], dirs = [], psuSaves = [], visited = new Set();
    function walk(cluster, path, depth, entryCount) {
      if (depth > 32) throw new Error("Profondità directory PS2 eccessiva.");
      if (visited.has(cluster)) throw new Error("Directory PS2 ciclica o condivisa.");
      visited.add(cluster);
      for (const e of readDirectory(cluster, entryCount)) {
        if (e.name === "." || e.name === "..") continue;
        const name = safeName(e.name);
        const isDir = (e.mode & 0x20) !== 0;
        if (isDir) {
          dirs.push(path ? path + "/" + name : name);
          if (depth === 0) {
            const children = readDirectory(e.cluster, e.length);
            if (children.length < 2 || children[0].name !== "." || children[1].name !== "..") throw new Error("Directory PS2 senza voci . e .. valide: " + name);
            const saveFiles = [];
            for (const child of children.slice(2)) {
              if (!(child.mode & 0x10) || (child.mode & 0x20)) throw new Error("Il salvataggio PS2 contiene sottodirectory o voci non supportate: " + name);
              const content = readFile(child.cluster, child.length);
              saveFiles.push({ entry: child.raw, name: child.name, bytes: content.bytes });
            }
            psuSaves.push({ name, directoryEntry: e.raw, dotEntry: children[0].raw, dotDotEntry: children[1].raw, files: saveFiles });
          }
          walk(e.cluster, path ? path + "/" + name : name, depth + 1, e.length);
        } else if (e.mode & 0x10) {
          const data = readFile(e.cluster, e.length);
          files.push({ name: (path ? path + "/" : "") + name, bytes: data.bytes, size: e.length, firstCluster: e.cluster });
        }
      }
    }
    walk(rootCluster, "", 0, null);
    return {
      valid: true, format: normalized.spare ? "PS2 raw dump con spare/ECC area" : "PS2 data-area image",
      pageSize, pagesPerCluster, pagesPerBlock, clustersPerCard, allocOffset, allocEnd,
      files, directories: dirs, psuSaves, _readCluster: readCluster
    };
  }


  // Adattatore specifico LEGO Dimensions: conversione del formato dati tra RPCS3 (PS3)
  // e shadPS4 (PS4). Non interpreta né modifica le cartelle di sicurezza della console.
  const LD_SIG_B = 0x502c3f10;
  const LD_SIG_A_PS4_V13 = 0x81e359df;
  const LD_PS4_GAP_OFFSET = 1080;
  const LD_LEGACY_LENGTH_V13 = 100417;
  const LD_ALLOWED_IDS = new Set(["BLES02105", "BLUS31488", "CUSA01176"]);

  const ldRead32 = (b, o, be) => be
    ? (((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0)
    : readU32(b, o);
  const ldWrite32 = (b, o, v, be) => {
    if (be) { b[o] = v >>> 24; b[o + 1] = v >>> 16; b[o + 2] = v >>> 8; b[o + 3] = v; }
    else writeU32(b, o, v);
  };
  function ldProbeFile(bytes) {
    const b = bytesOf(bytes);
    if (b.length < 24) return null;
    for (const be of [true, false]) {
      if (ldRead32(b, 12, be) !== LD_SIG_B) continue;
      const version = ldRead32(b, 0, be), length = ldRead32(b, 20, be);
      if (version !== 13 || length > b.length - 24) continue;
      const sigA = ldRead32(b, 4, be);
      const expected = be ? ((LD_SIG_B + version) >>> 0) : LD_SIG_A_PS4_V13;
      if (sigA !== expected || ldRead32(b, 8, be) !== 0) continue;
      return { platform: be ? "PS3" : "PS4", be, version, length, checksum: ldRead32(b, 16, be) };
    }
    return null;
  }
  function ldSwap64Words(payload) {
    const b = bytesOf(payload).slice();
    let chunk = -1;
    for (let i = 0; i + 16 <= b.length; i++) {
      if (b[i] === 0x53 && b[i + 1] === 0x7e && b[i + 2] === 0xee && b[i + 3] === 0x4d) {
        chunk = i; break;
      }
    }
    if (chunk < 0) return { bytes: b, found: false, swapped: 0 };
    const dataOffset = readU32(b, chunk + 12);
    const start = chunk + 20 + dataOffset;
    if (!Number.isSafeInteger(start) || start < chunk + 20 || start >= b.length) {
      throw new Error("Struttura record LEGO Dimensions non valida (offset chunk).");
    }
    const readRecord = (offset, end) => {
      if (offset + 12 > end) return null;
      const key = readU32(b, offset), size = readU32(b, offset + 4);
      if (size > end - offset - 12) return null;
      const body = offset + 8, terminator = body + size;
      if (readU32(b, terminator) !== key) return null;
      return { key, body, size, next: terminator + 4 };
    };
    const validRecordSequence = (offset, length, depth) => {
      if (depth > 20 || length <= 0) return false;
      const end = offset + length;
      let p = offset, count = 0;
      while (p < end) {
        const rec = readRecord(p, end);
        if (!rec) return false;
        p = rec.next; count++;
      }
      return count > 0 && p === end;
    };
    let swapped = 0;
    const inspectBody = (offset, length, depth) => {
      if (depth > 20 || length <= 0) return;
      if (validRecordSequence(offset, length, depth + 1)) {
        const end = offset + length;
        let p = offset;
        while (p < end) {
          const rec = readRecord(p, end);
          inspectBody(rec.body, rec.size, depth + 1);
          p = rec.next;
        }
        return;
      }
      if (length % 24 !== 0) return;
      for (let p = offset; p + 24 <= offset + length; p += 24) {
        const id = readU32(b, p);
        if (id === 0x0eeb6a85) continue;
        for (const field of [p + 8, p + 16]) {
          const low = readU32(b, field), high = readU32(b, field + 4);
          if ((low === 0) !== (high === 0)) {
            writeU32(b, field, high);
            writeU32(b, field + 4, low);
            swapped++;
          }
        }
      }
    };
    let p = start, records = 0;
    while (p + 12 <= b.length) {
      const rec = readRecord(p, b.length);
      if (!rec) break; // padding/terminator after the record stream
      inspectBody(rec.body, rec.size, 0);
      p = rec.next; records++;
    }
    if (!records) throw new Error("Nessun record LEGO Dimensions valido trovato nel payload.");
    return { bytes: b, found: true, swapped };
  }
  function ldStripPs4Gap(payload) {
    const b = bytesOf(payload);
    if (b.length < LD_PS4_GAP_OFFSET + 8) throw new Error("Payload PS4 troppo corto per il campo di allineamento.");
    for (let i = 0; i < 8; i++) {
      if (b[LD_PS4_GAP_OFFSET + i] !== 0) throw new Error("Il campo di allineamento PS4 non è nullo: conversione interrotta per sicurezza.");
    }
    const out = new Uint8Array(b.length - 8);
    out.set(b.subarray(0, LD_PS4_GAP_OFFSET), 0);
    out.set(b.subarray(LD_PS4_GAP_OFFSET + 8), LD_PS4_GAP_OFFSET);
    return out;
  }
  function ldInsertPs4Gap(payload) {
    const b = bytesOf(payload);
    if (b.length < LD_PS4_GAP_OFFSET) throw new Error("Payload troppo corto per il layout PS4.");
    const out = new Uint8Array(b.length + 8);
    out.set(b.subarray(0, LD_PS4_GAP_OFFSET), 0);
    out.set(b.subarray(LD_PS4_GAP_OFFSET), LD_PS4_GAP_OFFSET + 8);
    return out;
  }
  function ldBuildFile(payload, target, checksum, logical) {
    let data = bytesOf(payload).slice();
    if (target === "PS4" && logical === "MAIN") data = ldInsertPs4Gap(data);
    const be = target === "PS3";
    const length = data.length;
    const exact = 24 + length;
    const total = be ? Math.ceil(exact / 1024) * 1024 : exact;
    const out = new Uint8Array(total);
    ldWrite32(out, 0, 13, be);
    ldWrite32(out, 4, be ? ((LD_SIG_B + 13) >>> 0) : LD_SIG_A_PS4_V13, be);
    ldWrite32(out, 8, 0, be);
    ldWrite32(out, 12, LD_SIG_B, be);
    ldWrite32(out, 16, checksum, be);
    ldWrite32(out, 20, length, be);
    out.set(data, 24);
    return out;
  }
  function convertLegoDimensionsSaveFolder(fileEntries) {
    if (!Array.isArray(fileEntries) || !fileEntries.length) throw new Error("Seleziona la cartella completa del salvataggio LEGO Dimensions.");
    const files = [];
    const seen = new Set();
    for (const item of fileEntries) {
      const rawPath = String(item.path || item.webkitRelativePath || item.name || "").split(String.fromCharCode(92)).join("/");
      const name = rawPath.split("/").filter(Boolean).pop();
      if (!name || !item.bytes) continue;
      const key = name.toUpperCase();
      if (seen.has(key)) throw new Error("Nome file duplicato nel salvataggio: " + name);
      seen.add(key);
      files.push({ name, key, bytes: bytesOf(item.bytes) });
    }
    const ps4Main = files.filter(f => f.key === "V2GAME01");
    const ps3Main = files.filter(f => f.key === "GAME01");
    const mainFile = ps4Main.length === 1 ? ps4Main[0] : (ps4Main.length === 0 && ps3Main.length === 1 ? ps3Main[0] : null);
    if (!mainFile) throw new Error("Serve un solo file principale: GAME01 (PS3) oppure V2GAME01 (PS4).");
    const mainProbe = ldProbeFile(mainFile.bytes);
    if (!mainProbe) throw new Error("Header del salvataggio LEGO Dimensions non riconosciuto o versione diversa dalla 13.");
    const source = mainProbe.platform, target = source === "PS3" ? "PS4" : "PS3";
    if ((source === "PS3" && mainFile.key !== "GAME01") ||
        (source === "PS4" && mainFile.key !== "V2GAME01")) {
      throw new Error("Nome del file principale non coerente con il formato PS3/PS4 rilevato.");
    }
    const sfo = files.find(f => f.key === "PARAM.SFO");
    if (!sfo) throw new Error("Manca PARAM.SFO: non posso verificare che la cartella appartenga a LEGO Dimensions.");
    const metadata = inspectParamSfo(sfo.bytes);
    const title = String(metadata.title || "").toLowerCase();
    const titleId = String(metadata.titleId || "").toUpperCase();
    if (!title.includes("lego") || !title.includes("dimensions") || !LD_ALLOWED_IDS.has(titleId)) {
      throw new Error("Il PARAM.SFO non identifica LEGO Dimensions per una delle edizioni PS3/PS4 supportate.");
    }
    const dataFiles = files.filter(f =>
      /^(GAME01|V2GAME01|DLC(?:0[1-9]|[12][0-9]|3[01]))$/.test(f.key) &&
      !(source === "PS4" && f.key === "GAME01"));
    if (!dataFiles.some(f => f.key === mainFile.key)) throw new Error("File principale assente dal set di conversione.");
    const output = [];
    const warnings = [
      "Adattatore specifico LEGO Dimensions, versione salvataggio 13.",
      "Non include PARAM.SFO, PARAM.PFD, ICON0.PNG, sce_sys, keystone o sealedkey: conserva i metadati generati dal gioco nel tuo slot di destinazione.",
      "Usa un nuovo slot creato dal gioco/emulatore e conserva una copia dell'originale."
    ];
    let totalSwapped = 0;
    let mainTargetBytes = null;
    for (const file of dataFiles) {
      const probe = ldProbeFile(file.bytes);
      if (!probe || probe.platform !== source || probe.version !== 13) {
        throw new Error("File " + file.name + " non valido o appartenente a un formato/versione differente.");
      }
      let payload = file.bytes.slice(24, 24 + probe.length);
      const logical = file.key === "GAME01" || file.key === "V2GAME01" ? "MAIN" : "DLC";
      if (source === "PS4" && logical === "MAIN") payload = ldStripPs4Gap(payload);
      if (source === "PS4" || target === "PS4") {
        const changed = ldSwap64Words(payload);
        if (!changed.found) throw new Error("Record non riconosciuti nel file " + file.name + "; nessun output scritto.");
        payload = changed.bytes;
        totalSwapped += changed.swapped;
      }
      const outName = logical === "MAIN" ? (target === "PS3" ? "GAME01" : "V2GAME01") : file.name;
      const built = ldBuildFile(payload, target, probe.checksum, logical);
      if (logical === "MAIN") mainTargetBytes = built;
      output.push({ name: outName, bytes: built });
    }
    if (!mainTargetBytes) throw new Error("Conversione interrotta: file principale non generato.");
    if (target === "PS4") {
      const targetPayloadLength = ldRead32(mainTargetBytes, 20, false);
      const legacyLength = LD_LEGACY_LENGTH_V13 + 8;
      if (targetPayloadLength < legacyLength) throw new Error("Il file principale è troppo corto per generare il file GAME01 richiesto da PS4.");
      const legacy = mainTargetBytes.slice(0, 24 + legacyLength);
      ldWrite32(legacy, 20, legacyLength, false);
      output.push({ name: "GAME01", bytes: legacy });
    }
    const zipFiles = output.map(x => ({ name: x.name, bytes: x.bytes }));
    const info = new TextEncoder().encode(
      "SaveTransfer - LEGO Dimensions " + source + " -> " + target + "\n" +
      "Conversione del payload dati versione 13.\n" +
      "Campi a 64 bit riordinati: " + totalSwapped + "\n\n" +
      warnings.join("\n") + "\n"
    );
    zipFiles.push({ name: "SaveTransfer-LEGGIMI.txt", bytes: info });
    return {
      blob: makeZip(zipFiles),
      name: "LEGO-Dimensions-" + source + "-to-" + target + ".zip",
      files: output.map(item => ({ name: item.name, bytes: item.bytes })),
      report: { valid: true, game: "LEGO Dimensions", source, target, version: 13,
        convertedFiles: output.length, swappedFields: totalSwapped, payloadConverted: true,
        warnings }
    };
  }

  // Crea un archivio di backup integro di una cartella PS3/PS4; non converte il payload.
  function packagePlayStationSaveFolder(fileEntries) {
    const report = inspectPlayStationSaveFolder(fileEntries);
    const seen = new Set();
    const entries = [];
    for (const file of fileEntries) {
      const originalPath = String(file.path || file.webkitRelativePath || file.name || "")
        .split(String.fromCharCode(92)).join("/");
      const path = originalPath.replace(/^\/+/, "").split("/").filter(Boolean).join("/");
      if (!path || path.split("/").some(part => part === "." || part === "..")) {
        throw new Error("Percorso file non sicuro nell'archivio di backup.");
      }
      const key = path.toLowerCase();
      if (seen.has(key)) throw new Error("Percorso duplicato nella cartella: " + path);
      seen.add(key);
      if (file.bytes == null) throw new Error("Contenuto non disponibile per il file: " + path);
      entries.push({ name: path, bytes: bytesOf(file.bytes) });
    }
    const info = new TextEncoder().encode(
      "SaveTransfer - Backup cartella " + report.platform + "\n" +
      "Titolo: " + (report.title || "non presente") + "\n" +
      "Title ID: " + (report.titleId || "non presente") + "\n" +
      "File inclusi: " + report.fileCount + "\n" +
      "Dimensione originale: " + report.totalBytes + " byte\n\n" +
      "Questo archivio conserva i file originali e la loro struttura di cartelle. " +
      "NON e' una conversione del salvataggio e non rimuove cifratura, firme, " +
      "licenze o vincoli account. Conservare anche una copia separata dell'originale.\n"
    );
    entries.push({ name: "SaveTransfer-BACKUP-INFO.txt", bytes: info });
    return {
      blob: makeZip(entries),
      name: report.platform.replace(/[^A-Za-z0-9]+/g, "-") + "-SaveTransfer-Backup.zip",
      report
    };
  }


  function parsePs2Psu(input, filename) {
    const b = bytesOf(input);
    if (b.length < 1536 || b.length % 512 !== 0) throw new Error("File PSU troppo piccolo o non allineato a 512 byte.");
    const readEntry = off => ({
      raw: b.slice(off, off + 512),
      mode: readU16(b, off),
      length: readU32(b, off + 4),
      cluster: readU32(b, off + 0x10),
      name: ascii(b, off + 0x40, off + 0x60)
    });
    const directoryEntry = readEntry(0);
    const dotEntry = readEntry(512);
    const dotDotEntry = readEntry(1024);
    if (!(directoryEntry.mode & 0x8000) || !(directoryEntry.mode & 0x20) ||
        dotEntry.name !== "." || dotDotEntry.name !== "..") {
      throw new Error("Header PSU non valido: directory, . e .. non riconosciuti.");
    }
    const entryCount = directoryEntry.length;
    if (!Number.isInteger(entryCount) || entryCount < 2 || entryCount > 4096) {
      throw new Error("Numero di voci directory PSU non valido.");
    }
    const files = [];
    let offset = 1536;
    for (let index = 2; index < entryCount; index++) {
      if (offset + 512 > b.length) throw new Error("Directory PSU troncata prima della voce " + (index + 1) + ".");
      const entry = readEntry(offset);
      offset += 512;
      if (!(entry.mode & 0x8000) || !(entry.mode & 0x10) || (entry.mode & 0x20) || !entry.name) {
        throw new Error("Voce file PSU non valida o non supportata: " + (index + 1) + ".");
      }
      const padded = Math.ceil(entry.length / 1024) * 1024;
      if (offset + padded > b.length) throw new Error("Dati file PSU troncati: " + entry.name + ".");
      files.push({ entry: entry.raw, name: entry.name, bytes: b.slice(offset, offset + entry.length) });
      offset += padded;
    }
    if (offset !== b.length) {
      const trailing = b.subarray(offset);
      if (trailing.some(value => value !== 0)) throw new Error("Dati residui non riconosciuti alla fine del file PSU.");
    }
    return {
      valid: true,
      format: "PS2 PSU EMS/uLaunchELF",
      name: directoryEntry.name || safeName(filename || "SAVE"),
      directoryEntry: directoryEntry.raw,
      dotEntry: dotEntry.raw,
      dotDotEntry: dotDotEntry.raw,
      files
    };
  }

  function buildPs2CardFromPsuFiles(inputs) {
    if (!Array.isArray(inputs) || !inputs.length) throw new Error("Seleziona almeno un file PSU.");
    if (inputs.length > 200) throw new Error("Numero di salvataggi PSU eccessivo per questa operazione.");
    const saves = inputs.map((input, index) => {
      const bytes = input && input.bytes ? input.bytes : input;
      const parsed = parsePs2Psu(bytes, input && input.name);
      parsed.sourceName = input && input.name ? input.name : "salvataggio-" + (index + 1) + ".psu";
      return parsed;
    });
    const names = new Set();
    for (const save of saves) {
      const key = save.name.toLowerCase();
      if (names.has(key)) throw new Error("Due file PSU hanno lo stesso nome directory: " + save.name);
      names.add(key);
    }

    const card = new Uint8Array(8 * 1024 * 1024);
    const pageSize = 512, pagesPerCluster = 2, clusterSize = 1024;
    const clustersPerCard = 8192, allocOffset = 41, allocEnd = 8135;
    const fat = new Map();
    let nextCluster = 0;
    const allocate = count => {
      if (!Number.isInteger(count) || count < 1 || nextCluster + count > allocEnd) {
        throw new Error("I salvataggi PSU superano la capacità della memory card PS2 da 8 MB.");
      }
      const chain = Array.from({ length: count }, () => nextCluster++);
      for (let i = 0; i < chain.length; i++) fat.set(chain[i], i === chain.length - 1 ? 0xffffffff : (0x80000000 | chain[i + 1]));
      return chain;
    };
    const writeCluster = (relative, bytes) => {
      const start = (allocOffset + relative) * clusterSize;
      card.set(bytes.subarray(0, clusterSize), start);
    };
    const rootEntryCount = saves.length + 1;
    const rootChain = allocate(Math.ceil(rootEntryCount / 2));
    const rootBytes = new Uint8Array(rootChain.length * clusterSize);
    const rootDot = new Uint8Array(512);
    writeU16(rootDot, 0, 0x8020);
    writeU32(rootDot, 4, rootEntryCount);
    writeU32(rootDot, 0x10, rootChain[0]);
    rootDot.set(new TextEncoder().encode("."), 0x40);
    rootBytes.set(rootDot, 0);

    const writtenSaves = [];
    for (let saveIndex = 0; saveIndex < saves.length; saveIndex++) {
      const save = saves[saveIndex];
      const entryCount = 2 + save.files.length;
      const directoryChain = allocate(Math.ceil(entryCount / 2));
      const directoryBytes = new Uint8Array(directoryChain.length * clusterSize);
      const dirEntry = save.directoryEntry.slice();
      writeU32(dirEntry, 4, entryCount);
      writeU32(dirEntry, 0x10, directoryChain[0]);
      const dot = save.dotEntry.slice();
      writeU32(dot, 0x10, directoryChain[0]);
      const dotDot = save.dotDotEntry.slice();
      writeU32(dotDot, 0x10, rootChain[0]);
      directoryBytes.set(dot, 0);
      directoryBytes.set(dotDot, 512);
      const writtenFiles = [];
      for (let fileIndex = 0; fileIndex < save.files.length; fileIndex++) {
        const file = save.files[fileIndex];
        const clusterCount = Math.max(1, Math.ceil(file.bytes.length / clusterSize));
        const chain = allocate(clusterCount);
        const entry = file.entry.slice();
        writeU32(entry, 4, file.bytes.length);
        writeU32(entry, 0x10, chain[0]);
        directoryBytes.set(entry, (fileIndex + 2) * 512);
        const padded = new Uint8Array(clusterCount * clusterSize);
        padded.set(file.bytes);
        chain.forEach((cluster, i) => writeCluster(cluster, padded.subarray(i * clusterSize, (i + 1) * clusterSize)));
        writtenFiles.push({ name: file.name, bytes: file.bytes, clusters: chain.length });
      }
      directoryChain.forEach((cluster, i) => writeCluster(cluster, directoryBytes.subarray(i * clusterSize, (i + 1) * clusterSize)));
      rootBytes.set(dirEntry, (saveIndex + 1) * 512);
      writtenSaves.push({ name: save.name, files: writtenFiles, clusters: directoryChain.length });
    }
    rootChain.forEach((cluster, i) => writeCluster(cluster, rootBytes.subarray(i * clusterSize, (i + 1) * clusterSize)));

    card.set(new TextEncoder().encode(PS2_MAGIC), 0);
    writeU16(card, 0x28, pageSize);
    writeU16(card, 0x2a, pagesPerCluster);
    writeU16(card, 0x2c, 16);
    writeU32(card, 0x30, clustersPerCard);
    writeU32(card, 0x34, allocOffset);
    writeU32(card, 0x38, allocEnd);
    writeU32(card, 0x3c, rootChain[0]);
    card.fill(0xff, 0xd0, 0xd0 + 32 * 4);
    card[0x150] = 2;

    const indirect = card.subarray(8 * clusterSize, 9 * clusterSize);
    indirect.fill(0xff);
    for (let page = 0; page < 32; page++) writeU32(indirect, page * 4, 9 + page);
    for (let page = 0; page < 32; page++) {
      const fatPage = card.subarray((9 + page) * clusterSize, (10 + page) * clusterSize);
      fatPage.fill(0);
      for (let i = 0; i < 256; i++) {
        const cluster = page * 256 + i;
        if (fat.has(cluster)) writeU32(fatPage, i * 4, fat.get(cluster));
      }
    }
    writeU32(card, 0x50, 8);
    for (let i = 1; i < 32; i++) writeU32(card, 0x50 + i * 4, 0xffffffff);

    const verified = inspectPs2Card(card);
    if (!verified.valid || verified.psuSaves.length !== saves.length) {
      throw new Error("Verifica interna della memory card PS2 ricostruita non riuscita.");
    }
    for (let i = 0; i < saves.length; i++) {
      const expected = saves[i].files;
      const actual = verified.psuSaves[i].files;
      if (expected.length !== actual.length || expected.some((file, j) =>
        file.name !== actual[j].name || file.bytes.length !== actual[j].bytes.length ||
        file.bytes.some((value, k) => value !== actual[j].bytes[k]))) {
        throw new Error("Verifica round-trip fallita per il salvataggio PSU: " + saves[i].name);
      }
    }
    return {
      bytes: card,
      name: "SaveTransfer-PS2-MemoryCard.ps2",
      report: { valid: true, saves: writtenSaves, usedClusters: nextCluster, freeClusters: allocEnd - nextCluster }
    };
  }

  function buildPs2Psu(save) {
    const parts = [save.directoryEntry, save.dotEntry, save.dotDotEntry];
    for (const file of save.files) {
      parts.push(file.entry, file.bytes);
      const padding = (1024 - (file.bytes.length % 1024)) % 1024;
      if (padding) parts.push(new Uint8Array(padding));
    }
    const length = parts.reduce((sum, p) => sum + p.length, 0);
    const out = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) { out.set(part, offset); offset += part.length; }
    return out;
  }

  function exportPs2Psu(input) {
    const report = inspectPs2Card(input);
    if (!report.psuSaves.length) throw new Error("Nessun salvataggio PS2 esportabile in formato PSU.");
    const entries = report.psuSaves.map(save => ({
      name: safeName(save.name) + ".psu",
      bytes: buildPs2Psu(save)
    }));
    entries.push({ name: "SaveTransfer-INFO.txt", bytes: new TextEncoder().encode(
      "SaveTransfer - Esportazione salvataggi PS2 in formato PSU\n" +
      "Salvataggi: " + report.psuSaves.length + "\nFormato sorgente: " + report.format +
      "\n\nI file e le directory entry sono mantenuti; il padding dei dati è rigenerato a 1024 byte.\n"
    )});
    return { blob: makeZip(entries), name: "PS2-salvataggi-PSU.zip", report };
  }

  function exportPs2Card(input) {
    const report = inspectPs2Card(input);
    if (!report.files.length) throw new Error("Nessun file trovato nella memory card PS2.");
    const entries = report.files.map(f => ({ name: f.name, bytes: f.bytes }));
    const info = new TextEncoder().encode(
      "SaveTransfer - Esportazione memory card PlayStation 2\nFormato sorgente: " + report.format +
      "\nFile estratti: " + report.files.length + "\n\nLe directory e i file del salvataggio sono conservati nel percorso ZIP.\n"
    );
    entries.push({ name: "SaveTransfer-INFO.txt", bytes: info });
    return { blob: makeZip(entries), name: "PS2-salvataggi-estratti.zip", report };
  }

  const readBE16 = (b, o) => (b[o] << 8) | b[o + 1];
  const writeBE16 = (b, o, v) => { b[o] = (v >>> 8) & 255; b[o + 1] = v & 255; };
  const signed16 = n => n & 0x8000 ? n - 0x10000 : n;

  function gcChecksum(bytes, start, end) {
    let sum = 0, inverse = 0;
    for (let i = start; i < end; i += 2) {
      const word = (bytes[i] << 8) | bytes[i + 1];
      sum = (sum + word) & 0xffff;
      inverse = (inverse + (word ^ 0xffff)) & 0xffff;
    }
    if (sum === 0xffff) sum = 0;
    if (inverse === 0xffff) inverse = 0;
    return [sum, inverse];
  }

  function gcChecksumValid(bytes, start, end, checksumOffset) {
    const [sum, inverse] = gcChecksum(bytes, start, end);
    return readBE16(bytes, checksumOffset) === sum &&
      readBE16(bytes, checksumOffset + 2) === inverse;
  }

  function gcActiveBlock(card, offset, checksumStart, checksumEnd, checksumOffset, counterOffset) {
    const first = card.subarray(offset, offset + BLOCK_SIZE);
    const second = card.subarray(offset + BLOCK_SIZE, offset + BLOCK_SIZE * 2);
    const valid0 = gcChecksumValid(first, checksumStart, checksumEnd, checksumOffset);
    const valid1 = gcChecksumValid(second, checksumStart, checksumEnd, checksumOffset);
    if (!valid0 && !valid1) throw new Error("Entrambe le copie di directory/BAT hanno checksum non validi.");
    if (valid0 && !valid1) return first;
    if (!valid0 && valid1) return second;
    return signed16(readBE16(first, counterOffset)) >= signed16(readBE16(second, counterOffset)) ? first : second;
  }

  function inspectDolphinRaw(input) {
    const b = bytesOf(input);
    const sizes = new Map([[0x80000, 4], [0x100000, 8], [0x200000, 16], [0x400000, 32], [0x800000, 64], [0x1000000, 128]]);
    const mbits = sizes.get(b.length);
    if (!mbits) throw new Error("Dimensione RAW non valida: Dolphin usa memory card da 59, 123, 251, 507, 1019 o 2043 blocchi liberi.");
    if (readBE16(b, 0x22) !== mbits) throw new Error("La dimensione dichiarata nell'header non corrisponde al file.");
    if (!gcChecksumValid(b.subarray(0, BLOCK_SIZE), 0, 0x1fc, 0x1fc)) throw new Error("Checksum dell'header GameCube non valido.");

    const totalBlocks = mbits * 16;
    const userBlocks = totalBlocks - 5;
    const directory = gcActiveBlock(b, BLOCK_SIZE, 0, 0x1ffc, 0x1ffc, 0x1ffa);
    const bat = gcActiveBlock(b, BLOCK_SIZE * 3, 4, BLOCK_SIZE, 0, 4);

    const freeBlocks = readBE16(bat, 6);
    let usedBlocks = 0;
    for (let i = 0; i < userBlocks; i++) {
      if (readBE16(bat, 10 + i * 2) !== 0) usedBlocks++;
    }
    if (freeBlocks !== userBlocks - usedBlocks) throw new Error("Il contatore dei blocchi liberi non coincide con la BAT.");

    const saves = [];
    const occupied = new Set();
    for (let i = 0; i < 127; i++) {
      const off = i * 64;
      const e = directory.subarray(off, off + 64);
      if (e[0] === 0xff && e[1] === 0xff && e[2] === 0xff && e[3] === 0xff) continue;
      const gameId = String.fromCharCode(...e.slice(0, 4));
      const maker = String.fromCharCode(...e.slice(4, 6));
      const fileName = ascii(e, 8, 40);
      const firstBlock = readBE16(e, 0x36);
      const blockCount = readBE16(e, 0x38);
      if (!/^[A-Za-z0-9]{4}$/.test(gameId) || !/^[A-Za-z0-9]{2}$/.test(maker) ||
          firstBlock < 5 || firstBlock >= totalBlocks || blockCount < 1 || blockCount > userBlocks) {
        throw new Error("Directory entry " + i + " non valida: ID, primo blocco o numero blocchi fuori intervallo.");
      }
      const chain = [];
      let current = firstBlock;
      for (let n = 0; n < blockCount; n++) {
        if (current < 5 || current >= totalBlocks || chain.includes(current) || occupied.has(current)) {
          throw new Error("Catena BAT non valida o blocco condiviso tra salvataggi.");
        }
        chain.push(current);
        const next = readBE16(bat, 10 + (current - 5) * 2);
        if (n === blockCount - 1) {
          if (next !== 0xffff) throw new Error("La catena BAT non termina nel punto dichiarato dalla directory.");
        } else {
          if (next < 5 || next >= totalBlocks) throw new Error("Puntatore BAT fuori intervallo.");
          current = next;
        }
      }
      chain.forEach(x => occupied.add(x));
      const region = ({ E: "USA", P: "EUR", J: "JAP" })[gameId[3]] || null;
      saves.push({ index: i, gameId, maker, fileName, firstBlock, blockCount, chain, region });
    }
    return {
      valid: true, mbits, totalBlocks, userBlocks, freeBlocks, saves,
      directoryCounter: readBE16(directory, 0x1ffa),
      batCounter: readBE16(bat, 4),
      _directory: directory, _bat: bat, _card: b
    };
  }

  function prepareDolphinRaw(input) {
    const report = inspectDolphinRaw(input);
    if (!report.saves.length) throw new Error("La memory card RAW non contiene salvataggi attivi.");
    const files = [];
    const skipped = [];
    for (const save of report.saves) {
      if (!save.region) { skipped.push(save.gameId); continue; }
      const gci = new Uint8Array(64 + save.blockCount * BLOCK_SIZE);
      gci.set(report._directory.slice(save.index * 64, save.index * 64 + 64), 0);
      let pos = 64;
      for (const block of save.chain) {
        const start = block * BLOCK_SIZE;
        gci.set(report._card.subarray(start, start + BLOCK_SIZE), pos);
        pos += BLOCK_SIZE;
      }
      const filename = safeName(save.maker + "-" + save.gameId + "-" + (save.fileName || "SAVE")) + ".gci";
      files.push({ name: save.region + "/Card A/" + filename, bytes: gci });
    }
    if (!files.length) throw new Error("Nessun salvataggio ha un Game ID con regione riconosciuta.");
    const info = new TextEncoder().encode(
      "SaveTransfer - Esportazione memory card GameCube RAW\n" +
      "Formato: GCI Folder per Dolphin\nBlocchi totali: " + report.totalBlocks +
      "\nBlocchi liberi: " + report.freeBlocks + "\nSalvataggi esportati: " + files.length +
      "\nSalvataggi saltati per regione sconosciuta: " + skipped.length +
      "\n\nOgni file GCI conserva header e blocchi dati originali.\n"
    );
    const exportedCount = files.length;
    files.push({ name: "SaveTransfer-INFO.txt", bytes: info });
    return { blob: makeZip(files), name: "GameCube-RAW-esportazione-GCI.zip", report, exported: exportedCount, skipped };
  }


  // PARAM.SFO è un indice di metadati, non contiene necessariamente il payload del salvataggio.
  function inspectParamSfo(input) {
    const b = bytesOf(input);
    if (b.length < 20) throw new Error("PARAM.SFO troppo piccolo.");
    if (b[0] !== 0x00 || b[1] !== 0x50 || b[2] !== 0x53 || b[3] !== 0x46) {
      throw new Error('Firma PARAM.SFO non valida: atteso "\\0PSF".');
    }
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const keyTableStart = view.getUint32(8, true);
    const dataTableStart = view.getUint32(12, true);
    const entryCount = view.getUint32(16, true);
    const indexStart = 20;
    const indexEnd = indexStart + entryCount * 16;
    if (entryCount > 4096 || indexEnd > b.length ||
        keyTableStart < indexEnd || dataTableStart < keyTableStart ||
        keyTableStart > b.length || dataTableStart > b.length) {
      throw new Error("Indici o tabelle PARAM.SFO fuori intervallo.");
    }
    const readCString = (start, end) => {
      let stop = start;
      while (stop < end && b[stop] !== 0) stop++;
      return new TextDecoder("utf-8", { fatal: true }).decode(b.subarray(start, stop));
    };
    const values = {};
    const entries = [];
    for (let i = 0; i < entryCount; i++) {
      const off = indexStart + i * 16;
      const keyOffset = view.getUint16(off, true);
      const format = view.getUint16(off + 2, true);
      const dataLength = view.getUint32(off + 4, true);
      const dataMaxLength = view.getUint32(off + 8, true);
      const dataOffset = view.getUint32(off + 12, true);
      const keyStart = keyTableStart + keyOffset;
      const dataStart = dataTableStart + dataOffset;
      if (keyStart >= dataTableStart || dataStart < dataTableStart ||
          dataLength > dataMaxLength || dataStart + dataMaxLength > b.length) {
        throw new Error("Entry PARAM.SFO " + i + " con offset o lunghezza non validi.");
      }
      const key = readCString(keyStart, dataTableStart);
      if (!key || Object.prototype.hasOwnProperty.call(values, key)) {
        throw new Error("Chiave PARAM.SFO vuota o duplicata.");
      }
      const raw = b.slice(dataStart, dataStart + dataLength);
      let value;
      if (format === 0x0204 || format === 0x0004) {
        value = format === 0x0204 ? readCString(dataStart, dataStart + dataLength) : raw;
      } else if (format === 0x0404) {
        if (dataLength !== 4 || dataMaxLength < 4) throw new Error("Campo intero PARAM.SFO con dimensione non valida: " + key);
        value = view.getInt32(dataStart, true);
      } else {
        value = raw;
      }
      values[key] = value;
      entries.push({ key, format, length: dataLength, maxLength: dataMaxLength, value });
    }
    const titleId = values.TITLE_ID || values.SAVEDATA_DIRECTORY || null;
    return {
      valid: true, format: "Sony PARAM.SFO", entryCount,
      title: typeof values.TITLE === "string" ? values.TITLE : null,
      titleId: typeof titleId === "string" ? titleId : null,
      category: typeof values.CATEGORY === "string" ? values.CATEGORY : null,
      values, entries
    };
  }

  // Ispeziona una cartella PS3/PS4 senza alterare i file né tentare di rimuovere protezioni.
  function inspectPlayStationSaveFolder(fileEntries) {
    if (!Array.isArray(fileEntries) || !fileEntries.length) throw new Error("Seleziona una cartella di salvataggio PS3 o PS4.");
    const normalized = fileEntries.map((file, index) => {
      const path = String(file.path || file.webkitRelativePath || file.name || "")
        .split(String.fromCharCode(92)).join("/").replace(/^\/+|\/+$/g, "");
      if (!path) throw new Error("Percorso mancante per il file " + (index + 1) + ".");
      const bytes = file.bytes ? bytesOf(file.bytes) : null;
      return { path, lower: path.toLowerCase(), bytes, size: file.size || (bytes ? bytes.length : 0) };
    });
    const sfoFiles = normalized.filter(file => file.lower === "param.sfo" || file.lower.endsWith("/param.sfo"));
    if (sfoFiles.length !== 1) throw new Error("La cartella deve contenere esattamente un PARAM.SFO riconoscibile.");
    const sfoFile = sfoFiles[0];
    if (!sfoFile.bytes) throw new Error("Il contenuto di PARAM.SFO non è stato fornito.");
    const segments = sfoFile.lower.split("/");
    const hasPs4SystemFolder = segments.includes("sce_sys");
    const hasPs3Path = segments.includes("ps3") || segments.includes("savedata");
    const hasPs4Path = segments.includes("ps4");
    let platform = null;
    if (hasPs4SystemFolder || hasPs4Path) platform = "PlayStation 4";
    else if (hasPs3Path || segments.length === 1) platform = "PlayStation 3";
    if (!platform) throw new Error("Piattaforma non determinabile dal percorso. Seleziona la cartella PS3/SAVEDATA o PS4/SAVEDATA completa.");
    if (platform === "PlayStation 3" && hasPs4SystemFolder) throw new Error("Percorso PS3/PS4 ambiguo.");
    const metadata = inspectParamSfo(sfoFile.bytes);
    const files = normalized.map(file => file.path);
    const securityFiles = files.filter(path => {
      const parts = path.toLowerCase().split("/");
      const last = parts[parts.length - 1];
      return last === "param.pfd" || last === "keystone" || last === "sealedkey" || parts.includes("sce_sys");
    });
    return {
      valid: true, platform,
      format: platform === "PlayStation 3" ? "Cartella PS3 SAVEDATA" : "Cartella PS4 SAVEDATA",
      title: metadata.title, titleId: metadata.titleId, category: metadata.category,
      entryCount: metadata.entryCount, fileCount: normalized.length,
      totalBytes: normalized.reduce((sum, file) => sum + file.size, 0),
      files, securityFiles, payloadConverted: false,
      warning: platform + ": analizzati percorso e PARAM.SFO. I dati del salvataggio non sono stati decifrati, modificati o convertiti; file PFD/keystone e vincoli di console/account possono impedire il trasferimento."
    };
  }

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name; a.style.display = "none";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }


  // GTA V: inner save encryption (PS3 RAGE.SAV / PS4 SGTA50000).
  // Implementazione indipendente AES-256-ECB + Jenkins/CHKS.
  const GTAV_AES_KEY = Uint8Array.from([
    0x16,0x85,0xff,0xa3,0x8d,0x01,0x0f,0x0d,0xfe,0x66,0x1c,0xf9,0xb5,0x57,0x2c,0x50,
    0x0d,0x80,0x26,0x48,0xdb,0x37,0xb9,0xed,0x0f,0x48,0xc5,0x73,0x42,0xc0,0x22,0xf5
  ]);
  const gtavXtime = x => ((x << 1) ^ ((x & 0x80) ? 0x11b : 0)) & 255;
  function gtavGfMul(a, b) {
    let out = 0;
    while (b) { if (b & 1) out ^= a; a = gtavXtime(a); b >>>= 1; }
    return out;
  }
  function gtavGfPow(a, n) {
    let out = 1;
    while (n) { if (n & 1) out = gtavGfMul(out, a); a = gtavGfMul(a, a); n >>>= 1; }
    return out;
  }
  const gtavRot8 = (x, n) => ((x << n) | (x >>> (8 - n))) & 255;
  const GTAV_SBOX = new Uint8Array(256), GTAV_INV_SBOX = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    const inv = i === 0 ? 0 : gtavGfPow(i, 254);
    const v = inv ^ gtavRot8(inv, 1) ^ gtavRot8(inv, 2) ^ gtavRot8(inv, 3) ^ gtavRot8(inv, 4) ^ 0x63;
    GTAV_SBOX[i] = v;
    GTAV_INV_SBOX[v] = i;
  }
  function gtavExpandKey(keyInput) {
    const key = bytesOf(keyInput);
    if (key.length !== 32) throw new Error("La chiave AES-256 deve contenere 32 byte.");
    const out = new Uint8Array(240);
    out.set(key);
    let generated = 32, rcon = 1;
    const temp = new Uint8Array(4);
    while (generated < out.length) {
      temp.set(out.subarray(generated - 4, generated));
      if (generated % 32 === 0) {
        const first = temp[0];
        temp[0] = GTAV_SBOX[temp[1]] ^ rcon;
        temp[1] = GTAV_SBOX[temp[2]];
        temp[2] = GTAV_SBOX[temp[3]];
        temp[3] = GTAV_SBOX[first];
        rcon = gtavXtime(rcon);
      } else if (generated % 32 === 16) {
        for (let i = 0; i < 4; i++) temp[i] = GTAV_SBOX[temp[i]];
      }
      for (let i = 0; i < 4; i++) {
        out[generated] = out[generated - 32] ^ temp[i];
        generated++;
      }
    }
    return out;
  }
  function gtavAddRoundKey(state, keys, round) {
    const start = round * 16;
    for (let i = 0; i < 16; i++) state[i] ^= keys[start + i];
  }
  function gtavSubBytes(state, box) {
    for (let i = 0; i < 16; i++) state[i] = box[state[i]];
  }
  function gtavShiftRows(state, inverse) {
    const old = state.slice();
    for (let row = 1; row < 4; row++) {
      for (let col = 0; col < 4; col++) {
        const sourceCol = (col + (inverse ? 4 - row : row)) & 3;
        state[row + 4 * col] = old[row + 4 * sourceCol];
      }
    }
  }
  function gtavMixColumns(state, inverse) {
    for (let col = 0; col < 4; col++) {
      const i = col * 4, a = state[i], b = state[i + 1], c = state[i + 2], d = state[i + 3];
      if (!inverse) {
        const all = a ^ b ^ c ^ d;
        state[i] = a ^ all ^ gtavXtime(a ^ b);
        state[i + 1] = b ^ all ^ gtavXtime(b ^ c);
        state[i + 2] = c ^ all ^ gtavXtime(c ^ d);
        state[i + 3] = d ^ all ^ gtavXtime(d ^ a);
      } else {
        state[i] = gtavGfMul(a,14) ^ gtavGfMul(b,11) ^ gtavGfMul(c,13) ^ gtavGfMul(d,9);
        state[i + 1] = gtavGfMul(a,9) ^ gtavGfMul(b,14) ^ gtavGfMul(c,11) ^ gtavGfMul(d,13);
        state[i + 2] = gtavGfMul(a,13) ^ gtavGfMul(b,9) ^ gtavGfMul(c,14) ^ gtavGfMul(d,11);
        state[i + 3] = gtavGfMul(a,11) ^ gtavGfMul(b,13) ^ gtavGfMul(c,9) ^ gtavGfMul(d,14);
      }
    }
  }
  function gtavAesBlock(block, keys, encrypt) {
    const state = bytesOf(block).slice();
    if (state.length !== 16) throw new Error("Blocco AES non valido.");
    if (encrypt) {
      gtavAddRoundKey(state, keys, 0);
      for (let round = 1; round < 14; round++) {
        gtavSubBytes(state, GTAV_SBOX); gtavShiftRows(state, false);
        gtavMixColumns(state, false); gtavAddRoundKey(state, keys, round);
      }
      gtavSubBytes(state, GTAV_SBOX); gtavShiftRows(state, false); gtavAddRoundKey(state, keys, 14);
    } else {
      gtavAddRoundKey(state, keys, 14);
      for (let round = 13; round > 0; round--) {
        gtavShiftRows(state, true); gtavSubBytes(state, GTAV_INV_SBOX);
        gtavAddRoundKey(state, keys, round); gtavMixColumns(state, true);
      }
      gtavShiftRows(state, true); gtavSubBytes(state, GTAV_INV_SBOX); gtavAddRoundKey(state, keys, 0);
    }
    return state;
  }
  function gta5AesEcb(input, encrypt, key = GTAV_AES_KEY) {
    const b = bytesOf(input);
    if (!b.length || b.length % 16) throw new Error("Il payload GTA V deve avere una dimensione multipla di 16 byte.");
    const keys = gtavExpandKey(key);
    const out = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i += 16) out.set(gtavAesBlock(b.subarray(i, i + 16), keys, !!encrypt), i);
    return out;
  }
  const gtavReadBE = (b, o) => (((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0);
  const gtavWriteBE = (b, o, v) => { b[o] = v >>> 24; b[o + 1] = v >>> 16; b[o + 2] = v >>> 8; b[o + 3] = v; };
  function gta5Joaat(data, seed = 0) {
    let hash = seed >>> 0;
    for (const byte of bytesOf(data)) {
      hash = (hash + (byte > 127 ? byte - 256 : byte)) >>> 0;
      hash = (hash + (hash << 10)) >>> 0;
      hash ^= hash >>> 6;
    }
    hash = (hash + (hash << 3)) >>> 0;
    hash ^= hash >>> 11;
    hash = (hash + (hash << 15)) >>> 0;
    return hash >>> 0;
  }
  function gta5FindMagic(b, magic, start = 0) {
    const sig = Array.from(magic, c => c.charCodeAt(0));
    for (let i = start; i <= b.length - sig.length; i++) {
      let ok = true;
      for (let j = 0; j < sig.length; j++) if (b[i + j] !== sig[j]) { ok = false; break; }
      if (ok) return i;
    }
    return -1;
  }
  function gta5ChecksumInfo(plain, payloadOffset) {
    const b = bytesOf(plain);
    const off = gta5FindMagic(b, "CHKS", payloadOffset);
    if (off < 0 || off + 20 > b.length || gtavReadBE(b, off + 4) !== 0x14) {
      throw new Error("Blocco CHKS GTA V assente o malformato.");
    }
    const length = gtavReadBE(b, off + 8);
    const stored = gtavReadBE(b, off + 12);
    const start = off - length + 20;
    if (start !== payloadOffset || length < 20 || start + length > b.length) {
      throw new Error("Intervallo del checksum CHKS non valido.");
    }
    const range = b.slice(start, start + length);
    const relative = off - start;
    range.fill(0, relative + 8, relative + 16);
    const computed = gta5Joaat(range, 0x3fac7125);
    return { offset: off, length, stored, computed, valid: stored === computed, start };
  }
  function gta5SchemaInfo(plain, payloadOffset) {
    const b = bytesOf(plain);
    if (String.fromCharCode(...b.subarray(payloadOffset, payloadOffset + 4)) !== "PSIN") {
      throw new Error("Firma PSIN non trovata: il file non contiene un payload GTA V riconosciuto.");
    }

    // PSIN + 0x04 is a relative pointer to PMAP, not a PSO/game version.
    const pmapRelativeOffset = gtavReadBE(b, payloadOffset + 4);
    const pmap = payloadOffset + pmapRelativeOffset;
    if (pmapRelativeOffset < 8 || pmap + 16 > b.length ||
        String.fromCharCode(...b.subarray(pmap, pmap + 4)) !== "PMAP") {
      throw new Error("Puntatore PMAP GTA V non valido.");
    }
    const pmapSize = gtavReadBE(b, pmap + 4);
    const pmapVersion = gtavReadBE(b, pmap + 8);
    const pmapCountWord = gtavReadBE(b, pmap + 12);
    const pmapEntryCount = pmapCountWord >>> 16;
    if ((pmapCountWord & 0xffff) !== 0x7070 || pmapEntryCount < 1 ||
        pmapEntryCount > 4096 || pmapSize !== 16 + pmapEntryCount * 16 ||
        pmap + pmapSize > b.length) {
      throw new Error("Tabella PMAP GTA V malformata o non supportata.");
    }
    const pmapEntries = [];
    for (let i = 0; i < pmapEntryCount; i++) {
      const off = pmap + 16 + i * 16;
      const entry = {
        hash: gtavReadBE(b, off).toString(16).padStart(8, "0"),
        offset: gtavReadBE(b, off + 4),
        reserved: gtavReadBE(b, off + 8),
        length: gtavReadBE(b, off + 12)
      };
      if (entry.offset < 8 || entry.offset + entry.length > pmapRelativeOffset) {
        throw new Error("Voce PMAP GTA V fuori dall'area dati PSIN.");
      }
      pmapEntries.push(entry);
    }

    const psch = pmap + pmapSize;
    const psig = gta5FindMagic(b, "PSIG", psch + 8);
    if (String.fromCharCode(...b.subarray(psch, psch + 4)) !== "PSCH" ||
        psig < 0 || psch + 12 > psig) {
      throw new Error("Schema PSO GTA V incompleto: blocchi PMAP/PSCH/PSIG mancanti.");
    }
    const schemaSize = gtavReadBE(b, psch + 4);
    const schemaEntryCount = gtavReadBE(b, psch + 8);
    if (schemaSize < 12 || psch + schemaSize !== psig ||
        schemaEntryCount > 65536 || psch + 12 + schemaEntryCount * 8 > psig) {
      throw new Error("Dimensione o tabella del blocco PSCH non coerente con PSIG.");
    }
    const schemaEntries = [];
    for (let i = 0; i < schemaEntryCount; i++) {
      const off = psch + 12 + i * 8;
      schemaEntries.push({
        hash: gtavReadBE(b, off).toString(16).padStart(8, "0"),
        offset: gtavReadBE(b, off + 4)
      });
    }
    return {
      pmapOffset: pmap,
      pmapRelativeOffset,
      pmapSize,
      pmapVersion,
      pmapEntryCount,
      pmapEntries,
      schemaOffset: psch,
      schemaSize,
      schemaEntryCount,
      schemaEntries,
      schema: b.slice(psch, psch + schemaSize)
    };
  }
  function gta5DecodeSave(input) {
    const original = bytesOf(input).slice();
    let platform, payloadOffset, plain, encrypted, title = "";
    const isPs4Header = original.length > 0x114 && gtavReadBE(original, 0) === 1;
    if (isPs4Header) {
      const seed = gta5Joaat(Uint8Array.from([1, 0, 0, 0]), 0);
      const titleHash = gta5Joaat(original.subarray(4, 0x104), seed);
      const storedHash = gtavReadBE(original, 0x104);
      if (titleHash !== storedHash) throw new Error("Header PS4 GTA V non valido: checksum del titolo errato.");
      platform = "PS4"; payloadOffset = 0x114;
      for (let i = 4; i < 0x104; i += 2) {
        const code = original[i] | (original[i + 1] << 8);
        if (!code) break;
        title += String.fromCharCode(code);
      }
      const payload = original.subarray(payloadOffset);
      if (String.fromCharCode(...payload.subarray(0, 4)) === "PSIN") {
        plain = original; encrypted = false;
      } else {
        plain = original.slice();
        plain.set(gta5AesEcb(payload, false), payloadOffset);
        encrypted = true;
      }
    } else {
      platform = "PS3"; payloadOffset = 0;
      if (String.fromCharCode(...original.subarray(0, 4)) === "PSIN") {
        plain = original; encrypted = false;
      } else {
        plain = gta5AesEcb(original, false); encrypted = true;
      }
    }
    const schema = gta5SchemaInfo(plain, payloadOffset);
    const checksum = gta5ChecksumInfo(plain, payloadOffset);
    if (!checksum.valid) throw new Error("Checksum CHKS non valido: il file è incompleto, alterato o non è un salvataggio GTA V compatibile.");
    return { platform, payloadOffset, bytes: plain, encrypted, title, schema, checksum };
  }
  function gta5SetChecksum(plain, payloadOffset) {
    const b = bytesOf(plain).slice();
    const info = gta5ChecksumInfo(b, payloadOffset);
    gtavWriteBE(b, info.offset + 8, info.length);
    gtavWriteBE(b, info.offset + 12, 0);
    const range = b.slice(info.start, info.start + info.length);
    const relative = info.offset - info.start;
    range.fill(0, relative + 8, relative + 16);
    const checksum = gta5Joaat(range, 0x3fac7125);
    gtavWriteBE(b, info.offset + 12, checksum);
    return b;
  }
  function gta5EncodePlain(plainInput) {
    const b = bytesOf(plainInput).slice();
    let platform, payloadOffset;
    if (b.length > 0x114 && gtavReadBE(b, 0) === 1 &&
        String.fromCharCode(...b.subarray(0x114, 0x118)) === "PSIN") {
      platform = "PS4"; payloadOffset = 0x114;
      const seed = gta5Joaat(Uint8Array.from([1, 0, 0, 0]), 0);
      gtavWriteBE(b, 0x104, gta5Joaat(b.subarray(4, 0x104), seed));
    } else {
      platform = "PS3"; payloadOffset = 0;
    }
    const checked = gta5SetChecksum(b, payloadOffset);
    if (platform === "PS4") {
      checked.set(gta5AesEcb(checked.subarray(payloadOffset), true), payloadOffset);
    } else {
      return { platform, bytes: gta5AesEcb(checked, true) };
    }
    return { platform, bytes: checked };
  }
  function inspectGta5Save(input) {
    const decoded = gta5DecodeSave(input);
    return {
      valid: true, game: "Grand Theft Auto V", platform: decoded.platform,
      encrypted: decoded.encrypted, title: decoded.title || null,
      payloadBytes: decoded.bytes.length - decoded.payloadOffset,
      pmapVersion: decoded.schema.pmapVersion,
      pmapEntryCount: decoded.schema.pmapEntryCount,
      pmapEntries: decoded.schema.pmapEntries,
      schemaEntryCount: decoded.schema.schemaEntryCount,
      schemaBytes: decoded.schema.schemaSize,
      schemaFingerprint: gta5Joaat(decoded.schema.schema, 0).toString(16).padStart(8, "0"),
      revision: { pmapVersion: decoded.schema.pmapVersion, gamePatch: null },
      checksum: { valid: decoded.checksum.valid, stored: decoded.checksum.stored, computed: decoded.checksum.computed },
      warning: "La cifratura interna GTA V è stata verificata. La firma/account della cartella PS3 PARAM.PFD o il contenitore PS4 restano separati."
    };
  }
  function analyzeGta5Mapping(sourceInput, targetInput) {
    const source = gta5DecodeSave(sourceInput);
    const target = gta5DecodeSave(targetInput);
    if (source.platform === target.platform) throw new Error("Per analizzare la mappatura seleziona un salvataggio PS3 e uno PS4.");
    const sourceEntries = new Map(source.schema.pmapEntries.map(entry => [entry.hash, entry]));
    const targetEntries = new Map(target.schema.pmapEntries.map(entry => [entry.hash, entry]));
    const matches = [];
    for (const [hash, from] of sourceEntries) {
      const to = targetEntries.get(hash);
      if (!to) {
        matches.push({ hash, status: "source-only", sourceOffset: from.offset, sourceLength: from.length, targetOffset: null, targetLength: 0 });
        continue;
      }
      const a = source.bytes.subarray(source.payloadOffset + from.offset, source.payloadOffset + from.offset + from.length);
      const b = target.bytes.subarray(target.payloadOffset + to.offset, target.payloadOffset + to.offset + to.length);
      let prefix = 0;
      while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
      let suffix = 0;
      while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
      matches.push({ hash, status: from.length === to.length ? "same-size" : "different-size",
        sourceOffset: from.offset, sourceLength: from.length, targetOffset: to.offset, targetLength: to.length,
        byteIdentical: from.length === to.length && prefix === a.length,
        commonPrefixBytes: prefix, commonSuffixBytes: suffix });
    }
    for (const [hash, to] of targetEntries) if (!sourceEntries.has(hash))
      matches.push({ hash, status: "target-only", sourceOffset: null, sourceLength: 0, targetOffset: to.offset, targetLength: to.length });
    const sourceSchema = new Map(source.schema.schemaEntries.map(entry => [entry.hash, entry.offset]));
    const targetSchema = new Map(target.schema.schemaEntries.map(entry => [entry.hash, entry.offset]));
    const schemaMatches = [];
    for (const [hash, offset] of sourceSchema) if (targetSchema.has(hash))
      schemaMatches.push({ hash, sourceOffset: offset, targetOffset: targetSchema.get(hash), sameOffset: offset === targetSchema.get(hash) });
    return {
      valid: true, sourcePlatform: source.platform, targetPlatform: target.platform,
      sourcePmapVersion: source.schema.pmapVersion, targetPmapVersion: target.schema.pmapVersion,
      sourceSchemaEntries: source.schema.schemaEntryCount, targetSchemaEntries: target.schema.schemaEntryCount,
      pmap: {
        sourceOnly: matches.filter(x => x.status === "source-only").length,
        targetOnly: matches.filter(x => x.status === "target-only").length,
        sameSize: matches.filter(x => x.status === "same-size").length,
        differentSize: matches.filter(x => x.status === "different-size").length,
        byteIdentical: matches.filter(x => x.byteIdentical).length, entries: matches
      },
      schema: { commonHashes: schemaMatches.length, sameOffsets: schemaMatches.filter(x => x.sameOffset).length, entries: schemaMatches },
      conversionReady: false,
      warning: "Confronto strutturale e diagnostico soltanto: hash e dimensioni non dimostrano equivalenza semantica. Nessun campo di progressione viene trasferito e non viene prodotto un salvataggio convertito."
    };
  }

  function decryptGta5Save(input) {
    const decoded = gta5DecodeSave(input);
    const name = decoded.platform === "PS3" ? "RAGE.SAV.dec" : "SGTA50000.dec";
    return {
      blob: new Blob([decoded.bytes], { type: "application/octet-stream" }), name,
      report: { platform: decoded.platform, encrypted: decoded.encrypted, title: decoded.title || null,
        checksumValid: decoded.checksum.valid, pmapVersion: decoded.schema.pmapVersion,
      pmapEntryCount: decoded.schema.pmapEntryCount,
      pmapEntries: decoded.schema.pmapEntries,
      schemaEntryCount: decoded.schema.schemaEntryCount,
        schemaBytes: decoded.schema.schemaSize,
        schemaFingerprint: gta5Joaat(decoded.schema.schema, 0).toString(16).padStart(8, "0"),
        gamePatch: null }
    };
  }
  function encryptGta5Save(input) {
    const result = gta5EncodePlain(input);
    const name = result.platform === "PS3" ? "RAGE.SAV" : "SGTA50000";
    return {
      blob: new Blob([result.bytes], { type: "application/octet-stream" }), name,
      report: { platform: result.platform, encrypted: true, checksumRebuilt: true }
    };
  }
  function convertGta5Save(sourceInput, targetTemplateInput) {
    // Decryption/re-encryption is not a PS3↔PS4 save mapper. Until a
    // real cross-generation field/schema mapping is validated against
    // retail saves, fail closed instead of producing a misleading output.
    gta5DecodeSave(sourceInput);
    gta5DecodeSave(targetTemplateInput);
    throw new Error("Conversione GTA V PS3 ↔ PS4 non ancora disponibile: i file sono stati riconosciuti, ma manca una mappatura verificata dei dati tra le due versioni del gioco. Decifrare e ricifrare o copiare il payload non trasferisce correttamente i progressi. Nessun file convertito è stato generato.");
  }

  const api = {
    version: "0.1.0",
    validatePs1Card,
    unwrapPs1Card,
    extractMcsFiles,
    buildMcrFromMcs,
    buildMcrFromMcsFiles,
    detectGci,
    prepareDolphinGci,
    inspectDolphinRaw,
    prepareDolphinRaw,
    inspectPs2Card,
    exportPs2Card,
    parsePs2Psu,
    buildPs2CardFromPsuFiles,
    inspectParamSfo,
    inspectPlayStationSaveFolder,
    packagePlayStationSaveFolder,
    convertLegoDimensionsSaveFolder,
    gta5AesEcb,
    gta5Joaat,
    inspectGta5Save,
    analyzeGta5Mapping,
    decryptGta5Save,
    encryptGta5Save,
    convertGta5Save,
    buildPs2Psu,
    exportPs2Psu,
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
      fileInput.multiple = true;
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
      addButton("PS2: converti memory card in salvataggi PSU", async () => {
        const f = (fileInput.files && fileInput.files[0]) || root.SaveTransferSelectedFile;
        if (!f) throw new Error("Seleziona prima un file.");
        if (!/\.(ps2|bin|raw)$/i.test(f.name)) throw new Error("Seleziona una memory card PS2 .ps2, .bin o .raw.");
        const result = exportPs2Psu(await f.arrayBuffer());
        downloadBlob(result.blob, result.name);
        status.textContent = result.report.psuSaves.length + " salvataggi PS2 convertiti in contenitori PSU.";
      });
      addButton("PS2: converti uno o più PSU in memory card", async () => {
        const selected = fileInput.files ? Array.from(fileInput.files) : [];
        if (!selected.length) throw new Error("Seleziona almeno un file PSU.");
        if (selected.some(file => !/\.psu$/i.test(file.name))) throw new Error("Tutti i file selezionati devono essere PSU.");
        const inputs = await Promise.all(selected.map(async file => ({
          name: file.name,
          bytes: await file.arrayBuffer()
        })));
        const result = buildPs2CardFromPsuFiles(inputs);
        downloadBlob(new Blob([result.bytes], { type: "application/octet-stream" }), result.name);
        status.textContent = result.report.saves.length + " salvataggio/i PSU importato/i nella memory card PS2. " +
          result.report.usedClusters + " cluster usati; verifica round-trip superata.";
      });
      addButton("PS2: estrai salvataggi da memory card RAW", async () => {
        const f = (fileInput.files && fileInput.files[0]) || root.SaveTransferSelectedFile;
        if (!f) throw new Error("Seleziona prima un file.");
        if (!/\.(ps2|bin|raw)$/i.test(f.name)) throw new Error("Seleziona una memory card PS2 .ps2, .bin o .raw.");
        const result = exportPs2Card(await f.arrayBuffer());
        downloadBlob(result.blob, result.name);
        status.textContent = result.report.files.length + " file estratti da una memory card PS2 (" + result.report.format + ").";
      });
      let psFolderAction = "inspect";
      const psFolderInput = document.createElement("input");
      psFolderInput.type = "file";
      psFolderInput.multiple = true;
      psFolderInput.setAttribute("webkitdirectory", "");
      psFolderInput.setAttribute("directory", "");
      psFolderInput.hidden = true;
      psFolderInput.addEventListener("change", async () => {
        try {
          const selected = Array.from(psFolderInput.files || []);
          const entries = await Promise.all(selected.map(async file => ({
            path: file.webkitRelativePath || file.name,
            size: file.size,
            bytes: await file.arrayBuffer()
          })));
          if (psFolderAction === "lego") {
            const result = convertLegoDimensionsSaveFolder(entries);
            downloadBlob(result.blob, result.name);
            status.textContent = result.report.game + ": conversione " + result.report.source + " → " +
              result.report.target + " completata per " + result.report.convertedFiles +
              " file dati. Campi a 64 bit riordinati: " + result.report.swappedFields +
              ". Conserva i metadati dello slot di destinazione.";
          } else if (psFolderAction === "backup") {
            const result = packagePlayStationSaveFolder(entries);
            downloadBlob(result.blob, result.name);
            status.textContent = "Backup ZIP creato: " + result.report.platform + ", " +
              result.report.fileCount + " file. I payload originali non sono stati convertiti.";
          } else {
            const result = inspectPlayStationSaveFolder(entries);
            status.textContent = result.platform + " riconosciuta. Titolo: " + (result.title || "non presente") +
              ". ID: " + (result.titleId || "non presente") + ". File: " + result.fileCount +
              ". Dimensione: " + result.totalBytes + " byte. Elementi di sicurezza rilevati: " +
              result.securityFiles.length + ". " + result.warning;
          }
        } catch (e) { status.textContent = "Operazione PS3/PS4 non completata: " + e.message; }
      });
      area.appendChild(psFolderInput);
      addButton("PS3/PS4: analizza cartella salvataggio", async () => {
        psFolderAction = "inspect";
        psFolderInput.click();
      });
      addButton("PS3/PS4: crea backup ZIP della cartella", async () => {
        psFolderAction = "backup";
        psFolderInput.click();
      });
      addButton("LEGO Dimensions: converti PS3 ↔ PS4", async () => {
        psFolderAction = "lego";
        psFolderInput.click();
      });

      addButton("GTA V (tutte le revisioni riconosciute): analizza e decifra", async () => {
        const selected = fileInput.files ? Array.from(fileInput.files) : [];
        if (selected.length !== 1) throw new Error("Seleziona un solo file GTA V: RAGE.SAV (PS3) oppure SGTA50000 (PS4).");
        const result = decryptGta5Save(await selected[0].arrayBuffer());
        downloadBlob(result.blob, result.name);
        status.textContent = "GTA V " + result.report.platform + " riconosciuto. Payload PSO versione " +
          result.report.psoVersion.toString(16) + ", schema PSCH " + result.report.schemaBytes +
          " byte, checksum CHKS valido. File interno decifrato scaricato. La protezione esterna della console non è stata modificata.";
      });
      addButton("GTA V: ricifra file interno decifrato", async () => {
        const selected = fileInput.files ? Array.from(fileInput.files) : [];
        if (selected.length !== 1) throw new Error("Seleziona un solo file GTA V già decifrato.");
        const result = encryptGta5Save(await selected[0].arrayBuffer());
        downloadBlob(result.blob, result.name);
        status.textContent = "File GTA V " + result.report.platform + " ricifrato. Checksum CHKS ricostruito. La firma/account della console resta separata.";
      });
      addButton("GTA V: confronta struttura PS3 ↔ PS4", async () => {
        const selected = fileInput.files ? Array.from(fileInput.files) : [];
        if (selected.length !== 2) throw new Error("Seleziona due file decifrabili: uno PS3 RAGE.SAV e uno PS4 SGTA50000.");
        const [first, second] = await Promise.all(selected.map(file => file.arrayBuffer()));
        const report = analyzeGta5Mapping(first, second);
        status.textContent = "Confronto " + report.sourcePlatform + " → " + report.targetPlatform +
          ": PMAP " + report.pmap.sameSize + " blocchi con dimensione uguale, " +
          report.pmap.differentSize + " con dimensione diversa, " + report.pmap.byteIdentical +
          " identici byte per byte; PSCH hash comuni " + report.schema.commonHashes +
          ", offset uguali " + report.schema.sameOffsets + ". " + report.warning;
        if (report) {
          const output = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
          downloadBlob(output, "GTA5-PS3-PS4-structure-analysis.json");
        }
      });
      addButton("GTA V: converti PS3 ↔ PS4 (revisioni con schema compatibile)", async () => {
        const selected = fileInput.files ? Array.from(fileInput.files) : [];
        if (selected.length !== 2) throw new Error("Seleziona due file: il salvataggio sorgente e un salvataggio modello già creato dal gioco sulla piattaforma di destinazione.");
        const [first, second] = await Promise.all(selected.map(file => file.arrayBuffer()));
        const result = convertGta5Save(first, second);
        downloadBlob(result.blob, result.name);
        status.textContent = "GTA V convertito " + result.report.source + " → " + result.report.target +
          ". Schema PSO/PSCH identico, checksum ricostruito. " + result.report.warning;
      });
      addButton("PlayStation: analizza PARAM.SFO", async () => {
        const f = (fileInput.files && fileInput.files[0]) || root.SaveTransferSelectedFile;
        if (!f) throw new Error("Seleziona prima un file.");
        if (f.name.split(".").pop().toLowerCase() !== "sfo") throw new Error("Seleziona un file PARAM.SFO.");
        const result = inspectParamSfo(await f.arrayBuffer());
        status.textContent = "PARAM.SFO valido. Titolo: " + (result.title || "non presente") +
          ". ID: " + (result.titleId || "non presente") + ". Categoria: " +
          (result.category || "non presente") + ". Voci lette: " + result.entryCount +
          ". Sono stati letti solo i metadati: il salvataggio non è stato convertito.";
      });
      addButton("PS1: estrai i salvataggi da MCR/MCD/MEM/PSX/GME", async () => {
        const f = (fileInput.files && fileInput.files[0]) || root.SaveTransferSelectedFile;
        if (!f) throw new Error("Seleziona prima un file.");
        const ext = f.name.split(".").pop().toLowerCase();
        if (!["mcr", "mcd", "mc", "mem", "psx", "gme"].includes(ext)) throw new Error("Seleziona un contenitore PS1 supportato.");
        const unwrapped = unwrapPs1Card(await f.arrayBuffer(), f.name);
        const result = extractMcsFiles(unwrapped);
        if (!result.outputs.length) throw new Error("Nessun salvataggio attivo e integro trovato.");
        const zip = makeZip(result.outputs.map(x => ({ name: x.name, bytes: x.bytes })));
        downloadBlob(zip, "PS1-Salvataggi-Estratti.zip");
        status.textContent = result.outputs.length + " salvataggio/i estratto/i da " + unwrapped.container + " in formato MCS. " + result.report.freeBlocks + " blocchi liberi rilevati.";
      });
      addButton("PS1: combina più MCS in una memory card", async () => {
        const selected = fileInput.files ? Array.from(fileInput.files) : [];
        if (selected.length < 2) throw new Error("Seleziona almeno due file MCS insieme.");
        if (selected.some(file => !/\.mcs$/i.test(file.name))) throw new Error("Tutti i file selezionati devono essere MCS.");
        const inputs = await Promise.all(selected.map(file => file.arrayBuffer()));
        const result = buildMcrFromMcsFiles(inputs);
        downloadBlob(new Blob([result.bytes], { type: "application/octet-stream" }), result.name);
        status.textContent = result.saves.length + " salvataggi inseriti nella memory card PS1. Blocchi usati: " +
          result.saves.reduce((n, save) => n + save.blocks, 0) + "/15. Verifica interna superata.";
      });
      addButton("PS1: crea memory card MCR da MCS", async () => {
        const f = (fileInput.files && fileInput.files[0]) || root.SaveTransferSelectedFile;
        if (!f) throw new Error("Seleziona prima un file.");
        if (!/\.mcs$/i.test(f.name)) throw new Error("Seleziona un singolo file .mcs.");
        const result = buildMcrFromMcs(await f.arrayBuffer());
        downloadBlob(new Blob([result.bytes], { type: "application/octet-stream" }), result.name);
        status.textContent = "Memory card MCR creata e verificata internamente. Salvataggio: " + result.report.saves[0].name + ".";
      });
      addButton("GameCube: estrai salvataggi da RAW/GCP", async () => {
        const f = (fileInput.files && fileInput.files[0]) || root.SaveTransferSelectedFile;
        if (!f) throw new Error("Seleziona prima un file.");
        if (!/\.(raw|gcp)$/i.test(f.name)) throw new Error("Seleziona una memory card GameCube .raw o .gcp.");
        const result = prepareDolphinRaw(await f.arrayBuffer());
        downloadBlob(result.blob, result.name);
        status.textContent = result.exported + " GCI esportati da una memory card da " + result.report.mbits + " Mbit. " + result.skipped.length + " saltati per regione sconosciuta.";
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
