import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Pure Node PNG encoder (RGBA -> PNG) with zero external native dependencies
function crc32(buf) {
  let crc = -1;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, pixels) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter none
    pixels.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', compressed),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function drawSocioIcon(size, maskablePaddingRatio = 0) {
  const buf = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const scale = 1 - maskablePaddingRatio * 2;
  const rOuter = (size * 0.44) * scale;

  function setPixel(x, y, r, g, b, a = 255) {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const idx = (y * size + x) * 4;
    buf[idx] = r;
    buf[idx + 1] = g;
    buf[idx + 2] = b;
    buf[idx + 3] = a;
  }

  function fillCircle(x0, y0, radius, r, g, b) {
    const minX = Math.max(0, Math.floor(x0 - radius - 1));
    const maxX = Math.min(size - 1, Math.ceil(x0 + radius + 1));
    const minY = Math.max(0, Math.floor(y0 - radius - 1));
    const maxY = Math.min(size - 1, Math.ceil(y0 + radius + 1));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const d = Math.hypot(x - x0, y - y0);
        if (d <= radius) setPixel(x, y, r, g, b);
      }
    }
  }

  function drawLine(x1, y1, x2, y2, thickness, r, g, b) {
    const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 2));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      fillCircle(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, thickness / 2, r, g, b);
    }
  }

  // Deep black background #080808
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      setPixel(x, y, 8, 8, 8, 255);
    }
  }

  // Orange ring + graphite dial
  fillCircle(cx, cy, rOuter, 255, 121, 0);
  fillCircle(cx, cy, rOuter * 0.94, 17, 17, 17);

  // Expressive eyes
  const eyeOffsetX = rOuter * 0.36;
  const eyeY = cy - rOuter * 0.12;
  const eyeR = rOuter * 0.21;
  fillCircle(cx - eyeOffsetX, eyeY, eyeR, 255, 255, 255);
  fillCircle(cx + eyeOffsetX, eyeY, eyeR, 255, 255, 255);

  // Pupils
  const pupilR = eyeR * 0.45;
  fillCircle(cx - eyeOffsetX + pupilR * 0.25, eyeY + pupilR * 0.1, pupilR, 8, 8, 8);
  fillCircle(cx + eyeOffsetX + pupilR * 0.25, eyeY + pupilR * 0.1, pupilR, 8, 8, 8);

  // Orange eyebrows (asymmetrical cheeky look)
  const browT = Math.max(3, size * 0.036 * scale);
  drawLine(
    cx - eyeOffsetX - eyeR * 0.9,
    eyeY - eyeR * 1.35,
    cx - eyeOffsetX + eyeR * 0.85,
    eyeY - eyeR * 1.45,
    browT,
    255,
    121,
    0
  );
  drawLine(
    cx + eyeOffsetX - eyeR * 0.85,
    eyeY - eyeR * 1.55,
    cx + eyeOffsetX + eyeR * 0.9,
    eyeY - eyeR * 1.78,
    browT,
    255,
    121,
    0
  );

  // Cheeky smirk
  const mouthY = cy + rOuter * 0.34;
  drawLine(cx - rOuter * 0.35, mouthY, cx + rOuter * 0.05, mouthY + rOuter * 0.09, browT * 0.9, 255, 255, 255);
  drawLine(cx + rOuter * 0.05, mouthY + rOuter * 0.09, cx + rOuter * 0.42, mouthY - rOuter * 0.1, browT * 0.9, 255, 255, 255);

  return encodePNG(size, size, buf);
}

const publicDir = path.resolve(process.cwd(), 'public');
fs.mkdirSync(publicDir, { recursive: true });
fs.writeFileSync(path.join(publicDir, 'pwa-192x192.png'), drawSocioIcon(192, 0));
fs.writeFileSync(path.join(publicDir, 'pwa-512x512.png'), drawSocioIcon(512, 0));
fs.writeFileSync(path.join(publicDir, 'pwa-maskable-512x512.png'), drawSocioIcon(512, 0.14));
fs.writeFileSync(path.join(publicDir, 'apple-touch-icon.png'), drawSocioIcon(180, 0));
console.log('Generated SOCIO PWA PNG icons in public/');
