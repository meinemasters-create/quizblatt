import { raeumeAuf } from './duell.mjs';

// Läuft wöchentlich und löscht Klassen-Duelle, die 12 Monate nicht mehr genutzt wurden.
export default async () => { console.log('Gelöschte Duelle:', await raeumeAuf()); };
export const config = { schedule: '@weekly' };
