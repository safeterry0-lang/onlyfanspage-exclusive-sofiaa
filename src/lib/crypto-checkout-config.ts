/**
 * Single source of truth for non-custodial crypto checkout.
 * Edit receiving addresses, contracts, and network metadata here only.
 *
 * The keys under each token's `networks` object are the source of truth for
 * which token/network pairs the UI may show. A missing key means the pair is
 * not offered, and the URI builder refuses to build it.
 */

export type NetworkId = 'ethereum' | 'bsc' | 'tron';

/** Your EVM receiving wallet (valid on Ethereum and BNB Smart Chain). */
const EVM_RECEIVING_ADDRESS = '0x34490c3080ea07f44c893248dc7a8f042bd4e9a6';
/** Your Tron receiving wallet. */
const TRON_RECEIVING_ADDRESS = 'TRyXoY4kL1sL6GwVbuw2fcGFmxihZP1bNg';

export type TokenSymbol = 'USDT' | 'USDC' | 'PYUSD';

export interface PaymentTarget {
  address: string; // our receiving address
  chainId?: number; // EVM only
  tokenContract?: string; // EVM only (omit for Tron)
  decimals: number; // token decimals on THIS chain
  label: string; // human-readable, e.g. "Tron (TRC20)"
  feeHint: 'lowest' | 'low' | 'standard';
  explorerTxUrl: string; // base URL for the demo "view on explorer" link
}

export interface TokenConfig {
  symbol: TokenSymbol;
  name: string;
  logo: string;
  networks: Partial<Record<NetworkId, PaymentTarget>>;
}

export const PAYMENT_CONFIG: Record<TokenSymbol, TokenConfig> = {
  USDT: {
    symbol: 'USDT',
    name: 'Tether USD',
    logo: '/crypto/usdt.svg',
    networks: {
      ethereum: {
        address: EVM_RECEIVING_ADDRESS,
        chainId: 1,
        tokenContract: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
        decimals: 6,
        label: 'Ethereum (ERC20)',
        feeHint: 'standard',
        explorerTxUrl: 'https://etherscan.io/address',
      },
      bsc: {
        address: EVM_RECEIVING_ADDRESS,
        chainId: 56,
        tokenContract: '0x55d398326f99059fF775485246999027B3197955',
        decimals: 18,
        label: 'BNB Smart Chain (BEP20)',
        feeHint: 'low',
        explorerTxUrl: 'https://bscscan.com/address',
      },
      tron: {
        address: TRON_RECEIVING_ADDRESS,
        decimals: 6,
        label: 'Tron (TRC20)',
        feeHint: 'lowest',
        explorerTxUrl: 'https://tronscan.org/#/address',
      },
    },
  },
  USDC: {
    symbol: 'USDC',
    name: 'USD Coin',
    logo: '/crypto/usdc.svg',
    networks: {
      ethereum: {
        address: EVM_RECEIVING_ADDRESS,
        chainId: 1,
        tokenContract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
        decimals: 6,
        label: 'Ethereum (ERC20)',
        feeHint: 'standard',
        explorerTxUrl: 'https://etherscan.io/address',
      },
      bsc: {
        address: EVM_RECEIVING_ADDRESS,
        chainId: 56,
        // Binance-Peg USDC on BSC uses 18 decimals, NOT 6.
        tokenContract: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d',
        decimals: 18,
        label: 'BNB Smart Chain (BEP20)',
        feeHint: 'low',
        explorerTxUrl: 'https://bscscan.com/address',
      },
    },
  },
  PYUSD: {
    symbol: 'PYUSD',
    name: 'PayPal USD',
    logo: '/crypto/pyusd.svg',
    networks: {
      ethereum: {
        address: EVM_RECEIVING_ADDRESS,
        chainId: 1,
        tokenContract: '0x6c3ea9036406852006290770BEdFcAbA0e23A0e8',
        decimals: 6,
        label: 'Ethereum (ERC20)',
        feeHint: 'standard',
        explorerTxUrl: 'https://etherscan.io/address',
      },
    },
  },
};

export const TOKEN_SYMBOLS: TokenSymbol[] = ['USDT', 'USDC', 'PYUSD'];

/** Ordered lowest-fee first. Used to pre-select the cheapest network. */
export const FEE_HINT_ORDER: PaymentTarget['feeHint'][] = ['lowest', 'low', 'standard'];

export function getTokenConfig(token: TokenSymbol): TokenConfig {
  return PAYMENT_CONFIG[token];
}

export function getAvailableNetworks(token: TokenSymbol): Array<[NetworkId, PaymentTarget]> {
  const networks = PAYMENT_CONFIG[token].networks;
  return (Object.keys(networks) as NetworkId[])
    .filter((network): network is NetworkId => Boolean(networks[network]))
    .map((network) => [network, networks[network] as PaymentTarget]);
}

/** Returns the network with the lowest fee hint, or null when none exist. */
export function getDefaultNetwork(token: TokenSymbol): NetworkId | null {
  const entries = getAvailableNetworks(token);
  if (entries.length === 0) return null;
  let best = entries[0];
  for (const entry of entries) {
    if (FEE_HINT_ORDER.indexOf(entry[1].feeHint) < FEE_HINT_ORDER.indexOf(best[1].feeHint)) {
      best = entry;
    }
  }
  return best[0];
}

export function isPlaceholderAddress(address: string): boolean {
  return /^\{\{.*\}\}$/.test(address.trim());
}

/** Basic format check: EVM address on ethereum/bsc, Base58 Tron address on tron. */
export function isValidAddressForNetwork(network: NetworkId, address: string): boolean {
  if (network === 'tron') return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address);
  return /^0x[0-9a-fA-F]{40}$/.test(address);
}

export function buildExplorerUrl(target: PaymentTarget, address: string): string {
  return `${target.explorerTxUrl}/${address}`;
}

/**
 * Runtime guardrails. Runs at module load so a bad config fails loudly in dev
 * (and at build/test time) instead of producing a payment URI for the wrong asset.
 */
export function assertPaymentConfig(config: Record<TokenSymbol, TokenConfig> = PAYMENT_CONFIG): void {
  for (const token of Object.keys(config) as TokenSymbol[]) {
    const tokenConfig = config[token];
    const targets = Object.values(tokenConfig.networks).filter(Boolean) as PaymentTarget[];
    if (targets.length === 0) {
      throw new Error(`Payment config error: ${token} has no enabled networks.`);
    }
    for (const [network, target] of Object.entries(tokenConfig.networks) as Array<[NetworkId, PaymentTarget]>) {
      if (!target) continue;
      if (!target.address) {
        throw new Error(`Payment config error: ${token}/${network} has no receiving address.`);
      }
      if (!isValidAddressForNetwork(network, target.address)) {
        throw new Error(`Payment config error: ${token}/${network} receiving address has an invalid format.`);
      }
      if (target.decimals < 0 || !Number.isInteger(target.decimals)) {
        throw new Error(`Payment config error: ${token}/${network} has invalid decimals.`);
      }
      if (network === 'tron') {
        if (target.chainId !== undefined || target.tokenContract !== undefined) {
          throw new Error(`Payment config error: ${token}/tron must not set EVM-only fields.`);
        }
      } else if (!target.chainId || !target.tokenContract) {
        throw new Error(`Payment config error: ${token}/${network} is missing chainId or tokenContract.`);
      }
    }
  }

  const bscUsdc = config.USDC.networks.bsc;
  if (!bscUsdc || bscUsdc.decimals !== 18) {
    throw new Error('Payment config error: BSC USDC must use 18 decimals (Binance-Peg USDC).');
  }
}

assertPaymentConfig();
