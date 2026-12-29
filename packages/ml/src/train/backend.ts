import * as tf from '@tensorflow/tfjs';

export type BackendName = 'wasm' | 'cpu' | 'node';

/**
 * Escolhe onde o TF.js faz as contas.
 *  - wasm (padrão): WebAssembly com SIMD. Roda em qualquer SO sem compilar nada;
 *    medimos ~18x mais rápido que o cpu neste modelo.
 *  - node: @tensorflow/tfjs-node (TensorFlow nativo em C++). O mais rápido, mas
 *    precisa de binário pro seu SO (no Windows costuma exigir Build Tools). Melhor em Linux/WSL/Docker.
 *  - cpu: JavaScript puro. Mais lento; útil só pra depurar.
 */
export async function useBackend(name: BackendName = 'wasm'): Promise<string> {
  if (name === 'node') {
    try {
      await import('@tensorflow/tfjs-node' as string);
    } catch {
      throw new Error('Backend node indisponível. Instale @tensorflow/tfjs-node (recomendado em Linux/WSL).');
    }
    await tf.setBackend('tensorflow');
  } else {
    if (name === 'wasm') await import('@tensorflow/tfjs-backend-wasm');
    await tf.setBackend(name);
  }
  await tf.ready();
  return tf.getBackend();
}
