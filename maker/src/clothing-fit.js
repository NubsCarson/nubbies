// Some knit hems end above the waistband. The light band in between belongs
// to the starter tank baked into the body. Fit the existing waistband up to
// the hem, keeping the garment and arm pixels in their authored positions.
function fitWaistband(layers, top) {
  const bottom = layers.get('Bottoms');
  if (!bottom) return;
  const box = [470, 960, 396, 142];
  const width = box[2], height = box[3];
  const shirt = top.getContext('2d').getImageData(...box).data;
  const body = layers.get('Hand / limb').getContext('2d').getImageData(...box).data;
  const context = bottom.getContext('2d');
  const patch = context.getImageData(...box);
  const original = patch.data;
  for (let x = 0; x < width; x++) {
    const at = y => 4 * (y * width + x);
    let hem = height - 1;
    while (hem > 0 && shirt[at(hem) + 3] < 128) hem--;
    if (!hem || hem >= height - 30) continue;
    let waist = hem;
    while (waist < height && original[at(waist) + 3] < 240) waist++;
    const gap = waist - hem;
    if (gap < 1 || gap > 40 || waist + 26 >= height) continue;
    const mid = at(hem + Math.floor(gap / 2));
    if (body[mid + 3] < 180 || Math.abs(body[mid] - body[mid + 2]) > 20 || body[mid] < 100) continue;
    const depth = 26;
    // Read from lower rows while writing top to bottom so the source bytes
    // are still intact. Leave the fly, pockets and the lower legs in place.
    const start = hem - 1;
    for (let y = start; y < waist + depth; y++) {
      const source = at(waist + Math.floor((y - start) * depth / (gap + depth + 1)));
      patch.data.copyWithin(at(y), source, source + 4);
    }
  }
  context.putImageData(patch, box[0], box[1]);
}

// The two printed source tees use the short-sleeve blank's coordinate system.
// Its arm-specific body and foreground cutouts are already in the art catalog.
const sourcePrints = new Set(['solana-source-tee', 'iq-source-tee']);
const sleeveFamilies = new Set(['plain-cream-tee', 'bubblegum-shirt', 'owner-tribal-tennis-polo']);

export function sleeveProfile(model, choices, rows) {
  const garment = model.library.groups.Clothing.find(item => item.id === choices.Clothing);
  const printed = sourcePrints.has(garment.id);
  const family = printed ? 'plain-cream-tee' : garment.sourceTemplateId ?? garment.id;
  if (!sleeveFamilies.has(family)) return null;
  const template = model.library.groups.Clothing.find(item => item.id === family);
  const fit = model.rig.clothingArmFits?.[choices.Character]?.[family];
  if (!fit) return null;
  if (printed) {
    for (const [layer, file] of [['Hand / limb', fit.body], ['Hand foreground', fit.foreground]]) {
      const row = rows.find(item => item.name === layer);
      if (row) row.asset.file = template.armMatteByFile?.[file] ?? file ?? null;
    }
  }
  return { blank: fit.file ?? template.file, printed };
}

// Preserve the original print at its authored coordinates. Fill only pixels
// that lie inside the fitted blank but outside the original ink (cuff edges,
// pinholes and the neck). Use the blank's fabric shading and antialiased edge.
function fitPrint(print, blank) {
  const bounds = [410, 570, 455, 495];
  const width = bounds[2], height = bounds[3];
  const context = print.getContext('2d');
  const pixels = context.getImageData(...bounds);
  const ink = new Uint8ClampedArray(pixels.data);
  const fabric = blank.getContext('2d').getImageData(...bounds).data;
  const nearest = new Int16Array(width);
  for (let y = 0; y < height; y++) {
    const start = y * width * 4;
    let left = -1;
    for (let x = 0; x < width; x++) {
      if (ink[start + x * 4 + 3] >= 80) left = x;
      nearest[x] = left;
    }
    let right = -1;
    for (let x = width - 1; x >= 0; x--) {
      const i = start + x * 4;
      if (ink[i + 3] >= 80) right = x;
      left = nearest[x];
      const fromX = left < 0 || (right >= 0 && right - x < x - left) ? right : left;
      const from = fromX < 0 ? i : start + fromX * 4;
      const light = Math.min(1.08, (fabric[i] * .3 + fabric[i + 1] * .59 + fabric[i + 2] * .11) / 205);
      for (let channel = 0; channel < 3; channel++) pixels.data[i + channel] = ink[from + channel] * light;
      pixels.data[i + 3] = fabric[i + 3];
    }
  }
  context.putImageData(pixels, bounds[0], bounds[1]);
}

