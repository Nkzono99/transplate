export interface FigureSurface {
  element: HTMLCanvasElement | HTMLImageElement;
  ratio: number;
  width?: number;
  pixelRatio?: number;
  bytes: number;
  dispose(): void;
}

// Keep cached disposers independent of renderer effects and PDF parser closures.
export function canvasSurface(element: HTMLCanvasElement, ratio: number, width: number, pixelRatio: number): FigureSurface {
  return { element, ratio, width, pixelRatio, bytes: element.width * element.height * 4, dispose: () => { element.width = 0; element.height = 0; } };
}
export function imageSurface(element: HTMLImageElement, url: string, bytes: number): FigureSurface {
  return { element, ratio: element.naturalWidth / element.naturalHeight, bytes, dispose: () => { element.onload = element.onerror = null; element.removeAttribute('src'); URL.revokeObjectURL(url); } };
}
