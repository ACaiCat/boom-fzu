import * as THREE from 'three';

function pseudoRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Generate a seamless sunlit campus meadow/grass texture (sRGB). */
export function createGrassTexture(repeat = 34): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#6f8f4d';
    ctx.fillRect(0, 0, size, size);

    const rand = pseudoRand(195801);
    // Soft dappled meadow patches
    for (let i = 0; i < 420; i += 1) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 10 + rand() * 34;
      const tone = rand();
      ctx.fillStyle =
        tone < 0.33
          ? 'rgba(90, 122, 58, 0.22)'
          : tone < 0.66
            ? 'rgba(130, 158, 86, 0.20)'
            : 'rgba(104, 132, 68, 0.18)';
      // Include both sides and the diagonal copy at tile corners.
      const wrapX = x < r ? size : x + r > size ? -size : 0;
      const wrapY = y < r ? size : y + r > size ? -size : 0;
      for (const dx of wrapX ? [0, wrapX] : [0]) {
        for (const dy of wrapY ? [0, wrapY] : [0]) {
          ctx.beginPath();
          ctx.arc(x + dx, y + dy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Subtle fine turf blades/grain
    for (let i = 0; i < 2400; i += 1) {
      const x = rand() * size;
      const y = rand() * size;
      const h = 3 + rand() * 5;
      ctx.strokeStyle = rand() > 0.5 ? 'rgba(148, 174, 98, 0.26)' : 'rgba(66, 94, 42, 0.24)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (rand() - 0.5) * 2.5, y - h);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Generate subtle fine-grain asphalt road texture (sRGB). */
export function createAsphaltTexture(repeat = 60): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#5a6066';
    ctx.fillRect(0, 0, size, size);
    const rand = pseudoRand(195802);
    for (let i = 0; i < 4200; i += 1) {
      const x = rand() * size;
      const y = rand() * size;
      const v = Math.round(70 + rand() * 52);
      ctx.fillStyle = `rgba(${v}, ${v + 2}, ${v + 4}, 0.28)`;
      ctx.fillRect(x, y, 2, 2);
    }
    for (let i = 0; i < 40; i += 1) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(40, 44, 48, 0.08)' : 'rgba(140, 146, 152, 0.06)';
      ctx.fillRect(0, rand() * size, size, 2 + rand() * 5);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Generate a seamless sinusoidal ripple normal map for lakes and ponds. */
export function createWaterNormalTexture(repeat = 42): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    const tau = Math.PI * 2;
    for (let y = 0; y < size; y += 1) {
      const v = (y / size) * tau;
      for (let x = 0; x < size; x += 1) {
        const u = (x / size) * tau;
        // Derivatives of layered periodic waves for seamless normal map
        const dx =
          Math.cos(u * 3 + v * 2) * 0.28 +
          Math.cos(u * 7 - v * 5) * 0.14 +
          Math.cos(u * 11 + v * 3) * 0.08;
        const dy =
          Math.cos(u * 3 + v * 2) * 0.2 +
          Math.cos(u * 5 + v * 6) * 0.2 +
          Math.cos(u * 2 - v * 9) * 0.1;
        const invLen = 1 / Math.hypot(dx, dy, 1);
        const nx = dx * invLen;
        const ny = dy * invLen;
        const nz = invLen;
        const idx = (y * size + x) * 4;
        data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
        data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  return tex;
}
