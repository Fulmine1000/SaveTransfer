# Stato degli adattatori SaveTransfer

Questo documento distingue la conversione di contenitori dalla conversione del formato interno di un gioco. Un output che conserva i byte originali non è una conversione cross-platform del salvataggio.

## Implementati nel ramo work/adapter-engine

### PlayStation 1 — memory card raw MCR/MCD e singolo MCS
- Verifica l'immagine raw da 131072 byte, firma MC e checksum XOR dell'header.
- Legge le 15 directory entry e verifica checksum, dimensione, stati e catena dei blocchi.
- Estrae ogni salvataggio attivo in un file MCS (directory frame da 128 byte + blocchi originali).
- Ricostruisce una memory card raw MCR da un singolo MCS o da più MCS (fino alla capacità della scheda), riallocando i blocchi e rigenerando directory entry e checksum.
- Riconosce i contenitori comuni VGS `.mem` (header 64 byte), PSV/PSX (256 byte) e DexDrive `.gme` (header 0xF40), estraendo la memory card raw prima della lettura.
- Verifica nuovamente la memory card generata e consente il download.
- Non modifica il contenuto proprietario del singolo salvataggio e non converte un salvataggio PS1 nel formato di un altro gioco o di un'altra console.

- Importazione combinata di più file MCS in una singola memory card MCR: verifica ogni directory entry, rifiuta nomi duplicati e controlla che il totale non superi i 15 blocchi disponibili; verifica poi la memory card completa.

### Nintendo GameCube — GCI verso Dolphin GCI Folder
- Controlla l'estensione, la dimensione (64 byte di header + blocchi interi da 8192 byte), Game ID, Maker ID e regione.
- Crea un archivio ZIP nel percorso `REGION/Card A/<file>.gci` richiesto dal flusso GCI Folder di Dolphin.
- Il GCI viene copiato byte per byte; non è ricodificato e non viene trasformato in una memory card RAW.
- Memory card Dolphin RAW/GCP: legge header, copie directory e BAT, controlla checksum e contatore blocchi liberi, risolve la catena BAT di ogni salvataggio ed esporta i singoli GCI nel relativo percorso regionale `REGION/Card A/`.
- Il pacchetto è una preparazione del contenitore per Dolphin, non una conversione tra console.

### PlayStation 2 — memory card `.ps2` RAW e contenitori PSU
- Legge immagini standard con area dati da 512 byte/pagina e dump con spare area da 528 byte/pagina; estrae l'area dati, senza correggere ECC né rimappare bad block.
- Verifica superblock, geometria, tipo scheda, tabella bad-block, FAT a doppia indirezione, directory e catene.
- Esporta i file mantenendo la struttura delle cartelle in ZIP.
- Converte le cartelle di salvataggio in contenitori `.psu` EMS/uLaunchELF, preservando directory entry, permessi e timestamp; il padding dei dati viene rigenerato a 1024 byte.
- Importa uno o più PSU in una nuova memory card PS2 RAW da 8 MB: analizza le directory entry e i dati padded, rialloca cluster e catene FAT, ricostruisce le directory e il superblock, quindi riapre la scheda con il parser interno e confronta i file estratti con gli input.
- Non converte i dati interni dei giochi PS2 verso un'altra console.

### PlayStation 3 e PlayStation 4 — analisi cartella SAVEDATA\n- Selezione locale di una cartella completa tramite il selettore directory del browser.\n- PS3: riconoscimento del percorso SAVEDATA/PARAM.SFO; PS4: riconoscimento di sce_sys/param.sfo o del percorso PS4/SAVEDATA.\n- Lettura del PARAM.SFO e riepilogo di titolo, identificativo, categoria, numero file e dimensione complessiva.\n- Segnalazione di file sensibili come PARAM.PFD e componenti sce_sys/keystone quando presenti.\n- È un ispettore della cartella, non un convertitore: non modifica payload, non decritta, non rimuove firme e non trasferisce licenze o vincoli account. È disponibile anche la creazione di un archivio ZIP di backup, che conserva i file e i percorsi originali senza trasformarli.\n\n### Metadati PlayStation — PARAM.SFO (PSP, PS3, PS4 e PS Vita)
- Parser binario PARAM.SFO: verifica firma, tabelle, indici, dimensioni e chiavi duplicate.
- Legge campi testuali e interi e rende disponibili titolo, identificativo e categoria quando presenti.
- È soltanto analisi dei metadati: non decifra, non modifica e non converte il contenuto dei salvataggi.
- Un PARAM.SFO valido non dimostra che il payload sia importabile su un'altra console o account.

## Non implementati
La conversione dei dati interni di gioco fra piattaforme resta non implementata per PS1/PS2, PS3, PS4, PS5, PSP, PS Vita, Xbox, Xbox 360, Xbox One, Xbox Series, Switch, Wii, Wii U, DS, 3DS, PC e mobile. Per PS2 sono disponibili estrazione dei file dalla memory card RAW, conversione memory card → PSU e importazione di uno o più PSU in una nuova memory card RAW da 8 MB. I file possono ancora essere analizzati genericamente, ma non viene prodotto un falso output convertito.

