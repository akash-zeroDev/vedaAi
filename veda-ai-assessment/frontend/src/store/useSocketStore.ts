import { create } from 'zustand';
import { io, Socket } from 'socket.io-client';

interface SocketState {
  socket: Socket | null;
  isConnected: boolean;
  connect: () => void;
  disconnect: () => void;
}

import { API_URL, getAssignmentAccess } from '@/lib/api';

const BACKEND_URL = API_URL;

export const useSocketStore = create<SocketState>((set, get) => ({
  socket: null,
  isConnected: false,

  connect: () => {
    if (get().socket) return;

    const socket = io(BACKEND_URL, {
      auth: (callback) => {
        void getAssignmentAccess().then(
          access => callback({ token: access.token }),
          () => callback({}),
        );
      },
      reconnectionAttempts: 5,
      reconnectionDelay: 1000,
    });

    socket.on('connect', () => {
      console.log('Connected to WebSocket gateway');
      set({ isConnected: true });
    });

    socket.on('disconnect', () => {
      console.log('Disconnected from WebSocket gateway');
      set({ isConnected: false });
    });

    socket.on('connect_error', (error: Error) => {
      console.error('WebSocket connection error:', error);
      set({ isConnected: false });
    });

    set({ socket });
  },

  disconnect: () => {
    const { socket } = get();
    if (socket) {
      socket.disconnect();
      set({ socket: null, isConnected: false });
    }
  },
}));
