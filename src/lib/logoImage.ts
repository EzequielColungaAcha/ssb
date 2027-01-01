const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const MAX_LOGO_PX = 256;

export function assertLogoFile(file: File): void {
  if (!file.type.match(/^image\/(png|jpg|jpeg|svg\+xml|webp)$/)) {
    throw new Error('Por favor selecciona una imagen PNG, JPG o SVG');
  }
  if (file.size > MAX_LOGO_BYTES) {
    throw new Error('La imagen no debe superar 2MB');
  }
}

export async function compressLogoFile(file: File): Promise<string> {
  assertLogoFile(file);
  const dataUrl = await readFileAsDataUrl(file);
  if (file.type === 'image/svg+xml') return dataUrl;
  return compressLogoDataUrl(dataUrl);
}

export async function compressLogoDataUrl(dataUrl: string): Promise<string> {
  if (typeof document === 'undefined') return dataUrl;
  const image = await loadImage(dataUrl);
  const scale = Math.min(1, MAX_LOGO_PX / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return dataUrl;
  context.drawImage(image, 0, 0, width, height);
  return canvas.toDataURL('image/webp', 0.82);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('No se pudo leer la imagen'));
    };
    reader.onerror = () => reject(new Error('No se pudo leer la imagen'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('No se pudo leer la imagen'));
    image.src = src;
  });
}
