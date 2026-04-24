# Geo Capture — By Otkaz

> **About:** Just helping you take down the Russian cheater.

Petit outil **pour le fun** : tu balances une capture ou une photo de paysage, Gemini devine pays / ville, tu peux ouvrir une carte Leaflet et bricoler des retours pour affiner la mémoire locale. Rien d’officiel, pas de promesse de perf — c’est un side project Electron autour de la géo visuelle façon GeoGuessr.

---

## Français

### C’est quoi ?

Une app **Electron** qui envoie l’image à **Google Gemini** (vision) et te sort un JSON lisible : pays, ville ou région, explication courte, confiance, alternatives. **Leaflet** pour jeter un œil sur la carte si tu veux.

### Pour lancer (si tu veux tester chez toi)

Il te faut [Node.js](https://nodejs.org/) et une clé [Google AI Studio](https://aistudio.google.com/apikey).

```bash
git clone <url-du-depot>.git
cd geo
copy .env.example .env   # Windows — macOS/Linux : cp .env.example .env
```

Mets ta clé dans `.env` (`GEMINI_API_KEY`). Si le modèle râle, regarde `GEMINI_MODEL` dans `.env.example`.

```bash
npm install
npm start
```

`postinstall` recopie Leaflet dans `renderer/vendor/`.

### En vrai

Glisse une image, clique analyser, lis le blabla. Tu peux valider / affiner pour que l’app se souvienne un peu de ce qui marchait pour toi (fichier côté données Electron — local, perso).

---

## English

### What is this?

A **for-fun** **Electron** toy: drop a screenshot or landscape photo, **Gemini** guesses country / city-ish stuff, **Leaflet** if you want a map, optional feedback to grow a tiny local memory. Visual geography vibes — don’t take it too seriously.

### Run it (if you’re bored)

You’ll want [Node.js](https://nodejs.org/) and a key from [Google AI Studio](https://aistudio.google.com/apikey).

```bash
git clone <your-repo-url>.git
cd geo
cp .env.example .env   # Windows: copy .env.example .env
```

Put your key in `.env` (`GEMINI_API_KEY`). If the model complains, tweak `GEMINI_MODEL` like in `.env.example`.

```bash
npm install
npm start
```

`postinstall` drops Leaflet files into `renderer/vendor/`.

### Actually using it

Drop a file, hit analyze, read the guess and alts. Validate / refine if you feel like training your local hint stash (Electron user data — yours only).
