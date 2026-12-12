/// <reference lib="webworker" />
import { generateImages, type SetName } from './textures';

/*
 * Background texture generation (see textures.ts): receives a set name, generates its pixels and
 * sends them back, transferring the buffers rather than copying them.
 */
self.onmessage = (event: MessageEvent<SetName>) => {
  const images = generateImages(event.data);
  const transfer = Object.values(images).map((image) => image.data.buffer);
  (self as unknown as DedicatedWorkerGlobalScope).postMessage({ name: event.data, images }, transfer);
};
