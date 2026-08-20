"use client";

import React from "react";
import { X } from "lucide-react";
import {
  useActiveAccount,
  useDisconnect,
  useActiveWallet,
  ConnectButton,
} from "thirdweb/react";
import { inAppWallet, createWallet } from "thirdweb/wallets";
import { client } from "@/lib/thirdweb";

interface WalletConnectProps {
  onConnectSuccess?: () => void;
}

export function WalletConnect({ onConnectSuccess }: WalletConnectProps) {
  const account = useActiveAccount();
  const activeWallet = useActiveWallet();
  const { disconnect } = useDisconnect();

  const handleDisconnect = async () => {
    if (activeWallet) {
      await disconnect(activeWallet);
    }
  };

  // Shorten address for display
  const shortAddress = account?.address
    ? `${account.address.slice(0, 6)}...${account.address.slice(-4)}`
    : "";


  if (account) {
    return (
      <div className="relative">
        <button
          onClick={handleDisconnect}
          className="flex items-center gap-2 bg-white border border-black/10 px-4 py-2 rounded-full hover:border-accent/50 shadow-sm transition-all text-[10px] font-medium uppercase tracking-widest"
          title="Click to disconnect"
        >
          <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
          {shortAddress}
          <X size={14} className="text-[#8a8c91]" strokeWidth={1.5} />
        </button>
      </div>
    );
  }

  const wallets = [
    createWallet("com.opera"),
    inAppWallet({
      auth: { options: ["email", "phone", "google"] },
    }),
  ];

  return (
    <ConnectButton
      client={client}
      wallets={wallets}
      onConnect={() => onConnectSuccess?.()}
      connectButton={{
        label: "CONNECT VAULT",
        className: "!bg-accent !text-white !px-6 !py-3 !rounded-full hover:!bg-accent/90 !transition-all !text-[10px] !font-black !uppercase !tracking-widest !h-auto !min-w-0"
      }}
    />
  );
}
