// References only. A versioned IQ Pages tree keeps the expected hashes stable.
const zoTree = "4LcW2nqZ3u8X1qpT7zqPkX8EwyT9meUsUnvVFMQr2yoCvvnMYCXWsWJT1wohpD9e5M5Qvj4Sj3sJvKWAjgRYrzHF";
export const guestCarts = {
  "pokemon-red": { name: "Pokémon Red", path: "roms/pokemon.b64.js", variable: "ROM_BASE64", hash: "5ca7ba01642a3b27b0cc0b5349b52792795b62d3ed977e98a09390659af96b7b" },
  "lsdj": { name: "LSDj", path: "roms/lsdj.b64.js", variable: "ROM_LSDJ_BASE64", hash: "f2cfee638b1f8f2d78ea10b1d07368bf39cf0a4b334660bc66114f180d5d3a77" },
};

export async function readGuestCart(id) {
  const entry = guestCarts[id];
  if (!entry) throw Error("Unknown cartridge.");
  const response = await fetch("https://gateway.iqlabs.dev/site/" + zoTree + "/" + entry.path, {signal: AbortSignal.timeout(20000)});
  if (!response.ok) throw Error("Could not read Zo’s cartridge from IQ Pages.");
  // Treat the wrapper as data. Never import or evaluate a cartridge as script.
  const expectedBytes = 1048576, encodedLength = 4 * Math.ceil(expectedBytes / 3);
  const reader = response.body.getReader(), pieces = [];
  let length = 0;
  for (;;) {
    const {value, done} = await reader.read(); if (done) break;
    length += value.length;
    if (length > encodedLength + 128) { await reader.cancel(); throw Error("Unexpected cartridge length."); }
    pieces.push(value);
  }
  const text = (await new Blob(pieces).text()).trim();
  const prefix = 'window.' + entry.variable + ' = "';
  if (!text.startsWith(prefix) || !text.endsWith('";')) throw Error("Unknown cartridge encoding.");
  const encoded = text.slice(prefix.length, -2);
  if (encoded.length !== encodedLength) throw Error("Incomplete cartridge.");
  const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  return new File([bytes], id + ".gb");
}