function maskSleeves(foreground, blank, shirt) {
  if (!foreground) return;
  const arm = foreground.getContext('2d');
  arm.save();
  arm.globalCompositeOperation = 'destination-out';
  // Isolate the two sleeve openings. Farther down the torso a bent forearm
  // or a hand can legitimately overlap the front of the shirt.
  for (const [x, width] of [[410, 149], [781, 86]]) {
    const cuff = new OffscreenCanvas(width, 195);
    const mask = cuff.getContext('2d');
    mask.drawImage(blank, x, 585, width, 195, 0, 0, width, 195);
    mask.globalCompositeOperation = 'destination-in';
    mask.drawImage(shirt, x, 585, width, 195, 0, 0, width, 195);
    arm.drawImage(cuff, x, 585);
  }
  arm.restore();
}

function fitCape(top, collar) {
  // Separate the striped collar from the flat strip of drape baked into
  // the same layer. Follow the bottom stripe in each column of the artwork.
  const bounds = [445, 600, 390, 145];
  const width = bounds[2], height = bounds[3];
  const context = collar.getContext('2d');
  const front = context.getImageData(...bounds);
  const under = new ImageData(width, height);
  const edges = new Int16Array(width).fill(-1);
  for (let x = 0; x < width; x++) {
    let end = -1, stripe = -1;
    for (let y = 0; y < height; y++) {
      const i = (y * width + x) * 4;
      const r = front.data[i], g = front.data[i + 1], b = front.data[i + 2];
      if (front.data[i + 3] > 32) end = y;
      if (front.data[i + 3] > 128 && r > 155 && g > 145 && r - b > 11) stripe = y;
    }
    // At the free tips the ink silhouette itself defines the lower edge.
    // A narrow column can miss both cream stripes as they taper at the end.
    if (end >= 0 && end < 90) edges[x] = stripe < 0 ? end : Math.min(end, stripe + 16);
    else if (stripe >= 0) edges[x] = stripe + 16;
  }
  for (let x = 0; x < width; x++) {
    // Median across neighboring columns keeps a single pale speck from
    // leaving a vertical thread of cloth across an exposed arm.
    const neighbors = Array.from(edges.subarray(Math.max(0, x - 5), x + 6))
      .filter(y => y >= 0).sort((a, b) => a - b);
    if (!neighbors.length) continue;
    const hem = Math.max(neighbors[Math.floor(neighbors.length / 2)] + 1,
      x >= 224 && x <= 264 ? 123 : 0);
    for (let y = hem; y < height; y++) {
      const i = (y * width + x) * 4;
      under.data.set(front.data.subarray(i, i + 4), i);
      front.data[i + 3] = 0;
    }
  }
  const cloth = new OffscreenCanvas(width, height);
  cloth.getContext('2d').putImageData(under, 0, 0);
  top.getContext('2d').drawImage(cloth, bounds[0], bounds[1]);
  context.putImageData(front, bounds[0], bounds[1]);
}

