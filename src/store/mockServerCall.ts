/**
 * mockServerCall
 *
 * Simulates an async round-trip to a backend.
 * Fails with 20% probability after a realistic latency window.
 */
export function mockServerCall(): Promise<void> {
  return new Promise((resolve, reject) => {
    const latency = 400 + Math.random() * 400; // 400–800ms
    setTimeout(() => {
      Math.random() < 0.2
        ? reject(new Error('Server error — simulated failure'))
        : resolve();
    }, latency);
  });
}
