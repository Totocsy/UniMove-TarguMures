# UniMove – Hartă de mobilitate pentru studenții din Târgu Mureș

> **Hackathon Smart City · UMFST Târgu Mureș** – „Cum ajung de la cămin la facultate până la 8?”

UniMove este o aplicație web (instalabilă pe telefon) care le arată studenților **cum să ajungă la timp** la facultate, cămin, spital sau în oraș:
compară **autobuz, bicicletă/trotinetă, mers pe jos, mașină + parcare și ridesharing între colegi**, îți spune **la ce oră să pleci**
și are un **asistent AI (Google Gemini)** care răspunde în română, maghiară sau engleză.

**Demo live:** https://tszilyhosting.alwaysdata.net/Unimove/  
**Video demo:** [docs/UniMove-demo.mp4](docs/UniMove-demo.mp4) (72 s)

![UniMove – planificatorul de rute](docs/screenshots/route.jpg)

---

## Cuprins
- [Problema](#problema)
- [Soluția](#soluția)
- [Funcționalități](#funcționalități)
- [Arhitectură](#arhitectură)
- [Pornire locală](#pornire-locală)
- [Publicare (alwaysdata)](#publicare-alwaysdata)
- [API](#api)
- [Date și limitări](#date-și-limitări)
- [Politica de date și etică](#politica-de-date-și-etică)
- [Structura proiectului](#structura-proiectului)
- [Licențe și atribuiri](#licențe-și-atribuiri)

---

## Problema
- **Studenții nu știu ce autobuz să ia și când să plece:** Transport Local nu publică orare digitale (GTFS) sau poziții GPS.
- **Facultăți, cămine și spitale împrăștiate prin oraș:** stagii la clinici, cursuri pe alt campus – trasee noi în fiecare zi.
- **Mașini pe jumătate goale, parcări pline:** colegii merg în aceeași direcție, dar nu au cum să se găsească.
- **Primăria nu vede unde lipsesc legăturile:** nu există date despre unde vor, de fapt, să ajungă studenții.

## Soluția
O singură hartă cu toate variantele de transport, ora exactă de plecare, ridesharing între studenți verificați,
ieșiri în grup seara și un asistent AI – plus date agregate pentru Primărie.

| Pas | Ce se întâmplă |
|---|---|
| **1. Input** | Studentul alege unde merge și până la ce oră (ex.: Căminul 1 → UMFST, 08:00) – sau întreabă asistentul AI. |
| **2. Proces** | Aplicația compară toate modurile de transport, ține cont de vreme și de autobuzele în trafic și calculează ora de plecare. |
| **3. Output** | Cea mai bună variantă, traseul pe hartă și ora exactă de plecare (ex.: „Pleacă la 07:50, 8 min, −107 g CO₂”). |

---

## Funcționalități

### Planificator de rute
De unde → unde, ora de sosire (08 / 10 / 12 / „acum” / oră liberă), vreme live sau simulată, „autobuz întârziat”.
Pentru fiecare variantă: **ora de plecare**, durata, liniile și stațiile de autobuz, % pe pistă de biciclete, CO₂, parcare.
Pornește din **locația GPS** a utilizatorului (opțional). Link-uri partajabile: `#from=camin1&to=umfst-main&t=08:00&lang=hu`.

### Asistent AI (Google Gemini)
Întrebi în limbaj natural („Cum ajung de la Căminul 1 la UMFST până la 8?”, „Unde ies diseară cu colegii?”).
Gemini folosește **unelte** care rulează pe server cu datele aplicației – `search_places`, `plan_trip`, `find_nearby`, `get_weather` –
iar traseul propus apare automat pe hartă. Dacă API-ul nu răspunde, aplicația trece automat la un **motor local** (RO/HU/EN).

![Asistent AI](docs/screenshots/ai.jpg)

### Autobuze live pe hartă
Peste 100 de autobuze în mișcare, calculate din orarul estimat (Transport Local nu publică GPS) și actualizate în fiecare secundă.
Straturi: linii, stații, piste de biciclete, parcări, ieșiri în oraș; hartă 3D / 2D.

![Autobuze live](docs/screenshots/live.jpg)

### Smart Campus UMFST
- **Orarul** grupei (sau import `.ics`) cu un click spre sală.
- **Ridesharing între studenți verificați** (`@stud.umfst.ro`): oferi locuri în mașină sau rezervi un loc.
- **Shuttle la cerere:** studenții se înscriu la o cursă, iar de la 10 studenți cursa devine activă.

![Smart Campus](docs/screenshots/campus.jpg)

### Ieșiri în oraș și ieșiri în grup *(nou)*
- **50 de locuri** din OpenStreetMap pe hartă: baruri & pub-uri, cluburi, mall-uri, cinema & teatru – cu filtre și program.
- **Organizează o ieșire:** alegi locul, ziua, ora, numărul de persoane și punctul de întâlnire (cămin / facultate).
- Colegii apasă **„Merg și eu”**, iar „Merg aici” calculează traseul de la punctul de întâlnire.
- **Întoarcerea în siguranță:** autobuzele nu circulă după ~22:30, așa că aplicația sugerează întoarcerea în grup, taxi împărțit sau ridesharing.

| Locuri pe hartă | Organizează o ieșire |
|---|---|
| ![Ieșiri în oraș](docs/screenshots/going-out.jpg) | ![Ieșiri în grup](docs/screenshots/outings.jpg) |

### Ghidul campusului și tur virtual 360°
Toate campusurile UMFST, căminele și spitalele, cu clădiri, intrări și locuri utile din OpenStreetMap și traseu până la ușa potrivită.
Turul virtual oficial UMFST se deschide direct din aplicație.

| Ghidul campusului | Tur virtual 360° |
|---|---|
| ![Ghid](docs/screenshots/guide.jpg) | ![Tur 360](docs/screenshots/tour.jpg) |

### Date pentru Primărie
Unde vor să ajungă studenții, unde lipsesc legăturile directe și zonele fără stație, cu **export CSV**.

![Date pentru Primărie](docs/screenshots/cityhall.jpg)

### Pe telefon
Aplicație web instalabilă (PWA) – fără App Store, pornește instant și se deschide și fără internet.
Interfață în **română, maghiară și engleză**, temă **dark / light**.

| Traseu | Ridesharing | Ieșiri în grup |
|---|---|---|
| ![Telefon – traseu](docs/screenshots/phone-route.jpg) | ![Telefon – ridesharing](docs/screenshots/phone-rides.jpg) | ![Telefon – ieșiri](docs/screenshots/phone-outings.jpg) |

---

## Arhitectură

```mermaid
flowchart LR
  U["Student<br/>web / mobil (PWA)<br/>RO · HU · EN"] --> UI["Interfață<br/>MapLibre GL · planificator<br/>chat AI · Campus"]
  UI --> API["Server Node.js<br/>/api/chat · /api/campus"]
  UI --> ENG["engine.js<br/>rutare, căutare, NLU local"]
  API --> ENG
  API --> GEM["Google Gemini<br/>function calling"]
  UI --> EXT["OSRM · Open-Meteo<br/>OpenFreeMap"]
  ENG --> DATA["Date JSON<br/>OpenStreetMap: linii, stații,<br/>locuri, campus, ieșiri"]
  API --> ST["campus_state.json<br/>ridesharing, shuttle, ieșiri"]
```

| Strat | Tehnologie |
|---|---|
| Utilizator | Web + mobil (PWA, service worker, offline), RO / HU / EN |
| Interfață | HTML/CSS/JS fără framework, MapLibre GL 4, OpenFreeMap (hartă 3D), icoane Lucide |
| Logică & AI | Node.js (fără dependențe obligatorii), `engine.js` comun client/server, Google Gemini (function calling), fallback local |
| Date | OpenStreetMap (Overpass), OSRM, Open-Meteo, fișiere JSON pe server în UE (alwaysdata) |

---

## Pornire locală

Necesită **Node.js 20.12+** (pentru `.env`; serverul pornește și pe 18+) și internet (hartă, rutare, vreme).

```bash
git clone https://github.com/Totocsy/UniMove-TarguMures.git
cd UniMove-TarguMures
npm start
```

Apoi deschide http://localhost:5173.

### Asistentul AI (opțional)
Fără cheie, asistentul folosește motorul local. Pentru Gemini, creează un fișier `.env` (este în `.gitignore`):

```bash
cp .env.example .env
# apoi completează GEMINI_API_KEY (cheie gratuită din Google AI Studio)
```

| Variabilă | Rol |
|---|---|
| `GEMINI_API_KEY` | cheia Gemini (obligatorie pentru AI) |
| `GEMINI_MODEL` | opțional; implicit `gemini-3.5-flash`, cu fallback automat pe alte modele Flash dacă unul e supraîncărcat |
| `ANTHROPIC_API_KEY` | opțional; Claude ca a doua variantă dacă Gemini nu e configurat |
| `PORT` | portul local (implicit 5173) |
| `BASE_PATH` | prefixul de pe server (implicit `/Unimove`) |

---

## Publicare (alwaysdata)

1. Urcă proiectul (fără `node_modules`) în `~/unimove/` prin SSH/SFTP și pune `.env` lângă `server.js`.
2. Admin alwaysdata → **Web → Sites → Add a site**:
   - Address: `<cont>.alwaysdata.net/Unimove`
   - Type: **Node.js** · Command: `node server.js` · Working directory: `unimove`
3. Activează **HTTPS** (necesar pentru GPS pe telefon) și repornește site-ul după fiecare actualizare.

Serverul citește singur `ALWAYSDATA_HTTPD_IP` / `ALWAYSDATA_HTTPD_PORT` și elimină prefixul `BASE_PATH` din adrese.
`.env` și fișierele serverului nu sunt servite public.

---

## API

| Metodă | Endpoint | Rol |
|---|---|---|
| GET | `/api/health` | starea serverului și modelul AI folosit |
| POST | `/api/chat` | asistentul AI (Gemini → Claude → motor local) |
| GET | `/api/campus` | ridesharing, shuttle și ieșiri în grup |
| POST | `/api/campus/rides` | oferă locuri în mașină |
| POST | `/api/campus/book` | rezervă un loc |
| POST | `/api/campus/shuttle-vote` | votează o cursă de shuttle |
| POST | `/api/campus/outings` | publică o ieșire în grup |
| POST | `/api/campus/outing-join` | „Merg și eu” |
| POST | `/api/campus/reset` | revine la datele demo |

---

## Date și limitări

| Ce | Sursă |
|---|---|
| 23 de trasee de autobuz, 119 stații | OpenStreetMap (Overpass), `tools/raw/` |
| Piste de biciclete, parcări publice | OpenStreetMap |
| Cămine, facultăți, spitale, clădiri și intrări în campus | OpenStreetMap / Nominatim |
| 50 de locuri pentru ieșiri (baruri, cluburi, mall-uri, cultură) | OpenStreetMap – `tools/build_goingout.py` |
| Rutare pe jos / bicicletă / mașină | OSRM – routing.openstreetmap.de |
| Vreme live | Open-Meteo |

**Limitări (le spunem deschis):**
- Transport Local nu publică GTFS sau GPS, deci **orele și pozițiile autobuzelor sunt estimate**
  (frecvență ~12 min la oră de vârf, ~20 min în rest). Arhitectura acceptă un GTFS real când va fi publicat.
- Traseele și programul locurilor din OSM pot fi incomplete sau neactualizate.
- Ridesharing-ul, shuttle-ul și ieșirile pornesc cu **date demo**.

Regenerare date: `npm run data` (scripturile din `tools/` citesc exporturile din `tools/raw/`).

---

## Politica de date și etică

| | |
|---|---|
| **Colectare** | Fără cont și fără date personale obligatorii. Doar GPS (opțional, cu acord), traseul ales, orarul și numele afișat la ridesharing / ieșiri. |
| **Stocare** | Preferințele și orarul rămân în browser (localStorage). Anunțurile de ridesharing / ieșiri sunt pe server în UE (alwaysdata); ieșirile trecute nu mai sunt afișate și se păstrează doar ultimele 40. |
| **AI** | Gemini primește doar întrebarea și contextul traseului (nume de locuri), nu coordonatele GPS. Cheia API este doar pe server. AI-ul doar recomandă – nu rezervă și nu publică nimic singur. |
| **GDPR** | Minimizarea datelor, consimțământ pentru locație, fără profilare și fără reclame. Înaintea unui pilot: politică de confidențialitate și evaluare DPIA. |

---

## Structura proiectului

```
server.js                 server Node.js: fișiere statice, /api/campus, /api/chat (Gemini + fallback)
public/index.html         interfața
public/css/styles.css     design (dark / light, responsive)
public/js/app.js          hartă, planificator, chat, Campus
public/js/engine.js       rutare, căutare, NLU local (folosit și de server)
public/js/live.js         autobuze live (din orarul estimat)
public/js/guide.js        ghidul campusului + tur 360°
public/js/goingout.js     ieșiri în oraș (straturi + listă)
public/js/cityhall.js     date pentru Primărie + export CSV
public/js/i18n.js         texte RO / HU / EN
public/sw.js              service worker (PWA, offline)
public/data/*.json        date OSM procesate + date demo Campus
tools/                    scripturi de date + exporturi brute OSM
docs/                     capturi de ecran și video demo
```

---

## Licențe și atribuiri
Date hartă © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL) · tile-uri OpenFreeMap / OpenMapTiles ·
rutare OSRM · vreme [Open-Meteo](https://open-meteo.com/) (CC BY 4.0) · MapLibre GL (BSD-3) · icoane Lucide (ISC) · AI: Google Gemini API.
