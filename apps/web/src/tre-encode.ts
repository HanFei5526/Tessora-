// Runs in a dedicated module worker. No project paths are opened here.
export {};
self.onmessage = async ({ data }) => {
  try {
    const images: Record<string, string> = {};
    for (const [key, entry] of Object.entries(data.images) as [
      string,
      { bitmap: ImageBitmap; source: string },
    ][]) {
      try {
        const b = entry.bitmap;
        const canvas = new OffscreenCanvas(b.width, b.height);
        canvas.getContext('2d')!.drawImage(b, 0, 0);
        b.close();
        const png = await canvas.convertToBlob({ type: 'image/png' });
        const reader = new FileReader();
        images[key] = await new Promise<string>((resolve, reject) => {
          reader.onload = () => resolve((reader.result as string).split(',')[1]);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(png);
        });
      } catch (error) {
        throw Error(entry.source + ' ' + String(error));
      }
    }
    if (data.sky) data.sky = Array.from(data.sky);
    self.postMessage({ body: new Blob([JSON.stringify({ ...data, images })], { type: 'application/json' }) });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
