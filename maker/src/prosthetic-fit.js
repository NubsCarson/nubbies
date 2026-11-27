// Two fitted copies of the cloud-patterned hand contain a detached sliver
// from the source illustration. These bounds surround just the sliver.
const strayFragments = {
  'traits/layers/f6c393efd539c0521e943c2715f166e815c997b325fc6baab6a067ace4c6b414.png': [507, 990, 21, 62],
  'traits/layers/5bb158442c1c08aaca04fbbe6d851f03aa4b6614278c05fb61e62f61ae49ee8c.png': [481, 1010, 20, 42],
};

// The two endpoints of each painted socket opening, in native artwork coordinates.
const rimByFile = {
  'traits/layers/f7bc1c9218c61dfc90947a0654b3b1ad05ce5dfa35a225a25b331e04c25ea858.png': [456, 776, 532, 812], // hand-right-plain
  'traits/layers/35c6ca50a1e470018dc118d5e3f64a4c45011d6760de023f4c8fd80da23c27ed.png': [430, 922, 506, 936], // hand-right-plain
  'traits/layers/f6c393efd539c0521e943c2715f166e815c997b325fc6baab6a067ace4c6b414.png': [452, 776, 529, 808], // hand-right-color
  'traits/layers/5bb158442c1c08aaca04fbbe6d851f03aa4b6614278c05fb61e62f61ae49ee8c.png': [426, 922, 503, 935], // hand-right-color
  'traits/layers/5e4fb37cd743ffb196c480a25d32cda01c8429243945e047dd3dc592ea28c5ee.png': [435, 777, 521, 807], // hook-right-plain
  'traits/layers/93b0037442919964e244cdfc887f90c3bc1dfb8d8fcb012cba2ebad52de06996.png': [409, 922, 495, 934], // hook-right-plain
  'traits/layers/4af13307d2db1b817630e3a1a25a8918b22c64da794869c1f8dcbaf12de9f12e.png': [435, 775, 520, 804], // hook-right-color
  'traits/layers/a0b91aeaa342fc45d3a98024ded0e239f4f7137d6e1b5e40399cf8c1c417d8ff.png': [409, 921, 494, 933], // hook-right-color
  'traits/layers/c55255dff0c228d4ea938bc056ea1c02d7be509a72fe825b7d7799d56fb49376.png': [773, 802, 855, 763], // hand-left-plain
  'traits/layers/588edfdbade6176c13ae2ad055838ac4e9387a006679f02a44f3c088f120703d.png': [789, 942, 871, 929], // hand-left-plain
  'traits/layers/36a14a3d79ae73038c729f61b55317a3774d404c273224ee2b3c0151a9d7b10a.png': [775, 799, 856, 763], // hand-left-color
  'traits/layers/ae2b6203e21cb339b0ecd6ac0b9b66a456187e8f6be0c21572a8b07697973c0f.png': [791, 943, 872, 929], // hand-left-color
  'traits/layers/8dab7c6fe92eb8488c3d28ee57294276998de2b3c22bf58de53189939f8981ad.png': [789, 792, 873, 763], // hook-left-plain
  'traits/layers/1c7b4c9e126717cd7541d87116d557e8f806aab9474bc26328f21db028bf9236.png': [805, 940, 889, 928], // hook-left-plain
  'traits/layers/dcf5cf22bb7dae04fa2cc9e3bd52db318dc8c120471605e8fd7bc9d1c96d9733.png': [782, 796, 879, 764], // hook-left-color
  'traits/layers/ab9f0102747c95e3cf49f5c29518d338de31fe049591b1129ea6d70103108b14.png': [798, 941, 895, 929], // hook-left-color
};

// Corresponding intersections of the arm outline with its transverse plane.
const openingByAnchor = {
  '459,775': [426.0, 749.6, 500.0, 798.4],
  '433,921': [390.0, 908.6, 476.0, 932.6],
  '851,762': [797.0, 772.1, 856.0, 753.5],
  '867,928': [824.0, 939.4, 911.0, 915.8],
};

