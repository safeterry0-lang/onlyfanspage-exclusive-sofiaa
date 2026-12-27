'use client';

import { QRCodeSVG } from 'qrcode.react';

type PaymentQrProps = {
  value: string;
  size?: number;
};

/**
 * Renders the payment URI locally as an SVG QR code.
 * No external QR API, no image upload, no tracking.
 */
export function PaymentQr({ value, size = 220 }: PaymentQrProps) {
  return (
    <div className="crypto-qr-wrap">
      <QRCodeSVG
        value={value}
        size={size}
        level="M"
        marginSize={2}
        bgColor="#FFFFFF"
        fgColor="#1A1A1A"
        title="Crypto payment QR code"
      />
    </div>
  );
}