// Measured on the authored clothing layers. Each point is [x, top, bottom]
// in source pixels. Trace both edges of the baked skin below each cuff.
const bakedCuffs = {
  'valley-knit': [
    [[422, 742, 747], [426, 740, 747], [442, 738, 755], [458, 742, 761], [462, 743, 764],
     [486, 757, 775], [494, 765, 778], [500, 773, 781]],
    [[792, 772, 777], [800, 767, 788], [832, 744, 765], [840, 740, 760], [848, 751, 756]],
  ],
  'milady-prep': [
    [[433, 747, 750], [445, 725, 756], [449, 725, 758], [473, 732, 769], [497, 744, 779],
     [505, 750, 782], [509, 754, 774], [513, 758, 761]],
    [[800, 746, 786], [820, 735, 774], [836, 727, 762], [840, 730, 760], [848, 743, 754],
     [853, 748, 751]],
  ],
  'dream-knit': [
    [[426, 745, 748], [430, 740, 750], [434, 730, 752], [438, 728, 754], [446, 730, 758],
     [478, 745, 772], [502, 763, 783], [506, 766, 781], [510, 770, 773]],
    [[789, 799, 805], [793, 766, 808], [797, 761, 812], [801, 758, 815], [805, 755, 786],
     [821, 744, 775], [841, 734, 761], [845, 735, 758], [853, 747, 752], [855, 749, 752]],
  ],
  'seal-knit': [
    [[427, 745, 748], [431, 737, 750], [439, 733, 754], [455, 734, 761], [467, 737, 767],
     [491, 749, 778], [503, 759, 783], [507, 764, 785], [511, 770, 776], [512, 770, 776]],
    [[784, 785, 798], [788, 771, 803], [792, 767, 791], [800, 760, 789], [832, 740, 766],
     [844, 736, 758], [848, 739, 755], [852, 746, 752], [855, 746, 749]],
  ],
  'camp-knit': [
    [[424, 741, 747], [436, 741, 753], [456, 748, 762], [484, 763, 775], [502, 779, 782]],
    [[790, 791, 803], [794, 769, 807], [798, 766, 811], [802, 763, 787], [810, 757, 782],
     [846, 739, 756], [853, 748, 752]],
  ],
  'terminal-knit': [
    [[431, 747, 751], [439, 737, 754], [443, 728, 756], [451, 726, 760], [475, 733, 772],
     [491, 742, 779], [503, 752, 784], [507, 756, 782], [514, 763, 768]],
    [[796, 793, 808], [800, 777, 811], [804, 775, 786], [808, 773, 785], [824, 763, 773],
     [840, 750, 762], [844, 745, 759], [848, 744, 756], [852, 750, 753], [853, 750, 753]],
  ],
  'bunny-knit': [
    [[428, 746, 749], [432, 740, 751], [436, 738, 753], [448, 738, 758], [464, 742, 765],
     [488, 754, 776], [504, 768, 784], [508, 773, 776]],
    [[798, 785, 789], [802, 773, 787], [846, 748, 756], [853, 749, 752]],
  ],
  'solana-knit': [
    [[426, 745, 749], [446, 746, 758], [466, 752, 767], [490, 764, 778], [506, 777, 785],
     [508, 778, 783]],
    [[790, 799, 802], [794, 776, 808], [798, 774, 812], [802, 771, 788], [826, 759, 771],
     [846, 753, 757], [851, 752, 755]],
  ],
  'banana-knit': [
    [[433, 750, 754], [441, 739, 757], [449, 738, 761], [461, 742, 767], [485, 755, 778],
     [497, 765, 784], [505, 774, 788], [509, 779, 785]],
    [[801, 788, 791], [805, 783, 790], [817, 777, 780], [832, 767, 771]],
  ],
  'woodland-knit': [
    [[429, 746, 749], [437, 746, 752], [461, 752, 763], [477, 758, 770], [497, 769, 780],
     [505, 776, 783], [508, 778, 781]],
    [[789, 775, 780], [793, 772, 787], [797, 769, 804], [801, 767, 786], [825, 754, 770],
     [845, 748, 756], [851, 750, 753]],
  ],
  'trainer-knit': [
    [[440, 751, 754], [456, 755, 761], [487, 772, 775]],
    [[784, 793, 797], [796, 782, 809], [800, 778, 811], [804, 775, 785], [828, 757, 768],
     [844, 749, 756], [848, 748, 753], [852, 750, 753]],
  ],
  'eliza-knit': [
    [[429, 746, 749], [433, 745, 750], [461, 754, 763], [489, 768, 776], [503, 778, 781]],
    [[793, 771, 777], [797, 769, 787], [801, 768, 786], [833, 756, 764], [845, 749, 756],
     [851, 750, 753]],
  ],
  'iq-knit': [
    [[437, 750, 753], [449, 752, 758], [473, 761, 769], [493, 772, 778], [501, 777, 780]],
    [[785, 783, 792], [789, 782, 797], [793, 782, 789], [797, 776, 787], [801, 773, 786],
     [817, 764, 776], [846, 753, 756]],
  ],
  'classic-stripe-knit': [
    [[432, 749, 752], [436, 747, 754], [448, 750, 760], [472, 762, 772], [496, 780, 784],
     [499, 781, 784]],
    [[797, 790, 810], [799, 788, 814], [804, 788, 814]],
  ],
  'milady-gyaru': [
    [[507, 768, 783], [517, 743, 770], [528, 716, 754], [537, 707, 733]],
    [[796, 738, 754], [800, 723, 754], [807, 712, 751]],
  ],
};

