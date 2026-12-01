const beaniesWithLooseTuft = new Set([
  "navy-beanie", "banana-beanie", "chicken-beanie", "charcoal-beanie",
  "iq-source-beanie", "junimo-leaf-beanie", "blue-chicken-pom", "sappy-earflap",
  "iq-fisherman", "nubcat-slouch", "nubcat-mint", "milady-bell-knit",
  "degen-checker", "solana-gradient-cuff", "banana-pom", "mango-earflap",
  "iq-operator-beanie", "pink-nubcat-bow-beanie", "newjeans-bunini-knit",
  "illit-dream-bow-knit", "q-crt-knit", "monster-green-cuff-beanie",
  "eliza-orange-knit", "mint-mascot-knit", "green-crt-mascot-knit",
  "shadow-hedgehog-knit", "claude-terracotta-knit", "linux-tux-knit",
  "nubcat-pastel-split-knit", "dogwifhat-original-knit", "ponke-monkey-knit",
  "phantom-ghost-knit", "jupiter-orbit-knit", "pyth-violet-knit",
  "orca-whale-knit", "thronglet-yellow-knit",
]);

export const crewCap = "mcdonalds-crew-cap";

export function headwearFit({ Headwear, Hair }) {
  if (Headwear === "chillhouse-cottage-cap") return "crown";
  if ((Headwear === "durag" || Headwear === "red-reference-durag") && Hair === "propaganda-bob") return "durag-bob";
  if (Hair === "brown-loose-tuft" && beaniesWithLooseTuft.has(Headwear)) return "loose-tuft";
}

export const headwearMaskHeight = 500; // The registered headwear fits within these rows.

// These pieces sit around the hairstyle or carry their own hair silhouette.
const independentHeadwear = new Set(["bare", "oot-cap-hair", "milady-cat-earmuffs", "number-k-stocking", "scream-ghostface-mask"]);
const skinTrimHats = new Set(["fried-egg-hat", "ufo-hat"]);
const rockfishCap = "illit-rockfish-cap";

export function isCrownCovering(headwear) {
  return !independentHeadwear.has(headwear);
}

export function alignHeadwear(alpha, width, headwear) {
  const isCrewCap = headwear === crewCap;
  if (headwear !== rockfishCap && !isCrewCap) return false;
  const source = new Uint8ClampedArray(alpha);
  const billAnchor = 875;
  const crownSeam = 254;
  const height = headwearMaskHeight;
  // Hold the front of the bill and bring the rear of the crown toward the head.
  for (let x = 0; x < width; x++) {
    const sourceX = isCrewCap ? x : Math.round(billAnchor + (x - billAnchor) / .925);
    if (sourceX < 0 || sourceX >= width) continue;
    const rise = .045 * (sourceX - billAnchor);
    const riseInPixels = Math.floor(rise);
    const riseFraction = rise - riseInPixels;
    for (let y = 0; y < height; y++) {
      // Give the crew cap a lower crown while preserving the bill and piping.
      const crewY = isCrewCap ? y + Math.min(0, y - crownSeam) * .13 : 0;
      const top = isCrewCap ? Math.floor(crewY) : y + riseInPixels;
      const fraction = isCrewCap ? crewY - top : riseFraction;
      const target = (y * width + x) * 4;
      const index = (top * width + sourceX) * 4;
      const below = index + width * 4;
      const upperAlpha = top >= 0 && top < height ? source[index + 3] * (1 - fraction) : 0;
      const lowerAlpha = top + 1 >= 0 && top + 1 < height ? source[below + 3] * fraction : 0;
      const opacity = upperAlpha + lowerAlpha;
      alpha[target + 3] = Math.round(opacity);
      if (upperAlpha && lowerAlpha) {
        for (let channel = 0; channel < 3; channel++) {
          alpha[target + channel] = Math.round((source[index + channel] * upperAlpha + source[below + channel] * lowerAlpha) / opacity);
        }
      } else if (opacity) {
        const sample = upperAlpha ? index : below;
        alpha.set(source.subarray(sample, sample + 3), target);
      }
    }
  }
  return true;
}

const wideTwinTails = new Set(["miku-turquoise-twin-tails", "miku-brown-twin-tails", "turquoise-twin-tails-revision"]);

