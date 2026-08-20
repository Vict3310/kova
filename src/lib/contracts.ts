export const SAFETRADE_CONTRACT_ADDRESS = '0xC181C490908341aFCE80Ee337b2347E4A73EB064'

export const SAFETRADE_ABI = [
  {
    "inputs": [
      { "internalType": "address", "name": "_vendor", "type": "address" },
      { "internalType": "bytes32", "name": "_itemHash", "type": "bytes32" }
    ],
    "name": "createDeal",
    "outputs": [{ "internalType": "uint256", "name": "", "type": "uint256" }],
    "stateMutability": "payable",
    "type": "function"
  },
  {
    "inputs": [{ "internalType": "uint256", "name": "_dealId", "type": "uint256" }],
    "name": "releaseFunds",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [{ "internalType": "uint256", "name": "_dealId", "type": "uint256" }],
    "name": "raiseDispute",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [{ "internalType": "uint256", "name": "_dealId", "type": "uint256" }],
    "name": "escalateAfterTimeout",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [
      { "internalType": "uint256", "name": "_dealId", "type": "uint256" },
      { "internalType": "address", "name": "_winner", "type": "address" }
    ],
    "name": "resolveDispute",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [{ "internalType": "uint256", "name": "_dealId", "type": "uint256" }],
    "name": "vetoResolution",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [{ "internalType": "uint256", "name": "_dealId", "type": "uint256" }],
    "name": "executeResolution",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [{ "internalType": "uint256", "name": "_dealId", "type": "uint256" }],
    "name": "autoRefund",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [{ "internalType": "uint256", "name": "_dealId", "type": "uint256" }],
    "name": "claimResolutionFunds",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [
      { "internalType": "uint256", "name": "amount", "type": "uint256" },
      { "internalType": "address", "name": "recipient", "type": "address" }
    ],
    "name": "proposeFeeWithdrawal",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [{ "internalType": "uint256", "name": "withdrawalId", "type": "uint256" }],
    "name": "executeFeeWithdrawal",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "withdrawFees",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [{ "internalType": "uint256", "name": "_dealId", "type": "uint256" }],
    "name": "getDeal",
    "outputs": [
      {
        "components": [
          { "internalType": "address", "name": "buyer", "type": "address" },
          { "internalType": "address", "name": "vendor", "type": "address" },
          { "internalType": "uint256", "name": "amount", "type": "uint256" },
          { "internalType": "bytes32", "name": "itemHash", "type": "bytes32" },
          { "internalType": "enum SafeTradeEscrow.DealStatus", "name": "status", "type": "uint8" },
          { "internalType": "bool", "name": "buyerConfirmed", "type": "bool" },
          { "internalType": "bool", "name": "vendorConfirmed", "type": "bool" },
          { "internalType": "uint256", "name": "deadline", "type": "uint256" },
          { "internalType": "uint256", "name": "resolvedAt", "type": "uint256" },
          { "internalType": "address", "name": "resolvedWinner", "type": "address" }
        ],
        "internalType": "struct SafeTradeEscrow.Deal",
        "name": "",
        "type": "tuple"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [{ "internalType": "uint256", "name": "_dealId", "type": "uint256" }],
    "name": "getPendingResolution",
    "outputs": [
      {
        "components": [
          { "internalType": "uint256", "name": "dealId", "type": "uint256" },
          { "internalType": "address", "name": "winner", "type": "address" },
          { "internalType": "uint256", "name": "executedAt", "type": "uint256" },
          { "internalType": "bool", "name": "vetoed", "type": "bool" },
          { "internalType": "bool", "name": "executed", "type": "bool" }
        ],
        "internalType": "struct SafeTradeEscrow.PendingResolution",
        "name": "",
        "type": "tuple"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "dealCount",
    "outputs": [{ "internalType": "uint256", "name": "", "type": "uint256" }],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "accumulatedFees",
    "outputs": [{ "internalType": "uint256", "name": "", "type": "uint256" }],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "FEE_BASIS_POINTS",
    "outputs": [{ "internalType": "uint256", "name": "", "type": "uint256" }],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "DEAL_TIMEOUT",
    "outputs": [{ "internalType": "uint256", "name": "", "type": "uint256" }],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "RESOLUTION_VETO_WINDOW",
    "outputs": [{ "internalType": "uint256", "name": "", "type": "uint256" }],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "RESOLUTION_CLAIM_DEADLINE",
    "outputs": [{ "internalType": "uint256", "name": "", "type": "uint256" }],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "FEE_WITHDRAWAL_DELAY",
    "outputs": [{ "internalType": "uint256", "name": "", "type": "uint256" }],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "pause",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "unpause",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  }
] as const;

// Deal status enum values (match Solidity enum)
export const DealStatus = {
  Created: 0,
  Funded: 1,
  Released: 2,
  Disputed: 3,
  Resolved: 4,
  Refunded: 5,
  Vetoed: 6,
} as const;