function cutBakedCuffs(top, cuffs, layers) {
  const context = top.getContext('2d');
  context.save();
  context.globalCompositeOperation = 'destination-out';
  for (const edge of cuffs) {
    const left = edge[0][0], right = edge.at(-1)[0];
    const upper = Math.min(...edge.map(point => point[1]));
    const lower = Math.max(...edge.map(point => point[2]));
    const width = right - left + 1;
    const pixels = context.getImageData(left, upper, width, lower - upper + 1).data;
    // Some arm-specific assets already have a clean cuff. Check the interior
    // of this exact strip before clearing it so we keep their fitted fabric.
    let skin = 0;
    for (const [x, y1, y2] of edge) {
      const row = Math.floor((y1 + y2) / 2) - upper;
      const index = (row * width + x - left) * 4;
      const r = pixels[index], g = pixels[index + 1], b = pixels[index + 2];
      if (pixels[index + 3] > 120 && r > 152 && r - g > 23 && r - g < 94 && g - b > 10 && g - b < 66) skin++;
    }
    if (skin < 2) continue;
    const outline = new Path2D();
    outline.moveTo(left, edge[0][1]);
    for (const [x, y] of edge.slice(1)) outline.lineTo(x, y);
    for (let i = edge.length - 1; i >= 0; i--) outline.lineTo(edge[i][0], edge[i][2]);
    outline.closePath();
    context.fill(outline);

    clearStarterTank(layers, outline, left, upper, width, lower - upper + 1);
  }
  context.restore();
}

// Clear fragments of the baked gray tank from a local cutout while
// retaining warm skin pixels and the original arm contour.
function clearStarterTank(layers, outline, left, top, width, height) {
  const mask = new OffscreenCanvas(width, height).getContext('2d');
  mask.translate(-left, -top);
  mask.fill(outline);
  const coverage = mask.getImageData(0, 0, width, height).data;
  for (const name of ['Base', 'Hand / limb']) {
    const body = layers.get(name)?.getContext('2d');
    if (!body) continue;
    const patch = body.getImageData(left, top, width, height);
    for (let i = 0; i < coverage.length; i += 4) {
      const [r, g, b] = [patch.data[i], patch.data[i + 1], patch.data[i + 2]];
      const channelSpread = Math.max(r, g, b) - Math.min(r, g, b);
      // The antialiased tank edges pick up a little of the skin color.
      if (coverage[i + 3] && r > 100 && (channelSpread < 22 || (r < 225 && channelSpread < 32))) {
        patch.data[i + 3] *= 1 - coverage[i + 3] / 255;
      }
    }
    body.putImageData(patch, left, top);
  }
}

// Follow the authored side seam through the lower hem. These source tops
// retain a pale strip of their blank template outside that contour.
const templateEdges = {
  'paldea-naranja-shirt': [
    [805, 796], [763, 804], [749, 820], [745, 840], [741, 860], [747, 880],
    [749, 900], [757, 920], [768, 940], [776, 960], [784, 980], [792, 1000],
    [796, 1012], [790, 1018], [776, 1025], [764, 1030], [745, 1036],
    [728, 1040], [714, 1047],
  ],
  'busan-commuter-shirt': [
    [806, 787], [787, 796], [782, 806], [778, 820], [774, 840], [770, 860],
    [776, 880], [774, 900], [783, 920], [784, 940], [794, 960], [801, 980],
    [807, 1001], [806, 1009], [795, 1018], [783, 1025], [773, 1030],
    [753, 1038], [730, 1047],
  ],
  'miku-v6-gray-vest': [
    [800, 800], [798, 820], [793, 840], [790, 860], [793, 880], [799, 900],
    [808, 920], [820, 940], [829, 960], [837, 980], [838, 991], [844, 996],
  ],
};

