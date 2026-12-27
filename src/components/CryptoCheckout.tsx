import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  Loader2,
  LockKeyhole,
  ShieldAlert,
  Smartphone,
  Wallet,
  X,
} from 'lucide-react';
import {
  FEE_HINT_ORDER,
  TOKEN_SYMBOLS,
  buildExplorerUrl,
  getAvailableNetworks,
  getDefaultNetwork,
  getTokenConfig,
  isPlaceholderAddress,
  type NetworkId,
  type PaymentTarget,
  type TokenSymbol,
} from '@/lib/crypto-checkout-config';
import { buildPaymentUri, hasPayableAmount } from '@/lib/build-payment-uri';
import { PaymentQr } from '@/components/PaymentQr';

type Stage = 'method' | 'token' | 'network' | 'pay';
type PayStatus = 'idle' | 'checking' | 'detected' | 'confirmed';

export type CryptoCheckoutProps = {
  planTitle: string;
  amount?: string;
  onClose: () => void;
};

const FEE_TEXT: Record<PaymentTarget['feeHint'], string> = {
  lowest: 'lowest fees',
  low: 'low fees',
  standard: 'standard fees',
};

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Clipboard API can be blocked (e.g. older browsers). Fall through to the legacy path.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-9999px';
    document.body.appendChild(area);
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function CryptoCheckout({ planTitle, amount, onClose }: CryptoCheckoutProps) {
  const [stage, setStage] = useState<Stage>('method');
  const [token, setToken] = useState<TokenSymbol | null>(null);
  const [network, setNetwork] = useState<NetworkId | null>(null);
  const [warningOpen, setWarningOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [status, setStatus] = useState<PayStatus>('idle');
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timers = useRef<number[]>([]);
  const copyTimer = useRef<number | null>(null);

  const clearTimers = () => {
    for (const id of timers.current) window.clearTimeout(id);
    timers.current = [];
  };

  useEffect(() => {
    return () => {
      clearTimers();
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    };
  }, []);

  const tokenConfig = token ? getTokenConfig(token) : null;
  const target = token && network ? tokenConfig?.networks[network] ?? null : null;
  const payable = hasPayableAmount(amount);
  const addressReady = target ? !isPlaceholderAddress(target.address) : false;

  let paymentUri = '';
  let uriError = '';
  if (token && network && target) {
    try {
      paymentUri = buildPaymentUri(token, network, payable ? amount : undefined);
    } catch (error) {
      uriError = error instanceof Error ? error.message : 'Could not build the payment URI.';
    }
  }

  const resetPaymentState = () => {
    clearTimers();
    setStatus('idle');
  };

  const selectToken = (nextToken: TokenSymbol) => {
    setToken(nextToken);
    setNetwork(getDefaultNetwork(nextToken));
    resetPaymentState();
    setStage('network');
  };

  const goBack = () => {
    resetPaymentState();
    if (stage === 'network') {
      setToken(null);
      setNetwork(null);
      setStage('token');
    } else if (stage === 'token') {
      setStage('method');
    } else if (stage === 'pay') {
      setStage('network');
    }
  };

  const openWarning = () => {
    if (!token || !network || !target) return;
    setAcknowledged(false);
    setWarningOpen(true);
  };

  const confirmWarning = () => {
    if (!acknowledged || !addressReady) return;
    setWarningOpen(false);
    setStage('pay');
  };

  const handleCopy = async () => {
    if (!target) return;
    const ok = await copyToClipboard(target.address);
    setCopied(ok ? 'copied' : 'failed');
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied('idle'), 2000);
  };

  // DEMO ONLY (simulated confirmation): no network calls, no on-chain check.
  // Real verification is a later milestone.
  const handleSent = () => {
    clearTimers();
    setStatus('checking');
    timers.current.push(window.setTimeout(() => setStatus('detected'), 20000));
    timers.current.push(window.setTimeout(() => setStatus('confirmed'), 35000));
  };

  const canClose = !warningOpen && status !== 'checking' && status !== 'detected';

  return (
    <div
      className="modal-backdrop crypto-backdrop"
      role="presentation"
      onMouseDown={() => {
        if (canClose) onClose();
      }}
    >
      <div
        className="auth-modal crypto-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="crypto-checkout-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        {canClose && (
          <button className="modal-close" onClick={onClose} aria-label="Close checkout">
            <X size={19} />
          </button>
        )}

        <p className="eyebrow">Checkout</p>
        <h2 id="crypto-checkout-title">{planTitle}</h2>

        {stage === 'method' && (
          <div className="crypto-step">
            <p className="modal-subtitle">Choose how you want to pay.</p>
            <div className="crypto-plan-summary">
              <span>{planTitle}</span>
              <strong>{amount ? `$${amount}` : ''}</strong>
            </div>
            <div className="crypto-method-list">
              <button type="button" className="crypto-method locked" disabled aria-disabled="true">
                <span className="crypto-method-copy">
                  <span className="crypto-method-name"><LockKeyhole size={15} /> Cash App</span>
                  <span className="crypto-method-note">Not available in your region</span>
                </span>
              </button>
              <button type="button" className="crypto-method locked" disabled aria-disabled="true">
                <span className="crypto-method-copy">
                  <span className="crypto-method-name"><LockKeyhole size={15} /> Bank Card</span>
                  <span className="crypto-method-note">Not available in your region</span>
                </span>
              </button>
              <button type="button" className="crypto-method active" onClick={() => setStage('token')}>
                <span className="crypto-method-copy">
                  <span className="crypto-method-name"><Wallet size={16} /> Pay with Crypto</span>
                  <span className="crypto-method-note">USDT, USDC or PYUSD · non-custodial</span>
                </span>
                <ChevronRight size={17} />
              </button>
            </div>
          </div>
        )}

        {stage === 'token' && (
          <div className="crypto-step">
            <p className="modal-subtitle">Select the stablecoin you will send.</p>
            <div className="crypto-token-list">
              {TOKEN_SYMBOLS.map((symbol) => {
                const config = getTokenConfig(symbol);
                return (
                  <button key={symbol} type="button" className="crypto-token-card" onClick={() => selectToken(symbol)}>
                    <img src={config.logo} alt="" className="crypto-token-logo" />
                    <span className="crypto-token-copy">
                      <strong>{config.symbol}</strong>
                      <span>{config.name}</span>
                    </span>
                    <ChevronRight size={17} />
                  </button>
                );
              })}
            </div>
            <button type="button" className="crypto-back" onClick={goBack}>
              <ArrowLeft size={14} /> Back
            </button>
          </div>
        )}

        {stage === 'network' && token && tokenConfig && (
          <div className="crypto-step">
            <p className="modal-subtitle">Send {token} on one of these networks only.</p>
            <div className="crypto-plan-summary">
              <span>Amount due</span>
              <strong>{amount ? `${amount} ${token}` : 'Enter in wallet'}</strong>
            </div>
            <div className="crypto-network-list" role="radiogroup" aria-label={`${token} networks`}>
              {getAvailableNetworks(token)
                .slice()
                .sort((a, b) => FEE_HINT_ORDER.indexOf(a[1].feeHint) - FEE_HINT_ORDER.indexOf(b[1].feeHint))
                .map(([id, option]) => {
                  const selected = network === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={selected ? 'crypto-network-option selected' : 'crypto-network-option'}
                      onClick={() => {
                        setNetwork(id);
                        resetPaymentState();
                      }}
                    >
                      <span className="crypto-network-copy">
                        <strong>{option.label}</strong>
                        <span>{FEE_TEXT[option.feeHint]}</span>
                      </span>
                      {selected ? <Check size={16} /> : <span className="crypto-radio-dot" />}
                    </button>
                  );
                })}
            </div>
            {target && !addressReady && (
              <p className="crypto-config-warning" role="alert">
                Receiving address is not configured yet. Add it in the payment config before taking payments.
              </p>
            )}
            <button
              type="button"
              className="modal-submit crypto-continue"
              disabled={!target || !addressReady}
              onClick={openWarning}
            >
              Continue
            </button>
            <button type="button" className="crypto-back" onClick={goBack}>
              <ArrowLeft size={14} /> Back
            </button>
          </div>
        )}

        {stage === 'pay' && token && network && target && (
          <div className="crypto-step crypto-pay-screen">
            {uriError && <p className="form-error">{uriError}</p>}
            {!uriError && (
              <>
                <p className="crypto-net-label">{target.label}</p>
                <p className="crypto-amount">{payable ? `${amount} ${token}` : 'Amount to be entered in your wallet'}</p>
                <PaymentQr value={paymentUri} />
                {!payable && <p className="crypto-no-amount">Amount to be entered in your wallet</p>}

                <div className="crypto-address-block">
                  <code className="crypto-address">{target.address}</code>
                  <button type="button" className="crypto-copy" onClick={() => { void handleCopy(); }}>
                    {copied === 'copied' ? <Check size={14} /> : <Copy size={14} />}
                    {copied === 'copied' ? 'Copied ✓' : copied === 'failed' ? 'Copy failed' : 'Copy'}
                  </button>
                </div>

                <a className="crypto-wallet-link" href={paymentUri}>
                  <Smartphone size={15} /> Open in wallet
                </a>

                <a
                  className="crypto-explorer-link"
                  href={buildExplorerUrl(target, target.address)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  View address on explorer <ExternalLink size={12} />
                </a>

                {status === 'idle' && (
                  <div className="crypto-pay-actions">
                    <button type="button" className="modal-submit crypto-continue" onClick={handleSent}>
                      I&apos;ve sent the payment
                    </button>
                    <button type="button" className="crypto-back" onClick={goBack}>
                      <ArrowLeft size={14} /> Change network
                    </button>
                  </div>
                )}

                {status === 'checking' && (
                  <p className="crypto-status" role="status">
                    <Loader2 size={16} className="crypto-spinner" /> Checking the blockchain for your payment…
                  </p>
                )}
                {status === 'detected' && (
                  <p className="crypto-status" role="status">
                    <Loader2 size={16} className="crypto-spinner" /> Payment detected — confirming (1/2)
                  </p>
                )}
                {status === 'confirmed' && (
                  <div className="crypto-confirmed" role="status">
                    <p className="crypto-confirmed-title">Payment confirmed ✓</p>
                    <p className="crypto-demo-note">Demo mode — on-chain verification coming soon.</p>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {warningOpen && token && target && (
          <div className="crypto-warning-overlay" role="presentation">
            <div
              className="crypto-warning"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="crypto-warning-title"
              aria-describedby="crypto-warning-body"
            >
              <div className="crypto-warning-icon"><ShieldAlert size={20} /></div>
              <h3 id="crypto-warning-title">Send only {token} on the {target.label} network.</h3>
              <p id="crypto-warning-body">
                You are about to send {payable ? `${amount} ${token}` : token} on {target.label} to the address below.
                Sending any other token, or sending on any other network, will result in permanent loss of funds.
                Crypto payments cannot be reversed.
              </p>
              <code className="crypto-warning-address">{target.address}</code>
              <label className="crypto-ack">
                <input
                  type="checkbox"
                  checked={acknowledged}
                  onChange={(event) => setAcknowledged(event.target.checked)}
                />
                <span>I understand I must use {target.label}</span>
              </label>
              {!addressReady && (
                <p className="crypto-config-warning" role="alert">Receiving address is not configured yet.</p>
              )}
              <button
                type="button"
                className="modal-submit crypto-continue"
                disabled={!acknowledged || !addressReady}
                onClick={confirmWarning}
              >
                Continue to payment
              </button>
              <button
                type="button"
                className="crypto-back"
                onClick={() => {
                  setWarningOpen(false);
                  setAcknowledged(false);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default CryptoCheckout;
