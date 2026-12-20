#!/usr/bin/env node
/* =====================================================================
   PRUEFUNG DES BUNDLES
   ---------------------------------------------------------------------
   Faengt die Fehler ab, die man sonst erst nach dem App-Store-Upload
   bemerkt. Aufruf:  npm run pruefe
   ===================================================================== */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WURZEL = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(readFileSync(join(WURZEL, 'build.config.json'), 'utf8'));

let fehler = 0, warnungen = 0;
const ok = (s) => console.log('  ✓ ' + s);
const nok = (s) => { console.log('  ✗ ' + s); fehler++; };
const hm = (s) => { console.log('  ~ ' + s); warnungen++; };

const nurApp = process.argv[2];

for (const app of cfg.apps) {
  if (nurApp && app.id !== nurApp) continue;
  console.log(`\n── ${app.anzeigename}`);
  const www = join(WURZEL, 'apps', app.id, 'www');

  if (!existsSync(join(www, 'index.html'))) { nok('www/index.html fehlt — erst "npm run build" ausführen'); continue; }
  const html = readFileSync(join(www, 'index.html'), 'utf8');

  // Boot-Skript vorhanden und an erster Stelle?
  const posBoot = html.indexOf('fuchs-native.js');
  // 1.18: Das Konfig-Skript (window.FUCHS_CFG) gehoert zum Boot und zaehlt nicht als App-Code.
  const posErstesSkript = html.search(/<script(?![^>]*fuchs-native)[^>]*>(?!window\.FUCHS_CFG=)/i);
  if (posBoot === -1) nok('Boot-Skript nicht eingehängt');
  else if (posErstesSkript !== -1 && posErstesSkript < posBoot - 200) nok('Boot-Skript steht nicht vor dem App-Code');
  else ok('Boot-Skript an erster Stelle');

  if (!existsSync(join(www, 'fuchs-native.js'))) nok('fuchs-native.js fehlt im Bundle');
  else ok('fuchs-native.js im Bundle');

  // Paket-Marken (1.18): steckt wirklich die aktuelle Oberflaeche drin?
  // Am 24.08. ging eine Fassung in den Store, deren Quelle aelter war als der Server.
  const markenPruefen = (liste, text, wo) => {
    const eintraege = Object.entries(liste || {}).filter(([k]) => !k.startsWith('_'));
    if (!eintraege.length) return;
    const fehlt = eintraege.filter(([, m]) => !text.includes(m)).map(([k]) => k);
    if (fehlt.length) nok(`Marken fehlen in ${wo}: ${fehlt.join(', ')} — Quelle älter als der Server?`);
    else ok(`alle ${eintraege.length} Marken in ${wo}`);
  };
  markenPruefen(app.marken, html, 'index.html');
  if (existsSync(join(www, 'fuchs-native.js'))) markenPruefen(app.markenNative, readFileSync(join(www, 'fuchs-native.js'), 'utf8'), 'fuchs-native.js');
  // 1.19: Ausgebaute Teile duerfen nicht mehr im Paket stecken (z. B. die Face-ID-Sperre).
  const verbotenPruefen = (liste, text, wo) => {
    const eintraege = Object.entries(liste || {}).filter(([k]) => !k.startsWith('_'));
    if (!eintraege.length) return;
    const drin = eintraege.filter(([, m]) => text.includes(m)).map(([k]) => k);
    if (drin.length) nok(`Ausgebautes steckt noch in ${wo}: ${drin.join(', ')} — alte Quelle?`);
    else ok(`nichts Ausgebautes in ${wo} (${eintraege.length} geprüft)`);
  };
  verbotenPruefen(app.markenVerboten, html, 'index.html');   // 1.20
  if (existsSync(join(www, 'fuchs-native.js'))) verbotenPruefen(app.markenNativeVerboten, readFileSync(join(www, 'fuchs-native.js'), 'utf8'), 'fuchs-native.js');
  const cfgZeile = /window\.FUCHS_CFG=(\{[^<]*\});/.exec(html);
  if (cfgZeile) console.log('  · Android-Push (FCM): ' + (JSON.parse(cfgZeile[1]).androidPush ? 'AN' : 'aus'));

  // Verweise auf den Server, die lokal nicht auflösbar sind
  const bilder = [...html.matchAll(/(?:src|href)=["'](\/app\/[^"']+)["']/gi)].map(m => m[1]);
  if (bilder.length) hm(`${bilder.length} Verweis(e) auf /app/… im HTML: ${[...new Set(bilder)].slice(0, 5).join(', ')}`);
  else ok('keine unaufgelösten /app/-Verweise');

  // Manifest darf nicht mehr referenziert sein
  if (/rel=["']manifest["']/i.test(html)) hm('Manifest-Verweis noch vorhanden (erzeugt 404 beim Start)');
  else ok('kein Manifest-Verweis');

  // Alle lokal referenzierten Dateien vorhanden?
  const dateien = new Set(readdirSync(www));
  const lokal = [...html.matchAll(/(?:src|href)=["'](?!https?:|data:|\/|#|tel:|mailto:)([^"']+)["']/gi)]
    .map(m => m[1])
    .filter(d => !d.includes('${'));   // JS-Template-Literale sind zur Laufzeit gefüllt
  const fehlend = [...new Set(lokal)].filter(d => !dateien.has(d.split('?')[0]));
  if (fehlend.length) nok('fehlende Dateien im Bundle: ' + fehlend.join(', '));
  else ok(`alle ${new Set(lokal).size} lokalen Verweise vorhanden`);

  // Externe Abhängigkeiten sichtbar machen (Apple fragt danach)
  const extern = [...new Set([...html.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map(m => m[1]))]
    .filter(h => h !== 'app.fahrsyn.de');
  if (extern.length) console.log('  · externe Hosts: ' + extern.join(', '));

  // Capacitor-Konfiguration
  const konf = join(WURZEL, 'apps', app.id, 'capacitor.config.json');
  if (!existsSync(konf)) { nok('capacitor.config.json fehlt'); continue; }
  const k = JSON.parse(readFileSync(konf, 'utf8'));
  if (k.appId !== app.appId) nok(`appId weicht ab: ${k.appId} statt ${app.appId}`);
  else ok('appId stimmt: ' + k.appId);
  if (k.server && k.server.url) nok('server.url gesetzt — das ist der Fall, den Apple nach 4.2 ablehnt');
  else ok('kein server.url (Inhalte werden lokal gebündelt)');
}

console.log('');
if (fehler) { console.log(`${fehler} Fehler, ${warnungen} Hinweis(e).`); process.exitCode = 1; }
else console.log(`Keine Fehler, ${warnungen} Hinweis(e).`);
