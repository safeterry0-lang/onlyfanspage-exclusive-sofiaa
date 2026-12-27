import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

// This Node build has no built-in TypeScript stripping, so bundle the TS
// modules with esbuild (already present through Vite) and import the result.
async function importTs(relativePath) {
  const entry = new URL(relativePath, import.meta.url).pathname;
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
    logLevel: 'silent',
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

const { buildPaymentUri, hasPayableAmount } = await importTs('../src/lib/build-payment-uri.ts');
const {
  PAYMENT_CONFIG,
  TOKEN_SYMBOLS,
  assertPaymentConfig,
  getAvailableNetworks,
  getDefaultNetwork,
} = await importTs('../src/lib/crypto-checkout-config.ts');

const USDT_ETH = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
const USDT_BSC = '0x55d398326f99059fF775485246999027B3197955';
const USDC_ETH = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const USDC_BSC = '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d';
const PYUSD_ETH = '0x6c3ea9036406852006290770BEdFcAbA0e23A0e8';
const EVM_ADDR = '0x34490c3080ea07f44c893248dc7a8f042bd4e9a6';
const TRON_ADDR = 'TRyXoY4kL1sL6GwVbuw2fcGFmxihZP1bNg';

test('USDT on Ethereum EIP-681 URI @ 25.00', () => {
  assert.equal(
    buildPaymentUri('USDT', 'ethereum', '25.00'),
    `ethereum:${USDT_ETH}@1/transfer?address=${EVM_ADDR}&uint256=25000000`,
  );
});

test('USDT on BSC EIP-681 URI @ 25.00 (18 decimals)', () => {
  assert.equal(
    buildPaymentUri('USDT', 'bsc', '25.00'),
    `ethereum:${USDT_BSC}@56/transfer?address=${EVM_ADDR}&uint256=25000000000000000000`,
  );
});

test('USDT on Tron TIP-17 URI @ 25.00', () => {
  assert.equal(
    buildPaymentUri('USDT', 'tron', '25.00'),
    `tron:${TRON_ADDR}?amount=25.00`,
  );
});

test('USDC on Ethereum EIP-681 URI @ 25.00', () => {
  assert.equal(
    buildPaymentUri('USDC', 'ethereum', '25.00'),
    `ethereum:${USDC_ETH}@1/transfer?address=${EVM_ADDR}&uint256=25000000`,
  );
});

test('USDC on BSC EIP-681 URI @ 25.00 uses 18 decimals', () => {
  assert.equal(
    buildPaymentUri('USDC', 'bsc', '25.00'),
    `ethereum:${USDC_BSC}@56/transfer?address=${EVM_ADDR}&uint256=25000000000000000000`,
  );
});

test('PYUSD on Ethereum EIP-681 URI @ 25.00', () => {
  assert.equal(
    buildPaymentUri('PYUSD', 'ethereum', '25.00'),
    `ethereum:${PYUSD_ETH}@1/transfer?address=${EVM_ADDR}&uint256=25000000`,
  );
});

test('invalid token/network pairs are rejected', () => {
  assert.throws(() => buildPaymentUri('USDC', 'tron', '25.00'), /Unsupported token\/network/);
  assert.throws(() => buildPaymentUri('PYUSD', 'bsc', '25.00'), /Unsupported token\/network/);
  assert.throws(() => buildPaymentUri('PYUSD', 'tron', '25.00'), /Unsupported token\/network/);
});

test('amounts are converted without floating point errors', () => {
  assert.equal(
    buildPaymentUri('USDT', 'ethereum', '19.99'),
    `ethereum:${USDT_ETH}@1/transfer?address=${EVM_ADDR}&uint256=19990000`,
  );
  assert.equal(
    buildPaymentUri('USDT', 'bsc', 49.99),
    `ethereum:${USDT_BSC}@56/transfer?address=${EVM_ADDR}&uint256=49990000000000000000`,
  );
  assert.throws(() => buildPaymentUri('USDT', 'ethereum', '1.1234567'), /decimal places/);
  assert.throws(() => buildPaymentUri('USDT', 'tron', 'abc'), /Invalid payment amount/);
});

test('missing or zero amount falls back to address-only URI', () => {
  assert.equal(
    buildPaymentUri('USDT', 'bsc', undefined),
    `ethereum:${EVM_ADDR}@56`,
  );
  assert.equal(
    buildPaymentUri('PYUSD', 'ethereum', 0),
    `ethereum:${EVM_ADDR}@1`,
  );
  assert.equal(buildPaymentUri('USDT', 'tron'), `tron:${TRON_ADDR}`);
  assert.equal(buildPaymentUri('USDT', 'tron', '0.00'), `tron:${TRON_ADDR}`);
  assert.equal(hasPayableAmount('0'), false);
  assert.equal(hasPayableAmount('25.00'), true);
});

test('BSC USDC uses 18 decimals', () => {
  assert.equal(PAYMENT_CONFIG.USDC.networks.bsc?.decimals, 18);
  assert.throws(
    () => assertPaymentConfig({
      ...PAYMENT_CONFIG,
      USDC: {
        ...PAYMENT_CONFIG.USDC,
        networks: {
          ...PAYMENT_CONFIG.USDC.networks,
          bsc: { ...PAYMENT_CONFIG.USDC.networks.bsc, decimals: 6 },
        },
      },
    }),
    /BSC USDC must use 18 decimals/,
  );
});

test('network availability comes from config keys', () => {
  assert.deepEqual(getAvailableNetworks('USDT').map(([n]) => n).sort(), ['bsc', 'ethereum', 'tron']);
  assert.deepEqual(getAvailableNetworks('USDC').map(([n]) => n).sort(), ['bsc', 'ethereum']);
  assert.deepEqual(getAvailableNetworks('PYUSD').map(([n]) => n), ['ethereum']);
});

test('default network is the lowest-fee available option', () => {
  assert.equal(getDefaultNetwork('USDT'), 'tron');
  assert.equal(getDefaultNetwork('USDC'), 'bsc');
  assert.equal(getDefaultNetwork('PYUSD'), 'ethereum');
});

test('receiving addresses match their network format', () => {
  const evm = '0x34490c3080ea07f44c893248dc7a8f042bd4e9a6';
  assert.equal(PAYMENT_CONFIG.USDT.networks.ethereum.address, evm);
  assert.equal(PAYMENT_CONFIG.USDT.networks.bsc.address, evm);
  assert.equal(PAYMENT_CONFIG.USDT.networks.tron.address, 'TRyXoY4kL1sL6GwVbuw2fcGFmxihZP1bNg');
  assert.equal(PAYMENT_CONFIG.USDC.networks.ethereum.address, evm);
  assert.equal(PAYMENT_CONFIG.USDC.networks.bsc.address, evm);
  assert.equal(PAYMENT_CONFIG.PYUSD.networks.ethereum.address, evm);
  assert.notEqual(PAYMENT_CONFIG.PYUSD.networks.ethereum.address, PYUSD_ETH);
  assert.throws(
    () => assertPaymentConfig({
      ...PAYMENT_CONFIG,
      USDT: {
        ...PAYMENT_CONFIG.USDT,
        networks: {
          ...PAYMENT_CONFIG.USDT.networks,
          ethereum: { ...PAYMENT_CONFIG.USDT.networks.ethereum, address: 'not-a-wallet' },
        },
      },
    }),
    /invalid format/,
  );
});

test('config asserts each token has at least one network', () => {
  for (const symbol of TOKEN_SYMBOLS) {
    assert.ok(getAvailableNetworks(symbol).length >= 1, `${symbol} has no networks`);
  }
  assert.doesNotThrow(() => assertPaymentConfig());
});
