"use client";

import { create } from "zustand";

type ConnectionStatus = "offline" | "connecting" | "connected" | "reconnecting";

type ConnectionStore = {
  status: ConnectionStatus;
  setStatus: (status: ConnectionStatus) => void;
};

/** Состояние WebSocket-соединения приложения. */
const useConnectionStore = create<ConnectionStore>()((set) => ({
  status: "offline",

  setStatus: (status) => set({ status }),
}));

export { useConnectionStore };
export type { ConnectionStatus };
