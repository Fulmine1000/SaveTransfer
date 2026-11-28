# SaveTransfer

Laboratorio web indipendente, gratuito e con codice pubblico per analizzare file di salvataggio e documentare percorsi di trasferimento tra piattaforme.

## Impegno: tutto gratis
- Nessun abbonamento, piano premium, licenza a pagamento o sistema di crediti previsto dal progetto.
- Nessuna API a pagamento richiesta per l'analisi locale.
- Nessun account obbligatorio per usare le funzioni del browser.
- I file vengono analizzati localmente: non è necessario acquistare spazio cloud.
- Il progetto punta a usare software open source e hosting con piano gratuito (ad esempio GitHub Pages).
- Se un servizio esterno gratuito introduce limiti o diventa a pagamento, SaveTransfer dovrà offrire un'alternativa gratuita o dichiarare chiaramente il limite. Le funzioni essenziali non dovranno essere bloccate dietro un pagamento.

Nota: l'hosting e i servizi di terze parti hanno condizioni proprie, che possono cambiare. Il progetto non può garantire che un fornitore esterno mantenga per sempre il proprio piano gratuito; per questo l'applicazione deve restare il più possibile statica e autonoma.

## Copertura
La versione 1.0 include già strumenti di analisi per PlayStation 3 e PlayStation 4; la conversione dei payload PS3/PS4 resta limitata ai percorsi per cui esistono adattatori verificabili. Il progetto è pensato per giochi di qualsiasi genere e per PlayStation, Xbox, Nintendo, PC, Steam Deck e dispositivi mobili. Il catalogo iniziale contiene titoli di molte serie; non è una lista chiusa. Un gioco non presente può comunque essere inserito nell'analisi: il nome è libero e il file viene esaminato localmente.

