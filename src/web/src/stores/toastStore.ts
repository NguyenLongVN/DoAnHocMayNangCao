import { create } from 'zustand';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastMessage {
  id: string;
  tone: ToastTone;
  title: string;
  description?: string;
}

interface ToastState {
  items: ToastMessage[];
  push: (msg: Omit<ToastMessage, 'id'>) => void;
  clearToasts: () => void;
  dismiss: (id: string) => void;
}

export const useToastStore = create<ToastState>((set) => ({
  items: [],
  clearToasts: () => set({ items: [] }),
  push: (msg) => {
    const id = crypto.randomUUID();
    set((s) => ({ items: [...s.items, { ...msg, id }] }));
    setTimeout(() => {
      set((s) => ({ items: s.items.filter((t) => t.id !== id) }));
    }, 5000);
  },
  dismiss: (id) => set((s) => ({ items: s.items.filter((t) => t.id !== id) })),
}));
