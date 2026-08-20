import { NextRequest, NextResponse } from 'next/server';
import { PriceService } from '@/lib/prices';
import { SERVICE_FEE_PERCENT, MAX_SERVICE_FEE_NAIRA } from '@/lib/constants';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const amountNairaStr = searchParams.get('amountNaira');

  if (!amountNairaStr || isNaN(Number(amountNairaStr))) {
    return NextResponse.json({ error: 'Valid amountNaira is required' }, { status: 400 });
  }

  const amountNaira = Number(amountNairaStr);
  const celoPrice = await PriceService.getCeloPriceNGN();

  // Escrow Fee — paid by the SELLER, capped at N2,000 (not added to buyer's total)
  const escrowFeeNaira = Math.min(amountNaira * SERVICE_FEE_PERCENT, MAX_SERVICE_FEE_NAIRA);

  // Paystack Calculation (1.5% + N100, capped at N2000, waived if < N2500)
  let paystackFee = amountNaira * 0.015;
  if (amountNaira >= 2500) paystackFee += 100;
  if (paystackFee > 2000) paystackFee = 2000;
  
  // Buyer pays: item price + gateway fee only
  const totalPaystackNaira = amountNaira + paystackFee;

  // Crypto Calculation
  const networkFeeCelo = 0.001; // Approx average Celo gas fee
  const networkFeeNaira = networkFeeCelo * celoPrice;
  // Buyer pays: item price + network fee only
  const totalCryptoNaira = amountNaira + networkFeeNaira;

  return NextResponse.json({
    baseAmountNaira: amountNaira,
    escrowFeeNaira,
    celoRate: celoPrice,
    paystack: {
      gatewayFeeNaira: paystackFee,
      totalNaira: totalPaystackNaira,
      estimatedTime: 'Instant',
    },
    crypto: {
      networkFeeNaira,
      networkFeeCelo,
      totalNaira: totalCryptoNaira,
      totalCelo: totalCryptoNaira / celoPrice,
      estimatedTime: '< 5 seconds',
    }
  });
}
