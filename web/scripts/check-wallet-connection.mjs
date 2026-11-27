// Exercise the injected-extension fallback without a Wallet Standard registration.
// This uses a local provider double; it never connects to a real wallet or signs.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PublicKey } from '@solana/web3.js';
import { PhantomWalletAdapter } from '@solana/wallet-adapter-phantom';
import { WalletReadyState } from '@solana/wallet-adapter-base';

const browser = new EventEmitter();
globalThis.window = Object.assign(browser, {
  addEventListener: browser.on.bind(browser),
  removeEventListener: browser.off.bind(browser),
});
globalThis.document = { readyState: 'complete' };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Desktop Chrome' } });
const adapter = new PhantomWalletAdapter();
assert.equal(adapter.readyState, WalletReadyState.NotDetected);
const key = new PublicKey('11111111111111111111111111111111');
const provider = new EventEmitter();
let requests = 0;
Object.assign(provider, {
  isPhantom: true, isConnected: false, publicKey: null,
  async connect() { requests++; this.isConnected = true; this.publicKey = key; },
  async disconnect() { this.isConnected = false; this.publicKey = null; },
});
window.isPhantomInstalled = true;
window.phantom = { solana: provider };
await new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error('Late Phantom injection was not detected')), 3000);
  adapter.once('readyStateChange', () => { clearTimeout(timeout); resolve(); });
});
assert.equal(adapter.readyState, WalletReadyState.Installed);
await adapter.connect();
assert.equal(requests, 1);
assert.equal(adapter.publicKey.toBase58(), key.toBase58());
await adapter.disconnect();
assert.equal(adapter.connected, false);
provider.connect = async () => { throw new Error('Connection declined'); };
adapter.on('error', () => {});
await assert.rejects(() => adapter.connect(), /Connection declined/);
assert.equal(adapter.connected, false);
console.log('Wallet connection checks passed: late injection, connection, disconnect and rejection.');