export function tuckHairAtBrim(layers, hat, mask, width, hair, headwear) {
  const wide = wideTwinTails.has(hair);
  // The shallow crew cap seats farther out at the near temple. Anchor the
  // tuck there so a bob still covers the skin at the side of the head.
  const nearTemple = headwear === crewCap ? 390 : 412;
  if (!wide) {
    // Refit the sides only when the matte would cut a visible lock.
    let exposed = 0;
    for (let y = 205; y < 478 && exposed < 28; y += 3) {
      for (let x = 270; x < 1015 && exposed < 28; x += 3) {
        if (x >= nearTemple && x <= 850) continue;
        const offset = (y * width + x) * 4 + 3;
        if (mask[offset] >= 192 && hat[offset] < 96 && layers.some(layer => layer[offset] > 128)) exposed++;
      }
    }
    if (exposed < 28) return false;
  }
  const heldRows = wide ? 365 : 325;
  const lastRow = wide ? 750 : 615;
  const tuckedScale = wide ? .34 : .64;
  const row = new Uint8ClampedArray(width * 4);
  for (const alpha of layers) {
    for (let y = 0; y < lastRow; y++) {
      const offset = y * row.length;
      row.set(alpha.subarray(offset, offset + row.length));
      const t = Math.max(0, (y - heldRows) / (lastRow - heldRows));
      const scale = tuckedScale + (1 - tuckedScale) * t * t * (3 - 2 * t);
      for (let x = 0; x < width; x++) {
        if (x >= nearTemple && x <= 850) continue;
        const pivot = x < nearTemple ? nearTemple : 850;
        const source = Math.round(pivot + (x - pivot) / scale);
        const from = source * 4;
        const at = offset + x * 4;
        if (source < 0 || source >= width) alpha[at + 3] = 0;
        else alpha.set(row.subarray(from, from + 4), at);
      }
    }
  }
  return true;
}

// Two legacy sprites include the donor forehead below the painted brim.
export function trimHeadwearSkin(alpha, width, headwear) {
  if (!skinTrimHats.has(headwear)) return false;
  const limits = new Uint16Array(width);
  for (let x = 375; x < 891; x++) {
    for (let y = 236; y < 390; y++) {
      const index = (y * width + x) * 4;
      if (alpha[index + 3] < 96) continue;
      const red = alpha[index] - alpha[index + 1];
      const peach = alpha[index + 1] - alpha[index + 2];
      if (red >= 39 && peach >= 22) {
        limits[x] = y;
        break;
      }
    }
  }
  let trimmed = false;
  for (let x = 375; x < 891; x++) {
    if (!limits[x]) continue;
    // Start the feather one pixel inside the dark line where it meets skin.
    const y0 = limits[x] - 1;
    for (let y = y0; y < 390; y++) {
      const index = (y * width + x) * 4 + 3;
      alpha[index] = y === y0 ? Math.min(140, alpha[index]) : 0;
    }
    trimmed = true;
  }
  return trimmed;
}

export function crownTuckMask(alpha, width, forSideFit = false) {
  const height = headwearMaskHeight;
  const brim = new Int16Array(width).fill(-1);
  let left = width, right = -1;
  for (let x = 0; x < width; x++) {
    let first = -1, solid = 0;
    for (let y = 0; y < 440; y++) {
      if (alpha[(y * width + x) * 4 + 3] < 192) continue;
      if (first === -1) first = y;
      solid++;
      brim[x] = y;
    }
    if (solid < 10 || first > 360) {
      brim[x] = -1;
      continue;
    }
    left = Math.min(left, x);
    right = x;
  }
  const mask = new Uint8ClampedArray(width * height * 4);
  if (right < left) return mask;
  const fromLeft = Math.min(left + 30, right);
  const fromRight = Math.max(right - 23, left);
  for (let x = 0; x < width; x++) {
    let cutoff = brim[x] - 5;
    // Under a measured brim, hair can meet the fabric. Extrapolating into
    // those columns cuts a diagonal notch and exposes the scalp underneath.
    if (forSideFit ? (x < fromLeft || x > fromRight) : (x < left || x > right)) {
      const anchor = x < fromLeft ? fromLeft : fromRight;
      const projected = brim[anchor] + Math.abs(anchor - x) * .48;
      cutoff = Math.max(cutoff, Math.min(482, projected));
    }
    for (let y = 0; y < Math.min(cutoff + 4, height); y++) {
      mask[(y * width + x) * 4 + 3] = Math.max(0, Math.min(255, (cutoff + 4 - y) * 64));
    }
  }
  return mask;
}