export function cleanTemplateEdge(layers, clothing) {
  if (clothing === 'hanbok-wrap-vest') {
    fitHanbokRearCollar(layers);
    return;
  }
  const edge = templateEdges[clothing];
  if (!edge) return;
  const top = layers.get('Clothing').getContext('2d');
  const outline = new Path2D();
  const firstY = edge[0][1], lastY = edge.at(-1)[1];
  outline.moveTo(...edge[0]);
  for (const [x, y] of edge.slice(1)) outline.lineTo(x, y);
  outline.lineTo(880, lastY);
  outline.lineTo(880, firstY);
  outline.closePath();
  top.save();
  top.globalCompositeOperation = 'destination-out';
  top.fill(outline);
  top.restore();
  const left = Math.min(...edge.map(([x]) => x));
  clearStarterTank(layers, outline, left, firstY, 880-left, lastY-firstY+1);
}

// Clear the rear collar panels where they overlap the neck, preserving the
// lighter fabric of the crossing collar.
function fitHanbokRearCollar(layers) {
  const shirt = layers.get('Clothing').getContext('2d');
  const body = layers.get('Base').getContext('2d');
  for (const bounds of [[582, 557, 34, 40], [672, 565, 76, 53]]) {
    const cloth = shirt.getImageData(...bounds);
    const neck = body.getImageData(...bounds).data;
    for (let i = 0; i < cloth.data.length; i += 4) {
      const [r, g, b] = [cloth.data[i], cloth.data[i + 1], cloth.data[i + 2]];
      const gray = Math.max(r, g, b) - Math.min(r, g, b) < 34;
      if (gray && r < 195 && neck[i] - neck[i + 2] > 30) {
        cloth.data[i + 3] *= 1 - neck[i + 3] / 255;
      }
    }
    shirt.putImageData(cloth, bounds[0], bounds[1]);
  }
}

function cutFishingVestArms(vest) {
  // The original vest art includes skin beyond both armholes. Trace the
  // binding and pocket edges in its native coordinate space. The body and
  // foreground layers supply the arms for the selected pose.
  const context = vest.getContext('2d');
  context.save();
  context.globalCompositeOperation = 'destination-out';
  context.beginPath();
  context.moveTo(0, 611);
  context.lineTo(507, 611);
  context.bezierCurveTo(500, 616, 503, 619, 506, 624);
  context.bezierCurveTo(519, 638, 526, 653, 527, 682);
  context.bezierCurveTo(534, 721, 529, 756, 512, 780);
  context.bezierCurveTo(508, 784, 504, 787, 499, 788);
  context.lineTo(509, 847);
  context.lineTo(0, 847);
  context.closePath();
  context.moveTo(765, 620);
  context.bezierCurveTo(781, 638, 796, 691, 803, 728);
  context.bezierCurveTo(812, 746, 820, 766, 802, 775);
  context.lineTo(809, 849);
  context.lineTo(vest.width, 849);
  context.lineTo(vest.width, 620);
  context.closePath();
  context.fill();
  context.restore();
}

export function fitClothingLayers(layers, clothing, profile, blank) {
  const top = layers.get('Clothing');
  if (!top) return;
  if (clothing.endsWith('-knit') || clothing === 'sailor-cape') fitWaistband(layers, top);
  if (clothing === 'fishing-vest') cutFishingVestArms(top);
  const cuffs = bakedCuffs[clothing];
  if (cuffs) cutBakedCuffs(top, cuffs, layers);
  if (profile) {
    if (profile.printed) fitPrint(top, blank);
    maskSleeves(layers.get('Hand foreground'), blank, top);
  }
  if (clothing === 'sailor-cape' && layers.has('Hand foreground')) {
    fitCape(top, layers.get('Collar foreground'));
  }
}