// Align the whole rim. Blend its width and pitch back to the original wrist
// so narrowing a socket never narrows the hand or pulls a hook out of shape.
export function fitProstheticLayer(layer, socket) {
  if (!layer || !socket) return;
  const ctx = layer.getContext('2d');
  const fragment = strayFragments[socket.file];
  if (fragment) ctx.clearRect(...fragment);
  const source = rimByFile[socket.file];
  const target = openingByAnchor[socket.anchor.x + ',' + socket.anchor.y];
  if (!source || !target) return;

  const [sl, st, sr, sb] = source;
  const [tl, tt, tr, tb] = target;
  const sourceX = (sl + sr) / 2, targetX = (tl + tr) / 2;
  const widthRatio = (tr - tl) / (sr - sl);
  const pitch = ((tb - tt) - (sb - st)) / (sr - sl);
  const lift = (tt + tb - st - sb) / 2;
  const rimEnd = Math.max(tt, tb) + 12;
  const wrist = socket.handEndpoint - 163;
  const left = Math.floor(Math.min(sl, tl) - 135);
  const right = Math.ceil(Math.max(sr, tr) + 135);
  const top = Math.floor(Math.min(st, sb, tt, tb) - 45);
  const height = Math.min(layer.height, socket.handEndpoint + 8) - top;
  const width = right - left;
  const original = new OffscreenCanvas(width, height);
  original.getContext('2d').drawImage(layer, left, top, width, height, 0, 0, width, height);
  ctx.clearRect(left, top, width, height);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  for (let y = top; y < wrist; y++) {
    const u = Math.max(0, Math.min(1, (y - rimEnd) / (wrist - rimEnd)));
    const weight = 1 - u * u * (3 - 2 * u);
    const scale = 1 + weight * (widthRatio - 1);
    const shear = weight * pitch;
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, y, width, 1);
    ctx.clip();
    ctx.transform(scale, shear, 0, 1, targetX - scale * sourceX, weight * lift - shear * sourceX);
    ctx.drawImage(original, left, top);
    ctx.restore();
  }
  const remaining = top + height - wrist;
  ctx.drawImage(original, 0, wrist - top, width, remaining, left + targetX - sourceX, wrist, width, remaining);
  ctx.restore();
}

export function maskSocketOverlap(layers, socket) {
  if (!socket || !rimByFile[socket.file]) return;
  const opening = openingByAnchor[socket.anchor.x + ',' + socket.anchor.y];
  if (!opening) return;
  const [tl, tt, tr, tb] = opening;

  // A rounded arm can extend past the outside lip, leaving a thin crescent
  // of skin alongside the socket. Tuck only that outside edge under the
  // rim, keeping the overlap behind the lip and the full sleeve above it.
  const onImageLeft = socket.anchor.x < layers.get('Prosthetic study').width / 2;
  const edgeX = onImageLeft ? tl : tr;
  const edgeY = onImageLeft ? tt : tb;
  const out = onImageLeft ? -1 : 1;
  const tangent = (tb - tt) / (tr - tl);
  const matte = new Path2D();
  matte.moveTo(edgeX + 42 * out, edgeY + 2 + 42 * out * tangent);
  matte.lineTo(edgeX - 3 * out, edgeY + 5 - 3 * out * tangent);
  matte.lineTo(edgeX - 3 * out, edgeY + 44);
  matte.lineTo(edgeX + 42 * out, edgeY + 44);
  matte.closePath();
  for (const name of ['Hand / limb', 'Hand foreground']) {
    const arm = layers.get(name)?.getContext('2d');
    if (!arm) continue;
    arm.save();
    arm.globalCompositeOperation = 'destination-out';
    arm.fill(matte);
    arm.restore();
  }
}
