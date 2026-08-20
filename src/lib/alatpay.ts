const ALATPAY_BASE_URL = process.env.ALATPAY_BASE_URL || 'https://apibox.alatpay.ng';
const ALATPAY_SUBSCRIPTION_KEY = process.env.ALATPAY_SECRET_KEY;
const ALATPAY_BUSINESS_ID = process.env.ALATPAY_BUSINESS_ID;

export interface AlatPayCustomer {
  email?: string;
  phone?: string;
  firstName?: string;
  lastName?: string;
  metadata?: string;
}

export interface AlatPaySendOtpParams {
  accountNumber: string;
  amount: number; // NGN (naira)
  orderId: string; // unique id, e.g. deal_<uuid>
  description?: string;
  callbackUrl?: string;
  customer?: AlatPayCustomer;
}

export interface AlatPaySendOtpResult {
  status: boolean;
  message?: string;
  data?: {
    transactionId: string;
    status?: string;
    amount?: number;
    orderId?: string;
  };
}

export interface AlatPayValidateResult {
  status: boolean;
  message?: string;
  data?: {
    id?: string;
    transactionId?: string;
    orderId?: string;
    amount?: number;
    currency?: string;
    status?: string;
    statusReason?: string;
    ngnVirtualBankAccountNumber?: string;
    ngnVirtualBankCode?: string;
    customer?: AlatPayCustomer;
  };
}

function alatpayHeaders(): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'Ocp-Apim-Subscription-Key': ALATPAY_SUBSCRIPTION_KEY || '',
  };
}

/**
 * Step 1 of the "Pay with Bank Details" flow: initiates a direct-debit
 * request against the customer's Wema/ALAT account number (bankCode 035).
 * ALATPay sends an OTP to the customer's registered phone number.
 */
export async function alatpaySendOtp(params: AlatPaySendOtpParams): Promise<AlatPaySendOtpResult> {
  const res = await fetch(`${ALATPAY_BASE_URL}/alatpayaccountnumber/api/v1/accountNumber/sendOtp`, {
    method: 'POST',
    headers: alatpayHeaders(),
    body: JSON.stringify({
      accountNumber: params.accountNumber,
      bankCode: '035',
      amount: params.amount,
      currency: 'NGN',
      orderId: params.orderId,
      description: params.description || 'KOVA Escrow Payment',
      businessId: ALATPAY_BUSINESS_ID,
      channel: '3',
      callbackUrl: params.callbackUrl,
      customer: params.customer,
    }),
  });

  const json = (await res.json()) as AlatPaySendOtpResult;
  if (!res.ok) {
    throw new Error(`ALATPay sendOtp failed (${res.status}): ${json.message || JSON.stringify(json)}`);
  }
  return json;
}

/**
 * Step 2 of the "Pay with Bank Details" flow: authorizes the debit with the
 * OTP sent to the customer's phone. Returns the settled transaction.
 */
export async function alatpayValidateAndPay(otp: string, transactionId: string): Promise<AlatPayValidateResult> {
  const res = await fetch(`${ALATPAY_BASE_URL}/alatpayaccountnumber/api/v1/accountNumber/validateAndPay`, {
    method: 'POST',
    headers: alatpayHeaders(),
    body: JSON.stringify({ otp, transactionId }),
  });

  const json = (await res.json()) as AlatPayValidateResult;
  if (!res.ok) {
    throw new Error(`ALATPay validateAndPay failed (${res.status}): ${json.message || JSON.stringify(json)}`);
  }
  return json;
}

export function alatpayConfigured(): boolean {
  return Boolean(ALATPAY_SUBSCRIPTION_KEY && ALATPAY_BUSINESS_ID);
}