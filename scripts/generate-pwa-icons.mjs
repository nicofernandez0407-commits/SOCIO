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
  const span = size * scale;

  function blendWhite(x, y, alpha) {
    if (x < 0 || y < 0 || x >= size || y >= size || alpha <= 0) return;
    const clamped = Math.min(1, Math.max(0, alpha));
    const idx = (y * size + x) * 4;
    const inv = 1 - clamped;
    buf[idx] = Math.round(buf[idx] * inv + 255 * clamped);
    buf[idx + 1] = Math.round(buf[idx + 1] * inv + 255 * clamped);
    buf[idx + 2] = Math.round(buf[idx + 2] * inv + 255 * clamped);
    buf[idx + 3] = 255;
  }

  function fillWhiteOval(ox, oy, rx, ry) {
    const minX = Math.max(0, Math.floor(ox - rx - 2));
    const maxX = Math.min(size - 1, Math.ceil(ox + rx + 2));
    const minY = Math.max(0, Math.floor(oy - ry - 2));
    const maxY = Math.min(size - 1, Math.ceil(oy + ry + 2));
    const aaWidth = 1.25 / Math.min(rx, ry);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dx = (x - ox) / rx;
        const dy = (y - oy) / ry;
        const dist = Math.hypot(dx, dy);
        if (dist <= 1 - aaWidth) {
          blendWhite(x, y, 1);
        } else if (dist < 1 + aaWidth) {
          const cov = 1 - (dist - (1 - aaWidth)) / (2 * aaWidth);
          blendWhite(x, y, cov);
        }
      }
    }
  }

  function stampWhiteDisc(dx, dy, radius) {
    const minX = Math.max(0, Math.floor(dx - radius - 1.5));
    const maxX = Math.min(size - 1, Math.ceil(dx + radius + 1.5));
    const minY = Math.max(0, Math.floor(dy - radius - 1.5));
    const maxY = Math.min(size - 1, Math.ceil(dy + radius + 1.5));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const d = Math.hypot(x - dx, y - dy);
        if (d <= radius - 0.75) {
          blendWhite(x, y, 1);
        } else if (d < radius + 0.75) {
          blendWhite(x, y, 1 - (d - (radius - 0.75)) / 1.5);
        }
      }
    }
  }

  // Pure black background (#000000)
  for (let i = 0; i < size * size; i++) {
    const idx = i * 4;
    buf[idx] = 0;
    buf[idx + 1] = 0;
    buf[idx + 2] = 0;
    buf[idx + 3] = 255;
  }

  // Two clean white oval eyes (zero pupils, zero eyebrows)
  const eyeOffsetX = span * 0.156;
  const eyeY = cy - span * 0.086;
  const eyeRx = span * 0.078;
  const eyeRy = span * 0.109;
  fillWhiteOval(cx - eyeOffsetX, eyeY, eyeRx, eyeRy);
  fillWhiteOval(cx + eyeOffsetX, eyeY, eyeRx, eyeRy);

  // Single minimalist curved white mouth (quadratic Bezier smirk)
  const p0x = cx - span * 0.18;
  const p0y = cy + span * 0.16;
  const p1x = cx + span * 0.004;
  const p1y = cy + span * 0.238;
  const p2x = cx + span * 0.188;
  const p2y = cy + span * 0.113;
  const strokeRadius = Math.max(2.2, span * 0.0235);
  const steps = Math.max(96, Math.round(span * 0.9));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const omt = 1 - t;
    const bx = omt * omt * p0x + 2 * omt * t * p1x + t * t * p2x;
    const by = omt * omt * p0y + 2 * omt * t * p1y + t * t * p2y;
    stampWhiteDisc(bx, by, strokeRadius);
  }

  return encodePNG(size, size, buf);
}

const publicDir = path.resolve(process.cwd(), 'public');
fs.mkdirSync(publicDir, { recursive: true });
fs.writeFileSync(path.join(publicDir, 'pwa-192x192.png'), drawSocioIcon(192, 0));
fs.writeFileSync(path.join(publicDir, 'pwa-512x512.png'), drawSocioIcon(512, 0));
fs.writeFileSync(path.join(publicDir, 'pwa-maskable-512x512.png'), drawSocioIcon(512, 0.14));
fs.writeFileSync(path.join(publicDir, 'apple-touch-icon.png'), drawSocioIcon(180, 0));
console.log('Generated minimalist SOCIO PWA PNG icons in public/');