export function headwearMask(alpha, width, fit) {
  const height = headwearMaskHeight;
  if (fit === "durag-bob") {
    const left = new Int16Array(height).fill(width);
    const right = new Int16Array(height).fill(-1);
    let crownRight = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (alpha[(y * width + x) * 4 + 3] < 192) continue;
        if (left[y] === width) left[y] = x;
        right[y] = x;
      }
      crownRight = Math.max(crownRight, right[y]);
    }
    const pixels = new Uint8ClampedArray(width * height * 4);
    if (crownRight < 0) return pixels;
    for (let y = 0; y < height; y++) {
      // Trace the sides of the wrapped crown. The bob can fan out again
      // below the knot, where it belongs behind the loose ties.
      const knotEdge = left[y] + 4 - Math.max(0, y - 446) * .65;
      const rightEdge = (y < 285 && right[y] >= 0 ? right[y] : crownRight) - 3;
      for (let x = 0; x < width; x++) {
        const mask = x < 450 ? knotEdge - x : x > 825 ? x - rightEdge : 0;
        pixels[(y * width + x) * 4 + 3] = Math.max(0, Math.min(255, mask * 64));
      }
    }
    return pixels;
  }
  const top = new Int16Array(width).fill(-1);
  const bottom = new Int16Array(width).fill(-1);
  let left = width, right = -1;
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      if (alpha[(y * width + x) * 4 + 3] < 192) continue;
      if (top[x] < 0) top[x] = y;
      bottom[x] = y;
      left = Math.min(left, x);
      right = x;
    }
  }
  const pixels = new Uint8ClampedArray(width * height * 4);
  if (right < left) return pixels;

  const cuff = Math.min(left + 12, right);
  for (let x = 0; x < width; x++) {
    let edge;
    if (fit === "loose-tuft") {
      // The tuft belongs under the cuff. Join at the opaque part of the cuff
      // so the crop stays hidden and the fringe below the brim stays visible.
      if (x <= cuff) edge = bottom[cuff];
      else if (x < (left + right) / 2 && top[x] >= 0) edge = top[x] + 2;
      else continue;
    } else if (fit === "crown") {
      if (top[x] < 0) continue;
      edge = top[x] + 1;
    }
    for (let y = 0; y < Math.min(edge, height); y++) {
      pixels[(y * width + x) * 4 + 3] = Math.min(255, (edge - y) * 127);
    }
  }
  return pixels;
}

// Fit the registered headwear and the overlapping avatar layers.
export const headSilhouetteHeight = 650;

export function headSilhouetteMask(base, width) {
  const silhouette = new Uint8ClampedArray(base.length);
  for (let y = 0; y < headSilhouetteHeight; y++) {
    const row = y * width * 4;
    let first = 320, last = 959;
    while (first < last && base[row + first * 4 + 3] < 128) first++;
    while (last > first && base[row + last * 4 + 3] < 128) last--;
    if (first >= last) continue;
    // Expression art fills eye sockets cut out of Base. Clip it to the outer
    // face contour without masking the interior where it replaces those pixels.
    for (let x = first - 2; x <= last + 2; x++) {
      const alpha = row + x * 4 + 3;
      silhouette[alpha] = x > first && x < last ? 255 : base[alpha];
    }
  }
  return silhouette;
}

export function fitHeadwearLayers(layers, choices) {
  const fit = headwearFit(choices);
  const hat = layers.get("Headwear");
  const tuckCrown = layers.has("Hair") && isCrownCovering(choices.Headwear);
  if (!hat) return;
  const width = hat.width, height = headwearMaskHeight;
  if (choices.Headwear === crewCap && layers.has("Expression") && layers.has("Base")) {
    const base = layers.get("Base").getContext("2d").getImageData(0, 0, width, headSilhouetteHeight);
    const silhouette = new OffscreenCanvas(width, headSilhouetteHeight);
    silhouette.getContext("2d").putImageData(
      new ImageData(headSilhouetteMask(base.data, width), width, headSilhouetteHeight), 0, 0
    );
    const expression = layers.get("Expression").getContext("2d");
    expression.save();
    expression.globalCompositeOperation = "destination-in";
    expression.drawImage(silhouette, 0, 0);
    expression.restore();
  }
  if (!fit && !tuckCrown && !skinTrimHats.has(choices.Headwear) && choices.Headwear !== rockfishCap && choices.Headwear !== crewCap) return;
  const hatContext = hat.getContext("2d");
  const hatPixels = hatContext.getImageData(0, 0, width, height);
  const alpha = hatPixels.data;
  const aligned = choices.Headwear !== crewCap && alignHeadwear(alpha, width, choices.Headwear);
  if (trimHeadwearSkin(alpha, width, choices.Headwear) || aligned) hatContext.putImageData(hatPixels, 0, 0);
  if (!fit && !tuckCrown) return;
  const mask = new OffscreenCanvas(width, height);
  function remove(layer) {
    if (!layer) return;
    const layerContext = layer.getContext("2d");
    layerContext.save();
    layerContext.globalCompositeOperation = "destination-out";
    layerContext.drawImage(mask, 0, 0);
    layerContext.restore();
  }
  if (fit) {
    mask.getContext("2d").putImageData(new ImageData(headwearMask(alpha, width, fit), width, height), 0, 0);
    for (const group of fit === "crown" ? ["Base", "Expression"] : ["Hair"]) remove(layers.get(group));
  }
  if (tuckCrown) {
    const crown = crownTuckMask(alpha, width);
    const hairContext = layers.get("Hair").getContext("2d");
    const hairPixels = hairContext.getImageData(0, 0, width, 750);
    const sideFit = choices.Headwear === crewCap ? crown : crownTuckMask(alpha, width, true);
    if (tuckHairAtBrim([hairPixels.data], alpha, sideFit, width, choices.Hair, choices.Headwear)) {
      hairContext.putImageData(hairPixels, 0, 0);
    }
    mask.getContext("2d").putImageData(new ImageData(crown, width, height), 0, 0);
    remove(layers.get("Hair"));
  }
}