## Test
Eseguire `npm test` con Node.js 20 o superiore. I test coprono anche PARAM.SFO sintetici validi e casi con firma/offset non validi. I test coprono il round-trip MCS → MCR → MCS (anche multi-blocco), l'apertura dei contenitori VGS/PSV/GME, l'estrazione PS2 da fixture sintetiche con e senza spare area e la conversione PSU, il rifiuto di checksum errati, la preparazione GCI e l'estrazione da una memory card GameCube RAW sintetica. I test automatici includono il riconoscimento sintetico delle cartelle PS3/PS4 e non sostituiscono il collaudo di importazione nel software/gioco reale.


## LEGO Dimensions — PS3 ↔ PS4

**Stato:** adattatore implementato per il salvataggio versione 13; test automatici sintetici. Destinazioni supportate: file dati di RPCS3 e shadPS4.

- Riconosce `GAME01` (PS3) e `V2GAME01` (PS4), controlla header, versione, lunghezza e `PARAM.SFO`.
- Accetta gli ID PS3 BLES02105/BLUS31488 e PS4 CUSA01176.
- Converte l'ordine dei campi a 64 bit nel record stream, rimuove/inserisce il gap PS4 di 8 byte e scrive l'header nel byte order e nel padding del target.
- Genera anche il file legacy `GAME01` richiesto dal layout PS4, ricavandolo dal prefisso del blob principale.
- Non copia `PARAM.SFO`, `PARAM.PFD`, icone, `sce_sys`, `keystone` o `sealedkey`: il giocatore deve preservare i metadati del nuovo slot creato dal target.
- Le opzioni raw non vengono trasferite. I DLC vengono convertiti solo se inclusi nella cartella sorgente.

**Limiti:** non è supportata la conversione di altri giochi, revisioni diverse dalla 13, né dei pacchetti PS4 retail cifrati. Il test di round-trip usa una fixture sintetica e non sostituisce ancora una prova con salvataggi reali di entrambe le piattaforme. Non dichiarare l'adattatore pronto per console retail o per l'uso senza backup.


## Grand Theft Auto V — PS3 / PS4 (ricerca sperimentale)

**Implementato nel motore:**
- PS3 `RAGE.SAV`: riconoscimento del payload PSO, AES-256-ECB e checksum Jenkins `CHKS`.
- PS4: header versione 1, hash del titolo, payload da `0x114`, AES-256-ECB e checksum `CHKS`. Nei salvataggi PS4 esportati il payload di GTA V è comunemente contenuto in `memory.dat`; alcuni campioni di ricerca usano il nome `SGTA50000`.
- Lettura del puntatore relativo `PSIN → PMAP`, delle 41 voci PMAP e della tabella hash/offset iniziale PSCH.
- Verifica degli intervalli PMAP, dimensioni dei blocchi, numero di voci PSCH e checksum prima di accettare il payload.
- Decifratura/ricifratura del livello interno; nessuna modifica automatica ai metadati di sistema o alle firme della cartella.

**Ricerca della mappatura:** il confronto dei campioni pubblici PS3/PS4 ha rilevato 39 hash PMAP comuni su 41, due hash specifici per ciascuna piattaforma, revisione PMAP diversa (0x1C/0x1D) e numero di voci PSCH diverso (417/434). Alcuni blocchi condividono l'hash ma hanno dimensioni differenti. Questo offre una base concreta per associare i blocchi, ma non basta ancora a tradurre i dati interni.

**Non implementato:** il mapper semantico dei dati di gioco PS3 ↔ PS4, la trasformazione di array variabili, la ricostruzione e verifica completa del payload PS4 su build retail, l'aggiornamento di `PARAM.PFD`, il re-signing dell'account PS3, il confezionamento/import del contenitore PS4 e la migrazione GTA Online. La conversione cross-generation è intenzionalmente bloccata: il motore non genera un file che sembri convertito ma che in realtà contenga dati copiati o incompatibili.

**Copertura delle revisioni:** il parser non assume che il campo a `PSIN + 4` sia una versione: è un puntatore relativo a PMAP. La versione della patch del gioco non viene inventata e resta non determinata se non è ricavabile da metadati verificabili. La decifratura/ricifratura non dimostra da sola la compatibilità con tutte le revisioni.

Analisi riproducibile, campioni, misure PMAP/PSCH e prossimi passaggi: [GTA V PS3 → PS4 mapping research](GTA5_PS3_PS4_MAPPING_RESEARCH.md).

### Altri giochi PS3 / PS4 in ricerca

- **L.A. Noire** — nessun adattatore SaveTransfer pronto.
- **Diablo III** — nessun adattatore SaveTransfer pronto.
- **Alien: Isolation** — nessun adattatore SaveTransfer pronto.

Questi titoli sono stati selezionati perché esistono riferimenti pubblici a strumenti di analisi/decrittazione o checksum per le due generazioni; non significa che la conversione del contenuto di gioco sia già disponibile.


**Riferimenti tecnici consultati (non è stato copiato codice GPL):**
- GTA V PS3/PS4 save decrypter e campioni di formato: https://github.com/bucanero/save-decrypters/tree/master/gta5-decrypter
- Documentazione dei livelli di export e delle protezioni PS3/PS4: https://github.com/bucanero/apollo-patcher/blob/main/docs/user-guide.md
- Database di patch e checksum GTA V PS3: https://bucanero.github.io/apollo-patches/PS3/BLUS31156.html
