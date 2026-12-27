import {
  getTokenConfig,
  type NetworkId,
  type PaymentTarget,
  type TokenSymbol,
} from './crypto-checkout-config.ts';

/** Formats a decimal amount string without floating-point math. */
function normalizeAmount(amount: string | number | null | undefined): string | null {
  if (amount === null || amount === undefined) return null;
  const raw = typeof amount === 'number' ? amount.toFixed(8).replace(/0+$/, '').replace(/\.$/, '') : amount.trim();
  if (!/^\d+(\.\d+)?$/.test(raw)) {
    throw new Error(`Invalid payment amount: ${String(amount)}`);
  }
  const [wholeRaw, fractionRaw = ''] = raw.split('.');
  const whole = wholeRaw.replace(/^0+(?=\d)/, '');
  const fraction = fractionRaw.replace(/0+$/, '');
  if (whole === '0' && fraction === '') return null;
  return fraction ? `${whole}.${fraction}` : whole;
}

/** Converts a display amount to integer base units with BigInt (no floats). */
export function toBaseUnits(amount: string, decimals: number): string {
  if (!/^\d+(\.\d+)?$/.test(amount)) {
    throw new Error(`Invalid payment amount: ${amount}`);
  }
  const [whole, fraction = ''] = amount.split('.');
  if (fraction.length > decimals) {
    throw new Error(`Amount ${amount} has more than ${decimals} decimal places.`);
  }
  const padded = fraction.padEnd(decimals, '0');
  return (BigInt(whole) * 10n ** BigInt(decimals) + BigInt(padded || '0')).toString();
}

function getTarget(token: TokenSymbol, network: NetworkId): PaymentTarget {
  const tokenConfig = getTokenConfig(token);
  if (!tokenConfig) {
    throw new Error(`Unsupported token: ${token}`);
  }
  const target = tokenConfig.networks[network];
  if (!target) {
    throw new Error(`Unsupported token/network pair: ${token} on ${network}`);
  }
  return target;
}

/**
 * Builds the payment URI encoded in the QR code. Never a bare address.
 * - EVM (ethereum, bsc): EIP-681 transfer URI.
 * - Tron: TIP-17 URI with the mandatory `tron:` prefix and display amount.
 * - No amount (undefined, zero, empty): address-only URI form.
 */
export function buildPaymentUri(
  token: TokenSymbol,
  network: NetworkId,
  amount?: string | number | null,
): string {
  const target = getTarget(token, network);
  const normalized = normalizeAmount(amount);

  if (network === 'tron') {
    if (!normalized) return `tron:${target.address}`;
    const [whole, fraction = ''] = normalized.split('.');
    const display = `${whole}.${fraction.padEnd(2, '0')}`;
    return `tron:${target.address}?amount=${display}`;
  }

  if (!target.chainId || !target.tokenContract) {
    throw new Error(`Payment config error: ${token}/${network} is missing EVM fields.`);
  }
  if (/[\s?&#]/.test(target.address) || /[\s?&#]/.test(target.tokenContract)) {
    throw new Error(`Payment config error: ${token}/${network} contains invalid URI characters.`);
  }
  if (!normalized) {
    return `ethereum:${target.address}@${target.chainId}`;
  }
  const amountInBaseUnits = toBaseUnits(normalized, target.decimals);
  // Address and contract come from the validated config, never from user input.
  return `ethereum:${target.tokenContract}@${target.chainId}/transfer?address=${target.address}&uint256=${amountInBaseUnits}`;
}

/** Returns true when an amount is present and greater than zero. */
export function hasPayableAmount(amount?: string | number | null): boolean {
  return normalizeAmount(amount) !== null;
}
