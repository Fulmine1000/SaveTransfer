# GTA V PS3 → PS4: ricerca della mappatura dei dati

Stato: ricerca tecnica in corso. Questo documento registra misure riproducibili su campioni pubblici; **non certifica ancora una conversione cross-generation**.

## Campioni pubblici confrontati

Repository di riferimento: [bucanero/save-decrypters](https://github.com/bucanero/save-decrypters/tree/master/gta5-decrypter/samples).

| Piattaforma | Campione decifrato | Dimensione | SHA-1 GitHub |
|---|---|---:|---|
| PS3 | `RAGE.SAV.dec` | 317.511 byte | `48b6f616f27d0fbc34a7d292aa03622b9082bfac` |
| PS4 | `SGTA50000.dec` | 543.150 byte | `adad9db66d38296e25360413a1651490932d0cc1` |

I file sono campioni di ricerca, non salvataggi verificati come installabili su una console dell'utente.

## Struttura osservata

Il payload PS3 inizia con `PSIN` all'offset `0x000`; nel campione PS4 il payload `PSIN` inizia a `0x114`, dopo l'header PS4.

Il campo a `PSIN + 0x04` **non è una versione PSO**: è un puntatore relativo al blocco `PMAP`. La verifica sui due campioni è:

| Dato | PS3 | PS4 |
|---|---:|---:|
| Offset PSIN nel file | 0 | 276 (`0x114`) |
| Valore a PSIN + 4 | 226.304 (`0x37400`) | 399.640 (`0x61918`) |
| Offset assoluto PMAP | 226.304 | 399.916 |
| Dimensione PMAP | 672 (`0x2A0`) | 672 (`0x2A0`) |
| Revisione PMAP | 28 (`0x1C`) | 29 (`0x1D`) |
| Voci PMAP | 41 | 41 |
| Offset PSCH | 226.976 | 400.588 |
| Dimensione PSCH | 83.628 (`0x146AC`) | 131.872 (`0x20320`) |
| Voci dichiarate PSCH | 417 (`0x1A1`) | 434 (`0x1B2`) |
| Offset PSIG | 310.604 | 532.460 |
| Offset CHKS | 312.280 | 534.204 |

La PMAP è una tabella di 41 record da 16 byte. Ogni record contiene hash, offset relativo al payload, campo riservato e lunghezza. Il parser SaveTransfer ora legge e convalida la tabella PMAP e la tabella iniziale di coppie hash/offset PSCH; non attribuisce più erroneamente il puntatore PMAP a una presunta versione PSO.

## Corrispondenze tra i blocchi PMAP

Confrontando gli hash dei 41 record:
- 39 hash sono presenti in entrambi i campioni.
- 2 hash compaiono solo nel campione PS3: `cc9130ba`, `4ffd5151`.
- 2 hash compaiono solo nel campione PS4: `77714c97`, `77714d97`.

La corrispondenza dell'hash **non implica** che il contenuto possa essere copiato senza trasformazione. Anche la tabella PSCH contiene 417 voci PS3 e 434 PS4: nei due campioni sono stati trovati 41 hash PSCH comuni, ma nessuna delle 41 coppie ha lo stesso offset. Gli altri hash/offset sono specifici dei rispettivi campioni/build. Questo conferma che non è sicuro usare offset assoluti o un unico delta globale.

Alcuni esempi di dimensioni PMAP:

| Hash PMAP | Lunghezza PS3 | Lunghezza PS4 |
|---|---:|---:|
| `00000002` | 16.640 | 16.640 |
| `00000100` | 144 | 144 |
| `00000102` | 6.000 | 12.000 |
| `06ed53bb` | 112.880 | 8 |
| `83125968` | 20.160 | 20.792 |
| `977f7171` | 2.400 | 3.360 |
| `b8db3f29` | 1.248 | 1.272 |

Questo è il primo indizio concreto per costruire un mapper: associare i blocchi tramite hash PMAP, poi tradurre i campi interni usando la relativa PSCH e le regole specifiche delle build. I blocchi con dimensioni differenti richiedono una conversione strutturale, non una copia.

## Ancore semantiche candidate

I patch database pubblici Apollo contengono patch GTA V separate per [PS3 BLES01807](https://github.com/bucanero/apollo-patches/blob/main/PS3/BLES01807.savepatch) e [PS4 CUSA00411](https://github.com/bucanero/apollo-patches/blob/main/PS4/CUSA00411.savepatch). Entrambe cercano gli stessi marcatori a 4 byte per i campi denaro di Franklin, Michael e Trevor e modificano il valore immediatamente successivo.

Nei campioni decifrati i marcatori si trovano a offset diversi:

| Campo | Marcatore | Offset PS3 | Offset PS4 |
|---|---|---:|---:|
| Franklin | `44BD6982` | 196.504 | 369.460 |
| Michael | `0324C31D` | 191.408 | 364.220 |
| Trevor | `8D75047D` | 202.304 | 375.436 |

Questi marcatori sono utili come ancore di ricerca e test di coerenza, ma non costituiscono da soli una mappatura completa di personaggi, missioni, veicoli, proprietà e progressi.

## Cosa è stato implementato in SaveTransfer

- Lettura del puntatore relativo PSIN → PMAP.
- Validazione di dimensione, revisione e numero di record PMAP.
- Lettura dei 41 record PMAP e controllo che gli intervalli puntati ricadano nell'area dati.
- Lettura del numero e delle coppie hash/offset della tabella PSCH.
- Test sintetici per PMAP/PSCH e per il rifiuto sicuro della conversione finché non esiste un mapper verificato.

## Lavoro ancora necessario

1. Confrontare le voci PSCH per hash e identificare il significato dei campi, senza assumere che gli offset siano uguali.
2. Ricostruire la relazione tra campi PSCH e blocchi PMAP per più salvataggi e più revisioni del gioco.
3. Decodificare gli array variabili (in particolare blocchi con dimensioni molto diverse tra PS3 e PS4).
4. Definire conversioni esplicite per i campi non rappresentati nella piattaforma di destinazione e per quelli introdotti o rimossi.
5. Ricostruire il payload PS4, aggiornare checksum/header e testare il file su una build PS4 reale.
6. Gestire separatamente la cartella/contenitore PS4 e i relativi metadati di sistema: la conversione del payload `memory.dat` non equivale a firmare o installare un salvataggio PS4.

Finché questi passaggi non sono verificati, `convertGta5Save` deve continuare a rifiutare l'output cross-generation. Non è stato implementato né dichiarato il trasferimento di GTA Online.


## Nuovo strumento diagnostico SaveTransfer

È stato aggiunto `analyzeGta5Mapping(source, target)` e il pulsante **GTA V: confronta struttura PS3 ↔ PS4**. Selezionando due file interni decifrabili, uno per piattaforma, genera un report JSON che:
- abbina i blocchi PMAP tramite hash;
- distingue blocchi presenti solo da una parte, dimensioni uguali/differenti e blocchi identici byte per byte;
- misura prefisso e suffisso comuni per i blocchi corrispondenti;
- confronta gli hash PSCH comuni e segnala se gli offset coincidono;
- dichiara esplicitamente `conversionReady: false`: non trasferisce progressi e non genera un salvataggio convertito.

Il report serve a confrontare ulteriori campioni reali e a costruire una mappatura verificabile. Non sostituisce la decodifica semantica dei campi e non rende ancora disponibile la conversione GTA V PS3 → PS4.
