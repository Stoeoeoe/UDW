export async function readIslandTexture(file: File) {
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 64 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    const width = (canvas.width = Math.max(1, Math.round(image.width * scale)));
    const height = (canvas.height = Math.max(1, Math.round(image.height * scale)));
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    const samples = Array.from({ length: width * height }, (_, cell) => {
      const i = cell * 4;
      return Math.round(
        ((0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) * data[i + 3]) / 255,
      );
    });
    return { name: file.name, width, height, samples };
  } finally {
    image.close();
  }
}