## Funzioni presenti
- Interfaccia responsive desktop/mobile in italiano.
- Selezione piattaforme di origine e destinazione.
- Ricerca in un catalogo esteso di giochi.
- Caricamento e drag-and-drop locale di qualsiasi file.
- Lettura nome, dimensione, MIME, data, primi byte e hash SHA-256.
- Riconoscimento preliminare di alcuni contenitori/firme (ZIP, SQLite, PDF, DDS, ELF, JSON, XML e categorie basate sull'estensione).
- Catalogo con stati espliciti e modulo richieste via GitHub Issues.
- Estrazione di salvataggi da memory card PS2 RAW e conversione in contenitori `.psu` EMS/uLaunchELF; importazione di uno o più PSU in una nuova memory card PS2 RAW da 8 MB con ricostruzione FAT/directory e verifica round-trip.
- Motore adattatori PS1: memory card raw MCR/MCD ↔ MCS singolo e composizione di più MCS in una memory card, con controllo directory, allocazione blocchi e verifica del risultato.
- Preparazione di un file GameCube GCI nel percorso ZIP GCI Folder di Dolphin, preservando il file originale.
- Estrazione dei file dalle memory card PS2 `.ps2` RAW, con e senza spare area, ricostruendo directory e catene FAT.
- Esportazione dei singoli GCI da memory card GameCube RAW/GCP, con selezione delle copie directory/BAT, controlli checksum e ricostruzione delle catene dei blocchi.
- Analisi strutturale dei metadati PARAM.SFO PlayStation (PSP/PS3/PS4/PS Vita), senza alterare o convertire il payload.\n- Ispezione locale delle cartelle di salvataggio PS3 SAVEDATA e PS4 SAVEDATA/sce_sys: riconoscimento piattaforma, metadati, inventario file e indicatori di protezione; nessuna decifratura o conversione dei dati protetti.
- Test automatici Node.js per gli adattatori e i parser.
- Nessun upload dei file dal frontend.

## Limiti tecnici importanti
**Non esiste un convertitore universale per tutti i salvataggi.** Ogni gioco può usare strutture, compressione, cifratura, firme, identificativi, regioni e vincoli di versione differenti. Il riconoscimento del tipo di file è preliminare e non dimostra che un file sia un salvataggio valido. Le etichette del catalogo non garantiscono la compatibilità: indicano solo percorsi da verificare.

Le conversioni binarie vengono abilitate solo con un adattatore specifico, documentato e testato con file campione leciti. I primi adattatori effettuano conversioni di contenitore (PS1 MCS/MCR) o preparano un percorso d'importazione per Dolphin (GCI): non convertono i dati interni di un gioco in un formato proprietario di un'altra console. Non verranno generati output fingendo una conversione o cambiando semplicemente l'estensione. Non saranno aggirati DRM, protezioni account, sistemi anti-cheat o controlli di sicurezza.

## Architettura prevista per gli adattatori
Ogni adattatore dovrà dichiarare almeno:
- gioco, edizione e identificativo;
- piattaforma e formato sorgente/destinazione;
- regione e intervallo di versioni supportate;
- controlli d'integrità e prerequisiti;
- trasformazioni documentate;
- test automatici e file campione;
- possibilità di creare un backup e verificare il risultato.

Se uno di questi requisiti manca, il percorso resta informativo e non viene presentato come conversione disponibile.

## Test

Eseguire `npm test` con Node.js 20 o superiore. L'esecuzione automatica è configurata in GitHub Actions. I test strutturali non sostituiscono il collaudo nel gioco reale.

## Pubblicazione
Il repository include un workflow GitHub Actions per pubblicare il sito su GitHub Pages. Nel repository aprire Settings → Pages e impostare **Source: GitHub Actions**. Poi controllare la scheda Actions: al completamento del workflow, il sito sarà disponibile all'indirizzo `https://fulmine1000.github.io/SaveTransfer/`. Il primo avvio può richiedere alcuni minuti.

## Privacy e sicurezza
I file vengono letti localmente tramite File API e Web Crypto. Il frontend non li invia a un server. Conservare sempre il file originale e lavorare su copie.


### LEGO Dimensions — conversione PS3 ↔ PS4 (RPCS3 / shadPS4)

È disponibile un adattatore specifico per **LEGO Dimensions**, versione salvataggio 13, nelle due direzioni:
- cartella salvataggio PS3/RPCS3 → cartella dati PS4/shadPS4;
- cartella dati PS4/shadPS4 → cartella salvataggio PS3/RPCS3.

L'adattatore riconosce il file principale, verifica l'intestazione e il `PARAM.SFO` (edizioni PS3 BLES02105/BLUS31488 e PS4 CUSA01176), riallinea l'ordine dei campi a 64 bit del payload, gestisce l'allineamento PS4 e genera i file dati nel layout atteso. Ignora le opzioni non traducibili e non include i metadati dello slot di destinazione.

**Importante:** questo adattatore è per i file leggibili degli emulatori RPCS3 e shadPS4, non è un convertitore universale per i salvataggi USB cifrati delle console retail. Crea prima uno slot di destinazione nel gioco/emulatore, conserva i suoi metadati (`PARAM.SFO`/icone PS3 oppure `sce_sys` PS4), sostituisci soltanto i file dati e usa sempre uno slot di prova. Il formato è specifico del gioco e la conversione deve essere collaudata con salvataggi reali prima di considerarla stabile.


### GTA V — adattatore PS3 / PS4 sperimentale

SaveTransfer include ora un'implementazione indipendente del livello interno dei file GTA V:
- PS3: file `RAGE.SAV`, decifratura/ricifratura AES-256-ECB, verifica e ricostruzione del checksum `CHKS`.
- PS4: file dati `SGTA50000`, header di salvataggio, hash del titolo, decifratura/ricifratura del payload e verifica `CHKS`.
- Conversione PS3 ↔ PS4: richiede due file, il sorgente e un salvataggio modello creato dal gioco sulla piattaforma di destinazione. Per sicurezza viene generato un file convertito solo se versione PSO e blocco schema `PSCH` coincidono byte per byte. Se gli schemi differiscono, l'operazione viene rifiutata anziché copiare dati incompatibili.

**Limiti:** l'adattatore lavora sul livello interno GTA V. Non decifra o ricostruisce `PARAM.PFD`, firme/account PS3 o il contenitore di salvataggio PS4. I file PS4 devono essere già esportati in forma accessibile dal relativo strumento di salvataggio. La conversione non è ancora validata con salvataggi reali su console. Il profilo PS3 europeo BLES01807 versione 1.27 è un riferimento di sviluppo, non una garanzia che qualunque versione PS4 abbia uno schema compatibile. Conserva sempre un backup.

Altri candidati in ricerca per PS3/PS4: L.A. Noire, Diablo III e Alien: Isolation. Sono nel catalogo come ricerca, non come convertitori già disponibili.
